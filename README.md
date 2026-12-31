# VSkitour

[![CI](https://github.com/clynamen/vskitour/actions/workflows/ci.yml/badge.svg)](https://github.com/clynamen/vskitour/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Run `npm ci` on a fresh checkout, then `npm start` with Python 3 available. Open http://127.0.0.1:5173/ in Chrome with WebGL 2 enabled. The server binds to loopback only.

Drag to orbit and scroll to zoom out to 32 m. P pauses or resumes play, R resets the view and F toggles fullscreen. Press H or use the eye button on desktop to hide or restore the panels. The eye button stays in the bottom left. Hover over the fullscreen button to see the last three seconds’ average frame rate.

## Graphics quality

Choose **Graphics quality** in **Tour settings**. You can change it during a run without losing your position, camera view or tracks. VSkitour remembers the choice in this browser when local storage is available.

| Preset | What to expect                                                                                                                                        |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Low    | Lower resolution, simpler tracks and shorter shadow range for slower devices.                                                                         |
| Medium | Default on phones and other touch-first devices. Adds snow glints and relief along track edges.                                                       |
| High   | Desktop default. Finer snow detail, sharper shadows and smoother edges.                                                                               |
| Ultra  | Two high-resolution shadow ranges, softer tree shadows, deeper track relief, light bouncing off the snow and subtle shafts of sunlight through trees. |

Ultra keeps full detail even when frame rates drop. Below 10 FPS, the simulation can run slower than real time. Ultra is disabled on unsupported devices. If a saved Ultra setting causes trouble at startup, choose **Restart with default graphics** on the loading screen.

For rendering diagnostics, append `?raw` to the URL to skip the HDR camera effects, including Ultra’s screen-space contact shading and light shafts.

## Play on a phone

Run `npm run phone` on your Mac and open the printed address on your phone over the same trusted Wi-Fi. Keep the Mac awake. Anyone who can reach that address can load the game and its bundled route. Stop the server with Ctrl+C.

Select **Free camera** on the toolbar or in **Tour settings** on a phone, or press **C**. The simulation pauses while you explore. Drag to orbit, right-drag or use two fingers to pan, and scroll or pinch to zoom out to 250 m. Use **WASD** to fly, **Q/E** to descend or rise and **Shift** to move faster. **Back to skier**, **Esc** or **C** restores the previous camera and play state.

The phone layout starts in Manual. Hold Forward with your right thumb and turn with your left to climb diagonally. Turn alone to rotate in place. Tap Kick turn to switch sides while keeping your climbing angle. Tap Downhill to switch to steering, tuck and brake controls. Drag on the snow to orbit and pinch to zoom.

Tap the map for restart and tour options. The sliders icon opens terrain selection, simulation speed, overlays and avalanche controls. Opening either panel suspends the simulation until you close it.

## Real Tour

Choose **Real Tour** and select a map. Each tour starts in Manual at the first GPX point.

- **Dümpfel West** follows a 1.48 km route on a 4 × 4 km map (mapped ways plus a straight connector to the OSM Dümpfel summit node; the upper route is unmapped in OSM).
- **Sudelfeld · Grafenherberg** follows a 1.98 km route toward the Walleralm reservoir above Bayrischzell on a 4 × 4 km map.
- **Brendlkar · Ehrwalder Alm** follows a 5.63 km track on a 6 × 6 km map in Tyrol. The route starts near the gondola, skirts the buildings at the Alm and climbs through the cirque to the final fix at about 2,260 m. Between the first two fixes, the guide bends around a shed and the inn.
- **Piramide Vincent · Monte Rosa** follows a 2.6 km ski tour on a 4 × 4 km map in the Monte Rosa massif. The route starts at the Punta Indren cable-car station above Gressoney and climbs along mapped alpine paths to the Piramide Vincent summit at about 4,203 m. The guide bends west around the station buildings, and the map includes the huts and the frozen Indren lakes.

On the resort maps, blue, red and black poles indicate piste difficulty. Amber marks freeride terrain. Dark lines with square endpoints on the minimap mark lifts. Buildings, lifts and icy water are visual scenery with no collisions or lift rides.

**Snow depth** shows the vertical distance from the ground to the snow surface under the skier, including avalanche erosion and deposits. Real Tour and generated mountains have a repeatable, spatially varying snowpack. Elevation, wind exposure and hollows affect the cover on real maps. The practice slope starts with a uniform 1.15 m layer.

The **Piste** badge marks groomed snow. Grooming fills short dips and grades the snow along the mapped run, with up to 3.25 m of cover. In Downhill, press **W** or **Tuck** to start, then release to coast. On long flats and traverses the game applies at least 11° of downhill drive along the run. The local slope reading, climbing and avalanche calculations use the actual snow surface. Off piste, skating still works on slopes up to 10°.

Follow the orange finish indicator to the last point, or switch on **GPX route** to see the recorded line in the scene and on the minimap. Restart returns to the start and hides the line. The minimap shows 50 m contours and straight-line distance to the finish. The finish is within 5 m of the last coordinate.

In **Ascent**, choose **Auto follow** beside Manual or press **M**. On a phone, open **Tour settings** to find it. The skier joins the nearest stretch of the GPX track, follows it toward the finish and stops there. On steep ground the skier climbs in diagonals, performs kick turns and rejoins the track. The **GPX route** display can stay on or off.

Press **P** to pause or resume. To take over, choose **Manual**, press **M**, use a movement control or start a kick turn. A turn already underway will finish. Auto follow also ends on restart, map change, switching to Downhill, getting caught in an avalanche or encountering an impassable obstacle. You can select it again from your new position.

The camera follows your bearing unless you drag to orbit. Press R to restore following. Some sections require diagonal traverses under the game's slope rules. The recorded line is optional and may cross slopes too steep to climb directly. Rocks and tree trunks stop the skier below 3 m/s. With enough momentum the skier can tumble over a low boulder and continue rolling downhill. Tall obstacles cause a rebound, while glancing blows can deflect the skier sideways. Recovery starts after the slide stops. Turn away before moving again.

Real Tour uses real elevations and imagery with simulated snow, tree placement and avalanche probabilities. It is a game, unsuitable for navigation or safety decisions. See [RESOURCES.md](RESOURCES.md) for the elevation comparison, map sources and build instructions.

## Mountain tour

Tour opens on a generated mountain. The north-up map shows five-metre contours, the skier in teal and the summit in orange. The label gives horizontal distance to the summit. An orange diamond in the scene follows the peak when it is in view. Come within two horizontal metres to finish, then press X to descend. Restart returns to the valley on the same mountain. New peak generates a different mountain.

Each of the 9,000 seeds generates a 144 × 128 m playable area with a winding crest. Its centre shifts by less than 0.67 m per metre north. Rounding each row to the nearest metre gives a connected route of straight and diagonal steps inside the gently graded crest. The test suite checks every seed for uphill progress and grades below the game's climbing limit. The route guarantee concerns movement only. The snow simulation can still interrupt a climb.

Demo steers toward the crest and stops at the summit. In Manual, use A and D to set your bearing and W to advance. North is 0° and east is 90°. The slope readout and overlays follow the generated surface. Skiing follows the local fall line. Avalanche debris follows the downhill direction at the release point for the duration of the slide.

## Rock impact inspector

Open **Development → Rock impact** to watch the skier approach a single boulder on a uniform snow slope. Set the approach speed (5–90 km/h), impact angle (−75° to 75°) and slope (0–40°). Drag **Rock size** from 25% to 250% to scale the boulder and its collision surface together. The slider previews contact. Release it to replay or return to the same paused frame. **Original size** restores 100%. An angle of 0° gives a head-on hit. Opposite signs select opposite sides of the rock. Speeds below 10.8 km/h produce a stop under the same rule used in the game.

**Jump to impact** pauses at contact, 0.75 seconds into the run. Use **Step** to advance 1/60 second, drag the timeline to rewind or scrub through recovery, or select slow motion and press **Replay**. Drag to orbit, scroll or pinch to zoom and use **Reset view** to reframe. The camera follows the skier. **Back to game** restores the original run.

## Avalanche inspector

Open **Development → Avalanches** to pause the game and run a separate avalanche without a skier. **Last release** loads the most recent successful manual or automatic release from this page session. It reuses the map, initial snow bed, release parameters, seed and recorded terrain movement. If opened mid-slide, the recording stops at the last available position. Replay starts rocks at their seeded locations and runs at a fixed 30 steps per simulated second, so it can differ from live gameplay.

Choose **Wide slab**, **Slab pocket**, **Loose snow** or **Glide slab** for a test slope. Start with **39°** and seed **63** for a large storm slab, or **Glide slab** to watch a glide crack open before a full-depth release exposes the ground underneath. Use **Replay** to repeat the case, drag the timeline to seek, or use **Step** to advance 1/30 second. Toggle **Powder** and **Slabs** off to isolate the deformed snow surface. **Inspect peak** pauses and centres the camera on the deepest accumulation.

Drag **Detached layer** to set the nominal release depth from 1 cm up to the snow depth at the trigger point. Local variation and available snow can change the actual cut. **Released** shows the volume removed from the initial fracture. The slider replays a running case or seeks to the same paused time. **Auto depth** restores the original seeded depth. Changes to **Last release** only affect the inspector.

**Peak** measures maximum moving plus deposited snow for this release. **Max step** measures the greatest difference in this depth between neighbouring 0.5 m cells. **Auto-pause** stops on a rise across the 0.5 m threshold. This diagnostic excludes the underlying hill, fracture cuts and visual effects. A visible spike with a small reading can point to a rendering issue. Use **Back to game** to resume the original run.

## Development scenes

Open **Development** on the desktop toolbar or in **Tour settings** on a phone. Choose **local_testing** to replace the current run with an adjustable looping slope. Select **Tour** or **Real Tour** to leave it.

Choose **Trees** for three close-range fir variants, **Character** for standing, ascent, downhill and kick turns, or **Rocks** for six snow-covered boulders. **Huts** shows three sizes of the Sudelfeld building model. **Lakes** shows the Walleralm reservoir and a mountain pond with frosted shores, ice fractures, windblown snow and terrain reflections. The previews limit the height of surrounding banks for inspection. Each scene displays the game model against a neutral background. The active run stays frozen until you return.

Drag to orbit, scroll or pinch to zoom, and right-drag or use two fingers to pan. Use **Light** to change the direction of sunlight, **Auto orbit** to inspect the silhouette, and **Reset view** to frame the model again. You can pause the character mid-animation. Choose **Back to game** or press Escape to return.

## Controls

The generated tour starts in Demo. Press a movement key or hold an on-screen direction button to take over. Arrow keys mirror WASD. A keyboard-focused slope slider uses arrows to adjust pitch until you tab away.

| Key            | Ascent                         | Downhill                       |
| -------------- | ------------------------------ | ------------------------------ |
| W or ↑         | Move along the current heading | Skate on flats, tuck on slopes |
| A / D or ← / → | Rotate in place                | Steer left or right            |
| S or ↓         | Step backward                  | Hold to brake to a stop        |
| K              | Kick turn                      | —                              |
| J              | Sprint while climbing          | —                              |
| Space          | Jump                           | Jump                           |

Tap **Jump** or press **Space** for a short hop. Hold for up to half a simulation second for a higher jump. Release early to control the height. You can jump from a standstill or carry your speed across a gap. Steering and braking resume when the skis touch down. Jumping takes over from **Auto follow**.

Hold W with A or D to curve gradually while walking. Release A or D while holding W to keep that bearing. A direct uphill attempt on steep terrain still causes a slip. Use K for a kick turn.

Hold A or D to turn in small steps. The skier shifts weight to the planted ski, opens the inside ski by up to 8°, then brings the other ski parallel. Release to finish the current step at the selected bearing.

The simulation speed slider below the controls scales travel, animations and avalanches from 1× to 50×. Ascent and downhill each start at 1× and remember their last speed separately in this browser. A manual or automatic avalanche release resets playback to 1×. The slider remains adjustable, and switching modes restores the last speed you selected for that mode. Manual rotation, camera controls and the 1.35-second change of stance stay in real time for precision.

**M** switches between Manual and Auto follow on Real Tour ascents, or between Manual and Demo on generated terrain. Hold **J** while climbing for a 4× sprint. **X** switches between ascent and downhill. **O** toggles the slope overlay and **V** triggers an avalanche.

In `local_testing` the camera follows the skier on a looping slope with a fixed backdrop. Distance and vertical change measure manual travel on the simulated slope and reset when switching between ascent and downhill.

Run `npm test` to check JavaScript syntax. Rebuild the included GLB from the project directory with `blender -b --factory-startup -P source/model.py`. See [RESOURCES.md](RESOURCES.md) for asset provenance.

## Slope preview

Toggle the slope overlay with O or the switch. Colors represent surface inclination from the terrain normals, with the last color covering 50° and above. The overlay measures geometry only. It does not predict avalanche likelihood.

Choose a local slope from 0° to 45°. Left and Right preview level traverses perpendicular to the fall line. At 30° the demo automatically switches from uphill to a traverse. Clicking Uphill at or above that angle plays a slip, fall and recovery. The cutoff is a fictional game parameter in `slope.js`, not a real-world travel recommendation. Reset view (R) frames steep slopes from the side.

Run `npm test` for syntax and travel-rule checks.

## Downhill preview

Choose **Downhill** and set a slope, for example 36°. **Auto** shortens the interval between turns as the slope steepens. **Short** turns farther across the slope and brakes more often. **Wide** makes longer, faster arcs. The speed readout is in km/h. The displayed turn time is the target at cruising speed. On slopes up to 10°, tap **W**, **↑** or **Skate** for one push. Hold to alternate legs and carry your heading through dips. Steer with **A** or **D** while skating to climb out. Release to coast or brake with **S**. Above 10°, the forward control switches back to tuck.

In Tour the skier turns relative to the downhill direction sampled from the terrain. The camera follows broad bends until you orbit manually. R restores automatic following. The simulation integrates gravity along the ski direction, friction and speed-dependent drag. Turning across the slope increases braking. The coefficients and animation are tuned for visual comparison. They do not predict real skiing speeds or safe terrain. In Tour the descent ends at the southern map boundary.

## Manual avalanche

Press **V** or click **Trigger avalanche** in either mode. The slide begins at the skier’s current location, and the camera pulls back temporarily. **P** pauses or resumes the animation. Triggering again replaces the previous slide and resumes playback. Changing the slope or switching modes clears the effect.

Choose **Natural mix**, **Loose snow**, **Slab pocket**, **Wide slab** or **Glide slab** in the Release menu. For a clear view of the fracture, try `local_testing` at 38° and 1× speed. Loose snow starts near a point and fans out. Slabs fracture across the slope, separate into plates and break up into tumbling debris. Glide slabs slowly open a wide crack across the crown during a brief creep phase, then detach the full local snowpack as heavy, wet debris, exposing the brown grass, wet soil and rock underneath. Repeated triggers vary in dimensions and outline.

Natural mix weighs slope, wind exposure and the snowpack selected under Avalanche likelihood, including glide slabs in the **Spring** scenario. Automatic triggering uses the existing slab probability and chooses between pockets and wide slabs. The manual trigger bypasses the probability check. Very shallow ground produces no release.

The skier falls when moving snow reaches the skis. Powder alone does not count as a hit. A caught skier moves with the debris. Once the slide settles, partial burial allows recovery and full burial ends the run. Press **Restart run** to play the same terrain with fresh snow. Manual downhill mode then waits for input.

Dense moving snow can dislodge loose rocks. Deeper, faster flow can carry larger stones, while outcrops with a radius of 1.15 m or more stay anchored. Dislodged rocks roll, deflect off larger rocks and trees, and settle as the flow slows. Their positions and collision boundaries persist until the run resets. The powder cloud alone cannot move rocks.

The model samples a downhill corridor at 2 m intervals and approximates gravity, friction, drag and deposition. The displayed runout is horizontal reach along the initial fall line. `local_testing` compresses the reach to fit within 26 m and tours cap it at 80 m. The game omits flow splitting and impacts on vegetation. Its parameters are illustrative and unsuitable for real terrain decisions.

## Snow volume and burial

The running totals show cubic metres released in the initial fracture, picked up along the path, still moving and deposited. A 0.5 m grid tracks changes in snow depth. Each moving parcel subtracts snow from the bed before it moves. Deposits occupy 82% of the original slab volume or 72% for loose snow to simulate compaction. The front slows first while the rear continues to move. Thicker slabs spread across more cells during both motion and settling. When the runout is short, the rear of the slab settles farther uphill. These are game assumptions. Within a slide, released plus picked-up volume equals moving volume plus deposited volume divided by the packing factor. The powder haze is visual only.

The game checks 11 points on the skier, including the head, torso, pack, hands, knees and boots. The coverage percentage counts submerged points. All 11 must lie under newly deposited snow at rest for game over. Equipment tips may stick out. Partial burial is survivable in the game. This mechanic is not a real-world survival assessment.

Cuts and mounds persist across mode changes within the run. Starting fresh terrain, restarting or editing the `local_testing` pitch restores the initial snowpack. The local high-resolution mesh follows the skier, so distant deposits appear as you approach them.

## Ascent balance

The balance bar shows the pitch along your skis against the game’s 30° slip limit. Across the hill it reads zero. Pointing either uphill or downhill increases the reading. On slopes steep enough to slip, the bar prompts **Kick turn** at 22.5° and turns red at 27°. Rotation in place slows as you approach the limit. Release the turn button and press **K** or tap **Kick turn** to reverse before the bar fills.

Rotating through 30° or trying to walk at that pitch triggers a downhill slide and fall. After recovery, turn back toward a level traverse to regain grip. A kick turn skips the unstable part of a pivot, but the mirrored skis still have the same absolute pitch on uniform snow.

## Ascent kick turns

Press **K**, click **Kick turn**, or select the opposite traverse direction to perform a switchback. The skier mirrors the current heading across the local uphill direction. A traverse 15° uphill to the right becomes a traverse 15° uphill to the left. Keep Forward or W held through the turn to continue climbing. Release and press steering again to change direction. A level traverse still turns 180°, as does a turn on flat terrain. A heading directly along the slope stays unchanged. On a generated tour this takes over from Demo. The animation plants the poles, turns the uphill ski, transfers weight and swings the second ski around. The skier takes a small uphill step during the weight transfer. P pauses the turn. Changing pitch or mode cancels it. The avalanche trigger remains available throughout.

## Avalanche likelihood

Press **L** for the skier-triggered slab overlay or **O** for slope. Compare **Settled**, **Drifted**, **Storm** and **Spring** scenarios and change **Wind from** to see how leeward loading shifts across ridges and bowls. Blue indicates lower modeled probability and red higher. The darkest red includes everything at or above 25%. The live percentage assumes 10 m of travel under conditions at the skis.

Select individual overlay layers (**Combined**, **Wind**, **Aspect**, **Shape**, **Forest**, **Elev**, **Runout**) to inspect each terrain driver on its own. Single-factor layers switch between **Risk Δp** (the counterfactual change in probability caused by that factor at each point, fading out flat terrain where slope angle suppresses slabs) and **Terrain** (the underlying topographic or canopy feature). The breakdown at the skis decomposes the live probability into the slope baseline and each factor's additive contribution; click a factor row to inspect its overlay or uncheck its box to run a live what-if comparison.

Auto release starts on and samples the local probability during ascent and descent, even with the overlay hidden. For movement of d metres and local probability p the game samples 1 − (1 − p)^(d/10). Pausing or standing still adds no exposure. V still forces a release on non-flat ground.

**Falls and jump landings** each get one release check at snow contact, even without forward travel. Airborne travel leaves no tracks and adds no exposure. A slip or a crash into a rock or tree counts when the body first hits the snow. Bounces and falls caused by an active avalanche get no extra checks.

The brief impact readout shows the impact speed and the chance for that single event. Landings use speed into the slope. Falls also include part of the momentum lost in a collision. For the game, 1.5 m/s corresponds to the combined local and remote chance for 10 m of travel at that spot. Doubling impact speed doubles the chance up to 100%. Turn **Auto release** off to compare the readouts without triggering slides. These values are fictional gameplay settings.

The angle response rises smoothly from 23° to 37° and falls from 40° to 58°. A logistic function combines preset baseline odds with terrain-derived factors: upwind ridge shelter and leeward aspect relative to the selected wind, north vs. south aspect (flipped toward sunny slopes in **Spring**), ridge/bowl and convex-rollover curvature, elevation band, and dense forest or groomed piste anchoring, plus a small residual snowpack variation. **Runout** highlights flatter ground beneath steep starting zones using an upslope alpha-angle sightline, and automatic release also models **remote triggering** (weak-layer collapse propagating uphill through unanchored snowpack into a connected steep slab above). Open **Tutorial** on the toolbar for four interactive chapters: **1 · Ascent** (30° grip limit, diagonal traverses, backward slips, 4-phase kick turns and strategic switchback practice), **2 · Descent** (turn shapes, tucking, braking, flat skating, avalanche release & burial, and a live descent on the massif), **3 · Terrain & Δp** (all overlays and `Risk Δp` vs. `Terrain`), and **4 · Trigger Lab** (press any point with controllable force to test local and remote releases).

All percentages, thresholds and scenarios are fictional educational game parameters. No measured snowpack, weather or incident data calibrate them. The map excludes natural (spontaneous) releases. Never use these values for real-world decisions.

## Skiers and outfits

Starting or restarting a tour randomly assigns a male or female model and a hair and skin tone combination to you and each NPC. Each member of your party gets a different outfit from ten coordinated sets of jackets, trousers, helmets, packs and equipment. Your appearance stays the same as you climb, kick turn and descend. Multiplayer peers see the same skier, and the dot by each name still identifies the player in the roster.

Open **Development → Character** to compare the models and outfits in motion. Changing the preview leaves your active skier alone.

## Ski tracks

You and each of the other skiers leave two grooves in the snow. The two nearest skiers have tracks leading back to the start. Skiers farther along the route begin with a shorter trail. Everyone keeps making tracks even when out of sight. Downhill turns and braking can leave wider marks.

Tracks last for the current run, including when you switch between ascent and downhill. Avalanches erase grooves wherever snow breaks away, flows over the surface or settles. Unaffected tracks remain visible when you return, and you can lay fresh tracks across the slide. Restarting, changing maps or reloading the page clears them.

## Wind and falling snow

On open slopes, occasional gusts lift loose snow and carry it just above the surface. Change **Wind from** in the avalanche settings to turn the gusts. Near snow-covered firs, clumps can fall from branches and break into powder when they hit the ground.

These effects pause with the run and keep their usual speed during fast-forward. Higher graphics presets show more airborne snow. The particles have no effect on snow depth, tracks or avalanche risk.

## Alpine panorama

All Real Tours include the surrounding Alps. **Peak & hut labels** switches the small summit arrows and the named-hut markers with names and elevations on or off. Turn the camera or climb higher to reveal summits hidden behind nearby ridges. For an aerial view, enter **Free camera** and hold **Shift + E** to rise. The distant landscape extends 60 km from the map center in each cardinal direction. The minimap shows the playable area.

## Analytics dashboard

Run `npm run analytics` and open http://127.0.0.1:5175/ for a local, read-only dashboard of the anonymous gameplay telemetry (the same data described in [DEPLOYMENT.md](DEPLOYMENT.md)). The server binds to loopback only and serves a single self-contained page with no external dependencies.

Cloudflare resource IDs are read from the gitignored `.env` file, or from process environment variables (which take precedence). Copy `.env.example` to `.env` and fill in `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_D1_DATABASE_ID` before using production D1 or edge-traffic queries. The optional analytics token remains in `.env.analytics`.

- **Production** (default) queries the remote D1 database `vtour-telemetry` through the authenticated `cf` CLI, so run `npx cf auth login` once first.
- **Local dev** reads the miniflare D1 SQLite file under `.cloudflare/state/` (populated by `npm run dev`); switch sources with the toggle in the header or start with `ANALYTICS_SOURCE=local npm run analytics`.

The dashboard shows overview totals, daily activity, play time per world, event type counts, FPS by device, countries, recent sessions and the latest events. All SQL is whitelisted in [analytics/server.mjs](analytics/server.mjs); the browser never sends raw queries. With the server running, `node analytics/test-dashboard.mjs` smoke-tests every panel against the live API.

### Cloudflare edge traffic panel

The dashboard also shows production edge traffic (requests and visits per day) from Cloudflare's account-level GraphQL analytics, independent of the D1 source toggle. Honest limitation: Cloudflare exposes unique-IP counts (`uniq { uniques }`) only at zone level, so they are unavailable for `workers.dev` sites; the `visits` metric is referer-based (entry loads whose Referer does not match the host), not unique users.

One-time setup for this panel:

1. Create a read-only, account-scoped token (permission group `Account Analytics Read`, id `b89a480218d04ceb98b4fe57ca29dc1f`):

   ```sh
   npx cf accounts tokens create --name vtour-analytics-dashboard-local --policies '[{"effect":"allow","permission_groups":[{"id":"b89a480218d04ceb98b4fe57ca29dc1f"}],"resources":{"com.cloudflare.api.account.<ACCOUNT_ID>":"*"}}]'
   ```
2. Store the value in `.env.analytics` (gitignored, never committed), and ensure `CLOUDFLARE_ACCOUNT_ID` is set in `.env` as described above:

   ```
   CLOUDFLARE_ANALYTICS_TOKEN=<value>
   ```

Delete the token anytime with `npx cf accounts tokens delete <token-id>`. Without a token the panel shows a setup hint; all other panels keep working.

## License

The code is published under the [MIT License](LICENSE) © 2026 clynamen. Third-party assets and geodata keep their own licenses, documented file by file in [RESOURCES.md](RESOURCES.md) and credited in the in-game **About → Licenses** menu:

- Three.js: MIT (see [THREE-LICENSE.txt](THREE-LICENSE.txt)).
- Feather Icons (inline UI SVG, including wind and rotate-cw): MIT, copyright (c) 2013-2023 Cole Bemis (see [FEATHER-LICENSE.txt](FEATHER-LICENSE.txt)).
- MakeHuman base mesh and Poly Haven rock/snow textures: CC0 1.0; credits and source links are in RESOURCES.md.
- Bavarian DGM1/DOP20: **Geobasisdaten: Bayerische Vermessungsverwaltung – www.geodaten.bayern.de (Daten verändert), Lizenz: CC BY 4.0** ([source](https://www.geodaten.bayern.de/), [license](https://creativecommons.org/licenses/by/4.0/)).
- Land Tirol terrain/surface models: **Datenquelle: Land Tirol - data.tirol.gv.at**, modified, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); [dataset](https://www.data.gv.at/datasets/0454f5f3-1d8c-464e-847d-541901eb021a) and [terms](https://www.tirol.gv.at/data/nutzungsbedingungen/).
- INGV TINITALY 1.1: Tarquini S., I. Isola, M. Favalli, A. Battistini, G. Dotta, (2023). TINITALY, a digital elevation model of Italy with a 10 meters cell size (Version 1.1). Istituto Nazionale di Geofisica e Vulcanologia (INGV). https://doi.org/10.13127/tinitaly/1.1 — [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), modified; Vincent also contains Copernicus void fill.
- Copernicus WorldDEM-30/GLO-30: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. **The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.** The data are provided “as is”; subsequent users must be bound by the same obligations. Full notice and license: RESOURCES.md.
- Copernicus Sentinel-2 imagery: **Contains modified Copernicus Sentinel data 2025**.
- OpenStreetMap-derived components of `resort.json`, `zones.bin`, `summits.json`, `route.json`, and `source/*-route.gpx`: ODbL 1.0 © OpenStreetMap contributors. Route files also contain DEM-derived elevations, and summit selection uses Copernicus sampling; those components retain their own notices. `horizon.bin` is Copernicus GLO-30/WorldDEM-30 elevation data only, not OSM/ODbL data.
- Audio (`assets/audio/*.wav`): generated by AI assistants (Codex), no third-party samples. App icons (`assets/icon-*`): original project artwork (switchback-track “V” mark), no third-party material.
- Development dependencies (not redistributed): Biome (MIT OR Apache-2.0), Vite (MIT), TypeScript (Apache-2.0), Playwright (Apache-2.0), es-module-lexer (MIT), cf (MIT OR Apache-2.0), @cloudflare/vite-plugin (MIT) — details in RESOURCES.md.
