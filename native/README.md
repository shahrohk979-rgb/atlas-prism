# Atlas Native Renderer (`native/`)

Production **offline native** command line movie render path for **Atlas JS pixel studio**.
It renders the real Atlas engine with `@napi-rs/canvas` (Skia) in Node and streams PNG frames with
backpressure into `ffmpeg` to produce **silent H.264 MP4**, or writes a single **PNG** frame.

- **No browser, no Playwright, no Chromium, no WebGL, no network.**
- **No `eval`, no `Function`, no VM, no user JavaScript, no shell.** The only child process is
  `ffmpeg`, spawned directly with an argument array (`shell: false`).
- **Read-only inputs:** `../Atlas` and `../neon` are never modified. Outputs inside them are refused.
- **Real engine, real assets:** executes the actual trusted modules listed in `Atlas/build.py`
  `JS_ORDER` (minus browser-only `ui.js`) and loads the original Neon W1 PNG sheets from
  `../neon/project/assets` (with optional `../Atlas/art/*.png` extras).

Verified on Node `v22.22.1`, `@napi-rs/canvas 1.2.1`, `ffmpeg 8.0.1` (libx264).

---

## Quick start

```bash
cd native
npm ci                                   # installs @napi-rs/canvas from package-lock.json

# Single PNG frame via the CLI (real examples/reel.json, shot index 5 = district)
node render.cjs png --reel ../Atlas/examples/reel.json --shot 5 --frame 0 --out out/district.png

# Direct single shot without a reel file
node render.cjs png --scene river_works --time 5.5 --camera 251,297,2.4 --realm tide --out out/river.png

# Short smoke film (1.7 s, 51 frames) -> silent MP4
node render.cjs video --reel examples/short-film.json --out out/short-film.mp4

# Validate a reel without rendering
node render.cjs validate ../Atlas/examples/reel.json

# Inspect loaded engine modules, assets, realm hooks and easings
node render.cjs info

# Tests: full suite (real reel frames incl. district, validation, realm/easing, CLI, smoke MP4)
npm test
# Standalone smoke test only
npm run smoke
```

`ffmpeg` must be on `PATH` (with `libx264`). Everything else is local to `native/node_modules`.

---

## CLI reference

```
node render.cjs png   (--reel <reel.json> --shot <index> | --scene <id> [--district])
                      [--frame <n> | --time <sceneSeconds>] --out <file.png> [options]
node render.cjs video --reel <reel.json> --out <file.mp4> [options]
node render.cjs validate <reel.json>
node render.cjs info
node render.cjs list
node render.cjs help
```

`reel`, `film`, and `mp4` are accepted aliases of `video`.

### Common options

| Option | Meaning | Default |
|---|---|---|
| `--width <px>` | Frame width, even integer `64..3840` | `1280` |
| `--height <px>` | Frame height, even integer `64..2160` | `720` |
| `--fps <n>` | Frames per second, `1..120` | `30` |
| `--report <file.json>` | Write JSON report with per-shot timings and engine info | off |
| `--quiet` | Suppress human progress lines | off |

### PNG options

| Option | Meaning |
|---|---|
| `--shot <index>` | Shot index in the reel (default `0`); requires `--reel` |
| `--frame <n>` | Zero-based frame inside the shot (default `0`); time = `shot.start + n / fps` |
| `--time <seconds>` | Absolute simulation/scene time (overrides `--frame`), like `AtlasStudio.setTime(t)` |
| `--scene <id>` | Build one shot directly instead of loading `--reel` |
| `--district` | With `--scene canal_district_base`, import trusted `Atlas/examples/district.json` |
| `--links` | Enable the link overlay (default off, same as `takes.py`) |
| `--camera <x,y,zoom>` | Manual camera pose (disables auto camera) |
| `--camera-end <x,y,zoom>` | Optional destination pose eased across the shot |
| `--camera-easing <name>` | `smooth`, `linear`, `easeIn`, `easeOut`, `easeInOut`, `hold` (alias `--easing`) |
| `--realm <name>` | `tide`, `ember`, or `star` (default `tide`) |
| `--length <seconds>` | Shot length for direct `--scene` shots (default `1`) |
| `--out <file.png>` | Output PNG (required) |

### Video options

| Option | Meaning | Default |
|---|---|---|
| `--reel <reel.json>` | Reel array of shots (required) | — |
| `--out <file.mp4>` | Output MP4 (required) | — |
| `--crf <0..51>` | x264 CRF quality | `19` |
| `--preset <name>` | x264 preset (lowercase) | `veryfast` |
| `--threads <n>` | x264 threads | `2` |
| `--max-frames <n>` | Stop after `n` total rendered frames (bounded smoke renders) | unlimited |
| `--shots <a,b,...>` | Render only these shot indices, in the given order | all shots |

Exit codes: `0` success, `1` validation/runtime error, `2` bad CLI arguments.

#### PNG single-shot example (actual result)

```bash
$ node render.cjs png --reel ../Atlas/examples/reel.json --shot 5 --frame 0 --out out/real-reel-shot5-district.png
PNG .../native/out/real-reel-shot5-district.png 1280x720 scene=canal_district_base (district) t=0.000s realm=tide bytes=271283
timings: total=2564.83ms engine=7.85ms assets=24.49ms
```

The PNG is a full-quality Skia encode of the 1280×720 clean-mode studio canvas (same viewport as
`tools/takes.py`), verified by pixel sampling in `tests/run.cjs`.

#### Short smoke example (actual result)

```bash
$ node render.cjs video --reel examples/short-film.json --out out/smoke-short.mp4 --report out/smoke-video-report.json
MP4 .../native/out/smoke-short.mp4 frames=51 bytes=1781180
timings: total=9407.93ms setup=1324.15ms avg=5.42fps peakRss=221.2MB
```

`ffprobe`: one `h264` video stream, `1280x720`, `30/1` fps, `yuv420p`, `51` frames, `1.70 s`,
**zero audio streams**, `faststart` MP4. The smoke test extracts frames 0, 30 and 50 from the encoded
MP4 with `ffmpeg` and confirms they are non-blank.

---

## Shot schema (mirrors `Atlas/tools/takes.py`)

A reel file is a top-level JSON **array** of shot objects (same shape as `Atlas/examples/reel.json`).

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `scene` | string | yes | — | Scenario id from `Scenarios.listScenarios()`, or `canal_district_base` with `district: true` |
| `district` | boolean | no | `false` | Must be `true` only with `scene: "canal_district_base"`; loads trusted `Atlas/examples/district.json` |
| `links` | boolean | no | `false` | Passed to `setShowLinks(!!links)` |
| `start` | number | yes | — | Scene time in seconds, finite, `0..3600`; frame `i` is evaluated at `start + i / fps` |
| `length` | number | yes | — | Shot duration in seconds, finite, `(0, 3600]`; frame count = `round(fps * length)` |
| `camera` | `[x, y, zoom]` | no | auto camera | Manual pose; `x ∈ [0,1024]`, `y ∈ [0,512]`, `zoom ∈ [0.05,8]` (then clamped by `clampCam` to zoom `0.10..4.2`) |
| `cameraEnd` | `[x, y, zoom]` | no | — | Optional destination pose; requires `camera`. Eased linearly-with-easing across the shot using `cameraEasing` |
| `cameraEasing` | string | no | `smooth` when `cameraEnd` set | One of `smooth`, `linear`, `easeIn`, `easeOut`, `easeInOut`, `hold`; alias `easing` |
| `realm` | string | no | `tide` | `tide`, `ember`, or `star` |
| `name`, `label`, `id`, `notes`, `description` | string ≤300 chars | no | — | Non-executable metadata carried into reports |

Unknown properties, wrong types, non-finite numbers, out-of-range values and scene/district mismatches
are rejected with structured messages (exit code 1) before any rendering starts.

### Exact per-shot setup parity with `tools/takes.py`

For every shot the native studio performs the same steps as `takes.py` against `window.AtlasStudio`:

| `takes.py` | `render.cjs` |
|---|---|
| Launch `1280x720` viewport, `device_scale_factor=1` | `createCanvas(width, height)` (defaults `1280x720`) |
| `a.setCleanMode(true)` once before all shots | `studio.setCleanMode(true)` (hides paths, no HUD/minimap, `hoverCell=null`) |
| `a.loadScenario(c.scene)` / district JSON import, assert `loaded === name` | `Scenarios.getScenario` + `editor.loadScene` + `Sim.resetCache()` + `renderer.setWorld()`, assert id; district loads trusted JSON and asserts `canal_district_base` |
| `a.setShowLabels(false)`, `setShowPaths(false)`, `setShowTerritory(false)`, `setShowMaterials(false)` | identical flags |
| `a.setShowLinks(!!c.links)` | identical |
| `a.setAutoCamera(!c.camera)`; if camera `a.setCamera(...c.camera)` | identical, including `clampCam()` (zoom `0.10..4.2`, x `0..1024`, y `0..512`) |
| `a.setTime(start + i/fps)` -> `Sim.evaluateAt(sc, world, t)` -> `renderer.render(...)` | identical per frame, plus `opts.realm` |
| `range(round(fps * length))` frames | `Math.round(fps * length)` frames |
| PNG -> `ffmpeg -f image2pipe -framerate 30 -vcodec png -i pipe:0 -vf scale=w:h:flags=neighbor -an -c:v libx264 -threads 2 -preset veryfast -crf 19 -pix_fmt yuv420p -movflags +faststart out.mp4` | identical codec/scale/faststart settings, `-hide_banner -nostdin`, atomic temp-then-rename output |

Auto-camera shots use `frame.camera` computed by `Sim.evaluateAt` (the engine's `cameraKeys` and
its easing: `smooth`, `linear`, `easeIn`, `easeOut`, `easeInOut`, `hold`). Manual-camera shots keep
the fixed pose. If `cameraEnd` is present, the pose is interpolated from `camera` to `cameraEnd`
using `cameraEasing` (via `Sim.applyEasing` if a future engine exports it, otherwise the identical
local implementation).

### Realm contract (forward compatible with the realm update)

- Every shot resolves `realm` to `tide` (default), `ember`, or `star`; anything else is rejected.
- `Sim.evaluateAt(scene, world, t, { realm })` receives `opts.realm`.
- `renderer.render(frame, world, scene, cam, { ..., realm })` receives `opts.realm`.
- After loading each shot, the renderer calls `setRealm(realm)` on **every available hook**:
  - any trusted module exported from `JS_ORDER` with `setRealm` (e.g. `Sim.setRealm`, a new
    `realm.js` module, or `globalThis.Atlas.<Name>.setRealm`), and
  - the renderer instance if `createRenderer()` returns an object with `setRealm`.
- If hooks are called, the simulation cache is reset and the world is re-applied before frames render.
- Current Atlas (`1.x` in this workspace) has no `setRealm`; nothing is called and this is reported as
  `realmHooks: []` in `info` / reports. When a future Atlas adds it, it is called automatically with
  no native code changes.

---

## Trust & security model

`render.cjs` never executes text from reel JSON or CLI strings as code.

1. **No user code paths.** Shot JSON is parsed with `JSON.parse` and validated field-by-field. It
   cannot reference modules, files, commands, or script snippets. Output paths are checked and
   rejected if they resolve inside `Atlas/`, `neon/`, or `node_modules/`.
2. **No shell.** The only subprocess is `ffmpeg`, started with `spawn('ffmpeg', args, { shell: false })`.
   There is no `exec`, no `sh -c`, no Python invocation.
3. **Trusted module list from `build.py`.** `JS_ORDER` and `SPRITE_FILES` are parsed with a strict
   string-list tokenizer (no Python execution; any identifier, call, operator or trailing syntax is
   rejected). Only plain `.js` basenames matching `^[A-Za-z0-9_][A-Za-z0-9_.-]*\.js$` are allowed.
   Each resolved path must stay inside `Atlas/src`; `ui.js` (browser DOM orchestrator) and `cli.js`
   are excluded by name. Missing modules fail loudly.
4. **Dynamic for new engine releases.** Modules are loaded in the exact `JS_ORDER` order from
   `build.py`, so new modules added in a future Atlas version are picked up without editing
   `render.cjs`. Each module's export is attached to `globalThis.Atlas` under the same name the
   browser build uses (`Catalog`, `Materials`, `Schema`, `WorldGen`, `OrbitalGen`, `ModLoader`,
   `Scenarios`, `Sim`, `Editor`, `RendererForge`, `Renderer`; unknown files use PascalCase of their
   filename, and browser-style modules that attach `globalThis.Atlas.*` themselves are detected).
5. **Original assets.** `SPRITE_FILES` PNGs are loaded read-only from `../neon/project/assets` as
   real Skia images (`loadImage`), keyed by basename without `.png`, exactly like `build.py`'s
   embedded data URIs. If a listed asset is missing, `../Atlas/art/<name>` is tried as fallback.
   `ART_FILES` / `OPTIONAL_ART_FILES` / `EXTRA_ART_FILES` lists and any other `*.png` in
   `../Atlas/art` are loaded as optional extras when present.
6. **Resource bounds.** Reel files ≤ 1 MiB, ≤ 256 shots, ≤ 3600 s start/length, ≤ 216,000 total
   frames; ffmpeg stderr retention is capped at 8 KiB; only one PNG frame is in memory at a time.

---

## Streaming, backpressure and output formats

```
Atlas world ──► Sim.evaluateAt ──► frame ──► Renderer.render ──► Skia canvas (1280x720)
                                                                      │
                                        PNG buffer (one frame only) ◄─┘
                                                  │
                              stdin.write(); if false await 'drain'
                                                  ▼
                         ffmpeg image2pipe ─► libx264 yuv420p ─► +faststart MP4 (no audio)
```

- Frames are produced and consumed sequentially; there is no frame queue or temporary PNG folder.
- `writeFrameWithBackpressure()` awaits Node stream `drain` whenever `ffmpeg.stdin.write()` returns
  `false`, and rejects on `error`/premature `close`. Bounded smoke renders (`--max-frames`) stop
  cleanly and finalize the MP4.
- MP4 is written to a temporary sibling file and renamed atomically after ffmpeg exits `0` with a
  non-empty file. PNG and JSON reports use atomic temp-then-rename writes too.
- Silent output is enforced with `-an`; `ffprobe` verification in tests asserts zero audio streams.
- Determinism: the engine's fixed 30 Hz simulation and seeded PRNG are used unchanged. Re-rendering
  the same frame yields byte-identical PNGs (asserted for shot 0 of the real reel).

---

## What the tests cover

`npm test` runs `tests/run.cjs` (≈30–45 s) and spawns `tests/smoke.cjs`:

1. **Build config & assets** — `JS_ORDER` excludes `ui.js`, includes the 11 trusted modules, all 10
   Neon W1 sheets load from `../neon/project/assets` with valid dimensions.
2. **Validation** — 21 malformed/unsafe shot/reel cases rejected (bad scene/district/realm/camera/
   easing/unknown keys/types), valid defaults and full options accepted, Python list parser refuses
   expressions, module filename filter rejects paths, output guard rejects `Atlas/`/`neon/`.
3. **Future engine compatibility** — a synthetic new module is loaded dynamically; its `setRealm`
   and an instance `setRealm` are discovered and called; `opts.realm` reaches both `Sim.evaluateAt`
   and `renderer.render`; camera easing endpoints/midpoint and auto-camera `cameraKeys` easing verified.
4. **Real `Atlas/examples/reel.json`** — validates 7 shots / 870 frames / 29 s, including the
   `canal_district_base` district shot, with the exact cameras from the file.
5. **Real reel frame render** — renders 15 frames across all 7 real shots (first + last, 3 for
   district; **never the full 870-frame movie**), verifies PNG signature, 1280×720 size, non-blank
   color/luma statistics, camera positions, auto-camera motion, byte-determinism, and writes
   evidence PNGs to `out/real-reel-shot*.png`.
6. **CLI PNG example & guard** — real CLI spawn produces `out/example-district.png` + report,
   refuses writes to `../Atlas`, rejects conflicting flags (exit 1) and unknown options (exit 2),
   rejects invalid reels (exit 1).
7. **Smoke MP4** — renders `examples/short-film.json` (4 shots: orbital, eased river, district with
   `realm: ember`, links auto-camera) to `out/smoke-short.mp4`; `ffprobe` verifies silent
   `h264/yuv420p/1280x720/30fps/51 frames/1.70s`; `ffmpeg` decodes frames 0, 30, 50 and checks pixels.

Artifacts written to `native/out/` (not inputs): `test-report.json`, `smoke-test-report.json`,
`smoke-video-report.json`, `smoke-short.mp4`, `example-district.png`, `example-png-report.json`,
`real-reel-shot0-orbital.png`, `real-reel-shot2-river.png`, `real-reel-shot5-district.png`.

### Latest local timings (this machine)

| Measurement | Result |
|---|---|
| Engine module load (`info`/report) | ≈ 7–14 ms |
| Asset load (10 PNGs via Skia `loadImage`) | ≈ 10–27 ms |
| Native studio boot (world gen + renderer init) | ≈ 1.3–3.2 s (varies with machine load) |
| PNG single frame incl. process start | ≈ 3–9 s depending on simulation time |
| Smoke film: 51 frames, 4 shots, 1280×720 | ≈ 9–17 s render (3–5.4 fps), peak RSS ≈ 209–221 MB |
| Per-frame render + PNG encode | ≈ 25–55 ms render, ≈ 50–95 ms PNG encode |
| Real reel sample: 15 frames across all 7 shots | ≈ 9.2 s |
| Full `npm test` suite (7 tests incl. smoke MP4) | ≈ 42.7 s (varies 30–45 s) |

---

## Files

```
native/
├── package.json              npm metadata + scripts (test, smoke, example:png)
├── package-lock.json         lockfile (@napi-rs/canvas + platform binaries)
├── render.cjs                CLI + library: loader, validator, NativeStudio, PNG/MP4 renderer
├── README.md                 this document (English)
├── docs/COMPATIBILITY.md     forward-compatibility notes for future Atlas engine updates
├── examples/short-film.json  4-shot short film used by the smoke test / CLI examples
├── tests/run.cjs             full verification suite
├── tests/smoke.cjs           short smoke MP4 render + ffprobe/ffmpeg validation
└── out/                      generated test artifacts and timing reports
```

See also [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) for the engine contract and how new modules,
`setRealm`, and camera easing are handled.
