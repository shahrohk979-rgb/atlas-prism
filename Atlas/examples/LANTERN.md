# Lantern Reach — The Hanging Harbour

A hand-authored, data-only fortress city showcase for the Atlas engine (scene schema
`ashen-atlas-scene/v1`, seed `7`, world `1024×512` cells). The scenario registry now includes this scene;
the city lives entirely in `examples/lantern.json` and is rebuilt deterministically by
`examples/lantern.cjs` from the stock Atlas modules.

| File | Purpose |
| --- | --- |
| `examples/lantern.json` | Importable scene — 2,262 structures, 55,471 explicit `cellEdits`, 5 group detachments, 21 lantern-network links, 3 camera keys |
| `examples/lantern.cjs` | Deterministic generator/validator (CommonJS; uses `../src/catalog.js`, `schema.js`, `world_gen.js`, `sim.js`) |
| `examples/lantern-shots.json` | Three named viewpoint centres `[x, y, zoom]` for 1280×720, 1 cell = 8 px |
| `examples/LANTERN.md` | This design and verification note |

## Concept

Lantern Reach clings to a **meandering south-east harbour coast** of Vaelora. The sea runs down
the east edge in a ragged shoreline, and a long salt-water **inlet (Lantern Bay)** curls west
inland toward the citadel. A hand-cut **canal** leaves the bay head and feeds the citadel moat.
The whole city region (`x 236–486`, `y 154–374`) is authored cell-by-cell (terrain, exact height
field, resource and ownership) on top of the seed-7 world:

- Sea east of a rolling coastline (two headlands, one cove), deep water fading to shallow
  turquoise bands and a sand rim; a shallow southern sea behind beach.
- Lantern Bay — a chain of ten overlapping water lobes, deep in the middle, shallow at the
  banks, with built stone quays on both sides.
- Flat terraces for every building footprint: meadows at elevation **28–30**, curtain-wall
  berms at **28**, the citadel island stepping **58 → 76 → 94 → 112**, and Broken Watch hill
  at **38 → 54 → 70**. Elevation steps of 14–18 cells trigger the renderer's cliff faces.
- Subtle deterministic meadow variation, woodland groves (with a few timber nodes) and rocky
  knolls outside the walls, plus stone resources on the watch hill.

The only pre-existing world logic is `WorldGen.applyCellEdits`, `Schema.validateScene`,
`Sim.evaluateAt/sampleSummary` and the stock catalog. No simulation rules were changed.

## City plan

### Outer curtain wall & North Gatehouse
A 22-vertex, irregular curtain wall (2 cells thick, ~176×176 cells) with **22 corner towers**
(`tower_bastion`, `tower_brazier`, `tower_ballista`), 6 mid-wall towers to break up long runs, and
a **gap at the harbour mouth** where the bay enters the city. The wall uses one long `wall`
structure per straight run so the renderer draws seamless crenellations.

- The **North Gatehouse** (y=178) has a 4×2 `gate` flanked by two ballista towers and twin
  banners; the trade road passes exactly through it.
- Two 2×2 harbour-head towers guard the water gate.
- All wall/tower/gate footprints sit on a flattened 28-elevation grass/stone berm.

### Trade road
The road enters from the north-west map edge (`x 238, y 166`), curves past a roadside hamlet
and reaches the North Gatehouse. Inside the walls it becomes a wide slate `road_slate` spine
that bends south through Gateward, passes the market, and meets the citadel forecourt. Secondary
crooked lanes (`road`, 2 cells wide) loop west through Westrow, east through the Cloister and
Guild wards, and split into a north quay road and a south quay road that follow the waterfront.
Roads are emitted cell-by-cell from authored centrelines, never over water, never under
buildings and never under bridges.

### Districts — one landmark per block

| Block | Character | Landmark |
| --- | --- | --- |
| Gateward | packed roofs stepping down from the north gate; slate spine | **Wayfinder's Lantern Spire** — `tower_spire` at (276,186) |
| Westrow | narrow crooked tenements between the wall and west alley | **Wayfarer's Pyre** — `tower_brazier` at (276,268) |
| Cloister Ward | quiet roof cluster in the north-east angle | **Ruined Chapter Bell Tower** — `tower_ruin` at (328,173) |
| Market Ward | the open cobbled plaza (elevation 30 `ruins_floor`) | **Market Watch Turret** — `tower_outpost` 3×3 at (309,311) |
| Guild Ward | larger houses around a bent guild lane | **Guild Spire** — `tower_spire` at (368,312) |
| Harbor Ward | north-shore houses 2 cells clear of the watchtower | **Harbor Watch Turret** — `tower_outpost` 3×3 at (413,222) |
| South Quay Ward | waterfront roofs and fish lanes on the south shore | **Bay Wheel** — powered `water_wheel` at (392,258) + 3 `boat_dock` piers |

Houses are placed in offset bands by a deterministic hash, with widths 2–5, depths 2–4,
occasional one-cell jogs, and roof colours distributed by `owner` (terracotta, sage-slate,
crimson, ochre, cobalt). 340 houses in total, including a small roadside hamlet outside the
gate. Every house is at least one cell from any other structure, never on water, on a flat
footprint, and inside the walls (except the hamlet).

### The High Citadel (asymmetric inner manor)
The citadel sits on an island inside a hand-shaped **oval moat** (rx 30, ry 25 cells) at
(338, 221). The moat is deep water with shallow banks and a sand rim; the canal enters from
the north-east through the bay head.

- **Asymmetric inner ward wall**: a 10-vertex stepped footprint (`WARDV`) with ten 2×2 corner
  towers, a long east wall broken by the Ward East Turret, and a short south spur. Its south
  face carries the 4×2 **Citadel Gate** at (342,232).
- **Terraced plazas**: lower ward terrace at **elevation 58**, upper plaza at **76** (with a
  sunken NW corner and a low SE step so it reads as terraced rather than a plain rectangle),
  and the keep plinth at **94**. The keep (`7×6` `keep`, facing south, at 333,210) crowns the
  plinth, with the **Ward Crystal Spire** (`tower_spire`) at the plaza edge, an upper-plaza
  brazier, and three banners.
- **Citadel Moat Bridge**: a 4×18 `bridge_stone` spanning the moat from the gate at y=235 to
  the market road at y=252. The bridge crosses water, not land, and no other structure overlaps
  it.
- **Lantern Span**: a 16×2 `bridge_stone` carrying the north quay road across the canal mouth
  at y=236–237, between the bay head and the bridgefoot.

### Lantern network (stock Forge system)
The Bay Wheel sits on the south bank with adjacent water, so `materials.propagatePower`
energises the network. 22 nodes (1 water wheel, 8 junction relays, 13 `signal_light` lanterns)
are wired by 21 `links` running along the quays, the Lantern Span, the market road and the
gateward street. **22/22 nodes are powered** at t=0 and remain so throughout the 24 s scene.
Lanterns are placed on roads/pavement and checked not to sit in water or on buildings; link
L-routes were checked against every solid structure (zero intersections).

### The distant Broken Watch
South-west of the walls, **Broken Watch hill** rises in three rocky terraces (38 / 54 / 70) to a
2×2 `tower_ruin` at (247, 262), with a half-collapsed neutral `wall` stub (140/280 hp) and a
few stone resource nodes on its flanks. It is clearly visible from the hero viewpoint beyond the
west curtain wall and reads as a horizon landmark.

### Garrison and patrols
Five emerald-owned groups (68 units total) march only on open road/plaza cells using
`routeMode: 'route_around'`, with named commanders, insignia and unit stats:

| Group | Count | Mission |
| --- | --- | --- |
| Lantern Reach Relief Column | 20 | enters from the north-west trade road and halts before the North Gate |
| North Gate Watch | 14 | patrols the slate spine from the gate to the market |
| Market & Bridge Watch | 12 | crosses the market plaza to the citadel bridge foot |
| North Quay Lantern Watch | 12 | follows the north quay to the harbour mouth |
| South Quay Watch | 10 | follows the south quay past the Bay Wheel |

In simulation (t = 0 → 24 s): **0 breaches, 0 captures, 0 blockages, 0 deaths**, all
commanders alive, all groups unblocked and on `march`. No group path enters a building footprint.

## Viewpoints — `examples/lantern-shots.json`

All shots are 1280×720 with 1 cell = 8 px; zoom is screen px per world px, so the visible
window is `160/zoom × 90/zoom` cells. Centres are `[x, y, zoom]` in world cells.

| # | Name | `[x, y, zoom]` | Visible window (cells) | What it frames |
| --- | --- | --- | --- | --- |
| 1 | Lantern Reach — Arrival from the North Gate | `[350, 250, 0.45]` | x 172.2–527.8, y 150.0–350.0 | Entire walled city, North Gatehouse, both headlands, the citadel moat and Broken Watch on its hill (detail LOD, zoom ≥ 0.30) |
| 2 | The High Citadel & Moat | `[338, 223, 1.15]` | x 268.4–407.6, y 183.9–262.1 | Inner ward, tiered plazas, keep on its plinth, moat, both bridges, the market plaza and bay head |
| 3 | Lantern Quay & the Bay Wheel | `[400, 252, 1.05]` | x 323.8–476.2, y 209.1–294.9 | Lantern Bay, quays, piers, Bay Wheel, Lantern Span, harbour-mouth towers and glowing lantern chain |

The same three views are keyed in the scene as `cameraKeys` at t = 0, 8 and 16 s
(`cam_arrival`, `cam_citadel`, `cam_harbor`). The generator's shot file is written from the
same constants.

## Design constraints honoured

- **Data only.** No edits to `src/`, no new assets, no downloads; generator requires only stock
  Atlas modules.
- **Valid & importable.** `Schema.validateScene(scene, [])` → `ok: true`, 0 errors, 0 warnings.
  The real UI import path was exercised: `Editor.createEditor().loadScene(parsed)` → `ok: true`
  and `sceneId = lantern_reach`.
- **Deterministic.** Two consecutive runs produce byte-identical JSON (SHA-256 below).
- **Exact height field.** Every non-water structure footprint has a single uniform elevation;
  water bodies (deep/shallow) are only crossed by `bridge_stone` spans, pier `boat_dock`s and
  the water-adjacent `water_wheel`.
- **No clipping.** Footprints of all solid structures (walls, towers, gates, houses, keep,
  bridges, docks, wheel) are pairwise disjoint and padded from each other; roads avoid all
  buildings and water; no structure is placed over a road cell.
- **No houses in water.** 0 non-water structures touch a water cell (checked after applying
  `cellEdits` to `WorldGen.generateWorld(7)`).
- **Simulation untouched.** Stock `Sim` runs the scene for 24 s with a fully powered 22-node
  network and no unintended combat or collapse.

## Verification log

```
$ node examples/lantern.cjs
Wrote .../examples/lantern.json (2262 structures, 55471 cellEdits, 340 houses)
Wrote .../examples/lantern-shots.json

$ node cli.js validate examples/lantern.json --compact
{ "ok": true, "id": "lantern_reach", "errors": [], "warnings": [] }

$ node cli.js sample examples/lantern.json --t 8.5 --compact
groups: 5 | network: poweredCount 22 / totalNodes 22, activeLinks 21
breached: [] | captured: [] | blockages: [] | camera: The High Citadel & Moat

# custom Node audit against WorldGen + applyCellEdits
badWater 0 | multiElev 0 | overlaps 0
t=0..24: 22/22 powered, 0 breached, 0 captured, 0 blockages, 0 dead; all 5 groups marching

# Editor import path
loadScene -> {"ok":true,"errors":[],"warnings":[]}

# determinism (two runs)
examples/lantern.json        0e715b27d3186eceb890791445a378eef5b9828ebcbea5fd71c844dcd309bc76
examples/lantern-shots.json  15fb7de1c987a35f6c126f87a11f7b03e0f5bbb41394ed822de559d0212c32b0
(hashes are reproducible; regenerate with `node examples/lantern.cjs`)
```

### Structure inventory

| Type | Count | Type | Count |
| --- | --- | --- | --- |
| `house` | 340 | `road` | 1323 |
| `road_slate` | 465 | `wall` | 42 |
| `tower_bastion` | 16 | `tower_brazier` | 15 |
| `tower_ballista` | 13 | `signal_light` | 13 |
| `flag` | 11 | `junction_node` | 8 |
| `tower_spire` | 3 | `boat_dock` | 3 |
| `gate` | 2 | `bridge_stone` | 2 |
| `tower_ruin` | 2 | `tower_outpost` | 2 |
| `keep` | 1 | `water_wheel` | 1 |
| **Total** | **2262** | | |
