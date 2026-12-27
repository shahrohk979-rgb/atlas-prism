'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const srcDir = path.resolve(process.argv[2] || './harvest');
const Schema = require(path.join(srcDir, 'schema.js'));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function makeWorld(resource) {
  return { w: 4, h: 4, resource: Uint8Array.from(resource) };
}

function sceneAt(x, y, edits) {
  const s = Schema.makeEmptyScene();
  s.cellEdits = edits || [];
  return s;
}

function snapshot(scene, world) {
  return {
    scene: JSON.stringify(scene),
    world: Array.from(world.resource),
  };
}

test('cellEdit resource overrides world.resource and leaves inputs unchanged', () => {
  const scene = sceneAt(1, 1);
  const world = makeWorld([1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  const before = snapshot(scene, world);
  const r = Schema.applyBatchOps(scene, [{ op: 'harvest', x: 1, y: 1 }], { world });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.scene.inventory.stone, scene.inventory.stone + 3);
  assert.equal(r.scene.inventory.wood, scene.inventory.wood);
  assert.deepEqual(snapshot(scene, world), before);
});

test('set_cell then harvest in same batch uses pending resource', () => {
  const scene = sceneAt(2, 2);
  const world = makeWorld(new Array(16).fill(1));
  const before = snapshot(scene, world);
  const r = Schema.applyBatchOps(scene, [
    { op: 'set_cell', x: 2, y: 2, terrain: 'grass', resource: 'gold' },
    { op: 'harvest', x: 2, y: 2 },
  ], { world });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.scene.inventory.gold, scene.inventory.gold + 1);
  assert.deepEqual(snapshot(scene, world), before);
});

test('latest non-null resource in cellEdits wins and zero depletes', () => {
  const scene = sceneAt(0, 0, [
    [0, 0, null, null, 3],
    [0, 0, null, null, null],
  ]);
  const world = makeWorld(new Array(16).fill(1));
  const r = Schema.applyBatchOps(scene, [{ op: 'harvest', x: 0, y: 0 }], { world });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.scene.inventory.earth, scene.inventory.earth + 3);
  assert.equal(r.scene.inventory.wood, scene.inventory.wood);

  const depleted = sceneAt(0, 0, [[0, 0, null, null, 0]]);
  const before = snapshot(depleted, world);
  const d = Schema.applyBatchOps(depleted, [{ op: 'harvest', x: 0, y: 0 }], { world });
  assert.equal(d.ok, false);
  assert.equal(d.scene, null);
  assert.equal(d.applied, 0);
  assert.ok(d.errors.some(e => e.code === 'NO_RESOURCE'));
  assert.deepEqual(snapshot(depleted, world), before);
});

test('null resource edit falls back to world.resource', () => {
  const scene = sceneAt(3, 0, [[3, 0, 1, null, null]]);
  const world = makeWorld(new Array(16).fill(2));
  const r = Schema.applyBatchOps(scene, [{ op: 'harvest', x: 3, y: 0 }], { world });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.scene.inventory.stone, scene.inventory.stone + 3);
});

test('duplicate harvest batch rejected atomically with NO_RESOURCE', () => {
  const scene = sceneAt(1, 0, []);
  const world = makeWorld(new Array(16).fill(1));
  const before = snapshot(scene, world);
  const ops = [
    { op: 'set_inventory', item: 'plank', qty: 41 },
    { op: 'harvest', x: 1, y: 0 },
    { op: 'harvest', x: 1, y: 0 },
  ];
  const r = Schema.applyBatchOps(scene, ops, { world });
  assert.equal(r.ok, false);
  assert.equal(r.scene, null);
  assert.equal(r.applied, 0);
  assert.deepEqual(r.log, []);
  assert.ok(r.errors.some(e => e.code === 'NO_RESOURCE' && e.path === 'ops[2]'));
  assert.deepEqual(snapshot(scene, world), before);

  // A later world harvest is also already depleted by the earlier op.
  const cross = Schema.applyBatchOps(scene, [
    { op: 'set_cell', x: 1, y: 0, terrain: 'grass', resource: 'wood' },
    { op: 'harvest', x: 1, y: 0 },
    { op: 'harvest', x: 1, y: 0 },
  ], { world });
  assert.equal(cross.ok, false);
  assert.ok(cross.errors.some(e => e.code === 'NO_RESOURCE' && e.path === 'ops[2]'));
  assert.deepEqual(snapshot(scene, world), before);
});

let failed = 0;
for (const t of tests) {
  try {
    t.fn();
    console.log('PASS ' + t.name);
  } catch (e) {
    failed++;
    console.log('FAIL ' + t.name + ': ' + e.message);
  }
}
console.log(`${tests.length - failed} passed, ${failed} failed, ${tests.length} total`);
process.exit(failed ? 1 : 0);
