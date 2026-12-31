# Draw Path

Draw Path is a route-planning exercise on fictional terrain. Players draw an ascent and a return, compare exposure under two forecasts and try individual loads on the snow. The terrain stays the same across these experiments so players can isolate the effect of a different line, wind or load. All probabilities and loads are illustrative game parameters.

## Session and controls

[The lazy loader](../../src/ui/lazy-features.js) clears movement input, disables tour camera controls and opens the dialog. While it is open, [the frame loop](../../src/ui/frame-loop.js) renders the editor and skips the tour update. Exit and Escape stop playback, cancel pending work, clear input and restore the previous camera controls. Reopening starts a fresh attempt.

[The editor](../../src/ui/path-editor.js) owns two waypoint lists, undo histories and confirmation flags. Each leg starts with only the base and summit markers. At least one waypoint is required to confirm it. A solid line connects placed points and a dashed preview connects the last point to the destination. Confirmation makes that connection solid. Editing or undoing a leg clears its confirmation. Confirming switches to the other leg if needed. Submission requires both confirmations and locks the route.

| State                  | Feedback                                                                                                                       | Force press |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| Practice, editing      | Players can inspect slope and risk layers while drawing. Scores stay hidden.                                                   | Available   |
| Challenge, editing     | Players see terrain and geometry. Exposure colors, risk layers, scores and the reference stay hidden.                          | Hidden      |
| Submitted, either mode | Scores and overlays are available. The dashed purple reference appears when ready. Each route’s worst crossing can be located. | Available   |

The top bar groups exit, mode and map selection. A single bottom panel reserves two rows for the current task and forecast. The forecast label follows the active leg. In Practice its menu lists both legs for each preset. More opens view controls, layers and help. Scores opens automatically after submission. More and Scores share the same space so only one can expand at a time. The camera uses the measured panel edge when framing the route.

Tap terrain to add a point, drag a numbered point to move it or select it for deletion. Selecting a point replaces Undo with Delete. Tap it again to deselect. Drag open terrain to orbit, right-drag or use two fingers to pan, and use the wheel or pinch to zoom. Force press takes over terrain taps and replaces route actions with load, replay and reset controls. Camera gestures remain available.

Changing map, seed or mode starts a new attempt. Changing the Practice forecast keeps the waypoints and returns to editing. Switching legs selects that leg’s forecast and clears the current snow trial. Map generation for risk layers and the reference search yield between batches and support cancellation so obsolete results cannot replace a newer attempt.

## One surface for drawing and scoring

[The mountain generator](../../src/sim/path-mountain.js) builds a seeded 1 km square independent of the touring mountain. Three Peaks uses offset summits, rounded ridge crests, gullies, forest and a groomed corridor. Forest bench uses a mirrored layout and a higher forest elevation limit. Warp and micro-roughness ease near the base and summit so every seed preserves steep avalanche terrain alongside climbable ski-touring corridors. Generated terrain can be revisited by seed.

World X increases east and Z increases south. The editable square extends 500 m from the origin in each direction. Scenery continues outside it. The 4 m terrain cells split along a constant X + Z diagonal. Keep the mesh, raycasts and route sampling aligned when changing this grid. Base and summit must also land on the 25 m reference grid.

[The view](../../src/ui/path-view.js) projects route strokes and markers onto a transparent canvas above the 3D scene. While building the route, the panel shows the live ascent time estimate in `HH:MM` format (`00:00` before placing the first ascent point) and highlights ascent segments exceeding the climb pitch or cross-slope limit in amber-red alongside a non-blocking steepness warning. It reserves space for the floating controls when fitting the camera. [The sandbox](../../src/render/path-sandbox.js) shares terrain shading, fir geometry and avalanche effects with the inspector. It binds the active leg’s risk texture. The editor reuses 2 m risk maps for matching winds across the forecast pair.

## Round-trip score, ascent limits and travel time

[The scorer](../../src/sim/path-score.js) removes redundant collinear points, splits segments at mesh edges and measures each interval in 3D. A straight line on the map therefore follows every crest and hollow. Adding a waypoint on that line leaves the score unchanged.

1. Sample [likelihood](../../src/sim/likelihood.js) at each interval midpoint under the leg’s forecast and standard skier load. Runout above 0.15 enables the remote check. Local probability `p` and conditional remote probability `q` combine as `p + (1 - p) × q`.
2. Convert the one-metre release chance to hazard with `-log1p(-releaseChance(probability, 1))`. Sum hazard times interval length across both legs, counting repeated crossings. Convert the sum back to probability with `1 - exp(-sum)`.
3. Find the most exposed continuous 10 m of surface distance. Test windows with either edge at an interval boundary, counting fractional intervals. A window can cross the summit and use both forecasts. For a shorter trip use its entire length.
4. Compute `50 × (trip probability + worst-window probability)` with probabilities in [0, 1]. Lower scores win. Compare before rounding.
5. Evaluate steepness feasibility and travel time per interval with `segmentTravel` (shared with live draft warnings via `analyzeLeg`). Ascent limits follow [slope.js](../../src/sim/slope.js) (`30°` uphill climb pitch, `42°` terrain slope); descent allows steeper skiing up to `45°` terrain slope while still capping uphill climb at `30°`. Ascent time combines flat glide pace, vertical climb work, steep-pitch slowdown approaching `30°`, and side-hill slowdown on steeper faces; descent time models faster downhill skiing while charging ascent pace for uphill sections.

For example, two consecutive 10 m stretches each with a 10% release chance give 19% cumulative probability, a 10% worst window and a score of 14.5.

## Reference route

Only submission scores the player’s trip and starts the computer search, in both modes. Switching legs or toggling overlays reuses the saved results.

[The search](../../src/sim/path-search.js) evaluates directed eight-neighbor edges on the 41 × 41 lattice (25 m spacing) along their exact 4 m surface intervals, keeping ascent (`base → summit`) and descent (`summit → base`) separate so the computer cannot exploit steep cliffs (`>42°` ascent / `>45°` descent, where slab probability tapers toward zero) or climb pitches over `30°`.

For ascent, the search first finds the fastest feasible climb (`minAscentTime`) and caps total ascent time at `1.5 × minAscentTime` (or an explicit `maxAscentTime` option). For each hotspot weight (`0`, `30`, `200`), it runs Lagrangian relaxation over the time multiplier to minimize exposure within the time budget, includes the direct line only when feasible and within budget, and smooths interior vertices only where adjacent edges remain feasible and within budget. Descent applies the same directed feasibility filter with a `1.8 ×` time cap. Joint evaluation scores all ascent/descent candidate pairs with the player’s scorer to capture windows spanning the summit. The reference can be beaten because the grid and candidate set limit the search.

## Force press and replay

Each tap clears the previous trial and calls `evaluatePress`, shared with the tutorial. The selected load ranges from 20 to 350 kg. A deliberate press checks upslope triggering even where the route’s runout gate would skip it. One random draw selects local release, upslope propagation or a hold. A press can leave the snow intact.

For an upslope release, the view traces propagation to the source before the avalanche starts. The sandbox starts a seeded slab along the source’s fall line. Avalanche transport and deposition affect only the sandbox snow ledger. Replay resets the bed and reuses the outcome, source, forecast and seed. Reset snow clears the trial. Neither operation changes the route, undo history or score.

## Verification

Run `node --test test/path.test.js` for terrain variation, distance and window integration, remote exposure, reference search and load isolation. Run `npm test` and `npm run stage` for repository contracts and offline staging.

- On desktop and touch, edit both legs, undo independently and check that removing the last point clears the line and disables confirmation. Check that orbit and zoom leave the waypoints alone.
- In Practice, change forecasts while a comparison is pending. Check that the geometry survives and the comparison uses the latest forecast.
- In Challenge, check that exposure feedback and force press become available only after submission.
- Replay a release and reset snow. Verify that the score stays fixed. Close during a search and reopen offline to check input restoration and lazy loading.
