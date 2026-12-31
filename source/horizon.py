"""Build the Bavarian panoramas. The Tirol builder imports the same helpers."""
import json, math, sys, urllib.parse, urllib.request
from pathlib import Path
import numpy as np
from pyproj import Transformer
import rasterio
from scipy.ndimage import map_coordinates

project = Transformer.from_crs(4326,25832,always_xy=True)

def get(cache, name, url):
    file = cache/name
    if not file.exists():
        req = urllib.request.Request(url, headers={'User-Agent':'VSkitour/1.0 (https://github.com/clynamen/VTour)'})
        with urllib.request.urlopen(req) as f:
            file.write_bytes(f.read())
    return file

def terrain_sampler(cache, south, west):
    # GLO-30 postings are at whole arc seconds, including the north and west edges.
    dem = np.empty((7200,7200), dtype='float32')
    for lat in (south,south+1):
        for lon in (west,west+1):
            tile = f'Copernicus_DSM_COG_10_N{lat}_00_E{lon:03d}_00_DEM'
            path = get(cache,tile+'.tif',f'https://copernicus-dem-30m.s3.amazonaws.com/{tile}/{tile}.tif')
            with rasterio.open(path) as src:
                i,j = (south+1-lat)*3600,(lon-west)*3600
                assert np.allclose(src.xy(0,0),(lon,lat+1))
                dem[i:i+3600,j:j+3600] = src.read(1)
    def sample(x,y):
        lon,lat = project.transform(x,y,direction='INVERSE')
        return map_coordinates(dem,[(south+2-lat)*3600,(lon-west)*3600],order=1)
    return sample

def write_horizon(out,e,n,sample,lo=200,hi=4000):
    z,x = np.mgrid[-150:151,-150:151]
    with (out/'horizon.bin').open('wb') as stream:
        for step in (25,50,100,200,400):
            data = sample(e+x*step,n-z*step)
            assert np.all((data>lo)&(data<hi))
            np.rint(data).astype('<u2').tofile(stream)

def write_summits(file,dest,sample,center,local=None):
    peaks=[]
    for node in json.loads(file.read_text())['elements']:
        name=node['tags']['name']
        try: h=round(float(node['tags']['ele']))
        except ValueError: continue
        e,n=project.transform(node['lon'],node['lat'])
        d=math.hypot(e-center[0],n-center[1])
        if d>58000 or h<1200: continue
        # Prefer isolated high points over subsidiary tops and rock towers.
        if not (d<8000 and (local is None or name in local)):
            if h<1450+d*.008: continue
            r=min(3200,650+d*.045)
            z,x=np.mgrid[-1:1:21j,-1:1:21j]
            a=sample(e+x*r,n+z*r)
            if a.max()>h+20 or h-a.mean()<220: continue
        peaks.append([name,round(e),round(n),h])
    print(len(peaks),'summits')
    dest.write_text(json.dumps(sorted(peaks),ensure_ascii=False,indent=1)+'\n')

if __name__ == '__main__':
    cache=Path(sys.argv[1])
    cache.mkdir(exist_ok=True,parents=True)
    sample=terrain_sampler(cache,47,11)
    for name,e,n in [('duempfel',729770,5286190),('sudelfeld',728400,5283900)]:
        write_horizon(Path('assets')/name,e,n,sample)
    query='[out:json][timeout:60];node["natural"="peak"]["name"]["ele"](47.13,11.22,48.20,12.85);out body;'
    file=get(cache,'peaks.json','https://overpass-api.de/api/interpreter?'+urllib.parse.urlencode({'data':query}))
    local = {'Wendelstein','Großer Traithen','Kleiner Traithen','Wildalpjoch','Breitenstein','Brünnstein',
             'Seebergkopf','Steilnerjoch','Lacherspitz','Hochsalwand','Vogelsang','Sudelfeldkopf','Waldkopf',
             'Dümpfel','Großer Riesenkopf','Soinwand','Kaserwand','Rampoldplatte','Brünnsteinschanze'}
    write_summits(file,Path('assets/summits.json'),sample,(728800,5285200),local)
