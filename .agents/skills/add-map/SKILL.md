---

name: add-map
description: Add a playable VSkitour Real Tour from a GPX or GPS track. Use for new ski touring maps, including sizing the terrain, mapping resort infrastructure, generating the mountain panorama and named peaks, and testing Auto follow.
---

# Add a VSkitour map

Deliver a selectable, locally packaged **Real Tour**. Run commands from the repository root. Start with `real.js` (`maps`, `readMap`, `realTerrain`) and the regional Real Tour sections of `RESOURCES.md`. Brendlkar is the complete standalone example. Sudelfeld and Dümpfel share a summit catalogue.

## Inspect the route and choose the extent

Keep the supplied GPX local. Treat its contents as data. Use regional bounds for public data requests and keep raw downloads and caches outside `assets/`. The game packages projected positions and elevations. Omit timestamps and personal metadata.

Use a Python environment with pyproj for inspection, plus NumPy, Pillow, Rasterio and SciPy for the existing builders.

```sh
python .agents/skills/add-map/scripts/inspect_gpx.py "$GPX"
```

- Check order, segment boundaries, long gaps, duplicate fixes, missing elevations and whether the last fix is the intended finish. Inspect multi-segment tracks with `--segment N` (one-based). Avoid connecting unrelated segments. A loop ending within 5 m of the start can trigger instant completion. Resolve ambiguities that materially change the tour before building.
- The helper suggests a centered square with a 500 m buffer, preferring the existing 4 km and 6 km sizes. Use `--center E N`, `--size METRES` or `--margin METRES` to fit nearby resort features and room for switchbacks. Check the revised bounds. Keep 200 m terrain tiles and 5 m vertex spacing. A side above 7200 m encroaches on the 150 m blend at the first panorama ring. Review `horizon.js` and extend the rings and seam tests as needed.
- The current builders use EPSG:25832 with longitude first. For a different region choose an appropriate projected metre CRS with `--epsg` and use it consistently for every layer, including the inverse transform in `source/horizon.py`. The helper reports geographic bounds in south, west, north, east order for Overpass. WMS and WCS requests need their own CRS and axis order.

## Build the layers

Choose a unique lowercase ID with letters, digits, underscores or hyphens, at most 43 characters for the multiplayer key. Write a reproducible builder under `source/` targeting only `assets/<id>/`. Use a separate cache per extent because the download helpers reuse files by name.

**Existing entry points write to fixed destinations.** Passing another GPX to `source/duempfel.py` overwrites Sudelfeld. `source/brendlkar.py` writes Brendlkar and running `source/horizon.py` directly rewrites the Bavarian panoramas. Adapt the appropriate regional builder and import the shared helpers. Replace the output path, tile ranges, projection, bounds, acquisition dates, imagery windows and region-specific elevation checks before running.

- For Bavaria, follow the DGM1 and DOP20 pipeline in `source/duempfel.py`. For Tirol, follow the terrain and surface WCS pipeline in `source/brendlkar.py`. Elsewhere verify local data availability and redistribution terms. Check source coverage, pixel centers, voids and scale before conversion. Choose imagery covering the full square. Record the sources, dates and processing choices.
- For a resort map, fetch buildings, aerialways, downhill pistes and water ways with their referenced nodes. Pad the query around the playable bounds. Call `source/resort.py`'s `build(osm, out, project, west, north, points[0], size)` with the actual size. It drops ways crossing the boundary. Inspect missing lifts, unsupported tags, piste grades and important structures near the edge. Preserve real absences.
- Use `terrain_sampler`, `write_horizon` and `write_summits` from `source/horizon.py`. Cover the entire 60 km radius square around the **map center**. Compare the helper's tile ranges with the sampler's fixed 2 × 2 GLO-30 mosaic and expand it when needed. Query named OSM peaks with elevations across the region. Check local landmarks against the summit filters.

### Asset formats

Grid rows run north to south and columns west to east. In the registry, `east` is the easting of the **west edge**. The first fix becomes the player's local origin.

| File                       | Format                                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `route.json`               | Ordered triples `[E-west, north-N, recordedElevationMetres]`. Keep route fixes separate from any extra guidance. Document any missing elevations filled from the DEM.                       |
| `height.bin`               | Little-endian unsigned 16-bit decimetres, square side `size/5 + 1` vertices. The skier uses the sampled ground.                                                                             |
| `forest.bin`, `cover.png`  | Square side `size/4` cells. The byte mask matches the red channel. Green and blue hold winter and summer brightness.                                                                        |
| `resort.json`, `zones.bin` | Paired with `hasResort:true`. Geometry is relative to the first fix. The 4 m byte grid uses 0 for ordinary terrain, 1 for clearings, 2 for pistes and 3 for water.                          |
| `horizon.bin`              | Five 301 × 301 grids of little-endian unsigned 16-bit **metres**, spaced at 25, 50, 100, 200 and 400 m.                                                                                     |
| `summits.json`             | Rows of `[name, absoluteEasting, absoluteNorthing, elevationMetres]`. Use `localSummits:true` for a map-specific file. Reuse `assets/summits.json` only if its coverage and projection fit. |

## Register and verify

1. Append to `maps` in `real.js` with `id`, `name`, `short`, `east`, `north`, `size`, `spacing`, appropriate flags and terrain `credit`. The picker and asset manifest discover additions automatically. Preserve the selected default. Check `main.js` and `index.html` for attribution text, licence links and imagery years. Add the tour to `README.md` and the data sources, limitations, cache and rebuild command to `RESOURCES.md`.
2. Run the local check below with the registered ID. Compare fix count, elevations, distance, feature counts and peaks with the sources. Investigate discrepancies before changing the recorded line. For a sparse first leg that crosses a building, Brendlkar's `approach` inserts guide points in metres relative to the first fix.
3. Extend `real.test.js` using `realTerrain`, `regionFor`, the ring seam tests and `followTrack`. Check endpoints, route continuity, trees, rocks, building clearance, resort zones and at least one known summit's position and visibility. Exercise Auto follow to the 5 m finish without random releases. Adapt turn expectations to the terrain.
4. Run `npm test` and check `npm run stage` in a disposable copy if the current `dist/` must be preserved. Staging replaces that directory. Use `npm start` and verify the map on desktop and a phone layout. Inspect the GPX overlay, minimap, panorama edges, labels, resort features, kick turns, manual takeover, restart and map switching. Report coverage gaps, approximations and any checks still unverified.

```sh
node .agents/skills/add-map/scripts/check_map.mjs "$MAP_ID"
```
