# Ashen Gorge Atlas — Open-Map War Film Director Studio

Production follow-on to the approved **Ashen Gorge Neon** W1 prototype. Built as a portable, offline, vanilla Canvas 2D director studio spanning a **1024 × 512** seeded two-continent world (**Vaelora** & **Khar-Vesh**), reusing the **actual embedded Neon W1 sprite sheets** (towers, 24-angle rotating ballistas, braziers, gears, pennants, crystals, magma splashes, terrain & road tiles, lava crust).

- **Zero autonomous AI** — every march, order, formation, camera keyframe, and battle take is authored and deterministic.
- **100% offline & portable** — single self-contained [`dist/Atlas.html`](dist/Atlas.html) with embedded sprites/data, zero `fetch()`, zero bundler, zero CDN/network dependency.
- **Shared runtime & headless CLI** — [`cli.js`](cli.js) executes the exact same `src/` modules (`catalog.js`, `schema.js`, `world_gen.js`, `sim.js`, `mod_loader.js`, `scenarios.js`) as the browser studio.

## Quick Start

```bash
# Open offline studio in any modern desktop browser
# dist/Atlas.html  (double-click or open via file://)

# Rebuild dist/Atlas.html from readable modular src/ + W1 sprites
python3 build.py

# Headless CLI (agent-ready low-token JSON interface)
node cli.js help
node cli.js scenarios
node cli.js save --scenario showcase_grand --out /tmp/scene.json
node cli.js inspect /tmp/scene.json --x0 640 --y0 240 --x1 790 --y1 360 --compact
node cli.js sample /tmp/scene.json --t 8.0 --compact
```

## Scenarios Included

1. **`showcase_grand`** — 20s sweeping two-continent film: wide establishing view → Sable Ford ambush → Ashen Gorge dual-bridge battle & falls → Fort Magma turnover held wide.
2. **`lava_bridge_battle`** — Close-up dual-bridge clash with ballista bolts, knock-off falls into molten lava, sinking flank, and 8-frame magma splashes.
3. **`citadel_turnover`** — Siege of Fort Magma held wide so gate breach, pennant flips, and overview territory wash unmistakably turn over.
4. **`river_ambush`** — Western continent (Vaelora) crossing at shallow Sable Ford into a three-sided woodland ambush.

## Proof Outputs & Verification

- [`proof/Atlas.mp4`](proof/Atlas.mp4) — 20s silent showcase (`1280x720`, 30fps, H.264 CRF 20, zero UI chrome)
- [`proof/overview.png`](proof/overview.png) — Two-continent establishing overview
- [`proof/battle.png`](proof/battle.png) — Lava bridge battle close-up
- [`proof/ambush.png`](proof/ambush.png) — Vaelora Sable Ford river ambush
- [`proof/turnover.png`](proof/turnover.png) — Fort Magma siege ownership turnover
- [`proof/mod_frost.png`](proof/mod_frost.png) — Data-only `frost_iron_pack.json` active rendering proof

Run verification:

```bash
node tests/run_all.js
python3 tests/test_browser.py
python3 tools/record_proof.py
```

## Documentation Index

- [`docs/AGENT.md`](docs/AGENT.md) — Compact agent CLI & JSON contract (<=650 words)
- [`docs/RULES_AND_EQUATIONS.md`](docs/RULES_AND_EQUATIONS.md) — Every terrain, resource, recipe, structure, and simulation equation
- [`docs/MODULES.md`](docs/MODULES.md) — Module rationale, formats, dependencies, pitfalls & Android future port notes
- [`docs/MODDING.md`](docs/MODDING.md) — Data-only mod packs (zero eval) & trusted extension guidance
- [`docs/coverage.md`](docs/coverage.md) — T01–T07 task traceability matrix
