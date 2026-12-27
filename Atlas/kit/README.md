# Atlas Plan Kit

Tiny, zero-dependency procedural construction planner for **Ashen Gorge Atlas**.
It turns a small safe JSON architectural plan into a normal CLI `{ "ops": [...] }`
batch; Atlas's own `schema.js` remains the validator and cost enforcer. No network,
shell, eval, dynamic code, or prototype mutation. The only import is the canonical
`src/catalog.js`.

## Usage

```bash
node kit/plan.cjs kit/city.json > ops.json
node kit/plan.cjs kit/city.json --bill
node cli.js apply examples/base.json --ops ops.json --out district.json
node cli.js validate district.json
node kit/tests/run.cjs
```

Options: `--bill`, `--max-ops N` (default 5000), `--max-area N` (default 4096),
`--max-depth N` (default 12), `--help`.

- Success writes JSON to stdout and exits 0. Errors write
  `{"ok":false,"errors":[{"path","code","message"}]}` to stderr, write nothing to
  stdout, and exit non-zero (1 plan error, 2 usage). Failures never emit partial ops.
- `examples/base.json` is a new empty, valid Atlas scene (`sandbox:false`) funded
  with enough stock for `kit/city.json`, so the real game deducts catalog costs.
  The planner itself never emits `set_inventory`, `set_settings`, or sandbox bypasses.
- `--bill` prints `{ "ok": true, "bill": { "structures", "byType", "materials",
  "totalMaterials" } }`. Costs come straight from `STRUCTURES[type].cost` in the
  catalog, once per `place_structure` (the same charge `cli.js apply` makes).

## Plan JSON

```json
{
  "version": 1,
  "name": "optional",
  "frame": { "x": 480, "y": 220, "w": 70, "h": 45 },
  "owner": "emerald",
  "modules": {
    "gatehouse": [
      { "place": "gate", "x": 0, "y": 0, "id": "gate", "facing": 0 },
      { "place": "tower_ballista", "x": -2, "y": 0, "id": "tower_w" }
    ]
  },
  "layout": [
    { "rect": { "x": 0, "y": 0, "w": 70, "h": 45 }, "terrain": "grass" },
    { "path": { "points": [[34, 4], [34, 18]], "type": "road", "width": 2 }, "id": "main" },
    { "use": "gatehouse", "at": [34, 2], "as": "north_gate" },
    { "camera": { "id": "cam", "t": 0, "cmd": "close", "x": "center", "y": "center", "zoom": 1.9 } }
  ]
}
```

All node coordinates are **frame-local cells**. The frame is the hard buildable
boundary (`frame.x + frame.w <= 1024`, `frame.y + frame.h <= 512`); emitted ops use
absolute world cells (`frame.x + localX`, `frame.y + localY`). `owner` is a catalog
faction key and defaults to the top-level `owner` (`emerald` if omitted).

### Primitives

- **Rect terrain** — `{ "rect": {"x","y","w","h"}, "terrain", "owner"?, "resource"?, "elev"? }`
  emits one `paint_rect`. `terrain` and `resource` use catalog keys.
- **Path polyline** — `{ "path": {"points": [[x,y],...], "type"?, "width"?}, "owner"?, "id"? }`
  emits one 1×1 `place_structure` per unique cell. `type` must be a catalog path
  structure (`road` default, `road_slate`). `width` is 1..4; widths > 1 require
  axis-aligned segments (diagonals use width 1 and Bresenham). Identical path cells
  of the same type are merged and billed once; crossing another path type or any
  structure is an overlap error.
- **Place structure** — `{ "place": "<catalog type>", "x", "y", "id"?, "owner"?, "w"?, "h"?, "facing"?, "label"?, "hp"? }`
  emits `place_structure`. `w`/`h` override the catalog footprint (1..128), e.g.
  `bridge_stone` with `w:4,h:4` to span a four-row canal or `wall` with `w:28,h:1`.
- **Camera** — `{ "camera": { "id", "t"?, "cmd"?, "x", "y", "zoom"?, "easing"?, "label"? } }`
  emits `set_camera_key`. `x`/`y` are frame-local cell coordinates, or both
  `"center"` for the frame center. These are top-level-scene camera coordinates,
  so `"center"` on `kit/city.json` yields `(515, 242.5)`.
- **Module call** — `{ "use": "name", "at"?: [dx,dy], "as"?: "prefix", "mirror"?, "axis"?, "repeat"?, "grid"? }`.
  A module (`modules` or alias `stamps`) is a reusable non-empty array of nodes:
  **a custom stamp with no code**. Modules may call other modules; cycles fail.

### Modifiers: nested repeats, grids, offsets, mirroring

Modifiers work on a `use` node or on any wrapper group:

```json
{ "repeat": { "count": 3, "offset": [0, 7] }, "of": [ { "use": "house", "at": [5, 4] } ] }
{ "grid": { "cols": 5, "rows": 2, "offset": [3, 3] }, "of": [ { "use": "house" } ] }
{ "at": [10, 10], "mirror": "x", "axis": 34.5, "of": [ { "place": "flag", "x": 29, "y": 8 } ] }
```

- `at: [dx,dy]` offsets the group in its parent's local space.
- `repeat: {count, offset}` repeats the group `count` times stepping `offset` each time.
- `grid: {cols, rows, offset}` lays the group on a grid with spacing `offset` (`[dx,dy]`).
- `mirror: "x" | "y" | "xy"` reflects cells about `axis` (default `-0.5`, the line
  between cells -1 and 0). For a 2×2 structure at `x`, mirroring about `a` puts its
  anchor at `2a - x - 1`. Order: `at`, then `mirror`, then `grid`/`repeat` offsets.
- `repeat * grid` may not exceed 256 placements per wrapper. Groups nest, with the
  depth limit enforced during expansion.

### IDs

Every structure gets an explicit unique ID. A `place` or `path` `id` is a local
name; the planner prefixes it with its expansion scope (`<scope>_<id>`, or with a
cell index for paths) and adds `_2`, `_3`, ... only on collision. Path cell IDs are
deterministic for a given plan and layout order. Camera IDs are used verbatim and
must be unique.

## Bounds and Safety

- Rejects keys `__proto__`, `prototype`, `constructor`, and any `__*` key anywhere
  in the raw JSON tree, before expansion.
- Strict allow-lists for top-level, node, modifier, frame, camera, and primitive
  fields; unknown keys fail (`UNKNOWN_KEY`), so typos cannot silently do nothing.
- File limit 128 KiB, JSON nesting 40, 30,000 JSON values max, 512 keys/object,
  cycle-checked module graph plus runtime call-stack recursion check.
- Expansion limits: `--max-ops` (hard 20,000), frame `--max-area` (hard 16,384),
  `--max-depth` (hard 24), step budget, 32,768 painted cells, 20,000 path cells,
  at most 16 cameras.
- Every rect, path cell, and structure footprint must remain inside the frame.
  Structure cells are collision-checked; overlapping placements fail with `OVERLAP`
  and identify both IDs. Coordinates must be integers.

## Example: `kit/city.json`

70×45 walled canal trade district at world columns 480..549, rows 220..264:

- grass, two `ruins_floor` plazas (north market and south gate square), 4-wide
  canal with shallow edges and deep middle;
- 654 cobble/slate road cells: a north-south main street through both gatehouses,
  two 2-wide quays, four side lanes, four side streets and outside approaches;
- 106 timber houses in aligned grids, 3 stone bridges (4×4, including the central
  span), 8 curtain wall runs, 6 bastion towers, 2 gatehouses (4 ballista towers,
  2 gates), 6 flags (the two plaza flags use the mirrored group);
- camera key `cam_district` centered on the district at `(515, 242.5)`, zoom 1.9.
- 795 ops, 789 structures, 3,150 painted cells. Expected bill:
  `stone:398, plank:324, brick:106, dressed_stone:321, iron_ingot:10, mortar:26,
  reinforced_beam:6` (1,191 material units).
- Tests BFS the generated scene and prove both outside approaches, every road,
  gate, bridge and flag cell, and the plazas are connected on foot.

## Tests and negative examples

`node kit/tests/run.cjs` runs 14 checks: custom-stamp grids, mirror cell math,
nested repeat/grid offsets, path emission/merging, camera centering, prototype/code
key rejection, recursion/depth limits, area/ops/grid limits, collisions, the real
`cli.js apply` + `validate` transaction with catalog inventory deduction, a repeat
apply failure that leaves no output, CLI structured error channels, and all files
in `kit/examples/negative/`:

| file | expected code |
| --- | --- |
| `prototype-key.json` | `FORBIDDEN_KEY` |
| `recursion.json` | `MODULE_RECURSION` |
| `grid-limit.json` | `LIMIT_EXCEEDED` |
| `out-of-frame.json` | `OUT_OF_FRAME` |
| `overlap.json` | `OVERLAP` |
| `code-key.json` | `UNKNOWN_KEY` |

New modules from this kit: `kit/plan.cjs`, this README, `kit/city.json`,
`kit/examples/negative/*.json`, `kit/tests/run.cjs`, plus the new empty funded base
scene `examples/base.json` required by the CLI proof command.
