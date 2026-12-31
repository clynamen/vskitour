"""Run with CACHE for Dümpfel or CACHE ROUTE.gpx for Sudelfeld."""
import json, sys, urllib.request, xml.etree.ElementTree as ET
from pathlib import Path
import numpy as np
from PIL import Image
from pyproj import Transformer
import rasterio
from scipy.ndimage import gaussian_filter, map_coordinates

cache=Path(sys.argv[1])
cache.mkdir(exist_ok=True,parents=True)
resort=len(sys.argv)>2
out=Path('assets/sudelfeld' if resort else 'assets/duempfel')
out.mkdir(exist_ok=True)
def get(name,url):
    p=cache/name
    if not p.exists(): urllib.request.urlretrieve(url,p)
    return p
west,north=(726400,5285900) if resort else (727770,5288190)
x0,y0=west//1000,north//1000
grid=np.empty((5000,5000),dtype='float32')
dates=set()
for i in range(5):
    for j in range(5):
        name=f'{x0+i}_{y0-j}.tif'
        with rasterio.open(get(name,'https://download1.bayernwolke.de/a/dgm/dgm1/'+name)) as f:
            assert f.bounds.left==(x0+i)*1000 and f.bounds.bottom==(y0-j)*1000
            dates.add(f.tags().get('TIFFTAG_DATETIME','unknown'))
            grid[j*1000:(j+1)*1000,i*1000:(i+1)*1000]=f.read(1)
assert np.all((grid>300)&(grid<2500))
print('Tile timestamps',sorted(dates))
def height(data,x,z):
    return map_coordinates(data,[(y0+1)*1000-north-.5+z,west-x0*1000-.5+x],order=1)
z,x=np.mgrid[0:4001:5,0:4001:5]
dem=height(gaussian_filter(grid,1),x,z)
np.rint(dem*10).astype('<u2').tofile(out/'height.bin')
transform=Transformer.from_crs(4326,25832,always_xy=True)
points=[]
for pt in ET.parse(sys.argv[2] if resort else 'source/duempfel-route.gpx').findall('.//{*}trkpt'):
    e,n=transform.transform(float(pt.get('lon')),float(pt.get('lat')))
    points.append([round(e-west,3),round(north-n,3),float(pt.findtext('{*}ele'))])
x,z,y=np.array(points).T
delta=height(grid,x,z)-y
print('GPX - terrain comparison',len(points),'mean abs',np.mean(abs(delta)),'range',delta.min(),delta.max(),'start/end',delta[[0,-1]])
print('5m vs 1m max abs',np.max(abs(map_coordinates(dem,[z/5,x/5],order=1)-height(grid,x,z))))
(out/'route.json').write_text(json.dumps(points))
dop=get(out.name+'-dop.jpg',f'https://geoservices.bayern.de/od/wms/dop/v1/dop20?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=by_dop20c&STYLES=&SRS=EPSG:25832&BBOX={west},{north-4000},{west+4000},{north}&WIDTH=4000&HEIGHT=4000&FORMAT=image/jpeg')
r,g,b=np.asarray(Image.open(dop).resize((1000,1000)),dtype=float).transpose(2,0,1)
# Dark green canopy in the orthophoto. Avoid roads, bright meadows and rock.
mask=gaussian_filter(((r<68)&(g>r*1.14)&(g>b*1.16)).astype(float),1)
sat='https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/32/T/QT/2025/2/S2C_32TQT_20250204_0_L2A/TCI.tif'
if not (cache/(out.name+'-sat.png')).exists():
    with rasterio.open(sat) as f:
        Image.fromarray(f.read(window=f.window(west,north-4000,west+4000,north)).transpose(1,2,0)).save(cache/(out.name+'-sat.png'))
snow=np.asarray(Image.open(cache/(out.name+'-sat.png')).resize((1000,1000)).convert('L'))
Image.fromarray(np.stack((mask*255,snow,(r+g+b)/3),axis=-1).astype('uint8')).save(out/'cover.png')
(mask*255).astype('uint8').tofile(out/'forest.bin')
print('forest fraction',np.mean(mask>.5))
if resort:
    from resort import build
    osm=get('sudelfeld.osm','https://api.openstreetmap.org/api/0.6/map?bbox=12.000,47.646,12.075,47.69')
    build(osm,out,transform,west,north,points[0])
