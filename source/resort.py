"""Convert public OSM ways to local metres and a 4 m resort surface grid."""
import json
import xml.etree.ElementTree as ET
import numpy as np
from PIL import Image, ImageDraw

def build(path, out, transform, west, north, start, size=4000, models=None, extra_names=None):
    osm = ET.parse(path)
    nodes = {}
    for node in osm.findall('node'):
        x, y = transform.transform(float(node.get('lon')), float(node.get('lat')))
        nodes[node.get('id')] = (x-west, north-y)
    result = dict(buildings=[], lifts=[], pistes=[], lakes=[], huts=[])
    # 1 reserves open space, 2 marks groomed snow, 3 marks water.
    grid = Image.new('L', (size//4, size//4))
    draw = ImageDraw.Draw(grid)
    for way in osm.findall('way'):
        tags = {t.get('k'): t.get('v') for t in way.findall('tag')}
        p = [nodes[n.get('ref')] for n in way.findall('nd')]
        if len(p)<2 or not all(0<=x<size and 0<=z<size for x,z in p):
            continue
        coords = [[round(x-start[0],2),round(z-start[1],2)] for x,z in p]
        item = dict(path=coords, name=tags.get('name',tags.get('piste:name','')))
        pixels = [(int(x/4),int(z/4)) for x,z in p]
        lift = tags.get('aerialway')
        if lift in ('gondola','chair_lift','t-bar','platter','magic_carpet'):
            result['lifts'].append(dict(item,kind=lift,seats=int(tags.get('aerialway:occupancy',2))))
            draw.line(pixels,1,4)
        if tags.get('building') and len(p)>3 and p[0]==p[-1]:
            # Fit a rectangle aligned with the longest facade.
            pts = np.array(coords[:-1])
            edges = np.diff(coords,axis=0)
            a,b = edges[np.argmax(np.linalg.norm(edges,axis=1))]
            if not (a or b): continue
            axes = np.array([[a,b],[-b,a]])/np.hypot(a,b)
            local = pts@axes.T
            w,d = np.ptp(local,axis=0)
            x,z = ((local.max(0)+local.min(0))/2)@axes
            if min(w,d)<1: continue
            bx,bz=round(x,3),round(z,3)
            result['buildings'].append([bx,bz,round(w,3),round(d,3),round(np.arctan2(b,a),3)])
            name=tags.get('name')
            if name:
                # Named huts get a label anchor referencing this footprint.
                ele=tags.get('ele')
                try: ele=round(float(ele)) if ele else None
                except ValueError: ele=None
                result['huts'].append([name,len(result['buildings'])-1,ele])
            draw.polygon(pixels,1)
            draw.line(pixels,1,4)
        if tags.get('piste:type')=='downhill':
            width = 8 if tags.get('highway') else 32
            result['pistes'].append(dict(item,width=width,area=tags.get('area')=='yes',
                                          grade=tags.get('piste:difficulty','easy')))
        if tags.get('natural')=='water' and p[0]==p[-1]:
            result['lakes'].append(item)
    for key in ('pistes','lakes'):
        for item in result[key]:
            pixels = [(int((x+start[0])/4),int((z+start[1])/4)) for x,z in item['path']]
            if key=='lakes': draw.polygon(pixels,3)
            elif item['area']: draw.polygon(pixels,2)
            else: draw.line(pixels,2,item['width']//4,joint='curve')
    if extra_names:
        # Curated names for buildings OSM leaves unnamed (bivouac boxes, station
        # annexes, chapels, ruins). Matched to footprints by proximity in the
        # stored frame so map regeneration preserves them.
        named_rows = {index for _, index, _ in result['huts']}
        for x, z, name, ele in extra_names:
            best = None
            for index, (bx, bz, *_) in enumerate(result['buildings']):
                if index in named_rows: continue
                d = ((bx-x)**2+(bz-z)**2)**.5
                if d < 15 and (best is None or d < best[0]): best = (d, index)
            if best is None:
                print(f'warning: no unnamed footprint within 15 m of ({x}, {z}) for {name}')
                continue
            named_rows.add(best[1])
            result['huts'].append([name, best[1], ele])
    print({k:len(v) for k,v in result.items()})
    if models:
        # Prebuilt GLB models keyed by hut name replace the procedural
        # rendering of the referenced building rows (src/render/hut-model.js).
        by_name = {name: str(index) for name, index, _ in result['huts']}
        result['models'] = {by_name[name]: path for name, path in models.items() if name in by_name}
    (out/'resort.json').write_text(json.dumps(result,ensure_ascii=False,separators=(',',':')))
    (out/'zones.bin').write_bytes(grid.tobytes())
