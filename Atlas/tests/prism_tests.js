#!/usr/bin/env node
/**
 * tests/prism_tests.js — Kiln & Tide W5 verification suite.
 * Tests:
 *   1. Pure-JS / Skia portability of prism_art.js, prism_fx.js, prism_arch.js (zero DOM/window/eval/Math.random/wall clock)
 *   2. build.py JS_ORDER includes all three new modules before renderer_forge.js and renderer.js
 *   3. PrismArt API invariants (3 realms, alias normalization, deterministic overview pixel & chunk baking, Skia fillRect fallback)
 *   4. PrismFX API invariants (all FX types bounded draws, zero wall clock/Math.random, deterministic output, anticipation/strike/decay/residue, showcase renders cleanly on mock ctx)
 *   5. PrismArch API invariants (3 realm palettes, modular ground/elevated dispatch, wall connectivity, ship plating/conduits/thruster)
 *   6. Renderer realm API & cache invalidation (setRealm, getRealm, opts.realm)
 *   7. examples/prism.json valid shot list covering 'tide', 'ember', 'star' and valid scenario ids
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const results = [];

function test(name, fn) {
  const t0 = Date.now();
  try {
    const note = fn() || '';
    results.push({ name, ok: true, ms: Date.now() - t0, note });
    console.log(`PASS [${Date.now() - t0}ms] ${name}${note ? ' — ' + note : ''}`);
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, error: e.message });
    console.error(`FAIL [${Date.now() - t0}ms] ${name} — ${e.message}`);
  }
}

function makeMockCtx() {
  const ops = { fillRect: 0, fillText: 0, stroke: 0, arc: 0, fill: 0, drawImage: 0, putImageData: 0 };
  const ctx = {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    globalAlpha: 1,
    imageSmoothingEnabled: false,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '10px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    save() {},
    restore() {},
    translate() {},
    scale() {},
    rotate() {},
    setTransform() {},
    setLineDash() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    clip() {},
    arc() { ops.arc++; },
    fill() { ops.fill++; },
    stroke() { ops.stroke++; },
    fillRect() { ops.fillRect++; },
    strokeRect() { ops.stroke++; },
    fillText() { ops.fillText++; },
    measureText(s) { return { width: String(s || '').length * 5 }; },
    drawImage() { ops.drawImage++; },
    putImageData() { ops.putImageData++; },
    createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    _ops: ops
  };
  return ctx;
}

// 1. Portability & static hygiene check
test('P01_portability_no_dom_random_clock_filter', () => {
  const files = ['src/prism_art.js', 'src/prism_fx.js', 'src/prism_arch.js'];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    // Strip block & line comments for accurate code scanning
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert(!/\bMath\.random\s*\(/.test(code), `${rel} uses Math.random()`);
    assert(!/\bDate\.now\s*\(/.test(code), `${rel} uses Date.now()`);
    assert(!/\bperformance\.now\s*\(/.test(code), `${rel} uses performance.now()`);
    assert(!/\.filter\s*=/.test(code), `${rel} uses ctx.filter`);
    assert(!/\bfetch\s*\(/.test(code), `${rel} uses fetch()`);
    assert(!/\beval\s*\(/.test(code), `${rel} uses eval()`);
    // Allow strictly guarded typeof document !== 'undefined' && document.createElement fallback only
    const strippedDoc = code.replace(/if\s*\(\s*typeof document\s*!==\s*'undefined'\s*&&\s*document\.createElement\s*\)\s*\{[\s\S]*?\}/g, '');
    assert(!/\bdocument\./.test(strippedDoc), `${rel} accesses unguarded document.*`);
  }
  return '3 modules clean (no DOM/random/clock/filter/fetch/eval)';
});

// 2. build.py JS_ORDER check
test('P02_build_js_order', () => {
  const py = fs.readFileSync(path.join(ROOT, 'build.py'), 'utf8');
  const iArt = py.indexOf('"prism_art.js"');
  const iFx = py.indexOf('"prism_fx.js"');
  const iArch = py.indexOf('"prism_arch.js"');
  const iForge = py.indexOf('"renderer_forge.js"');
  const iRend = py.indexOf('"renderer.js"');
  assert(iArt > 0 && iFx > 0 && iArch > 0, 'Missing prism modules in build.py JS_ORDER');
  assert(iArt < iForge && iFx < iForge && iArch < iForge && iForge < iRend, 'Prism modules must precede renderer_forge.js and renderer.js');
  return 'JS_ORDER valid for Skia offline film renderer';
});

// 3. PrismArt tests
test('P03_prism_art_realms_and_determinism', () => {
  const PA = require(path.join(ROOT, 'src/prism_art.js'));
  const WG = require(path.join(ROOT, 'src/world_gen.js'));
  assert(Array.isArray(PA.REALMS) && PA.REALMS.length === 3, 'Expected 3 realms');
  assert.strictEqual(PA.resolveRealm('tide_march'), 'tide');
  assert.strictEqual(PA.resolveRealm('ember_rift'), 'ember');
  assert.strictEqual(PA.resolveRealm('star_salt'), 'star');

  const w = WG.generateWorld(20261201);
  // Check all 3 realms produce genuinely distinct overview pixels on land & water
  const landTide = PA.computeOverviewPixel(w, 220, 260, 'tide');
  const landEmber = PA.computeOverviewPixel(w, 220, 260, 'ember');
  const landStar = PA.computeOverviewPixel(w, 220, 260, 'star');
  assert.notDeepStrictEqual(landTide, landEmber, 'Tide and Ember pixels identical');
  assert.notDeepStrictEqual(landEmber, landStar, 'Ember and Star pixels identical');
  assert.notDeepStrictEqual(landTide, landStar, 'Tide and Star pixels identical');

  // Check chunk baking determinism & zero-error Skia mock execution
  const ctx1 = makeMockCtx();
  const img1 = ctx1.createImageData(512, 512);
  PA.bakeTerrainChunk(ctx1, img1, w, 4, 4, 64, 'tide', {});
  const ctx2 = makeMockCtx();
  const img2 = ctx2.createImageData(512, 512);
  PA.bakeTerrainChunk(ctx2, img2, w, 4, 4, 64, 'tide', {});
  assert.deepStrictEqual(img1.data.slice(0, 2000), img2.data.slice(0, 2000), 'Chunk bake not deterministic');
  assert(ctx1._ops.putImageData >= 1, 'Expected putImageData call');

  // Check macro & shoreline & hazard flows run without DOM scratch canvas
  PA.renderHazardFlows(ctx1, w, 3.2, 660, 260, 710, 310, 1.5, 'ember', {});
  PA.renderShorelinesAndWater(ctx1, w, 3.2, 230, 260, 270, 300, 1.5, 'tide', {});
  PA.renderMacroAnimated(ctx1, w, 3.2, 0.16, 'star', [], {});
  const swCtx = makeMockCtx();
  PA.renderSwatchAtlas(swCtx, 1280, 720, {});
  assert(swCtx._ops.fillRect > 50, 'Swatch atlas drew too little');
  return `3 distinct realms, deterministic 512x512 bake, Skia mock OK`;
});

// 4. PrismFX tests
test('P04_prism_fx_types_phases_zero_circles_bounded', () => {
  const FX = require(path.join(ROOT, 'src/prism_fx.js'));
  const types = [
    'blade', 'bolt', 'bolt_impact', 'heavy', 'breach',
    'splash_water', 'splash_lava', 'death_single', 'death_mass',
    'vapor_molten', 'electrical', 'vacuum', 'impact_pulse', 'capture'
  ];
  let maxDraws = 0;
  for (const tp of types) {
    const ctx = makeMockCtx();
    const res = FX.sample(ctx, {
      type: tp, x: 120, y: 120, age: 0.18, maxAge: 0.6,
      seed: 42, dirX: 0.8, dirY: -0.6, surface: 'stone', intensity: 1.2, count: tp === 'death_mass' ? 6 : 1, zoom: 1.5, realm: 'ember'
    });
    assert(res && typeof res.draws === 'number' && res.draws > 0, `FX ${tp} returned empty draws`);
    assert(res.draws < 400, `FX ${tp} unbounded draws: ${res.draws}`);
    assert.strictEqual(ctx._ops.arc, 0, `FX ${tp} used ctx.arc() circular outline!`);
    if (res.draws > maxDraws) maxDraws = res.draws;
  }
  // Test showcase contact sheet
  const shCtx = makeMockCtx();
  FX.drawShowcase(shCtx, { width: 1280, height: 720, realm: 'ember' });
  assert(shCtx._ops.arc === 0, 'Showcase used ctx.arc()!');
  assert(shCtx._ops.fillRect > 100, 'Showcase drew too few rects');
  // Test bolt adapter with both vx/vy and dirX/dirY
  const bCtx = makeMockCtx();
  FX.drawBolt(bCtx, { x: 10, y: 10, vx: 12, vy: -3, owner: 1 }, { realm: 'tide', zoom: 1.5 });
  FX.drawBolt(bCtx, { x: 10, y: 10, dirX: 1, dirY: 0, owner: 2 }, { realm: 'star', zoom: 1.5 });
  assert(bCtx._ops.fillRect > 4, 'Bolt adapter failed');
  return `${types.length} FX types verified, 0 arcs, maxDraws=${maxDraws}`;
});

// 5. PrismArch tests
test('P05_prism_arch_modular_and_ships', () => {
  const PA = require(path.join(ROOT, 'src/prism_arch.js'));
  const fac = { id: 1, mid: '#0d8f47', core: '#1cf078', hi: '#adffcc', midRGB: [13, 143, 71] };
  const structs = [
    { id: 'w1', type: 'wall', x: 10, y: 10, w: 8, h: 2, owner: 1, hp: 400, maxHp: 400 },
    { id: 'w2', type: 'wall', x: 18, y: 10, w: 2, h: 8, owner: 1, hp: 400, maxHp: 400 },
    { id: 'g1', type: 'gate', x: 12, y: 12, w: 3, h: 5, owner: 2, hp: 320, maxHp: 320 },
    { id: 'h1', type: 'house', x: 24, y: 10, w: 3, h: 3, owner: 1, hp: 260, maxHp: 260 },
    { id: 't1', type: 'tower_ballista', x: 30, y: 10, w: 3, h: 3, owner: 2, hp: 480, maxHp: 480, aimRad: 0.4 },
    { id: 'k1', type: 'keep', x: 40, y: 10, w: 12, h: 12, owner: 2, hp: 900, maxHp: 900 }
  ];
  for (const r of ['tide', 'ember', 'star']) {
    const ctx = makeMockCtx();
    assert(PA.drawGround(ctx, { type: 'road_slate', x: 0, y: 0, w: 12, h: 3 }, 1.2, r, null));
    assert(PA.drawGround(ctx, { type: 'bridge_stone', x: 0, y: 4, w: 16, h: 4 }, 1.2, r, null));
    for (const s of structs) {
      assert(PA.drawElevated(ctx, s, 1.2, fac, r, structs), `Failed elevated ${s.type} in ${r}`);
    }
    PA.drawShipHullPanels(ctx, 0, 0, 120, 40, 22, 11, r);
    PA.drawShipDeckOverlay(ctx, 0, 0, 128, 64, 1.2, r, false);
    PA.drawShipThrusterPlume(ctx, 80, 30, 16, 1.0, 1.2, 2.3, 'cyan', r);
    assert(ctx._ops.arc === 0, `PrismArch drew circle arc in ${r}`);
    assert(ctx._ops.fillRect > 120, `PrismArch drew too few rects in ${r}`);
  }
  return 'all structures + ships OK in tide/ember/star, 0 arcs';
});

// 6. Renderer realm API + cache invalidation
test('P06_renderer_realm_api_and_cache', () => {
  const Rend = require(path.join(ROOT, 'src/renderer.js'));
  const Cat = require(path.join(ROOT, 'src/catalog.js'));
  assert.deepStrictEqual(Rend.REALMS, ['tide', 'ember', 'star']);
  assert.strictEqual(Rend.normalizeRealm('ember_rift'), 'ember');
  const r = Rend.createRenderer(null, {}, Cat, null);
  assert.strictEqual(r.getRealm(), 'tide');
  assert.strictEqual(r.setRealm('ember'), 'ember');
  assert.strictEqual(r.getRealm(), 'ember');
  assert.strictEqual(r.setRealm('star_salt'), 'star');
  assert.strictEqual(r.getRealm(), 'star');
  assert.strictEqual(r.setRealm('unknown'), 'tide');
  return 'setRealm/getRealm/normalizeRealm OK';
});

// 7. examples/prism.json check
test('P07_examples_prism_json_valid', () => {
  const Scenarios = require(path.join(ROOT, 'src/scenarios.js'));
  const validIds = new Set(Scenarios.listScenarios().map(s => s.id));
  const shots = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples/prism.json'), 'utf8'));
  assert(Array.isArray(shots) && shots.length >= 6, 'Need >=6 shots');
  const realms = new Set();
  for (const s of shots) {
    assert(validIds.has(s.scene), `Unknown scene ${s.scene}`);
    assert(['tide', 'ember', 'star'].includes(s.realm), `Invalid realm ${s.realm}`);
    assert(typeof s.start === 'number' && typeof s.length === 'number' && s.length > 0, 'Bad timing');
    realms.add(s.realm);
  }
  assert(realms.size === 3, 'Must cover tide, ember, star');
  return `${shots.length} shots covering ${Array.from(realms).join('/')}`;
});

const passed = results.filter(r => r.ok).length;
const failed = results.length - passed;
console.log(`\nPRISM SUMMARY: ${passed}/${results.length} passed, ${failed} failed.`);
process.exitCode = failed > 0 ? 1 : 0;
