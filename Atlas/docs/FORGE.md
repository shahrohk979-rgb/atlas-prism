# Ashen Atlas — Forge Release Documentation

Offline, zero-network, deterministic 30 Hz war-film & emergent-rules studio. Preserves all approved Neon W1 sprite sheets, terrestrial aesthetic, editor, replay, CLI, and all 4 original scenes while adding composable materials, component networks, wall variants, boat/wading transit, group movement boundaries, death traces, and a parameterized orbital fleet + enterable cutaway generator.

## Quick Start (Browser & CLI)

Open `dist/Atlas.html` directly via `file://` in any modern desktop browser (zero network, zero bundler).

```bash
# Rebuild single self-contained offline dist/Atlas.html
python3 build.py

# List built-in presets (river_works & orbital_showcase first!)
node cli.js scenarios

# Generate an orbital fleet parade + enterable cutaway scene JSON
node cli.js generate-orbital --out /tmp/orb.json --seed 20261299 --scale standard --ships 3 --rooms 8 --vacuum 1 --gravity 1 --linked 1

# Apply Forge batch operations atomically (materials, walls, pulses, boundaries)
node cli.js save --scenario showcase_grand --out /tmp/base.json
node cli.js apply /tmp/base.json --ops examples/forge_ops_sample.json --out /tmp/next.json

# Deterministic low-token state sample (includes materials, network, rooms, casualties)
node cli.js sample /tmp/orb.json --t 8.0 --compact

# Run verification suites
node tests/run_all.js
node tests/forge_tests.js
python3 tests/test_browser.py
```

## UI Walkthrough

- **Preset Dropdown (top bar):** Starts with `★ River Works (Materials & Links)` and `★ Orbital Showcase (Fleet & Cutaway)`, followed by all 4 original scenes (`showcase_grand`, `lava_bridge_battle`, `citadel_turnover`, `river_ambush`).
- **Edit tab:** Paint 16 terrains, resources, faction owners, OR switch to **Material** tool to paint `wood`/`stone`/`glass`/`metal`/`soil`/`water`/`lava` with custom wetness, heat, and flow sliders. Hover any cell to inspect terrain, material HP/wet/heat/perm, and orbital room air/gravity/light status. Toggle **Material Overlay** and **Power Links**.
- **Build tab:** Place all original modular pieces plus 4 wall variants (`wall_wood`, `wall_stone`, `wall_glass`, `wall_metal`), River Works kit (`water_wheel`, `junction_node`, `powered_gate`, `signal_light`, `boat_dock`), and Orbital interior kit (`deck_floor`, `hull_bulkhead`, `view_window`, `airlock`, `reactor_core`, `grav_emitter`, `air_scrubber`, `console_desk`, `med_bay`, `cargo_crate`, `thruster_pod`).
- **Army tab:** Configure `transitMode` (`walk` vs `boat`), movement `boundary` (`none`, `leash` radius, `rect` box), formations, waypoints, and commander aura.
- **Cam tab:** Quick jump buttons: **Wide**, **River**, **Fleet**, **Room**, **Vaelora**, **Gorge**, **Fort**, **Close**, **Hold Key**.
- **Forge tab:**
  - **Orbital Fleet & Cutaway Generator** (`seed`, `scale`, `ships`, `rooms`, `vacuum`, `gravity`, `powerLinked`, `breachRoom`).
  - **Component Links** list: cut/restore/delete wire conduits live and watch downstream gates, lights, gravity, and life support respond.
  - **Fictional Impact Pulse**: trigger synthetic radial energy pulse shielded by walls at current camera center.
  - **Safe Material Rules (JSON)**: edit bounded declarative rules (validated, zero `eval`).
  - Data-only mod packs + atomic JSON batch transaction console.

## Rule Schema & Equations (Synthetic Fictional Game Mechanics)

### Wall Variants & Shielding
| Type | HP | Cover Bonus | Hardness | Shield Factor | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| `wall_wood` | 160 | +0.22 | 0.30 | 0.35 | Flammable when dry (`wet < 0.25`) |
| `wall_stone` | 520 | +0.42 | 0.85 | 0.85 | Strong pulse barrier & cover |
| `wall_glass` | 90 | +0.10 | 0.20 | 0.15 | Shatters into debris shards on pulse |
| `wall_metal` | 820 | +0.50 | 0.95 | 0.95 | Heavy bulkhead pulse barrier |

### Composable Material Layer & Emergent Rules (`src/materials.js`)
- Sparse `Map` keyed by `y * W + x` cloned per checkpoint so 30 Hz seek-back stays deterministic.
- **Wetting:** Water raises neighbor `wet` proportional to `perm`; wet wood drastically slows ignition/heat damage.
- **Drying & Scorching:** Heat diffuses to neighbors, reducing `wet`; dry wood (`wet < 0.25`, `heat >= 0.55`) loses HP and scorches overlapping wood structures.
- **Flow Erosion:** Flowing water erodes adjacent `soil`; at `hp <= 0` the cell becomes walkable/wadeable `shallow_water` via non-mutating `terrainOverrides`.
- **Quench Transition:** `water` + `lava` solidifies into walkable basalt crust (`terrainOverrides`) and emits rising pixel `steam` plumes.
- **Fictional Impact Pulse:** Radial energy falloff `max(0, 1 - d/r)` multiplied along cell-line raycast by `(1 - shieldFactor)` for each intervening intact wall/bulkhead. Damages unshielded units (`cause='pulse'`), shatters glass into debris, scorches dry wood.
- **Safe Declarative Rule JSON:** Max 32 objects, strict key allowlist, zero `eval`/`Function`/`__proto__`:
  ```json
  { "id": "rule_id", "when": { "mat": "lava", "adjMat": "water", "minHeat": 0.4 }, "then": { "setMat": "stone", "emitSteam": true, "emitEvent": true }, "chance": 1.0 }
  ```

### Component Network & Orbital Rules
- BFS power propagation through intact, active `links` from `water_wheel` (near flowing water) and `reactor_core`.
- **River Works:** `powered_gate` opens when powered (blocks soldiers when unpowered/link cut); `signal_light` glows when powered.
- **Orbital Cutaway:** Unpowered `air_scrubber` or breached hull/viewport with `vacuum: true` depressurizes rooms (crew suffer vacuum hazard damage, `cause='vacuum'`). Unpowered `grav_emitter` or `gravity: false` drops room gravity (`0.55x` drift motion + vertical float bob).

## Honest Limitations

- Orbital cutaway supports one enterable flagship deck grid at a time; companion fleet ships render as distinct multi-layer pixel silhouettes with animated engines/beacons rather than independently enterable multi-ship interiors.
- Component networks propagate boolean power reachability (powered/unpowered) rather than analog voltage/current load balancing.
- Soil erosion and quench crust transitions use sparse `terrainOverrides` inside simulation checkpoints (preserving original terrain arrays for clean seek-back), not full fluid-volume Navier-Stokes physics.
- Material rule JSON supports declarative neighbor/threshold actions only — no arbitrary scripts, loops, or expressions.
- Boat transit is automated on `deep_water` for groups with `transitMode: 'boat'`; dynamic boarding/disembarking animations are simplified to hull overlay + V-wake FX.
- No music/audio or MP4 export is included in this Forge build (silent offline Canvas + WebM button remains available).
