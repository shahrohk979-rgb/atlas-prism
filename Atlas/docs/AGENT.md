# Ashen Gorge Atlas — Agent CLI Contract

Headless Node CLI and offline browser runtime share identical `src/` modules, UTF-8 scene JSON (`ashen-atlas-scene/v1`), and deterministic 30 Hz simulation. Zero network, zero installs, zero autonomous AI.

World: `1024 x 512` cells (`CELL_PX = 8`). Continents: **Vaelora** (west, emerald) and **Khar-Vesh** (east, crimson, Ashen Gorge lava fork & Fort Magma).

## Commands

```bash
node cli.js help
node cli.js catalog
node cli.js scenarios
node cli.js save --scenario showcase_grand --out scene.json
node cli.js validate scene.json
node cli.js inspect scene.json --x0 640 --y0 240 --x1 790 --y1 360 --compact
node cli.js apply scene.json --ops examples/batch_ops_sample.json --out scene_next.json
node cli.js sample scene.json --t 8.5 --compact
node cli.js mod-check packs/frost_iron_pack.json
```

Add `--mod packs/frost_iron_pack.json` to `validate`, `apply`, `save`, or `sample` when targeting mod items, factions, or recipes.

## Error & Atomicity Contract

- Invalid IDs, out-of-bounds coordinates, bad orders, missing materials, unknown ops, or malformed JSON return structured `{ ok: false, errors: [{ path, code, message }] }` and exit non-zero.
- `apply` validates the base scene, every operation, and the post-edit scene **before** writing via temp-file + atomic rename. Any error leaves input and output untouched.
- Never rewrite user scenes in place unless `--out` matches explicitly.

## Scene Schema (`ashen-atlas-scene/v1`)

Required: `schema`, `id`, `seed` (int >= 0), `duration` (0..600s), `structures[]`, `groups[]`.
Optional: `name`, `description`, `worldSize` (`[1024,512]`), `settings` (`sandbox`, `lavaSinking`, `lavaSinkDuration`, `captureTime`), `inventory`, `cellEdits` (`[[x,y,terrain,elev,resource,owner],...]`), `cameraKeys[]`, `customPrefabs[]`.

## Batch Operations (`--ops ops.json`)

Pass JSON array or `{ "ops": [...] }`:
- `set_cell`: `{ "op": "set_cell", "x": 650, "y": 265, "terrain": "grass", "resource": "wood", "owner": "emerald" }`
- `paint_rect`: `{ "op": "paint_rect", "x0": 648, "y0": 265, "x1": 653, "y1": 266, "terrain": "ruins_floor", "owner": "emerald" }`
- `place_structure`: `{ "op": "place_structure", "id": "t1", "type": "tower_ballista", "x": 652, "y": 258, "owner": "emerald", "facing": 0 }`
- `remove_structure`: `{ "op": "remove_structure", "id": "t1" }`
- `update_structure`: `{ "op": "update_structure", "id": "t1", "patch": { "owner": "emerald", "hp": 300 } }`
- `stamp_blueprint`: `{ "op": "stamp_blueprint", "blueprint": "watch_post", "x": 300, "y": 260, "owner": "emerald" }`
- `upsert_group`: `{ "op": "upsert_group", "group": { "id": "g1", "name": "Guard", "owner": "emerald", "count": 40, "formation": "column", "order": "march", "routeMode": "route_around", "speed": 7, "waypoints": [[640,268],[690,268]] } }`
- `remove_group`: `{ "op": "remove_group", "id": "g1" }`
- `set_camera_key`: `{ "op": "set_camera_key", "key": { "id": "c1", "t": 2.0, "cmd": "close", "x": 690, "y": 268, "zoom": 1.6, "easing": "smooth" } }`
- `remove_camera_key`: `{ "op": "remove_camera_key", "id": "c1" }`
- `set_inventory`: `{ "op": "set_inventory", "item": "plank", "qty": 20 }`
- `craft`: `{ "op": "craft", "recipe": "plank", "count": 2 }`
- `harvest`: `{ "op": "harvest", "x": 288, "y": 178 }`
- `set_settings`: `{ "op": "set_settings", "settings": { "sandbox": false } }`

## Key IDs (Full list via `node cli.js catalog`)

- **Terrains**: `deep_water`, `shallow_water`, `sand`, `grass`, `woodland`, `marsh`, `ash`, `basalt`, `rust`, `jade`, `scorch`, `rock`, `mountain`, `snow`, `lava`, `ruins_floor`.
- **Factions**: `neutral`(0), `emerald`(1), `crimson`(2), `amber`(3), `cobalt`(4).
- **Structures**: `road`, `road_slate`, `bridge_stone`, `bridge_wood`, `wall`, `wall_corner`, `gate`, `tower_ballista`, `tower_brazier`, `tower_bastion`, `tower_outpost`, `tower_spire`, `tower_ruin`, `house`, `keep`, `flag`.
- **Orders**: `march`, `halt`, `retreat`, `hold`, `cross_bridge`.
- **Formations**: `column`, `block`, `line`, `wedge`, `phalanx`, `scatter`.
- **Route Modes**: `report_block`, `route_around`, `force_direct`.
- **Camera**: `wide`, `close`, `pan`, `follow`, `hold` (`smooth`, `linear`, `easeIn`, `easeOut`, `easeInOut`, `hold`).

Same batch JSON format works directly in the browser UI under **Mod → JSON Batch Command Entry**.
