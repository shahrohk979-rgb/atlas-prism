#!/usr/bin/env node
'use strict';
/* Zero-dependency regression suite for kit/plan.cjs and the real Atlas CLI. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const P = require('../plan.cjs');
const Cat = require('../../src/catalog.js');

const ROOT = path.resolve(__dirname, '..', '..');
const KIT = path.resolve(__dirname, '..');
const NODE = process.execPath;
let passed = 0;
const failures = [];

function test(name, fn) {
  try { fn(); passed++; }
  catch (e) { failures.push({ name, error: e }); }
}
function expectCode(fn, code, pathPart) {
  let caught = null;
  try { fn(); } catch (e) { caught = e; }
  assert.ok(caught, `expected ${code} but no error was thrown`);
  assert.strictEqual(caught.code, code, `expected code ${code}, got ${caught.code}: ${caught.message}`);
  if (pathPart) assert.ok(String(caught.path).includes(pathPart), `expected path containing "${pathPart}", got "${caught.path}"`);
  return caught;
}
function run(args) {
  return spawnSync(NODE, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}
function tiny(layout, extra) {
  return Object.assign({ version: 1, frame: { x: 0, y: 0, w: 20, h: 20 }, layout }, extra || {});
}

/* ------------------------------ Compiler units ----------------------------- */
test('custom stamp expands through grid with unique ids and catalog bill', () => {
  const plan = tiny([
    { use: 'stamp', at: [1, 1], grid: { cols: 2, rows: 2, offset: [3, 3] }, as: 'stall' }
  ], {
    frame: { x: 100, y: 50, w: 20, h: 20 },
    modules: {
      stamp: [
        { rect: { x: 0, y: 0, w: 2, h: 2 }, terrain: 'ruins_floor' },
        { place: 'flag', x: 0, y: 0, id: 'banner' }
      ]
    }
  });
  const r = P.compilePlan(plan);
  assert.strictEqual(r.ops.length, 8);
  const flags = r.ops.filter(o => o.op === 'place_structure');
  assert.deepStrictEqual(flags.map(o => [o.x, o.y]), [[101, 51], [104, 51], [101, 54], [104, 54]]);
  assert.strictEqual(new Set(flags.map(o => o.id)).size, 4);
  flags.forEach(o => assert.ok(o.id.includes('banner')));
  const bill = P.billFromOps(r.ops);
  assert.deepStrictEqual(bill.materials, { plank: 4, iron_ingot: 4 });
});

test('mirror reflects 2x2 anchors cell-exactly and keeps ids unique', () => {
  const r = P.compilePlan(tiny([
    {
      mirror: 'x', axis: 4.5, of: [
        { place: 'house', x: 2, y: 1, id: 'h' },
        { place: 'flag', x: 2, y: 4, id: 'f' }
      ]
    }
  ]));
  const house = r.ops.find(o => o.type === 'house');
  const flag = r.ops.find(o => o.type === 'flag');
  assert.deepStrictEqual([house.x, house.y, house.w, house.h], [6, 1, 2, 2]);
  assert.deepStrictEqual([flag.x, flag.y], [7, 4]);
  assert.notStrictEqual(house.id, flag.id);
});

test('nested repeat/grid offsets and custom naming compose', () => {
  const r = P.compilePlan(tiny([
    {
      repeat: { count: 2, offset: [0, 5] }, of: [
        { repeat: { count: 3, offset: [4, 0] }, of: [{ place: 'flag', x: 1, y: 2, id: 'f' }] }
      ]
    }
  ]));
  const pts = r.ops.map(o => [o.x, o.y]);
  assert.deepStrictEqual(pts, [[1, 2], [5, 2], [9, 2], [1, 7], [5, 7], [9, 7]]);
});

test('paths emit merged 2-wide axis streets, diagonals for width 1, explicit ids', () => {
  const r = P.compilePlan(tiny([
    { path: { points: [[2, 2], [6, 2]], type: 'road', width: 2 }, id: 'main' },
    { path: { points: [[2, 5], [6, 5]], width: 2 }, id: 'cross' },
    { path: { points: [[10, 10], [13, 13]], type: 'road_slate', width: 1 }, id: 'diag' }
  ]));
  const roads = r.ops.filter(o => o.type === 'road');
  const slate = r.ops.filter(o => o.type === 'road_slate');
  assert.strictEqual(roads.length, 20);
  assert.strictEqual(slate.length, 4);
  assert.strictEqual(roads[0].id, 'n0_main_0');
  assert.ok(slate.every(o => o.w === 1 && o.h === 1 && o.owner === 'emerald'));
});

test('camera "center" maps frame center, local coords map by origin', () => {
  const r = P.compilePlan(tiny([
    { camera: { id: 'c', t: 0, cmd: 'close', x: 'center', y: 'center', zoom: 1.9, easing: 'hold' } }
  ], { frame: { x: 480, y: 220, w: 70, h: 45 } }));
  const key = r.ops[0].key;
  assert.deepStrictEqual([key.x, key.y, key.zoom], [515, 242.5, 1.9]);
});

test('forbids prototype, constructor, and code-like keys', () => {
  expectCode(() => P.compilePlan(JSON.parse('{"version":1,"frame":{"x":0,"y":0,"w":10,"h":10},"layout":[{"place":"flag","x":0,"y":0}],"__proto__":{"polluted":true}}')), 'FORBIDDEN_KEY', '__proto__');
  expectCode(() => P.compilePlan(tiny([{ place: 'flag', x: 0, y: 0 }], { constructor: {} })), 'FORBIDDEN_KEY', 'constructor');
  expectCode(() => P.compilePlan(tiny([{ place: 'flag', x: 0, y: 0, eval: 'x' }])), 'UNKNOWN_KEY', 'eval');
  expectCode(() => P.compilePlan(tiny([{ place: 'flag', x: 0, y: 0 }], { modules: { unused: [{ rect: { x: 0, y: 0, w: 1, h: 1, prototype: 1 }, terrain: 'grass' }] } })), 'FORBIDDEN_KEY');
});

test('rejects recursive modules, unknown modules, and excessive nesting', () => {
  expectCode(() => P.compilePlan(tiny([{ use: 'a' }], { modules: { a: [{ use: 'b' }], b: [{ use: 'a' }] } })), 'MODULE_RECURSION');
  expectCode(() => P.compilePlan(tiny([{ use: 'self' }], { modules: { self: [{ use: 'self' }] } })), 'MODULE_RECURSION');
  expectCode(() => P.compilePlan(tiny([{ use: 'missing' }])), 'UNKNOWN_MODULE');
  let node = { place: 'flag', x: 0, y: 0 };
  for (let i = 0; i < 12; i++) node = { of: [node] };
  expectCode(() => P.compilePlan(tiny([node])), 'MAX_DEPTH');
});

test('bounds repeats, grids, ops, area, coords, and frame/out-of-bounds', () => {
  expectCode(() => P.compilePlan(tiny([{ grid: { cols: 17, rows: 17, offset: [1, 1] }, of: [{ place: 'flag', x: 0, y: 0 }] }])), 'LIMIT_EXCEEDED');
  expectCode(() => P.compilePlan(tiny([{ repeat: { count: 300, offset: [1, 0] }, of: [{ place: 'flag', x: 0, y: 0 }] }])), 'OUT_OF_RANGE');
  expectCode(() => P.compilePlan(tiny([{ repeat: { count: 20, offset: [1, 0] }, of: [{ place: 'flag', x: 0, y: 0 }] }]), { maxOps: 5 }), 'OPS_LIMIT');
  expectCode(() => P.compilePlan(tiny([{ rect: { x: 0, y: 0, w: 20, h: 20 }, terrain: 'grass' }]), { maxArea: 100 }), 'AREA_LIMIT');
  expectCode(() => P.compilePlan(tiny([{ rect: { x: 18, y: 2, w: 4, h: 2 }, terrain: 'grass' }])), 'OUT_OF_FRAME');
  expectCode(() => P.compilePlan({ version: 1, frame: { x: 1000, y: 0, w: 30, h: 10 }, layout: [{ place: 'flag', x: 0, y: 0 }] }), 'FRAME_OUT_OF_WORLD');
  expectCode(() => P.compilePlan(tiny([{ place: 'flag', x: 1.5, y: 0 }])), 'BAD_INT');
});

test('rejects overlaps, invalid catalog entries, and malformed path rules', () => {
  expectCode(() => P.compilePlan(tiny([{ place: 'house', x: 2, y: 2 }, { place: 'tower_brazier', x: 3, y: 3 }])), 'OVERLAP', 'layout[1]');
  expectCode(() => P.compilePlan(tiny([{ place: 'dragon', x: 2, y: 2 }])), 'UNKNOWN_STRUCTURE');
  expectCode(() => P.compilePlan(tiny([{ place: 'flag', x: 1, y: 1, owner: 'pirates' }])), 'UNKNOWN_OWNER');
  expectCode(() => P.compilePlan(tiny([{ rect: { x: 0, y: 0, w: 2, h: 2 }, terrain: 'cheese' }])), 'UNKNOWN_TERRAIN');
  expectCode(() => P.compilePlan(tiny([{ path: { points: [[1, 1], [5, 5]], width: 2 } }])), 'BAD_PATH');
  expectCode(() => P.compilePlan(tiny([{ path: { points: [[1, 1], [4, 1]] } }, { path: { points: [[2, 1], [2, 4]], type: 'road_slate' } }])), 'OVERLAP');
  expectCode(() => P.compilePlan(tiny([
    { place: 'house', x: 5, y: 5 }, { path: { points: [[1, 1], [4, 1]] } }, { path: { points: [[4, 1], [4, 5]], width: 2 } }
  ])), 'OVERLAP');
  expectCode(() => P.compilePlan(tiny([{ camera: { id: 'c', x: 1, y: 1, zoom: 99 } }])), 'BAD_ZOOM');
});

/* ------------------------------- City plan -------------------------------- */
const city = P.compileFile(path.join(KIT, 'city.json'));
const cityBill = P.billFromOps(city.ops);

test('city plan has expected scale, bill, camera, and zero duplicate ids', () => {
  assert.strictEqual(city.ops.length, 795);
  assert.strictEqual(cityBill.structures, 789);
  assert.strictEqual(cityBill.byType.house, 106);
  assert.strictEqual(cityBill.byType.bridge_stone, 3);
  assert.strictEqual(cityBill.byType.gate, 2);
  assert.strictEqual(cityBill.byType.tower_bastion, 6);
  assert.strictEqual(cityBill.byType.tower_ballista, 4);
  assert.deepStrictEqual(cityBill.materials, {
    stone: 398, plank: 324, brick: 106, dressed_stone: 321, iron_ingot: 10, mortar: 26, reinforced_beam: 6
  });
  const ids = city.ops.filter(o => o.op === 'place_structure').map(o => o.id);
  assert.strictEqual(ids.length, new Set(ids).size);
  const cam = city.ops.find(o => o.op === 'set_camera_key').key;
  assert.deepStrictEqual(cam, { id: 'cam_district', t: 0, cmd: 'close', x: 515, y: 242.5, zoom: 1.9, easing: 'hold', label: 'Canal Trade District' });
});

test('city roads, gates, bridges, flags and plazas form one connected passable district', () => {
  const W = 70, H = 45;
  const terrain = new Map();
  const struct = new Map();
  for (const op of city.ops) {
    if (op.op === 'paint_rect') {
      for (let y = op.y0; y <= op.y1; y++) for (let x = op.x0; x <= op.x1; x++) terrain.set(`${x - 480},${y - 220}`, op.terrain);
    } else if (op.op === 'place_structure') {
      for (let y = op.y; y < op.y + op.h; y++) for (let x = op.x; x < op.x + op.w; x++) struct.set(`${x - 480},${y - 220}`, op.type);
    }
  }
  function passable(x, y) {
    const k = `${x},${y}`;
    if (struct.has(k)) return !!Cat.STRUCTURE_BY_ID[struct.get(k)].passable;
    const t = terrain.get(k);
    return !!(t && Cat.TERRAIN_BY_KEY[t].passable);
  }
  const start = '34,0', goal = '34,44';
  assert.ok(passable(34, 0) && passable(34, 44), 'approaches must be walkable');
  const seen = new Set([start]);
  const q = [[34, 0]];
  while (q.length) {
    const [x, y] = q.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, nk = `${nx},${ny}`;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen.has(nk) || !passable(nx, ny)) continue;
      seen.add(nk); q.push([nx, ny]);
    }
  }
  assert.ok(seen.has(goal), 'north gate approach must reach south gate approach');
  for (const op of city.ops) {
    if (op.op !== 'place_structure') continue;
    const def = Cat.STRUCTURE_BY_ID[op.type];
    if (!def.passable) continue;
    for (let y = op.y; y < op.y + op.h; y++) for (let x = op.x; x < op.x + op.w; x++) {
      assert.ok(seen.has(`${x - 480},${y - 220}`), `passable ${op.type} at ${op.id} (${x},${y}) is not reachable from the north approach`);
    }
  }
  assert.ok(seen.has('11,23') && seen.has('57,23'), 'both side bridges are reachable');
});

/* ----------------------------- CLI integration ----------------------------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-kit-test-'));
try {
  test('CLI emits ops JSON and --bill JSON; errors are structured and quiet on stdout', () => {
    const opsFile = path.join(tmp, 'ops.json');
    let r = run(['kit/plan.cjs', 'kit/city.json']);
    assert.strictEqual(r.status, 0, r.stderr);
    const payload = JSON.parse(r.stdout);
    assert.ok(Array.isArray(payload.ops) && payload.ops.length === 795);
    fs.writeFileSync(opsFile, r.stdout);

    r = run(['kit/plan.cjs', 'kit/city.json', '--bill']);
    assert.strictEqual(r.status, 0, r.stderr);
    const billOut = JSON.parse(r.stdout);
    assert.deepStrictEqual(billOut.bill, cityBill);

    r = run(['kit/plan.cjs', 'kit/city.json', '--max-ops', '10']);
    assert.strictEqual(r.status, 1);
    assert.strictEqual(r.stdout, '');
    assert.strictEqual(JSON.parse(r.stderr).errors[0].code, 'OPS_LIMIT');

    r = run(['kit/plan.cjs', 'kit/city.json', '--bogus']);
    assert.strictEqual(r.status, 2);
    assert.strictEqual(JSON.parse(r.stderr).errors[0].code, 'USAGE');

    const badJson = path.join(tmp, 'bad.json');
    fs.writeFileSync(badJson, '{ nope');
    r = run(['kit/plan.cjs', badJson]);
    assert.strictEqual(r.status, 1);
    assert.strictEqual(r.stdout, '');
    assert.strictEqual(JSON.parse(r.stderr).errors[0].code, 'BAD_JSON');
  });

  test('negative example plans fail with stable codes', () => {
    const expected = {
      'prototype-key.json': 'FORBIDDEN_KEY',
      'recursion.json': 'MODULE_RECURSION',
      'grid-limit.json': 'LIMIT_EXCEEDED',
      'out-of-frame.json': 'OUT_OF_FRAME',
      'overlap.json': 'OVERLAP',
      'code-key.json': 'UNKNOWN_KEY'
    };
    for (const [file, code] of Object.entries(expected)) {
      const r = run(['kit/plan.cjs', path.join(KIT, 'examples', 'negative', file)]);
      assert.strictEqual(r.status, 1, `${file} must exit 1`);
      assert.strictEqual(r.stdout, '', `${file} must not write partial ops`);
      assert.strictEqual(JSON.parse(r.stderr).errors[0].code, code, file);
    }
  });

  test('real cli.js apply succeeds atomically, charges catalog stock, and validates', () => {
    const baseFile = path.join(ROOT, 'examples', 'base.json');
    const opsFile = path.join(tmp, 'city_ops.json');
    const outFile = path.join(tmp, 'city_scene.json');
    const opsRun = run(['kit/plan.cjs', 'kit/city.json']);
    assert.strictEqual(opsRun.status, 0, opsRun.stderr);
    fs.writeFileSync(opsFile, opsRun.stdout);

    const base = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
    assert.strictEqual(base.settings.sandbox, false, 'game cost checks must be active');
    const apply = run(['cli.js', 'apply', baseFile, '--ops', opsFile, '--out', outFile]);
    assert.strictEqual(apply.status, 0, apply.stderr + apply.stdout);
    const applyRes = JSON.parse(apply.stdout);
    assert.strictEqual(applyRes.ok, true);
    assert.strictEqual(applyRes.applied, 795);

    const val = run(['cli.js', 'validate', outFile]);
    assert.strictEqual(val.status, 0, val.stdout + val.stderr);
    assert.strictEqual(JSON.parse(val.stdout).ok, true);

    const scene = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert.strictEqual(scene.structures.length, 789);
    assert.strictEqual(scene.cellEdits.length, 3150);
    for (const [item, qty] of Object.entries(cityBill.materials)) {
      assert.strictEqual(scene.inventory[item], base.inventory[item] - qty, `game must deduct ${item} by catalog cost`);
    }
    assert.strictEqual(scene.cameraKeys.length, 1);
    assert.deepStrictEqual([scene.cameraKeys[0].x, scene.cameraKeys[0].y], [515, 242.5]);

    // Atomic failure: running the same paid batch again must hit INSUFFICIENT_MATERIALS and leave no output.
    const failOut = path.join(tmp, 'should_not_exist.json');
    const again = run(['cli.js', 'apply', outFile, '--ops', opsFile, '--out', failOut]);
    assert.strictEqual(again.status, 1);
    assert.strictEqual(fs.existsSync(failOut), false);
    assert.ok(JSON.parse(again.stdout).errors.some(e => e.code === 'INSUFFICIENT_MATERIALS' || e.code === 'DUP_ID'));
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures.length) {
  for (const f of failures) console.error(`FAIL ${f.name}\n  ${f.error && f.error.stack ? f.error.stack.split('\n').slice(0, 4).join('\n  ') : f.error}`);
  console.error(`\n${passed} passed, ${failures.length} failed`);
  process.exitCode = 1;
} else {
  console.log(`ok - ${passed} tests passed`);
}
