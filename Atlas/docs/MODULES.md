# Module Index & Architecture Guide

Every runtime module uses a classic dual-environment wrapper (`module.exports` in Node, `window.Atlas.*` in browsers). No ES module `import` syntax is used so `dist/Atlas.html` works directly over `file://` in desktop browsers without CORS errors or bundlers.

| Module | Role | Dependencies | Environment |
|--------|------|--------------|-------------|
| `src/catalog.js` | Canonical IDs: 16 terrains, 8 resources, 5 factions, 14 items, 7 recipes, 16 modular structures, 5 blueprints, formations/orders/camera constants, named continents. | None | Node & Browser |
| `src/schema.js` | UTF-8 JSON scene validator (`ashen-atlas-scene/v1`), normalizer, inventory affordability checks, atomic batch transaction engine (`applyBatchOps`). | `catalog.js` | Node & Browser |
| `src/world_gen.js` | Deterministic seeded `1024x512` two-continent generator (Vaelora & Khar-Vesh, Sundered Sea, Spine of Glass, Sable River/Delta, Ashfang Peaks, Y-forking Ashen Gorge lava, resources), sparse `cellEdits` applicator, compact region inspector. | `catalog.js` | Node & Browser |
| `src/mod_loader.js` | Strict data-only mod pack validator & merger (`ashen-atlas-mod/v1`). Rejects `eval`, `Function`, `<script>`, unknown keys, and prototype pollution. | `catalog.js` | Node & Browser |
| `src/scenarios.js` | Four authored multi-continent scenarios (`showcase_grand`, `lava_bridge_battle`, `citadel_turnover`, `river_ambush`). | `catalog.js`, `schema.js` | Node & Browser |
| `src/sim.js` | Pure deterministic 30 Hz simulation kernel: Mulberry32 PRNG, spatial structure grid, A* detour pathfinder, formation layout, terrain/bridge/lava rules, spatial-hash melee combat, morale, siege breach, ballista projectiles & knock-off lava arcs, territory capture, camera track evaluator, 1s checkpoint cache for bit-exact scrubbing. | `catalog.js` | Node & Browser |
| `src/editor.js` | Stateful editor model: undo/redo ring (`MAX_UNDO=40`), brush strokes coalesced into sparse `cellEdits`, blueprint & custom prefab saving, `localStorage` save/reload, UTF-8 JSON export. | `catalog.js`, `schema.js`, `world_gen.js` | Browser (Node-safe) |
| `src/renderer.js` | Vanilla Canvas 2D pixel-art renderer: lazy LRU chunk cache (`64x64` cells @ `8px/cell`), `1024x512` overview LOD canvas, animated water/foam & living magma using `lava_crust.png`, W1 sprite sheet rendering (`towers_sheet`, `ballista_sheet`, `anim_braziers`, `anim_crystals`, `anim_gears`, `anim_pennants`, `anim_splash`, `tiles_roads`), dynamic faction tinting, square rimmed forces, commanders, bolts, spark bursts, splashes, ambient ash/embers, minimap. | `catalog.js` (DOM Canvas) | Browser |
| `src/ui.js` | Nontechnical director UI wiring: top transport bar, 6-tab inspector (`Edit`/`Build`/`Craft`/`Army`/`Cam`/`Mod`), minimap jump, touch pinch/pan, keyboard shortcuts, WebM `MediaRecorder` export, JSON batch ops panel, `window.AtlasStudio` deterministic capture API. | All runtime modules | Browser |
| `src/ui.css` | Dark-iron/slate/amber studio theme matching approved Neon aesthetic; responsive narrow-screen layout and clean film-recording mode. | None | Browser |
| `cli.js` / `src/cli.js` | Thin headless Node CLI running the identical runtime modules with atomic temp+rename writes. | `catalog`, `schema`, `world_gen`, `mod_loader`, `scenarios`, `sim` | Node |
| `build.py` | Reproducible offline bundler embedding all 10 Neon W1 PNG sheets + `packs/frost_iron_pack.json` + all `src/` modules into `dist/Atlas.html`. | Python 3 stdlib | Build |
| `tools/record_proof.py` | Deterministic 1280x720 30fps frame-step capture via Playwright + ffmpeg H.264 encoder. | Python + Playwright + ffmpeg | Capture |

## Key Pitfalls & Engineering Notes

- **`file://` compatibility**: Never use `fetch()` or `<script type="module">` for local assets/scripts; all W1 sprites are embedded as lossless base64 data URIs (`~61.8 KB` raw PNG total!).
- **Memory on 1024×512 maps**: Pre-rendering `8192x4096` RGBA would cost `~134 MB`. Lazy LRU `64x64` chunks (`512x512px` each) plus a `1024x512` overview canvas keep RAM low and edits instant.
- **Exact scrubbing determinism**: Any random draw inside `sim.js` MUST flow through the seeded Mulberry32 PRNG stored in checkpoint snapshots — never `Math.random()` or `Date.now()`.
- **Non-blocking camera control**: Manual pan/zoom automatically disables `autoCamera` so authored tracks never fight the director.
- **Bridge safety vs lava**: Intact structures with `bridgeSafe: true` override underlying `lava`/`deep_water` cells inside simulation lookup.

## Future Android Port Notes (No APK Built Here)

- The simulation (`src/sim.js`), world generator (`src/world_gen.js`), schema, and catalog have **zero browser/DOM dependencies** and can run identically inside a WebView, Rhino/QuickJS worker, or be translated 1:1 to Kotlin/C++ (fixed `Uint8Array` grid maps directly to `ByteArray`).
- Touch gestures (`pointerdown`/`pointermove` pinch-zoom + drag) are already wired in `src/ui.js`.
- For constrained mobile GPUs, lower `MAX_CACHE_CHUNKS` in `src/renderer.js` to `20-24` and keep particle counts modest (`particles` config).
- Keep scene JSON (`ashen-atlas-scene/v1`) and mod packs (`ashen-atlas-mod/v1`) unchanged across desktop and mobile for seamless project exchange.
