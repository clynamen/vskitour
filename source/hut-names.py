"""Add named-hut label anchors to an existing resort.json without changing geometry.

Usage: python source/hut-names.py MAP_ID CACHE_DIR
Matches live OSM named building ways to the stored footprints by proximity and
appends a "huts" list of [name, footprintIndex, ele] rows. Building, lift, piste
and lake data are rewritten byte-identically; only the optional huts key is added.
"""
import json, re, sys, urllib.parse, urllib.request
from pathlib import Path
from pyproj import Transformer

map_id, cache_dir = sys.argv[1], Path(sys.argv[2])
cache_dir.mkdir(exist_ok=True, parents=True)
out = Path('assets')/map_id

text = Path('real.js').read_text()
m = re.search(r"\{id:'"+re.escape(map_id)+r"',east:(\d+),north:(\d+).*?size:(\d+)", text, re.S)
assert m, 'map entry not found in real.js'
west, north, size = int(m.group(1)), int(m.group(2)), int(m.group(3))

track = json.loads((out/'route.json').read_text())
sx, sz = track[0][0], track[0][1]  # first fix, map-local metres
project = Transformer.from_crs(4326, 25832, always_xy=True)
inverse = Transformer.from_crs(25832, 4326, always_xy=True)

# Regional bbox around the playable square for the name query.
lons, lats = [], []
for e, n in ((west, north), (west+size, north), (west, north-size), (west+size, north-size)):
    lon, lat = inverse.transform(e, n)
    lons.append(lon); lats.append(lat)
pad = 0.02
bbox = (min(lats)-pad, min(lons)-pad, max(lats)+pad, max(lons)+pad)
query = ('[out:json][timeout:90][bbox:%f,%f,%f,%f];'
         'way["building"]["name"];out center tags;' % bbox)
url = 'https://overpass-api.de/api/interpreter?'+urllib.parse.urlencode({'data': query})
cache = cache_dir/(map_id+'-named.osm.json')
if not cache.exists():
    req = urllib.request.Request(url, headers={'User-Agent': 'VSkitour/1.0 (https://github.com/clynamen/VTour)'})
    with urllib.request.urlopen(req) as f:
        cache.write_bytes(f.read())
ways = json.loads(cache.read_text())['elements']

resort = json.loads((out/'resort.json').read_text())
buildings = resort['buildings']

# Named way centers in the same frame as the stored footprints (rel first fix).
candidates = []
for way in ways:
    c = way.get('center')
    if not c: continue
    e, n = project.transform(c['lon'], c['lat'])
    candidates.append((e-west-sx, north-n-sz, way['tags']['name'], way['tags'].get('ele')))

# Greedy one-to-one matching by distance, footprint center to way center.
pairs = []
for i, b in enumerate(buildings):
    for j, (x, z, name, ele) in enumerate(candidates):
        d = ((b[0]-x)**2+(b[1]-z)**2)**.5
        if d < 15: pairs.append((d, i, j))
pairs.sort()
used_b, used_w, huts = set(), set(), []
for d, i, j in pairs:
    if i in used_b or j in used_w: continue
    used_b.add(i); used_w.add(j)
    x, z, name, ele = candidates[j]
    try: ele = round(float(ele)) if ele else None
    except ValueError: ele = None
    huts.append([name, i, ele])
    print(f'{d:5.1f} m  {name}')

resort['huts'] = huts
before = json.dumps({k: v for k, v in resort.items() if k != 'huts'}, ensure_ascii=False, separators=(',', ':'))
original = json.loads((out/'resort.json').read_text())
assert before == json.dumps(original, ensure_ascii=False, separators=(',', ':')), 'geometry changed!'
(out/'resort.json').write_text(json.dumps(resort, ensure_ascii=False, separators=(',', ':')))
print(map_id, len(huts), 'named huts of', len(buildings), 'buildings')
