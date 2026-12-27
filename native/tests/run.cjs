#!/usr/bin/env node
'use strict';

/**
 * Production test suite for the offline native Atlas movie renderer.
 *
 * Covers:
 *   1. Trusted build.py parsing + dynamic JS_ORDER loading (ui.js excluded) + real Neon assets
 *   2. Strict shot / reel validation and argument safety
 *   3. Dynamic module loading + optional setRealm hooks (future engine update)
 *   4. Validation of the real Atlas/examples/reel.json (incl. district shot)
 *   5. Frame rendering + pixel verification + determinism for every real reel shot (no full movie)
 *   6. Realm propagation (opts.realm + setRealm) and camera easing
 *   7. CLI PNG single-shot example, exit codes and read-only output guard
 *   8. Short smoke MP4 from examples/short-film.json (silent H.264, backpressure, ffprobe/ffmpeg verify)
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const R = require('../render.cjs');

const NATIVE_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(NATIVE_DIR, 'out');
const REAL_REEL = path.resolve(NATIVE_DIR, '..', 'Atlas', 'examples', 'reel.json');
const SHORT_REEL = path.join(NATIVE_DIR, 'examples', 'short-film.json');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const report = {
  startedAt: new Date().toISOString(),
  tests: [],
  timings: {}
};
const shared = {};

let failed = 0;

function msSince(t0) {
  return Math.round((Number(process.hrtime.bigint() - t0) / 1e6) * 100) / 100;
}

async function test(name, fn) {
  const t0 = process.hrtime.bigint();
  try {
    const extra = await fn();
    const ms = msSince(t0);
    console.log(`PASS ${name} (${ms}ms)`);
    report.tests.push({ name, ok: true, ms, extra: extra === undefined ? null : extra });
  } catch (e) {
    failed++;
    const ms = msSince(t0);
    console.error(`FAIL ${name} (${ms}ms)\n  ${e && e.stack ? e.stack : e}`);
    report.tests.push({ name, ok: false, ms, error: String(e && e.message ? e.message : e) });
  }
}

function runCli(args, timeoutMs) {
  return spawnSync(process.execPath, [path.join(NATIVE_DIR, 'render.cjs')].concat(args), {
    cwd: NATIVE_DIR, encoding: 'utf8', timeout: timeoutMs || 180000
  });
}

async function analyzePngBuffer(buf) {
  assert.ok(Buffer.isBuffer(buf) && buf.length > 8, 'empty PNG buffer');
  assert.ok(buf.subarray(0, 8).equals(PNG_MAGIC), 'not a PNG file (bad signature)');
  const img = await loadImage(buf);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  const colors = new Set();
  let min = 255, max = 0, hash = 2166136261 >>> 0;
  for (let i = 0; i < d.length; i += 4 * 37) {
    colors.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    if (l < min) min = l;
    if (l > max) max = l;
    hash = (Math.imul(hash ^ d[i], 16777619) >>> 0);
    hash = (Math.imul(hash ^ d[i + 1], 16777619) >>> 0);
    hash = (Math.imul(hash ^ d[i + 2], 16777619) >>> 0);
  }
  return {
    width: img.width,
    height: img.height,
    bytes: buf.length,
    distinctColors: colors.size,
    lumaRange: Math.round(max - min),
    sampleHash: hash.toString(16)
  };
}

function approx(actual, expected, eps, label) {
  assert.ok(Math.abs(actual - expected) <= (eps === undefined ? 1e-9 : eps),
    `${label || 'value'}: expected ${expected}, got ${actual}`);
}

async function main() {
  const suiteT0 = process.hrtime.bigint();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // -------------------------------------------------------------------------
  await test('trusted build config: dynamic JS_ORDER, ui excluded, original Neon assets loaded', async () => {
    const cfg = R.readBuildConfig();
    assert.ok(Array.isArray(cfg.jsOrder) && cfg.jsOrder.length >= 11);
    assert.ok(!cfg.jsOrder.some(m => m.name === 'ui.js'), 'ui.js must be excluded');
    assert.ok(cfg.excludedModules.includes('ui.js'));
    for (const m of cfg.jsOrder) {
      assert.ok(R.isTrustedModuleFilename(m.name), `untrusted module filename ${m.name}`);
      assert.strictEqual(path.basename(m.name), m.name);
      assert.ok(path.isAbsolute(m.path) && fs.existsSync(m.path));
    }
    assert.ok(cfg.jsOrder.some(m => m.name === 'sim.js'));
    assert.ok(cfg.jsOrder.some(m => m.name === 'renderer.js'));
    assert.ok(cfg.spriteFiles.length >= 10);
    for (const a of cfg.spriteFiles) {
      assert.ok(/\.png$/i.test(a.name));
      assert.ok(fs.existsSync(a.path));
    }
    const loaded = await R.loadTrustedAssets(cfg);
    for (const key of ['towers_sheet', 'ballista_sheet', 'anim_braziers', 'anim_crystals', 'anim_gears', 'anim_pennants', 'anim_splash', 'tiles_terrain', 'tiles_roads', 'lava_crust']) {
      assert.ok(loaded.assets[key], `missing loaded asset ${key}`);
      assert.ok(loaded.assets[key].width > 0 && loaded.assets[key].height > 0);
    }
    // Assets come from the original Neon project first.
    const towers = cfg.spriteFiles.find(a => a.name === 'towers_sheet.png');
    assert.ok(towers.path.includes(path.join('neon', 'project', 'assets')));
    shared.config = cfg;
    shared.assets = loaded.assets;
    shared.assetsInfo = loaded.assetsInfo;
    shared.engine = R.loadTrustedEngine(cfg);
    assert.ok(!shared.engine.moduleList.some(m => m.file === 'ui.js'));
    return { modules: cfg.jsOrder.map(m => m.name), assets: cfg.spriteFiles.length };
  });

  // -------------------------------------------------------------------------
  await test('strict shot / reel validation rejects malformed or unsafe input', async () => {
    const engine = shared.engine || R.loadTrustedEngine(shared.config);
    const badShots = [
      [{ scene: 'nope', start: 0, length: 1 }],
      [{ scene: 'river_works', start: 0, length: 1, district: true }],
      [{ scene: 'canal_district_base', start: 0, length: 1 }],
      [{ scene: 'river_works', start: 0, length: 0 }],
      [{ scene: 'river_works', start: -1, length: 1 }],
      [{ scene: 'river_works', start: 0 }],
      [{ scene: 'river_works', start: 0, length: 1, realm: 'moon' }],
      [{ scene: 'river_works', start: 0, length: 1, realm: 7 }],
      [{ scene: 'river_works', start: 0, length: 1, camera: [1, 2] }],
      [{ scene: 'river_works', start: 0, length: 1, camera: [1, 2, 0] }],
      [{ scene: 'river_works', start: 0, length: 1, camera: [99999, 2, 1] }],
      [{ scene: 'river_works', start: 0, length: 1, camera: [1, 2, 99] }],
      [{ scene: 'river_works', start: 0, length: 1, cameraEnd: [1, 2, 1] }],
      [{ scene: 'river_works', start: 0, length: 1, camera: [1, 2, 1], cameraEasing: 'bounce' }],
      [{ scene: 'river_works', start: 0, length: 1, camera: [1, 2, 1], cameraEnd: [2, 3, 1], cameraEasing: 'linear', easing: 'hold' }],
      [{ scene: 'river_works', start: 0, length: 1, evil: true }],
      [{ scene: '../catalog', start: 0, length: 1 }],
      [{ scene: 'river_works', start: 0, length: 1, links: 'yes' }],
      [{ scene: 'river_works', start: '0', length: 1 }],
      [{ scene: 'river_works', start: 0, length: 1, camera: [1, 2, '1'] }],
      ['not-an-object']
    ];
    for (const reel of badShots) {
      let threw = false;
      try { R.validateReel(reel, engine, { fps: 30 }); } catch (e) { threw = e instanceof R.ValidationError; }
      assert.ok(threw, `expected ValidationError for ${JSON.stringify(reel)}`);
    }
    for (const raw of [{}, { shots: [] }, 'x', 42]) {
      assert.throws(() => R.validateReel(raw, engine, { fps: 30 }), R.ValidationError);
    }
    assert.throws(() => R.validateReel([], engine, { fps: 30 }), R.ValidationError);
    assert.throws(() => R.validateReel(new Array(257).fill({ scene: 'river_works', start: 0, length: 1 }), engine, { fps: 30 }), R.ValidationError);
    // Too-short shot for one frame at 30 fps.
    assert.throws(() => R.validateReel([{ scene: 'river_works', start: 0, length: 0.01 }], engine, { fps: 30 }), R.ValidationError);

    // Valid defaults + full shot options.
    const min = R.validateReel([{ scene: 'river_works', start: 0, length: 1 }], engine, { fps: 30 });
    assert.strictEqual(min.shots[0].realm, 'tide');
    assert.strictEqual(min.shots[0].links, false);
    assert.strictEqual(min.shots[0].district, false);
    assert.strictEqual(min.shots[0].camera, null);
    assert.strictEqual(min.totalFrames, 30);
    const full = R.validateReel([{
      scene: 'canal_district_base', district: true, links: true, start: 0, length: 3,
      camera: [515, 242.5, 1.85], realm: 'star', label: 'Canal'
    }, {
      scene: 'river_works', start: 4.8, length: 0.4, camera: [251, 297, 2.4],
      cameraEnd: [273, 279, 2.45], easing: 'easeInOut', realm: 'ember'
    }], engine, { fps: 30 });
    assert.strictEqual(full.shots[0].district, true);
    assert.strictEqual(full.shots[0].realm, 'star');
    assert.deepStrictEqual(full.shots[1].cameraEasing, 'easeInOut');
    assert.deepStrictEqual(full.framesPerShot, [90, 12]);
    assert.strictEqual(full.totalFrames, 102);

    // Build-config parser refuses non-string Python expressions.
    assert.deepStrictEqual(R.parsePyStringList('X = ["a.js", "b.js",] # note\n', 'X'), ['a.js', 'b.js']);
    assert.throws(() => R.parsePyStringList('X = [run("evil")]\n', 'X'), R.RenderError);
    assert.throws(() => R.parsePyStringList('X = ["a.js"] + __import__("os")\n', 'X'), R.RenderError);
    assert.throws(() => R.parsePyStringList('X = ["a.js", unquoted]\n', 'X'), R.RenderError);
    assert.strictEqual(R.isTrustedModuleFilename('../sim.js'), false);
    assert.strictEqual(R.isTrustedModuleFilename('sub/sim.js'), false);
    assert.strictEqual(R.isTrustedModuleFilename('sim.js'), true);
    assert.throws(() => R.assertSafeOutputPath(path.join(NATIVE_DIR, '../Atlas/evil.png')), R.RenderError);
    assert.throws(() => R.assertSafeOutputPath(path.join(NATIVE_DIR, '../neon/project/assets/evil.png')), R.RenderError);
    shared.engine = engine;
    return { rejectedBadShots: badShots.length };
  });

  // -------------------------------------------------------------------------
  await test('future module loading + setRealm hook discovery (synthetic trusted add-on)', async () => {
    const tmpModule = path.join(OUT_DIR, `future-realm-fixture-${process.pid}.cjs`);
    fs.writeFileSync(tmpModule,
      "'use strict';\n" +
      "globalThis.__futureRealmCalls = globalThis.__futureRealmCalls || [];\n" +
      "module.exports = { setRealm(realm) { globalThis.__futureRealmCalls.push(realm); }, REALMS: ['tide', 'ember', 'star'] };\n");
    const cfg = Object.assign({}, shared.config, {
      jsOrder: shared.config.jsOrder.concat([{ name: 'future_realm.js', path: tmpModule, exportName: 'FutureRealm' }])
    });
    let engine2;
    try {
      engine2 = R.loadTrustedEngine(cfg);
      assert.ok(engine2.realmHooks.some(h => h.label === 'future_realm.js:setRealm'), 'setRealm hook not discovered');
      assert.ok(engine2.moduleList.some(m => m.file === 'future_realm.js'));
      assert.ok(globalThis.Atlas.FutureRealm && typeof globalThis.Atlas.FutureRealm.setRealm === 'function');
      const evalRealms = [];
      const origEval = engine2.Sim.evaluateAt;
      engine2.Sim.evaluateAt = function (scene, world, t, opts) {
        evalRealms.push(opts && opts.realm);
        return origEval.call(this, scene, world, t, opts);
      };
      const instanceRealms = [];
      const origCreate = engine2.Renderer.createRenderer;
      engine2.Renderer.createRenderer = function () {
        const r = origCreate.apply(this, arguments);
        r.setRealm = function (realm) { instanceRealms.push(realm); };
        return r;
      };
      const studio = new R.NativeStudio(engine2, shared.assets, { width: 1280, height: 720, fps: 30 });
      studio.setCleanMode(true);
      const renderRealms = [];
      const origRender = studio.renderer.render;
      studio.renderer.render = function (f, w, sc, cam, opts) {
        renderRealms.push(opts && opts.realm);
        return origRender.call(this, f, w, sc, cam, opts);
      };
      const v = R.validateReel([{
        scene: 'river_works', start: 4.8, length: 0.4, camera: [251, 297, 2.4],
        cameraEnd: [273, 279, 2.45], cameraEasing: 'easeInOut', realm: 'ember'
      }], engine2, { fps: 30 });
      const shot = v.shots[0];
      studio.loadShot(shot);
      assert.deepStrictEqual(globalThis.__futureRealmCalls, ['ember']);
      assert.deepStrictEqual(instanceRealms, ['ember']);
      assert.ok(studio.realmHistory[studio.realmHistory.length - 1].called.includes('future_realm.js:setRealm'));
      assert.ok(studio.realmHistory[studio.realmHistory.length - 1].called.includes('Renderer.createRenderer().setRealm'));

      // Camera easing endpoints + midpoint.
      studio.applyShotCamera(shot, 0);
      approx(studio.cam.x, 251, 1e-9, 'cam.x start'); approx(studio.cam.y, 297, 1e-9, 'cam.y start'); approx(studio.cam.zoom, 2.4, 1e-9, 'cam.zoom start');
      studio.applyShotCamera(shot, 0.5);
      approx(studio.cam.x, 262, 1e-9, 'cam.x mid'); approx(studio.cam.y, 288, 1e-9, 'cam.y mid'); approx(studio.cam.zoom, 2.425, 1e-9, 'cam.zoom mid');
      studio.applyShotCamera(shot, 1);
      approx(studio.cam.x, 273, 1e-9, 'cam.x end'); approx(studio.cam.y, 279, 1e-9, 'cam.y end'); approx(studio.cam.zoom, 2.45, 1e-9, 'cam.zoom end');
      studio.renderAt(shot.start + 0.2);
      assert.strictEqual(evalRealms[evalRealms.length - 1], 'ember');
      assert.strictEqual(renderRealms[renderRealms.length - 1], 'ember');
      approx(studio.cam.x, 273, 1e-9, 'manual camera kept after render');
      approx(studio.cam.y, 279, 1e-9, 'manual camera kept after render');
      approx(studio.cam.zoom, 2.45, 1e-9, 'manual camera kept after render');

      // Auto camera + engine cameraKeys easing: frame.camera follows Sim.computeCamera.
      const auto = R.validateReel([{ scene: 'river_works', start: 0, length: 0.5, realm: 'star' }], engine2, { fps: 30 }).shots[0];
      studio.loadShot(auto);
      const fA = studio.renderAt(6.0);
      const camA = { x: studio.cam.x, y: studio.cam.y, zoom: studio.cam.zoom };
      approx(camA.x, fA.camera.x, 1e-9, 'auto cam x'); approx(camA.y, fA.camera.y, 1e-9, 'auto cam y'); approx(camA.zoom, fA.camera.zoom, 1e-9, 'auto cam zoom');
      studio.renderAt(8.0);
      const camB = { x: studio.cam.x, y: studio.cam.y, zoom: studio.cam.zoom };
      assert.ok(Math.abs(camA.x - camB.x) + Math.abs(camA.y - camB.y) + Math.abs(camA.zoom - camB.zoom) > 0.01, 'cameraKeys easing did not move auto camera');
      assert.strictEqual(evalRealms[evalRealms.length - 1], 'star');
      assert.strictEqual(renderRealms[renderRealms.length - 1], 'star');
      assert.deepStrictEqual(globalThis.__futureRealmCalls, ['ember', 'star']);
      assert.deepStrictEqual(instanceRealms, ['ember', 'star']);

      // Easing helper parity.
      approx(R.fallbackApplyEasing('easeInOut', 0.25), 0.125, 1e-12);
      approx(R.fallbackApplyEasing('smooth', 0.5), 0.5, 1e-12);
      approx(R.fallbackApplyEasing('linear', 0.3), 0.3, 1e-12);
      assert.strictEqual(R.fallbackApplyEasing('hold', 0.99), 0);
      assert.strictEqual(R.fallbackApplyEasing('hold', 1), 1);
      return { hooks: engine2.realmHooks.map(h => h.label), realmCalls: globalThis.__futureRealmCalls.slice() };
    } finally {
      try { delete require.cache[require.resolve(tmpModule)]; } catch (_e) { /* ignore */ }
      try { fs.unlinkSync(tmpModule); } catch (_e) { /* ignore */ }
      try { delete globalThis.__futureRealmCalls; } catch (_e) { /* ignore */ }
    }
  });

  // -------------------------------------------------------------------------
  await test('real Atlas/examples/reel.json validates (7 shots incl. district, 870 frames)', async () => {
    const engine = shared.engine;
    const reel = R.loadReelFile(REAL_REEL, engine, { fps: 30 });
    assert.strictEqual(reel.shots.length, 7);
    assert.deepStrictEqual(reel.framesPerShot, [225, 105, 96, 114, 105, 90, 135]);
    assert.strictEqual(reel.totalFrames, 870);
    const district = reel.shots[5];
    assert.strictEqual(district.district, true);
    assert.strictEqual(district.scene, 'canal_district_base');
    assert.deepStrictEqual(district.camera, [515, 242.5, 1.85]);
    assert.strictEqual(reel.shots[2].scene, 'river_works');
    assert.deepStrictEqual(reel.shots[2].camera, [251, 297, 2.4]);
    for (const s of reel.shots) assert.ok(['tide', 'ember', 'star'].includes(s.realm));
    shared.realReel = reel;
    return { shots: reel.shots.length, frames: reel.totalFrames, duration: reel.totalFrames / 30 };
  });

  // -------------------------------------------------------------------------
  await test('real reel frames render + pixel verify incl. district; deterministic (no full movie)', async () => {
    const engine = shared.engine;
    const reel = shared.realReel;
    const t0 = process.hrtime.bigint();
    const env = await R.createEnvironment({ width: 1280, height: 720, fps: 30 });
    const { studio } = env;
    assert.strictEqual(studio.cleanMode, true);
    assert.strictEqual(studio.showPaths, false, 'clean mode must start with paths hidden');

    const perShot = [];
    let totalFramesRendered = 0;
    for (let i = 0; i < reel.shots.length; i++) {
      const shot = reel.shots[i];
      const sT0 = process.hrtime.bigint();
      const loadedId = studio.loadShot(shot);
      assert.strictEqual(loadedId, shot.scene);
      // Mirrors takes.py after its per-shot setup.
      assert.strictEqual(studio.showLabels, false);
      assert.strictEqual(studio.showTerritory, false);
      assert.strictEqual(studio.showMaterials, false);
      assert.strictEqual(studio.showLinks, !!shot.links);
      assert.strictEqual(studio.autoCamera, !shot.camera);
      if (shot.camera) {
        approx(studio.cam.x, shot.camera[0], 1e-9, 'initial camera x');
        approx(studio.cam.y, shot.camera[1], 1e-9, 'initial camera y');
        approx(studio.cam.zoom, shot.camera[2], 1e-9, 'initial camera zoom');
      }
      const nFrames = reel.framesPerShot[i];
      const pick = i === 5 ? [0, Math.floor(nFrames / 2), nFrames - 1] : [0, nFrames - 1];
      const framesOut = [];
      let camFirst = null, camLast = null;
      for (const fi of pick) {
        const t = shot.start + fi / 30;
        const frame = studio.renderAt(t);
        const png = studio.encodePng();
        totalFramesRendered++;
        const st = await analyzePngBuffer(png);
        assert.strictEqual(st.width, 1280);
        assert.strictEqual(st.height, 720);
        assert.ok(st.bytes > 8000, `shot ${i} frame ${fi} PNG too small (${st.bytes})`);
        assert.ok(st.distinctColors >= 20, `shot ${i} frame ${fi} looks blank (${st.distinctColors} colors)`);
        assert.ok(st.lumaRange >= 40, `shot ${i} frame ${fi} lacks contrast (range ${st.lumaRange})`);
        assert.ok(Math.abs(frame.t - t) < 1e-9, 'frame time mismatch');
        if (shot.camera) {
          approx(studio.cam.x, shot.camera[0], 1e-9, 'manual camera x preserved');
          approx(studio.cam.y, shot.camera[1], 1e-9, 'manual camera y preserved');
          approx(studio.cam.zoom, shot.camera[2], 1e-9, 'manual camera zoom preserved');
        }
        const camNow = { x: studio.cam.x, y: studio.cam.y, zoom: studio.cam.zoom };
        if (camFirst === null) camFirst = camNow;
        camLast = camNow;
        framesOut.push({ frame: fi, time: t, png, stats: st });
        if (i === 0 && fi === 0) {
          // Same frame again must be byte-identical (deterministic simulation + render).
          studio.renderAt(t);
          const png2 = studio.encodePng();
          assert.ok(png.equals(png2), 'frame 0 of shot 0 is not byte-deterministic');
        }
      }
      if (!shot.camera) {
        const moved = Math.abs(camFirst.x - camLast.x) + Math.abs(camFirst.y - camLast.y) + Math.abs(camFirst.zoom - camLast.zoom);
        assert.ok(moved > 0.01, `auto camera did not ease/move in shot ${i} (moved=${moved})`);
      }
      if (i === 0) fs.writeFileSync(path.join(OUT_DIR, 'real-reel-shot0-orbital.png'), framesOut[0].png);
      if (i === 2) fs.writeFileSync(path.join(OUT_DIR, 'real-reel-shot2-river.png'), framesOut[framesOut.length - 1].png);
      if (i === 5) {
        assert.strictEqual(studio.editor.getScene().id, 'canal_district_base');
        assert.ok(framesOut[0].png.length > 100000, 'district frame unexpectedly small');
        fs.writeFileSync(path.join(OUT_DIR, 'real-reel-shot5-district.png'), framesOut[1].png);
      }
      perShot.push({
        index: i, scene: shot.scene, district: shot.district, links: shot.links, realm: shot.realm,
        camera: shot.camera, framesChecked: pick, framesInShot: nFrames,
        cameraStart: camFirst, cameraEnd: camLast,
        stats: framesOut.map(f => Object.assign({ frame: f.frame, time: Math.round(f.time * 1000) / 1000 }, f.stats)),
        ms: msSince(sT0)
      });
    }
    const totalMs = msSince(t0);
    shared.studio = studio;
    shared.env = env;
    return { shots: perShot.length, framesRendered: totalFramesRendered, totalMs, perShot };
  });

  // -------------------------------------------------------------------------
  await test('CLI PNG single-shot example + read-only output guard + exit codes', async () => {
    const pngOut = path.join(OUT_DIR, 'example-district.png');
    const repOut = path.join(OUT_DIR, 'example-png-report.json');
    for (const p of [pngOut, repOut]) { try { fs.unlinkSync(p); } catch (_e) { /* ignore */ } }
    const r = runCli(['png', '--reel', SHORT_REEL, '--shot', '2', '--frame', '5', '--out', pngOut, '--report', repOut]);
    if (r.status !== 0) throw new Error(`CLI png failed (status ${r.status}): ${r.stderr || r.stdout}`);
    assert.ok(fs.existsSync(pngOut) && fs.existsSync(repOut));
    const pngStats = await analyzePngBuffer(fs.readFileSync(pngOut));
    assert.strictEqual(pngStats.width, 1280);
    assert.strictEqual(pngStats.height, 720);
    assert.ok(pngStats.distinctColors >= 20 && pngStats.lumaRange >= 40);
    const rep = JSON.parse(fs.readFileSync(repOut, 'utf8'));
    assert.strictEqual(rep.ok, true);
    assert.strictEqual(rep.kind, 'png');
    assert.strictEqual(rep.shot.scene, 'canal_district_base');
    assert.strictEqual(rep.shot.district, true);
    assert.strictEqual(rep.realm, 'ember');
    assert.strictEqual(rep.frame, 5);
    approx(rep.time, 5 / 30, 1e-9, 'png time');
    assert.ok(rep.timings.totalMs > 0 && rep.timings.engineLoadMs >= 0 && rep.timings.assetLoadMs >= 0);
    assert.strictEqual(rep.bytes, fs.statSync(pngOut).size);
    assert.ok(rep.engine.modules.some(m => m.file === 'sim.js'));
    assert.ok(!rep.engine.modules.some(m => m.file === 'ui.js'));

    // Read-only trees are protected.
    const evil = path.resolve(NATIVE_DIR, '..', 'Atlas', 'should-never-exist.png');
    try { fs.unlinkSync(evil); } catch (_e) { /* ignore */ }
    const guard = runCli(['png', '--scene', 'river_works', '--out', evil]);
    assert.strictEqual(guard.status, 1);
    assert.ok(/Refusing to write inside read-only source tree/.test(guard.stderr));
    assert.ok(!fs.existsSync(evil), 'CLI wrote inside Atlas/!');

    // Shot options cannot be smuggled through --reel, bad args exit 2, invalid files exit 1.
    const conflictOut = path.join(OUT_DIR, 'conflict-should-not-exist.png');
    try { fs.unlinkSync(conflictOut); } catch (_e) { /* ignore */ }
    const conflict = runCli(['png', '--reel', SHORT_REEL, '--shot', '0', '--realm', 'star', '--out', conflictOut]);
    assert.strictEqual(conflict.status, 1);
    assert.ok(/only valid with --scene/.test(conflict.stderr));
    assert.ok(!fs.existsSync(conflictOut));
    const badArgs = runCli(['png', '--bogus', '1']);
    assert.strictEqual(badArgs.status, 2);
    const badReelPath = path.join(OUT_DIR, `bad-reel-${process.pid}.json`);
    fs.writeFileSync(badReelPath, JSON.stringify([{ scene: 'river_works', start: 0, length: 1, realm: 'lava' }]));
    try {
      const badVal = runCli(['validate', badReelPath]);
      assert.strictEqual(badVal.status, 1);
      assert.ok(/invalid input/.test(badVal.stderr));
    } finally {
      try { fs.unlinkSync(badReelPath); } catch (_e) { /* ignore */ }
    }
    return { png: pngOut, bytes: rep.bytes, timings: rep.timings };
  });

  // -------------------------------------------------------------------------
  await test('short smoke film JSON -> silent MP4 + ffprobe/ffmpeg verification + timings', async () => {
    const smoke = spawnSync(process.execPath, [path.join(__dirname, 'smoke.cjs')], {
      cwd: NATIVE_DIR, encoding: 'utf8', timeout: 180000
    });
    process.stdout.write((smoke.stdout || '').split('\n').filter(l => l.startsWith('SMOKE')).map(l => '  ' + l + '\n').join(''));
    if (smoke.status !== 0) {
      throw new Error(`smoke.cjs failed (status ${smoke.status}):\n${smoke.stderr || smoke.stdout}`);
    }
    const srep = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'smoke-test-report.json'), 'utf8'));
    assert.strictEqual(srep.ok, true);
    assert.strictEqual(srep.totalFrames, 51);
    assert.strictEqual(srep.ffprobe.audioStreams, 0);
    assert.strictEqual(srep.ffprobe.video.codec_name, 'h264');
    assert.strictEqual(srep.ffprobe.video.pix_fmt, 'yuv420p');
    assert.ok(srep.decodedFrames.length === 3);
    for (const f of srep.decodedFrames) {
      assert.ok(f.distinctColors >= 20 && f.lumaRange >= 40, `decoded frame ${f.frame} blank`);
    }
    return { output: srep.output, bytes: srep.bytes, durationSeconds: srep.durationSeconds, timings: srep.renderTimings, smokeTestMs: srep.smokeTestMs };
  });

  const suiteMs = msSince(suiteT0);
  report.finishedAt = new Date().toISOString();
  report.ok = failed === 0;
  report.failed = failed;
  report.timings.suiteMs = suiteMs;
  report.timings.engineLoadMs = shared.engine ? shared.engine.loadMs : null;
  // Trim bulky nested detail slightly while keeping timings/stats in the saved report.
  for (const t of report.tests) {
    if (t.extra && Array.isArray(t.extra.perShot)) {
      t.extra = Object.assign({}, t.extra, { perShot: t.extra.perShot });
    }
  }
  fs.writeFileSync(path.join(OUT_DIR, 'test-report.json'), JSON.stringify(report, null, 2) + '\n');

  console.log('');
  console.log(`SUMMARY: ${report.tests.filter(t => t.ok).length}/${report.tests.length} tests passed in ${suiteMs}ms`);
  if (failed) {
    console.error(`FAILED: ${failed} test(s)`);
    process.exitCode = 1;
  }
}

module.exports = { main };

if (require.main === module) {
  main().catch((e) => {
    console.error('SUITE ERROR:', e && e.stack ? e.stack : e);
    process.exitCode = 1;
  });
}
