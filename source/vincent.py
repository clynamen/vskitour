"""Build the Piramide Vincent / Monte Rosa Real Tour from public layers and a local GPX.

Run from the project root: python source/vincent.py CACHE [ROUTE.gpx]
Terrain comes from the INGV TINITALY 1.1 WCS (10 m, CC BY 4.0), brightness from
Sentinel-2 L2A true-color scenes, resort features and summits from Overpass,
and the panorama from Copernicus GLO-30 via the shared horizon helpers.
"""
import json, sys, urllib.parse, xml.etree.ElementTree as ET
from pathlib import Path
import numpy as np
from PIL import Image
from pyproj import Transformer
import rasterio
from scipy.ndimage import gaussian_filter, map_coordinates
from horizon import get, project, terrain_sampler, write_horizon, write_summits
from resort import build

west, north, size = 409200, 5085400, 4000
cache = Path(sys.argv[1])
cache.mkdir(exist_ok=True, parents=True)
out = Path('assets/vincent')
out.mkdir(exist_ok=True)
gpx = sys.argv[2] if len(sys.argv) > 2 else 'source/vincent-route.gpx'

points = []
for pt in ET.parse(gpx).findall('.//{*}trkpt'):
    e, n = project.transform(float(pt.get('lon')), float(pt.get('lat')))
    points.append([round(e-west, 3), round(north-n, 3), float(pt.findtext('{*}ele'))])
x, z, y = np.array(points).T
assert np.all((x >= 0) & (x < size) & (z >= 0) & (z < size))
(out/'route.json').write_text(json.dumps(points, separators=(',', ':')))

# GLO-30 mosaic for the panorama and for filling the TINITALY voids north of
# the Italian border. Tiles N45/N46 x E007/E008 cover lat 45-47, lon 7-9.
sample = terrain_sampler(cache, 45, 7)

# TINITALY 1.1 DEM through its WCS, requested in the map CRS (EPSG:25832).
wcs = ('https://tinitaly.pi.ingv.it/TINItaly_1_1/wcs?SERVICE=WCS&VERSION=2.0.1'
       '&REQUEST=GetCoverage&COVERAGEID=TINItaly_1_1__tinitaly_dem&FORMAT=image/tiff'
       '&SUBSETTINGCRS=http://www.opengis.net/def/crs/EPSG/0/25832'
       '&OUTPUTCRS=http://www.opengis.net/def/crs/EPSG/0/25832'
       f'&SUBSET=E({west-200},{west+size+200})&SUBSET=N({north-size-200},{north+200})')
with rasterio.open(get(cache, 'tinitaly.tif', wcs)) as f:
    assert np.allclose([f.bounds.left, f.bounds.top], [west-200, north+200], atol=.01)
    assert np.allclose(f.res, (10, 10), atol=.001)
    grid = f.read(1).astype('float32')
    left, top, (resx, resy) = f.bounds.left, f.bounds.top, f.res
voids = np.argwhere(grid == -9999)
if len(voids):
    grid[voids[:, 0], voids[:, 1]] = sample(left+(voids[:, 1]+.5)*resx, top-(voids[:, 0]+.5)*resy)
print(len(voids), 'TINITALY void cells filled from GLO-30,',
      int((voids[:, 0] >= 20).sum()), 'inside the map square')
# A 15 m Gaussian keeps the simulated snow surface traversable across the
# moraine band below the Gnifetti hut (sustained 40 degree pitches otherwise
# block the climb rules) while preserving landform-scale relief.
grid = gaussian_filter(grid, 1.5)

# Sample the 10 m grid at the 5 m mesh vertices (rows north to south).
j, i = np.mgrid[0:size+1:5, 0:size+1:5]
dem = map_coordinates(grid, [(top-(north-j))/resy-.5, (west+i-left)/resx-.5], order=1)
assert np.all((dem > 2000) & (dem < 5000))
np.rint(dem*10).astype('<u2').tofile(out/'height.bin')
diff = map_coordinates(dem, [z/5, x/5], order=1)-y
print(len(points), 'fixes, mean absolute elevation difference', round(float(np.abs(diff).mean()), 2), 'm',
      'range', round(float(diff.min()), 1), round(float(diff.max()), 1))

# The map lies above the treeline (lowest ground about 2520 m); the August
# scene shows rock, glacier ice and alpine grass but no canopy, so the forest
# mask is empty and no trees are planted.
forest = np.zeros((size//4, size//4), dtype='uint8')
forest.tofile(out/'forest.bin')

def brightness(season, month, scene):
    image = cache/(season+'.png')
    if not image.exists():
        url = ('https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/'
               f'32/T/MR/2025/{month}/{scene}/TCI.tif')
        with rasterio.open(url) as f:
            clip = f.read(window=f.window(west, north-size, west+size, north))
            Image.fromarray(clip.transpose(1, 2, 0)).save(image)
    return np.asarray(Image.open(image).convert('L').resize((size//4, size//4)))

winter = brightness('winter', 3, 'S2B_32TMR_20250304_0_L2A')
summer = brightness('summer', 8, 'S2C_32TMR_20250813_0_L2A')
Image.fromarray(np.stack((forest, winter, summer), axis=-1)).save(out/'cover.png')

def overpass(name, query):
    url = 'https://overpass-api.de/api/interpreter?'+urllib.parse.urlencode({'data': query})
    return get(cache, name, url)

osm = overpass('resort.osm', '[out:xml][timeout:90][bbox:45.87,7.82,45.93,7.89];'
               '(way[building];way[aerialway];way["piste:type"="downhill"];way["natural"="water"];);'
               '(._;>;);out body;')
build(osm, out, project, west, north, points[0], size,
      models={'Rifugio Capanna Giovanni Gnifetti': 'huts/gnifetti.glb'},
      # Names for buildings whose OSM ways carry no name tag, identified from
      # co-located OSM features (footprint centres in the stored frame).
      extra_names=[
          (116.268, -2531.842, 'Bivacco Felice Giordano', 4166),   # bivouac node at the Balmenhorn
          (6.317, 39.111, 'Stazione Punta Indren', 3275),         # station node inside this footprint
          (-7.99, 27.065, 'Punta Indren', None),                # second station-complex building
          (-489.623, -1011.71, 'Cappella Gnifetti', None),        # chapel by the Gnifetti hut
          (268.342, 1128.402, 'Rovine di fabbricato minerario', None),  # OSM description: mining ruins
      ])
center = west+size//2, north-size//2
write_horizon(out, *center, sample, 50, 5000)
peaks = overpass('summits.json', '[out:json][timeout:90];'
                 'node["natural"="peak"]["name"]["ele"](45.30,7.00,46.50,8.70);out body;')
write_summits(peaks, out/'summits.json', sample, center)
