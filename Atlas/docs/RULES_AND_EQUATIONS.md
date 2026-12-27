# Ashen Gorge Atlas — Items, Rules & Equations

This document records every terrain rule, material item, crafting recipe, structure specification, combat/morale equation, bridge-safety rule, and capture rule shared between the browser runtime and `cli.js`.

## 1. Terrain Table (16 Biomes)

| ID | Key | Passable | Speed Mult | Cover Bonus | Lethal Hazard |
|----|-----|----------|------------|-------------|---------------|
| 0 | `deep_water` | No | 0.00 | 0.00 | No |
| 1 | `shallow_water` | Yes | 0.45 | -0.05 | No (water splash FX) |
| 2 | `sand` | Yes | 0.85 | -0.05 | No |
| 3 | `grass` | Yes | 1.00 | 0.00 | No |
| 4 | `woodland` | Yes | 0.68 | +0.16 | No |
| 5 | `marsh` | Yes | 0.50 | -0.06 | No |
| 6 | `ash` | Yes | 0.92 | 0.00 | No |
| 7 | `basalt` | Yes | 0.88 | +0.10 | No |
| 8 | `rust` | Yes | 0.90 | +0.02 | No |
| 9 | `jade` | Yes | 0.92 | +0.05 | No |
| 10 | `scorch` | Yes | 0.78 | -0.04 | No |
| 11 | `rock` | Yes | 0.62 | +0.20 | No |
| 12 | `mountain` | No | 0.00 | +0.40 | No |
| 13 | `snow` | Yes | 0.55 | +0.10 | No |
| 14 | `lava` | No* | 0.35 | -0.25 | **Yes** (sinking + magma splash unless `bridgeSafe`) |
| 15 | `ruins_floor` | Yes | 1.05 | +0.12 | No |

\* Units only enter exposed `lava` if `routeMode === "force_direct"` or knocked off a bridge by projectile/scripted impulse.

## 2. Raw Resources & Crafted Items

| Resource | Terrain Affinity | Harvest Yield |
|----------|------------------|---------------|
| `wood` | Woodland / Grass | +3 `wood` |
| `stone` | Rock / Basalt | +3 `stone` |
| `earth` | Marsh / Ash | +3 `earth` |
| `ore` | Rust / Rock | +2 `ore` |
| `crystal` | Jade shelves | +2 `crystal` |
| `coal` | Basalt | +2 `coal` |
| `gold` | Ruins | +1 `gold` |

Recipes:
- `plank`: `2 wood -> 2 plank`
- `brick`: `2 earth + 1 coal -> 2 brick`
- `dressed_stone`: `2 stone -> 2 dressed_stone`
- `iron_ingot`: `2 ore + 1 coal -> 1 iron_ingot`
- `mortar`: `1 stone + 1 earth -> 2 mortar`
- `reinforced_beam`: `2 plank + 1 iron_ingot -> 1 reinforced_beam`
- `arcane_core`: `2 crystal + 1 iron_ingot -> 1 arcane_core`

## 3. Modular Construction Kit

| Type | Size | Passable | Speed | Bridge-Safe | HP | Turret (Rng/Dmg/RoF) | Capture Radius |
|------|------|----------|-------|-------------|----|----------------------|----------------|
| `road` | 1x1 | Yes | 1.35x | No | 180 | — | 0 |
| `road_slate` | 1x1 | Yes | 1.45x | No | 260 | — | 0 |
| `bridge_stone` | 4x2* | Yes | 1.18x | **Yes** | 600 | — | 0 |
| `bridge_wood` | 4x2* | Yes | 1.08x | **Yes** | 320 | — | 0 |
| `wall` | 2x1* | Blocks enemy | — | No | 420 | — | 0 |
| `wall_corner` | 2x2 | Blocks enemy | — | No | 560 | — | 0 |
| `gate` | 2x2* | Allies/breached | 0.90x | No | 520 | — | 6 |
| `tower_ballista` | 2x2 | Blocks | — | No | 480 | 26 / 28 / 0.95 | 8 |
| `tower_brazier` | 2x2 | Blocks | — | No | 340 | — | 7 |
| `tower_bastion` | 2x2 | Blocks | — | No | 650 | — | 8 |
| `tower_outpost` | 3x3 | Blocks | — | No | 760 | 30 / 34 / 1.10 | 10 |
| `tower_spire` | 2x2 | Blocks | — | No | 400 | 18 / 14 / 0.65 | 9 |
| `tower_ruin` | 2x2 | Blocks | — | No | 280 | — | 5 |
| `house` | 2x2 | Blocks | — | No | 260 | — | 4 |
| `keep` | 6x6* | Blocks enemy | — | No | 1600 | 34 / 42 / 1.25 | 18 |
| `flag` | 1x1 | Yes | 1.00x | No | 140 | — | 12 |

\* Structures may specify custom `w, h` span rectangles in JSON/CLI.

## 4. Simulation Equations (`SIM_DT = 1/30 s`)

- **Effective Movement Speed**:
  `v = baseSpeed * structSpeedOrTerrainSpeed * (wavering ? 0.72 : 1.0)`
- **Melee Combat (contact distance `< 1.5` cells)**:
  `effAtk = atk * (1 + cmdAtkBonus) * (0.55 + 0.45 * morale) * (0.7 + 0.3 * hp / maxHp)`
  `effDef = def * (1 + terrainCover + structCover)`
  `dmg = max(2.0, effAtk - effDef * 0.45) * dt * 2.2`
- **Morale**:
  Ally death nearby: `-0.025`; Commander death: `-0.18`; Recovery inside living commander aura: gradual positive drift; `morale < 0.25` triggers `wavering` (`0.72x` speed & attack).
- **Siege Breach (distance `< 1.8` cells to intact enemy structure)**:
  `structDmg = effAtk * dt * 1.4`
  When `hp <= 0`, `breached = true`, obstacle becomes passable rubble, emitting `breach` event.
- **Tower Projectile Knockback & Lava Falls**:
  Bolts travel at ~`52 cells/s`, apply splash damage + spark burst + knockback impulse. If displaced onto exposed `lava`, the unit enters `falling` ballistic arc (`~0.55s`), then triggers 8-frame `anim_splash.png` magma splash and fatal sink.
- **Territory Capture**:
  If invading faction `F` outnumbers defenders inside `captureRadius` for `settings.captureTime` seconds (default `2.0s`), ownership flips `owner = F`, updates pennants, emits `capture` pulse, and paints `ownerChanges[]` visible on the two-continent overview without zoom.
- **Deterministic Scrubbing**:
  Mulberry32 PRNG seeded from `scene.seed`, with immutable 1-second checkpoint snapshots keyed by scene hash so seeking forward/backward produces bit-exact replay.
