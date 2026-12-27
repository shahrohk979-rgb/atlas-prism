# Engine Compatibility Contract (English)

This document explains how `render.cjs` stays compatible with current and future versions of the
Atlas engine while keeping the trusted-code boundary strict.

## 1. Loading order comes from `Atlas/build.py`

At startup `readBuildConfig()` parses two top-level Python lists from `../Atlas/build.py`:

- `JS_ORDER` — the trusted runtime module list.
- `SPRITE_FILES` — the required PNG sprite sheets (plus optional `ART_FILES`,
  `OPTIONAL_ART_FILES`, `EXTRA_ART_FILES`, and any extra `*.png` found in `../Atlas/art`).

Parsing is **not** Python execution. A small tokenizer accepts only:

- whitespace, commas, `#` comments;
- single- or double-quoted string literals;
- the closing `]` (nothing except whitespace/comment may follow on that line).

Any function call, identifier, operator, or other Python syntax fails with `BUILD_CONFIG`.

Every `JS_ORDER` entry must be a plain basename matching
`^[A-Za-z0-9_][A-Za-z0-9_.-]*\.js$`. `ui.js` (browser DOM shell) and `cli.js` are skipped.
Each resolved path is checked to be a real file inside `Atlas/src`. The module is then
`require()`d directly from the source tree — nothing is copied, rewritten, or generated inside
`Atlas/`.

### Why loading dynamically matters

A future Atlas version may append new modules to `JS_ORDER` (for example `realm.js`,
`camera_easing.js`, or new renderer passes) and add new `require()` dependencies between them.
Because `render.cjs` loads every trusted `JS_ORDER` module in that exact order:

- new modules are loaded automatically;
- CommonJS modules resolve their own relative `require('./x.js')` normally;
- each module export is also placed on `globalThis.Atlas` using the browser build's name:

| File | `globalThis.Atlas` name |
|---|---|
| `catalog.js` | `Catalog` |
| `materials.js` | `Materials` |
| `schema.js` | `Schema` |
| `world_gen.js` | `WorldGen` |
| `orbital_gen.js` | `OrbitalGen` |
| `mod_loader.js` | `ModLoader` |
| `scenarios.js` | `Scenarios` |
| `sim.js` | `Sim` |
| `editor.js` | `Editor` |
| `renderer_forge.js` | `RendererForge` |
| `renderer.js` | `Renderer` |
| any new `foo_bar.js` | `FooBar` (PascalCase) |

If a future module attaches itself directly to `globalThis.Atlas.Something` (browser style) without
`module.exports`, the loader detects the newly added key and keeps it. `OffscreenCanvas` is shimmed
to a real Skia canvas so the renderer's offscreen paths work unchanged in Node.

If a required baseline module (`catalog`, `schema`, `world_gen`, `scenarios`, `sim`, `editor`,
`renderer`, `mod_loader`) is missing or fails while loading, rendering stops with a clear
`ENGINE_LOAD` / `MISSING_MODULE` error.

## 2. Realm contract (`tide` / `ember` / `star`)

Every validated shot carries a `realm`:

- allowed values: `tide` (default), `ember`, `star`;
- any other value or non-string is a validation error.

For each shot, after the scene/world is loaded:

1. `applyRealm(realm)` calls `setRealm(realm)` on every discovered hook:
   - every trusted module export from `JS_ORDER` that exposes a `setRealm` function
     (e.g. `Sim.setRealm`, `Renderer.setRealm`, a new `Realm.setRealm`, ...);
   - every `globalThis.Atlas.<Name>.setRealm` function;
   - the object returned by `Renderer.createRenderer(...)` if it has `setRealm`.
   Duplicate function references are called once. Any thrown error aborts the render with
   `REALM_HOOK`.
2. If at least one hook was called, `Sim.resetCache()` and `renderer.setWorld(...)` run so cached
   simulation checkpoints and terrain caches from the previous realm cannot leak.
3. Every frame passes `{ realm: shot.realm }` as the fourth argument to
   `Sim.evaluateAt(scene, world, t, opts)` and includes `realm` in the options object passed to
   `renderer.render(...)`.
4. Reports record `realm` per shot and the hook labels called (`realmHooksCalled`); `info` lists
   discovered hooks as `realmHooks`.

In the current workspace engine no module defines `setRealm`, so `realmHooks` is empty and only
`opts.realm` is supplied. No native changes are needed when the realm update lands.

## 3. Camera API and easing

`render.cjs` uses the engine's own camera evaluation and never forces zoom:

- Auto-camera shots (`camera` omitted): after `Sim.evaluateAt`, `frame.camera` (computed by
  `Sim.computeCamera` from `scene.cameraKeys`, including `smooth`, `linear`, `easeIn`, `easeOut`,
  `easeInOut`, `hold` easing, `follow` targets and `wide/close/pan/hold` commands) is copied into
  the studio camera and clamped exactly like `ui.js` `clampCam()`:
  `zoom ∈ [0.10, 4.2]`, `x ∈ [0, 1024]`, `y ∈ [0, 512]`.
- Manual-camera shots (`camera: [x, y, zoom]`): `setAutoCamera(false)` and `setCamera(x, y, zoom)`,
  identical to `takes.py`.
- Eased move extension (`camera` + `cameraEnd` + optional `cameraEasing`, alias `easing`):
  each frame computes `e = applyEasing(name, progress)` and linearly interpolates `x`, `y`, `zoom`
  between the two poses before clamping. `applyEasing` delegates to `Sim.applyEasing` if a future
  engine exports it, otherwise to a local copy that matches the current engine implementation
  bit-for-bit. For video/shot frames, progress is `i / (frames - 1)` (so both endpoints are hit);
  for a single PNG chosen with `--time`, progress is `clamp((t - start) / length, 0, 1)`.
- Shot `cameraEasing` without `cameraEnd` is accepted and validated but has no visible effect;
  `cameraEnd` without `camera` is rejected.

## 4. Studio parity checklist

For each shot, `NativeStudio.loadShot()` performs the same state changes as `tools/takes.py`:

1. `district: true` -> load and validate `Atlas/examples/district.json` (id must be
   `canal_district_base`, and `scene` must match); otherwise `Scenarios.getScenario(scene)` after
   validating the id against `Scenarios.listScenarios()` (never the silent `river_works` fallback).
2. Editor loads scene; `Sim.resetCache()`; `renderer.setWorld(editor.getWorld(), modState)`.
3. Apply realm hooks / `opts.realm` as described above.
4. `setShowLabels(false)`, `setShowPaths(false)`, `setShowTerritory(false)`,
   `setShowMaterials(false)`, `setShowLinks(!!links)`.
5. `setAutoCamera(!camera)`; if `camera` present `setCamera(...camera)`.
6. Frame `i` at `t = start + i / fps`; clean mode from `setCleanMode(true)` was enabled once before
   all shots. `renderer.render` options equal `ui.js` clean-mode options (hover cell null,
   brush radius 0, selected group from the loaded scenario, `activeTakeName = scene.name`) plus
   `realm`.

No minimap or HUD DOM is rendered; only the 1280×720 stage canvas is captured, matching the
clean-mode recording path.

## 5. Runtime versions and failure modes

| Condition | Behaviour |
|---|---|
| Invalid shot field, type, range, realm, easing, camera, district misuse | `ValidationError`, exit 1, nothing rendered |
| Unknown CLI flag / missing value / bad numeric flag | exit 2 with message |
| Output path inside `Atlas/`, `neon/`, or `node_modules/` | refused before writing, exit 1 |
| Missing `ffmpeg` | `FFMPEG_SPAWN` error, partial MP4 removed |
| `ffmpeg` non-zero exit / broken pipe | `FFMPEG_EXIT` / `FFMPEG_PIPE`, partial removed |
| Missing trusted module or PNG asset | `MISSING_MODULE` / `MISSING_ASSET`, exit 1 |
| `setRealm` throws | `REALM_HOOK`, exit 1 |

Tested against the Atlas sources in `../Atlas/src` present in this workspace; future versions that
keep the UMD CommonJS pattern and the `build.py` list format work without changes.
