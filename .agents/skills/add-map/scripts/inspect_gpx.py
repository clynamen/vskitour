"""Inspect a local GPX and suggest an aligned VSkitour extent. No downloads or writes."""
import argparse
import json
import math
import xml.etree.ElementTree as ET

from pyproj import CRS, Transformer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gpx")
    parser.add_argument("--segment", type=int, help="1-based track segment number")
    parser.add_argument("--epsg", type=int, default=25832, help="projected CRS in metres")
    parser.add_argument("--margin", type=int, default=500, help="desired buffer in metres")
    parser.add_argument("--center", nargs=2, type=int, metavar=("E", "N"), help="projected map center")
    parser.add_argument("--size", type=int, help="explicit square side in metres")
    args = parser.parse_args()
    if args.margin < 0:
        parser.error("Use a non-negative margin.")
    crs = CRS.from_epsg(args.epsg)
    if not crs.is_projected or any(axis.unit_conversion_factor != 1 for axis in crs.axis_info[:2]):
        parser.error("Choose a projected CRS with metre units.")
    project = Transformer.from_crs(4326, crs, always_xy=True)
    inverse = Transformer.from_crs(crs, 4326, always_xy=True)

    segments = ET.parse(args.gpx).findall(".//{*}trkseg")
    if not segments:
        parser.error("No GPX track segments found. Check whether this is a route or waypoint file.")
    if args.segment is None and len(segments) > 1:
        counts = [len(s.findall("{*}trkpt")) for s in segments]
        parser.error(f"Found {len(segments)} segments with fix counts {counts}. Inspect each with --segment N.")
    segment = 1 if args.segment is None else args.segment
    if not 1 <= segment <= len(segments):
        parser.error(f"Select a segment between 1 and {len(segments)}.")
    points, elevations = [], []
    for i, pt in enumerate(segments[segment-1].findall("{*}trkpt"), 1):
        try:
            lon, lat = float(pt.attrib["lon"]), float(pt.attrib["lat"])
            if not (-180 <= lon <= 180 and -90 <= lat <= 90):
                raise ValueError()
            e, n = project.transform(lon, lat)
            if not (math.isfinite(e) and math.isfinite(n)):
                raise ValueError()
            points.append((e, n))
            ele = pt.findtext("{*}ele")
            if ele and ele.strip():
                h = float(ele)
                if not math.isfinite(h):
                    raise ValueError()
                elevations.append(h)
        except (ValueError, KeyError):
            parser.error(f"Invalid coordinate or elevation at fix {i}.")
    if len(set(points)) < 2:
        parser.error("Need at least two distinct fixes.")
    gaps = [math.dist(a, b) for a, b in zip(points, points[1:])]
    cx, cy = args.center or [100 * round((min(axis) + max(axis)) / 200) for axis in zip(*points)]
    radius = max(max(abs(x-cx), abs(y-cy)) for x, y in points)
    minimum = 200 * math.ceil((radius + max(.001, args.margin)) / 100)
    size = args.size if args.size is not None else (4000 if minimum <= 4000 else max(6000, minimum))
    if size % 200 or size < minimum:
        parser.error(f"Choose a multiple of 200 m at least {minimum} m wide for this margin.")

    def bounds(r):
        w, s, e, n = inverse.transform_bounds(cx-r, cy-r, cx+r, cy+r, densify_pts=41)
        return [s, w, n, e]

    panorama = bounds(60000)
    south, west, north, east = [math.floor(v) for v in panorama]
    print(json.dumps({
        "segment": segment, "fixes": len(points), "missing_elevations": len(points)-len(elevations),
        "length_m": round(sum(gaps), 2), "longest_gap_m": round(max(gaps), 2),
        "epsg": args.epsg, "minimum_size_m": minimum,
        "map": {"east": cx-size//2, "north": cy+size//2, "size": size, "spacing": 5},
        "edge_clearance_m": round(size/2-radius, 2),
        "full_150m_horizon_blend_fits": size/2 + 150 <= 3750,
        "playable_swne": bounds(size/2), "panorama_swne": panorama,
        "glo30_tile_origins_inclusive": {"lat": [south, north], "lon": [west, east]},
    }, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
