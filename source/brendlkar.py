"""Build the Ehrwalder Alm / Brendlkar Real Tour from public layers and a local GPX."""
import json, sys, urllib.parse, xml.etree.ElementTree as ET
from pathlib import Path
import numpy as np
from PIL import Image
from pyproj import Transformer
import rasterio
from scipy.ndimage import gaussian_filter, map_coordinates
from horizon import get, project, terrain_sampler, write_horizon, write_summits
from resort import build

west, north, size = 645000, 5251900, 6000
cache = Path(sys.argv[1])
cache.mkdir(exist_ok=True, parents=True)
out = Path('assets/brendlkar')
out.mkdir(exist_ok=True)

points = []
for pt in ET.parse(sys.argv[2]).findall('.//{*}trkpt'):
    e,n = project.transform(float(pt.get('lon')), float(pt.get('lat')))
    points.append([round(e-west,3), round(north-n,3), float(pt.findtext('{*}ele'))])
x,z,y = np.array(points).T
assert np.all((x>=0)&(x<size)&(z>=0)&(z<size))
(out/'route.json').write_text(json.dumps(points,separators=(',',':')))

# The 5 m tiris grids are pixel-centred in MGI / Austria GK West. Sample
# terrain at mesh vertices and canopy at the centres of the 4 m cover cells.
to_local = Transformer.from_crs(25832,31254,always_xy=True)
def indices(step, offset):
    j,i = np.mgrid[offset:size+1:step,offset:size+1:step]
    u,v = to_local.transform(west+i,north-j)
    return [(252500-v)/5-.5, (u-44000)/5-.5]

def laser(layer):
    url = ('https://gis.tirol.gv.at/arcgis/services/Service_Public/terrain/MapServer/WCSServer'
           f'?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCoverage&COVERAGE={layer}&CRS=EPSG:31254'
           '&BBOX=44000,245500,51000,252500&WIDTH=1400&HEIGHT=1400&FORMAT=GeoTIFF')
    with rasterio.open(get(cache,f'layer{layer}.tif',url)) as f:
        assert f.bounds == (44000,245500,51000,252500) and f.res == (5,5)
        return f.read(1)

ground = laser(1)
dem = map_coordinates(ground, indices(5,0), order=1)
assert np.all((dem>700)&(dem<3100))
np.rint(dem*10).astype('<u2').tofile(out/'height.bin')
diff = map_coordinates(dem,[z/5,x/5],order=1)-y
print(len(points),'fixes, mean absolute elevation difference',np.abs(diff).mean(),'m')

def brightness(season, month, scene):
    image = cache/(season+'.png')
    if not image.exists():
        url = ('https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/'
               f'32/T/PT/2025/{month}/{scene}/TCI.tif')
        with rasterio.open(url) as f:
            clip = f.read(window=f.window(west,north-size,west+size,north))
            Image.fromarray(clip.transpose(1,2,0)).save(image)
    return np.asarray(Image.open(image).convert('L').resize((size//4,size//4)))

winter = brightness('winter',3,'S2B_32TPT_20250308_0_L2A')
summer = brightness('summer',9,'S2C_32TPT_20250919_0_L2A')
# Exclude bright exposed rock and tall outliers along steep cliffs.
canopy = map_coordinates(laser(2)-ground,indices(4,2),order=1)
mask = gaussian_filter(((canopy>4)&(canopy<42)&(summer<100)).astype('float32'),1)
forest = np.rint(mask*255).astype('uint8')
forest.tofile(out/'forest.bin')
Image.fromarray(np.stack((forest,winter,summer),axis=-1)).save(out/'cover.png')

def overpass(name, query):
    url = 'https://overpass-api.de/api/interpreter?'+urllib.parse.urlencode({'data':query})
    return get(cache,name,url)

osm = overpass('resort.osm', '[out:xml][timeout:60][bbox:47.343,10.913,47.411,11.008];(way[building];way[aerialway];way["piste:type"="downhill"];way["natural"="water"];);(._;>;);out body;')
build(osm,out,project,west,north,points[0],size)
sample = terrain_sampler(cache,46,10)
center = west+size//2,north-size//2
write_horizon(out,*center,sample)
peaks = overpass('summits.json','[out:json][timeout:90];node["natural"="peak"]["name"]["ele"](46.82,10.14,47.94,11.8);out body;')
write_summits(peaks,out/'summits.json',sample,center)
