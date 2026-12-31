"""Build mixed-source Real Tour routes from OSM ways and packaged DEM elevations.

OSM horizontal geometry is ODbL 1.0; DEM-derived elevations retain the
source-specific notices in RESOURCES.md.

Run from the project root: python source/osm-route.py MAP [CACHE]

Each route line derives from mapped OSM ways (alpine paths, tracks and
pistes), routed with Dijkstra over the way geometry. Start and finish are OSM
nodes (station, summit or way nodes) so no third-party trace coordinates are
retained; resort.json is re-framed to the new first fix and the runtime
approach guide points are shifted with it. The first routed node is chosen
near the previous second fix so the guide points still land correctly. Optional
slope_penalty/slope_free settings add a quadratic DEM-grade cost sampled at
5 m intervals; the default zero preserves horizontal-distance routing. Fix
elevations are sampled from the packaged height.bin mesh the game walks on.
Writes source/<map>-route.gpx and assets/<map>/route.json; the route.json
step mirrors the map builders (source/vincent.py, source/duempfel.py,
source/brendlkar.py) so a full rebuild reproduces it.

MAP is one of: vincent, sudelfeld, brendlkar, duempfel (comma-separated for
several, or 'all'). Dümpfel uses a hybrid: mapped ways for the lower section
plus a straight connector to the previous finish, whose upper route is unmapped
in OSM.
"""
import json, math, sys, heapq, urllib.parse, urllib.request
from pathlib import Path
import numpy as np
from pyproj import Transformer

# Same projection and cache helper as source/horizon.py, kept local so this
# script needs only numpy and pyproj (no rasterio/scipy).
project = Transformer.from_crs(4326, 25832, always_xy=True)
inv = Transformer.from_crs(25832, 4326, always_xy=True)

def get(cache, name, url):
    file = cache / name
    if not file.exists():
        req = urllib.request.Request(url, headers={'User-Agent': 'VSkitour/1.0 (https://github.com/clynamen/VTour)'})
        with urllib.request.urlopen(req) as f:
            file.write_bytes(f.read())
    return file

# start: fix 0 — an OSM node (station, summit or way node), never a
#         third-party trace coordinate; resort.json is re-framed to it.
# approach: previous fix 1 area; selects the first routed node so the runtime
#           approach guide points (real.js) still land correctly.
# goal: routing target; the finish becomes the nearest mapped node.
# spacing: fix spacing in metres (matches the previous route density).
MAPS = {
    'vincent': dict(
        west=409200, north=5085400, size=4000, spacing=16.67,
        bbox=(45.885, 7.845, 45.912, 7.875), pistes=False,
        start=(45.8908606, 7.8570506),  # nearest OSM way node to the previous start outside the station footprints
        approach=(45.89105000, 7.85713000),
        goal=(45.908111, 7.8613073),  # Piramide Vincent summit node
        # Stronger grading keeps Vincent's direct route below the climb limit.
        slope_penalty=30, slope_free=0.3,
        guide=[],  # start is already north of the station buildings; no guide needed
    ),
    'sudelfeld': dict(
        west=726400, north=5285900, size=4000, spacing=2.42,
        bbox=(47.658, 12.033, 47.679, 12.062), pistes=True,
        start=(47.6732098, 12.0548142),  # nearest OSM way node to the previous start
        approach=(47.67311101964012, 12.054703807254064),
        goal=(47.66385898711408, 12.039841563077792),
        guide=[],
    ),
    'brendlkar': dict(
        west=645000, north=5251900, size=6000, spacing=50.24,
        bbox=(47.350, 10.942, 47.391, 10.983), pistes=True,
        start=(47.3848396, 10.9673676),  # nearest OSM way node to the previous start
        approach=(47.38480766412008, 10.968598182226803),
        goal=(47.35550025299426, 10.948824433905374),
        # Quadratic DEM-grade penalty above 0.30 keeps the climb playable.
        slope_penalty=10, slope_free=0.3,
        guide=[[22.64, -3.88], [53.64, 10.62], [73.64, 10.62]],
    ),
    # Dümpfel's upper route is unmapped in OSM, so the line follows mapped ways
    # for the lower section and continues on a straight connector to the OSM
    # Dümpfel peak node. connector=True selects the mapped node nearest the goal
    # within max_path metres of routed distance, then appends the goal itself.
    'duempfel': dict(
        west=727770, north=5288190, size=4000, spacing=35.48,
        bbox=(47.672, 12.040, 47.702, 12.082), pistes=True,
        start=(47.6851258, 12.057204),  # nearest OSM way node to the previous start
        approach=(47.68544003397591, 12.057194021867282),
        goal=(47.6915654, 12.0689869),  # OSM node 'Dümpfel' (peak, ele 1354)
        guide=[], connector=True, max_path=600,
    ),
}

def hav(a, b):
    R = 6371000.0
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))

def build(name, cache):
    cfg = MAPS[name]
    west, north, size = cfg['west'], cfg['north'], cfg['size']
    b = cfg['bbox']
    query = f'[out:json][timeout:80];(way["highway"]({b[0]},{b[1]},{b[2]},{b[3]});'
    if cfg['pistes']:
        query += f'way["piste:type"]({b[0]},{b[1]},{b[2]},{b[3]});'
    query += ');out tags geom;'
    url = 'https://overpass-api.de/api/interpreter?' + urllib.parse.urlencode({'data': query})
    if cache:
        raw = get(cache, f'{name}-route.osm', url).read_text()
    else:
        req = urllib.request.Request(url, headers={'User-Agent': 'VSkitour/1.0 (https://github.com/clynamen/VTour)'})
        with urllib.request.urlopen(req) as f:
            raw = f.read().decode()
    osm = json.loads(raw)

    # Project and sample the packaged DEM before routing so configured maps can
    # price edges by terrain grade as well as horizontal length.
    def project_pt(p):
        e, n = project.transform(p[1], p[0])
        return e - west, north - n

    # Elevations from the packaged mesh (decimetres, rows north to south).
    dem = np.fromfile(f'assets/{name}/height.bin', dtype='<u2').reshape(size // 5 + 1, size // 5 + 1)
    def ele(x, z):
        u, v = min(max(x / 5, 0), size / 5 - 1e-9), min(max(z / 5, 0), size / 5 - 1e-9)
        i, j = int(u), int(v)
        a, b2 = u - i, v - j
        return float(dem[j, i] * (1 - a) * (1 - b2) + dem[j, i + 1] * a * (1 - b2)
                     + dem[j + 1, i] * (1 - a) * b2 + dem[j + 1, i + 1] * a * b2) / 10

    def edge_cost(a, b, d):
        penalty = cfg.get('slope_penalty', 0)
        if not penalty:
            return d
        ax, az = project_pt(a)
        bx, bz = project_pt(b)
        count = max(1, math.ceil(d / 5))
        previous = ele(ax, az)
        grade = 0
        for i in range(1, count + 1):
            t = i / count
            current = ele(ax + (bx - ax) * t, az + (bz - az) * t)
            grade = max(grade, abs(current - previous) / (d / count))
            previous = current
        free = cfg.get('slope_free', 0.3)
        return d * (1 + penalty * max(0, grade - free) ** 2)

    # Graph over the way geometry; shared OSM nodes merge by exact coordinate.
    adj = {}
    for w in (e for e in osm['elements'] if e['type'] == 'way' and e.get('geometry')):
        g = [(round(p['lat'], 7), round(p['lon'], 7)) for p in w['geometry']]
        for a, b2 in zip(g, g[1:]):
            if a == b2:
                continue
            d = hav(a, b2)
            cost = edge_cost(a, b2, d)
            adj.setdefault(a, []).append((b2, d, cost))
            adj.setdefault(b2, []).append((a, d, cost))

    def nearest(pt):
        return min(adj, key=lambda n: hav(n, pt))

    src = nearest(cfg['approach'])
    if cfg.get('connector'):
        # Full Dijkstra, then the mapped node nearest the goal within max_path.
        dist, prev, pq = {src: 0.0}, {}, [(0.0, src)]
        while pq:
            du, u = heapq.heappop(pq)
            if du > dist.get(u, 1e18):
                continue
            for v, w, _ in adj.get(u, []):
                if du + w < dist.get(v, 1e18):
                    dist[v], prev[v] = du + w, u
                    heapq.heappush(pq, (dist[v], v))
        pool = [n for n in dist if dist[n] <= cfg['max_path']]
        assert pool, f'{name}: no mapped node within {cfg["max_path"]} m of the start'
        dst = min(pool, key=lambda n: hav(n, cfg['goal']))
    else:
        dst = nearest(cfg['goal'])
        dist, prev, pq = {src: 0.0}, {}, [(0.0, src)]
        while pq:
            du, u = heapq.heappop(pq)
            if u == dst:
                break
            if du > dist.get(u, 1e18):
                continue
            for v, _, cost in adj.get(u, []):
                if du + cost < dist.get(v, 1e18):
                    dist[v], prev[v] = du + cost, u
                    heapq.heappush(pq, (dist[v], v))
        assert dst in dist, f'{name}: no OSM way path from the start area to the finish'
    chain = []
    u = dst
    while u != src:
        chain.append(u)
        u = prev[u]
    chain.append(src)
    chain.reverse()

    poly = [cfg['start']] + chain + ([cfg['goal']] if cfg.get('connector') else [])
    proj = [project_pt(p) for p in poly]
    xs, zs = [p[0] for p in proj], [p[1] for p in proj]
    assert min(xs) >= 0 and max(xs) < size and min(zs) >= 0 and max(zs) < size, f'{name}: route exits the map square'

    # Resample the routed chain (chain[0] stays fix 1, the goal node stays last).
    cp = proj[1:]
    cum = [0.0]
    for i in range(1, len(cp)):
        cum.append(cum[-1] + math.hypot(cp[i][0] - cp[i - 1][0], cp[i][1] - cp[i - 1][1]))
    total = cum[-1]
    targets, s = [], 0.0
    while s < total - 1.0:
        targets.append(s)
        s += cfg['spacing']
    if len(targets) > 1 and total - targets[-1] < cfg['spacing'] * 0.5:
        targets.pop()
    targets.append(total)
    fixes = [proj[0]]
    for t in targets:
        i = next((k for k in range(1, len(cum)) if cum[k] >= t), len(cum) - 1)
        f = (t - cum[i - 1]) / (cum[i] - cum[i - 1] or 1)
        fixes.append((cp[i - 1][0] + f * (cp[i][0] - cp[i - 1][0]), cp[i - 1][1] + f * (cp[i][1] - cp[i - 1][1])))

    # Fix elevations use the same packaged mesh samples as the routing costs.
    points = [[round(x, 3), round(z, 3), round(ele(x, z), 1)] for x, z in fixes]

    # No fix or guide point may fall inside a building footprint (same rule as
    # test/real.test.js); resort.json is framed relative to fix 0.
    resort_path = Path(f'assets/{name}/resort.json')
    if resort_path.exists():
        resort = json.loads(resort_path.read_text())
        x0, z0 = points[0][0], points[0][1]
        checks = [(x - x0, z - z0) for x, z, _ in points] + [tuple(g) for g in cfg['guide']]
        for rx, rz in checks:
            for u, v, w, d, a in resort['buildings']:
                c, s = math.cos(a), math.sin(a)
                assert abs((rx - u) * c + (rz - v) * s) >= w / 2 or abs((rz - v) * c - (rx - u) * s) >= d / 2, \
                    f'{name}: point inside building footprint at ({rx:.1f},{rz:.1f})'

    # GPX (input for the map builders) and route.json (mirrors their transform).
    gpx = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
           '<gpx version="1.1" creator="VSkitour"',
           '     xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
           '     xmlns="http://www.topografix.com/GPX/1/1">',
           '  <trk>', f'    <name>{name} route</name>', '    <trkseg>']
    for i, (x, z, e) in enumerate(points):
        if i == 0:
            lat, lon = cfg['start']  # keep fix 0 byte-identical (resort frame origin)
        elif cfg.get('connector') and i == len(points) - 1:
            lat, lon = cfg['goal']  # keep the finish byte-identical
        else:
            lon, lat = inv.transform(west + x, north - z)
        gpx.append(f'      <trkpt lat="{lat:.8f}" lon="{lon:.8f}">\n        <ele>{e:.1f}</ele>\n      </trkpt>')
    gpx += ['    </trkseg>', '  </trk>', '</gpx>']
    Path(f'source/{name}-route.gpx').write_text('\n'.join(gpx) + '\n')
    Path(f'assets/{name}/route.json').write_text(json.dumps(points, separators=(',', ':')))
    extra = f', connector {hav(dst, cfg["goal"]):.0f} m' if cfg.get('connector') else ''
    print(f'{name}: {len(points)} fixes, {total:.0f} m over {len(chain)} OSM nodes{extra}; '
          f'start {points[0][2]} m, finish {points[-1][2]} m; '
          f'extent x {min(xs):.0f}..{max(xs):.0f}, z {min(zs):.0f}..{max(zs):.0f}')

if __name__ == '__main__':
    arg = sys.argv[1] if len(sys.argv) > 1 else 'all'
    names = list(MAPS) if arg == 'all' else arg.split(',')
    cache = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if cache:
        cache.mkdir(exist_ok=True, parents=True)
    for name in names:
        build(name, cache)
