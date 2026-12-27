'use strict';
/**
 * Reusable black-box audit for the Ashen Gorge Atlas scene toolchain.
 * Usage: node audit.cjs [srcDir]     (srcDir defaults to ./input)
 * Only public module entrypoints are exercised. No source files are modified.
 */
const assert = require('node:assert/strict');
const path = require('node:path');

const srcDir = path.resolve(process.argv[2] || './input');
let Cat, World, Schema;
try {
  Cat = require(path.join(srcDir, 'catalog.js'));
  World = require(path.join(srcDir, 'world_gen.js'));
  Schema = require(path.join(srcDir, 'schema.js'));
} catch (e) {
  console.error(`FAIL load modules from ${srcDir}: ${e.message}`);
  process.exit(1);
}

const DEFAULT_SEED = 20261201;
const clone = v => JSON.parse(JSON.stringify(v));
const fresh = () => Schema.makeEmptyScene();

function assertValid(scene, label = 'scene') {
  const r = Schema.validateScene(scene);
  assert.equal(r.ok, true, `${label} should validate; errors=${JSON.stringify(r.errors)}`);
  return r;
}

function assertErrorShape(errors, label = 'error') {
  assert.ok(Array.isArray(errors) && errors.length > 0, `${label}: expected non-empty errors array`);
  for (const e of errors) {
    assert.equal(typeof e, 'object', `${label}: error must be object`);
    assert.notEqual(e, null, `${label}: error must not be null`);
    assert.equal(typeof e.path, 'string', `${label}: error.path must be string`);
    assert.ok(e.path.length > 0, `${label}: error.path must be non-empty`);
    assert.equal(typeof e.code, 'string', `${label}: error.code must be string`);
    assert.ok(e.code.length > 0, `${label}: error.code must be non-empty`);
    assert.equal(typeof e.message, 'string', `${label}: error.message must be string`);
    assert.ok(e.message.length > 0, `${label}: error.message must be non-empty`);
  }
}

function hasError(result, code, errPath) {
  return result.errors.some(e => e.code === code && (errPath === undefined || e.path === errPath));
}

function assertSceneError(scene, code, errPath, label) {
  let r;
  try {
    r = Schema.validateScene(scene);
  } catch (e) {
    assert.fail(`${label}: validateScene threw instead of returning errors: ${e.message}`);
  }
  assertErrorShape(r.errors, label);
  assert.equal(r.ok, false, `${label}: expected rejection (${code} @ ${errPath})`);
  assert.ok(hasError(r, code, errPath),
    `${label}: expected ${code} at ${errPath}; got ${JSON.stringify(r.errors.map(e => e.code + '@' + e.path))}`);
  return r;
}

function assertBatchRejected(scene, ops, code, errPath, label, opts) {
  const before = JSON.stringify(scene);
  const r = Schema.applyBatchOps(scene, ops, opts);
  assert.equal(r.ok, false, `${label}: expected batch rejection (${code}); got ok=true`);
  assert.equal(r.scene, null, `${label}: rejected batch must return scene=null`);
  assert.equal(r.applied, 0, `${label}: rejected batch must report applied=0`);
  assertErrorShape(r.errors, label);
  assert.ok(hasError(r, code, errPath),
    `${label}: expected ${code} at ${errPath}; got ${JSON.stringify(r.errors.map(e => e.code + '@' + e.path))}`);
  assert.equal(JSON.stringify(scene), before, `${label}: input scene was mutated by rejected batch`);
  return r;
}

function mutation(base, fn) {
  const c = clone(base);
  fn(c);
  return c;
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ---------------------------------------------------------------------------
// World generation and inspection
// ---------------------------------------------------------------------------

test('world generation is deterministic and returns independent typed arrays', () => {
  const a = World.generateWorld(DEFAULT_SEED);
  const b = World.generateWorld(DEFAULT_SEED);
  assert.equal(a.w, Cat.WORLD_W);
  assert.equal(a.h, Cat.WORLD_H);
  assert.equal(a.seed, DEFAULT_SEED);
  for (const k of ['terrain', 'elevation', 'resource', 'owner', 'baseOwner', 'lavaFlow']) {
    assert.ok(a[k] instanceof Uint8Array, `${k} should be Uint8Array`);
    assert.equal(a[k].length, Cat.WORLD_W * Cat.WORLD_H, `${k} length`);
    assert.equal(Buffer.compare(Buffer.from(a[k].buffer, a[k].byteOffset, a[k].byteLength),
      Buffer.from(b[k].buffer, b[k].byteOffset, b[k].byteLength)), 0, `${k} must be identical for same seed`);
  }
  // Base owner is preserved separately from current owner.
  assert.equal(Buffer.compare(Buffer.from(a.owner), Buffer.from(a.baseOwner)), 0);
  // Editing one generated world must not leak into a later generation.
  a.terrain[0] = 14;
  const c = World.generateWorld(DEFAULT_SEED);
  assert.equal(Buffer.compare(Buffer.from(b.terrain), Buffer.from(c.terrain)), 0,
    'mutating one generated world changed a subsequent generation');
});

test('default seed matches explicit canonical seed', () => {
  const d = World.generateWorld();
  const e = World.generateWorld(DEFAULT_SEED);
  assert.equal(Buffer.compare(Buffer.from(d.terrain), Buffer.from(e.terrain)), 0);
  assert.equal(Buffer.compare(Buffer.from(d.resource), Buffer.from(e.resource)), 0);
  assert.equal(Buffer.compare(Buffer.from(d.owner), Buffer.from(e.owner)), 0);
});

test('default world is 1024x512 with real land diversity, two regions, and an ocean strait', () => {
  const w = World.generateWorld(DEFAULT_SEED);
  const empty = fresh();
  const west = World.inspectRegion(w, empty, 48, 42, 446, 472);
  const east = World.inspectRegion(w, empty, 562, 40, 974, 472);
  const strait = World.inspectRegion(w, empty, 470, 40, 554, 472);

  const landKeys = Object.keys(Cat.TERRAIN_BY_KEY).length;
  assert.equal(landKeys, 16, 'catalog should expose 16 terrain types');
  const globalHist = {};
  for (let i = 0; i < w.terrain.length; i++) {
    const key = Cat.TERRAINS[w.terrain[i]].key;
    globalHist[key] = (globalHist[key] || 0) + 1;
  }
  const present = Object.keys(globalHist).length;
  assert.ok(present >= 14, `expected broad terrain diversity across world, found ${present}: ${Object.keys(globalHist)}`);
  for (const required of ['deep_water', 'shallow_water', 'sand', 'grass', 'woodland', 'marsh', 'mountain', 'snow', 'rock', 'ash', 'basalt', 'rust', 'jade', 'lava']) {
    assert.ok(globalHist[required] > 1000, `terrain ${required} should cover substantial area, got ${globalHist[required] || 0}`);
  }
  const landCells = w.terrain.length - (globalHist.deep_water || 0) - (globalHist.shallow_water || 0);
  assert.ok(landCells > 150000, `expected substantial land, got ${landCells}`);

  const landTerrains = hist => Object.keys(hist).filter(k => k !== 'deep_water' && k !== 'shallow_water' && hist[k] > 0);
  const landCount = hist => Object.entries(hist).filter(([k]) => k !== 'deep_water' && k !== 'shallow_water').reduce((s, [, v]) => s + v, 0);
  for (const [name, region] of [['west (Vaelora)', west], ['east (Khar-Vesh)', east]]) {
    assert.ok(landCount(region.terrains) > 50000, `${name} should contain a large landmass, got ${landCount(region.terrains)}`);
    assert.ok(landTerrains(region.terrains).length >= 7,
      `${name} should have diverse land terrain, got ${landTerrains(region.terrains)}`);
  }
  // Distinct regional identity, not two copies of the same biome set.
  assert.equal(west.terrains.lava || 0, 0, 'west region should not contain volcanic lava fields');
  assert.ok((east.terrains.lava || 0) > 5000, 'east region should contain substantial lava');
  assert.ok((east.terrains.basalt || 0) + (east.terrains.ash || 0) + (east.terrains.scorch || 0) > 20000,
    'east region should contain volcanic terrain');
  assert.ok((west.terrains.woodland || 0) + (west.terrains.marsh || 0) > 20000,
    'west region should contain verdant terrain');
  // Region ownership is distinct.
  const topOwner = h => Object.entries(h).sort((a, b) => b[1] - a[1])[0][0];
  assert.equal(topOwner(west.owners), 'emerald', `west dominant owner should be emerald, got ${JSON.stringify(west.owners)}`);
  assert.equal(topOwner(east.owners), 'crimson', `east dominant owner should be crimson, got ${JSON.stringify(east.owners)}`);
  // A mostly deep-water strait separates the two regions.
  const deepFrac = (strait.terrains.deep_water || 0) / strait.cells;
  assert.ok(deepFrac > 0.85, `strait should be mostly deep water, deep fraction=${deepFrac.toFixed(3)}`);
});

test('a different seed changes the map but keeps the two-region, diverse-land contract', () => {
  const a = World.generateWorld(DEFAULT_SEED);
  const seedB = 424242;
  const b = World.generateWorld(seedB);
  const b2 = World.generateWorld(seedB);
  assert.equal(b.seed, seedB);
  assert.equal(Buffer.compare(Buffer.from(b.terrain), Buffer.from(b2.terrain)), 0, 'second seed must also be deterministic');
  let diffTerrain = 0, diffOwner = 0, diffResource = 0;
  for (let i = 0; i < a.terrain.length; i++) {
    if (a.terrain[i] !== b.terrain[i]) diffTerrain++;
    if (a.owner[i] !== b.owner[i]) diffOwner++;
    if (a.resource[i] !== b.resource[i]) diffResource++;
  }
  assert.ok(diffTerrain > 20000, `different seed should visibly change terrain, changed cells=${diffTerrain}`);
  assert.ok(diffOwner > 1000, `different seed should change ownership pattern, changed cells=${diffOwner}`);
  assert.ok(diffResource > 500, `different seed should change resource placement, changed cells=${diffResource}`);

  const empty = fresh();
  const west = World.inspectRegion(b, empty, 48, 42, 446, 472);
  const east = World.inspectRegion(b, empty, 562, 40, 974, 472);
  const strait = World.inspectRegion(b, empty, 470, 40, 554, 472);
  const landKeys = hist => Object.keys(hist).filter(k => k !== 'deep_water' && k !== 'shallow_water' && hist[k] > 0);
  assert.ok(landKeys(west.terrains).length >= 7, `seed ${seedB}: west land diversity too low: ${landKeys(west.terrains)}`);
  assert.ok(landKeys(east.terrains).length >= 7, `seed ${seedB}: east land diversity too low: ${landKeys(east.terrains)}`);
  assert.ok((east.terrains.lava || 0) > 5000, `seed ${seedB}: east should still contain lava`);
  const topOwner = h => Object.entries(h).sort((x, y) => y[1] - x[1])[0][0];
  assert.equal(topOwner(west.owners), 'emerald', `seed ${seedB}: west ownership`);
  assert.equal(topOwner(east.owners), 'crimson', `seed ${seedB}: east ownership`);
  assert.ok((strait.terrains.deep_water || 0) / strait.cells > 0.85, `seed ${seedB}: strait should remain deep water`);
});

test('valid cell edits change inspection and world data; batch return leaves original scene intact', () => {
  const baseScene = fresh();
  const beforeSnap = JSON.stringify(baseScene);
  const ops = [
    { op: 'set_cell', x: 100, y: 100, terrain: 'woodland', elev: 177, resource: 'gold', owner: 'crimson' },
    { op: 'set_cell', x: 64, y: 64, terrain: 'lava', elev: 48, resource: 'none', owner: 'neutral' },
    { op: 'paint_rect', x0: 300, y0: 300, x1: 302, y1: 301, terrain: 'ruins_floor', elev: 120, resource: 'none', owner: 'neutral' }
  ];
  const r = Schema.applyBatchOps(baseScene, ops);
  assert.equal(r.ok, true, `valid edits should succeed: ${JSON.stringify(r.errors)}`);
  assert.equal(r.applied, ops.length);
  assert.equal(r.errors.length, 0);
  assert.equal(JSON.stringify(baseScene), beforeSnap, 'applyBatchOps must not mutate input scene even on success');
  const scene = r.scene;
  assertValid(scene, 'edited scene');
  assert.equal(scene.cellEdits.length, 8, '2 set_cell edits + 3x2 paint_rect cells expected');

  const w0 = World.generateWorld(DEFAULT_SEED);
  const before100 = World.inspectRegion(w0, baseScene, 100, 100, 100, 100);
  World.applyCellEdits(w0, scene.cellEdits, Schema.resolveTerrainId, Schema.resolveResourceId, Schema.resolveOwnerId);

  const at100 = World.inspectRegion(w0, scene, 100, 100, 100, 100);
  assert.notDeepEqual(at100, before100, 'inspection should change after valid edits');
  assert.equal(at100.terrains.woodland, 1);
  assert.equal(at100.resources.gold, 1);
  assert.equal(at100.owners.crimson, 1);
  const idx100 = 100 * w0.w + 100;
  assert.equal(w0.terrain[idx100], Cat.TERRAIN_BY_KEY.woodland.id);
  assert.equal(w0.elevation[idx100], 177);
  assert.equal(w0.resource[idx100], Cat.RESOURCE_BY_KEY.gold.id);
  assert.equal(w0.owner[idx100], Cat.FACTION_BY_KEY.crimson.id);

  const at64 = World.inspectRegion(w0, scene, 64, 64, 64, 64);
  assert.equal(at64.terrains.lava, 1);
  assert.equal(w0.elevation[64 * w0.w + 64], 48);

  const rect = World.inspectRegion(w0, scene, 300, 300, 302, 301);
  assert.equal(rect.cells, 6);
  assert.equal(rect.terrains.ruins_floor, 6);
  assert.equal(rect.owners.neutral, 6);
  assert.equal(w0.elevation[301 * w0.w + 302], 120);
  // A fresh world generation is unaffected by mutations to the applied world.
  const w1 = World.generateWorld(DEFAULT_SEED);
  assert.equal(w1.terrain[idx100], World.generateWorld(DEFAULT_SEED).terrain[idx100]);
});

test('inspectRegion reports scene structures and groups over edited world cells', () => {
  const r = Schema.applyBatchOps(fresh(), [
    { op: 'set_cell', x: 610, y: 250, terrain: 'basalt', elev: 140, resource: 'coal', owner: 'crimson' },
    { op: 'place_structure', type: 'tower_brazier', x: 610, y: 250, id: 'beacon_1', owner: 'crimson' },
    { op: 'upsert_group', group: { id: 'warband', owner: Cat.FACTION_BY_KEY.crimson.id, count: 12, formation: 'wedge', order: 'march', speed: 1.2, startTime: 0, waypoints: [[620, 260], [640, 270]] } }
  ]);
  assert.equal(r.ok, true, `setup should succeed: ${JSON.stringify(r.errors)}`);
  const w = World.generateWorld(DEFAULT_SEED);
  World.applyCellEdits(w, r.scene.cellEdits, Schema.resolveTerrainId, Schema.resolveResourceId, Schema.resolveOwnerId);
  const info = World.inspectRegion(w, r.scene, 600, 240, 660, 280);
  assert.equal(info.bounds[0], 600);
  assert.equal(info.cells, 61 * 41);
  assert.ok((info.terrains.basalt || 0) >= 1, 'edited basalt cell should be inspected');
  assert.ok((info.resources.coal || 0) >= 1, 'edited coal resource should be inspected');
  const st = info.structures.find(s => s.id === 'beacon_1');
  assert.ok(st, `placed structure should appear in region inspection: ${JSON.stringify(info.structures)}`);
  assert.equal(st.type, 'tower_brazier');
  assert.equal(st.x, 610);
  assert.equal(st.y, 250);
  assert.equal(st.w, 2);
  assert.equal(st.h, 2);
  assert.equal(st.owner, 2);
  assert.equal(st.hp, 340);
  const g = info.groups.find(x => x.id === 'warband');
  assert.ok(g, `upserted group should appear in region inspection: ${JSON.stringify(info.groups)}`);
  assert.equal(g.owner, 2);
  assert.equal(g.count, 12);
  assert.equal(g.formation, 'wedge');
  assert.equal(g.order, 'march');
  assert.deepEqual(g.start, [620, 260]);
  // Outside the region neither entity is reported.
  const far = World.inspectRegion(w, r.scene, 0, 0, 50, 50);
  assert.equal(far.structures.length, 0);
  assert.equal(far.groups.length, 0);
});

// ---------------------------------------------------------------------------
// Valid crafting, building, lifecycle and save/load
// ---------------------------------------------------------------------------

function validBuildOps() {
  return [
    { op: 'set_settings', settings: { sandbox: false } },
    { op: 'craft', recipe: 'plank', count: 3 },
    { op: 'craft', recipe: 'brick' },
    { op: 'place_structure', type: 'house', x: 100, y: 100, id: 'hall_1', owner: 'emerald', label: 'Hall' },
    { op: 'place_structure', type: 'tower_ballista', x: 110, y: 100, id: 'ballista_1', owner: 'amber' },
    { op: 'craft', recipe: 'arcane_core', count: 2 },
    { op: 'stamp_blueprint', blueprint: 'watch_post', x: 200, y: 200, owner: 'cobalt' }
  ];
}

function blueprintCost(blueprint) {
  const total = {};
  for (const item of blueprint.items) {
    const def = Cat.STRUCTURE_BY_ID[item.type];
    assert.ok(def && def.cost, `blueprint item ${item.type} should exist in catalog and define a cost`);
    for (const [k, v] of Object.entries(def.cost)) {
      total[k] = (total[k] || 0) + v;
    }
  }
  return total;
}

test('realistic valid craft/build sequence succeeds and charges materials and costs', () => {
  const base = fresh();
  const snapshot = JSON.stringify(base);
  const r = Schema.applyBatchOps(base, validBuildOps());
  assert.equal(r.ok, true, `valid craft/build should succeed: ${JSON.stringify(r.errors)}`);
  assert.equal(r.applied, validBuildOps().length);
  assert.equal(JSON.stringify(base), snapshot, 'input scene mutated on success');
  const sc = r.scene;
  assertValid(sc, 'crafted/built scene');
  assert.equal(sc.settings.sandbox, false);

  // Expected inventory derived from public catalog data.
  const inv = clone(Cat.DEFAULT_INVENTORY);
  for (const [k, v] of Object.entries(Cat.RECIPE_BY_ID.plank.inputs)) inv[k] -= v * 3;
  for (const [k, v] of Object.entries(Cat.RECIPE_BY_ID.plank.outputs)) inv[k] += v * 3;
  for (const [k, v] of Object.entries(Cat.RECIPE_BY_ID.brick.inputs)) inv[k] -= v;
  for (const [k, v] of Object.entries(Cat.RECIPE_BY_ID.brick.outputs)) inv[k] += v;
  for (const [k, v] of Object.entries(Cat.RECIPE_BY_ID.arcane_core.inputs)) inv[k] -= v * 2;
  for (const [k, v] of Object.entries(Cat.RECIPE_BY_ID.arcane_core.outputs)) inv[k] += v * 2;
  for (const [k, v] of Object.entries(Cat.STRUCTURE_BY_ID.house.cost)) inv[k] -= v;
  for (const [k, v] of Object.entries(Cat.STRUCTURE_BY_ID.tower_ballista.cost)) inv[k] -= v;
  const stampedCost = blueprintCost(Cat.BLUEPRINT_BY_ID.watch_post);
  for (const [k, v] of Object.entries(stampedCost)) inv[k] -= v;
  assert.deepEqual(sc.inventory, inv, 'inventory should reflect recipes and structure costs');
  // Spot checks independent of the derivation loop.
  assert.equal(sc.inventory.wood, Cat.DEFAULT_INVENTORY.wood - 6);
  assert.equal(sc.inventory.plank, Cat.DEFAULT_INVENTORY.plank + 6 - 3 - 1);
  assert.equal(sc.inventory.brick, Cat.DEFAULT_INVENTORY.brick + 2 - 1 - 2);
  assert.equal(sc.inventory.earth, Cat.DEFAULT_INVENTORY.earth - 2);
  assert.equal(sc.inventory.coal, Cat.DEFAULT_INVENTORY.coal - 1 - 2);
  assert.equal(sc.inventory.dressed_stone, Cat.DEFAULT_INVENTORY.dressed_stone - 3 - 3);
  assert.equal(sc.inventory.reinforced_beam, Cat.DEFAULT_INVENTORY.reinforced_beam - 1 - 1);
  assert.equal(sc.inventory.iron_ingot, Cat.DEFAULT_INVENTORY.iron_ingot - 2 - 1 - 1 - 1);
  assert.equal(sc.inventory.crystal, Cat.DEFAULT_INVENTORY.crystal - 4);
  assert.equal(sc.inventory.arcane_core, Cat.DEFAULT_INVENTORY.arcane_core + 2);
  assert.equal(sc.inventory.stone, Cat.DEFAULT_INVENTORY.stone - 1, 'blueprint road should charge stone');
  assert.equal(sc.inventory.mortar, Cat.DEFAULT_INVENTORY.mortar, 'unrelated material should be unchanged');

  // Structures placed directly from catalog cost/HP/model.
  const hall = sc.structures.find(s => s.id === 'hall_1');
  assert.ok(hall, 'hall_1 should exist');
  assert.equal(hall.type, 'house');
  assert.equal(hall.owner, Cat.FACTION_BY_KEY.emerald.id);
  assert.equal(hall.x, 100); assert.equal(hall.y, 100);
  assert.equal(hall.w, Cat.STRUCTURE_BY_ID.house.w);
  assert.equal(hall.h, Cat.STRUCTURE_BY_ID.house.h);
  assert.equal(hall.hp, Cat.STRUCTURE_BY_ID.house.hp);
  assert.equal(hall.maxHp, Cat.STRUCTURE_BY_ID.house.hp);
  assert.equal(hall.label, 'Hall');
  const bal = sc.structures.find(s => s.id === 'ballista_1');
  assert.ok(bal, 'ballista_1 should exist');
  assert.equal(bal.type, 'tower_ballista');
  assert.equal(bal.owner, Cat.FACTION_BY_KEY.amber.id);
  assert.equal(bal.hp, Cat.STRUCTURE_BY_ID.tower_ballista.hp);

  // Blueprint stamp produces every catalog item at documented relative offsets.
  const bp = Cat.BLUEPRINT_BY_ID.watch_post;
  const stamped = sc.structures.filter(s => s.type !== 'house' && !['ballista_1'].includes(s.id) && s.id !== 'hall_1');
  assert.equal(stamped.length, bp.items.length, 'watch_post should add one structure per blueprint item');
  assert.equal(new Set(sc.structures.map(s => s.id)).size, sc.structures.length, 'structure ids must be unique');
  for (let j = 0; j < bp.items.length; j++) {
    const it = bp.items[j];
    const def = Cat.STRUCTURE_BY_ID[it.type];
    const match = stamped.find(s => s.x === 200 + it.dx && s.y === 200 + it.dy && s.type === it.type);
    assert.ok(match, `blueprint item ${it.type} at (${200 + it.dx},${200 + it.dy}) should exist`);
    assert.equal(match.w, it.w || def.w);
    assert.equal(match.h, it.h || def.h);
    assert.equal(match.owner, Cat.FACTION_BY_KEY.cobalt.id);
    assert.equal(match.hp, def.hp);
  }
  assert.equal(sc.structures.length, 2 + bp.items.length);
  assert.equal(sc.cellEdits.length, 0, 'craft/build alone should not add cell edits');
});

test('watch_post stamp charges summed catalog cost when house and tower_ballista already exist', () => {
  const base = fresh();
  base.settings.sandbox = false;
  const existing = Schema.applyBatchOps(base, [
    { op: 'place_structure', type: 'house', x: 100, y: 100, id: 'existing_house', owner: 'emerald' },
    { op: 'place_structure', type: 'tower_ballista', x: 110, y: 100, id: 'existing_ballista', owner: 'amber' }
  ]);
  assert.equal(existing.ok, true, `placing prerequisite structures failed: ${JSON.stringify(existing.errors)}`);
  const beforeScene = existing.scene;
  const beforeInv = clone(beforeScene.inventory);
  const beforeSnapshot = JSON.stringify(beforeScene);
  const bp = Cat.BLUEPRINT_BY_ID.watch_post;
  const cost = blueprintCost(bp);
  assert.ok(Object.values(cost).some(v => v > 0), 'watch_post should have nonzero catalog cost');

  const stamped = Schema.applyBatchOps(beforeScene, [
    { op: 'stamp_blueprint', blueprint: 'watch_post', x: 200, y: 200, owner: 'cobalt' }
  ]);
  assert.equal(stamped.ok, true, `watch_post stamp should succeed: ${JSON.stringify(stamped.errors)}`);
  assert.equal(JSON.stringify(beforeScene), beforeSnapshot, 'stamp must not mutate input scene');
  const expected = clone(beforeInv);
  for (const [k, v] of Object.entries(cost)) {
    expected[k] -= v;
    assert.equal(stamped.scene.inventory[k], expected[k], `watch_post should charge ${v} ${k}`);
  }
  assert.deepEqual(stamped.scene.inventory, expected, 'watch_post stamp should be charged in full');
  assert.notDeepEqual(stamped.scene.inventory, beforeInv, 'watch_post stamp must not be free');
  for (const id of ['existing_house', 'existing_ballista']) {
    assert.ok(stamped.scene.structures.some(s => s.id === id), `${id} should remain after stamp`);
  }
  assert.equal(stamped.scene.structures.length, 2 + bp.items.length,
    'watch_post should add all blueprint items alongside existing structures');
});

test('craft without explicit count defaults to one valid batch and sandbox mode bypasses costs', () => {
  const sandbox = fresh();
  assert.equal(sandbox.settings.sandbox, true);
  const free = Schema.applyBatchOps(sandbox, [{ op: 'place_structure', type: 'keep', x: 400, y: 200, id: 'sandbox_keep', owner: 1 }]);
  assert.equal(free.ok, true, `sandbox build should succeed: ${JSON.stringify(free.errors)}`);
  assert.deepEqual(free.scene.inventory, sandbox.inventory, 'sandbox build should not charge inventory');
  assert.equal(free.scene.structures[0].hp, Cat.STRUCTURE_BY_ID.keep.hp);

  const paid = fresh();
  paid.settings.sandbox = false;
  const r = Schema.applyBatchOps(paid, [{ op: 'craft', recipe: 'plank' }]);
  assert.equal(r.ok, true, `single craft should succeed: ${JSON.stringify(r.errors)}`);
  assert.equal(r.scene.inventory.wood, Cat.DEFAULT_INVENTORY.wood - 2);
  assert.equal(r.scene.inventory.plank, Cat.DEFAULT_INVENTORY.plank + 2);
});

test('insufficient materials and invalid recipe reject atomically without spending inventory', () => {
  const paid = fresh();
  paid.settings.sandbox = false;
  const poor = clone(paid);
  poor.inventory.plank = 0;
  const r = Schema.applyBatchOps(poor, [
    { op: 'craft', recipe: 'plank' },
    { op: 'place_structure', type: 'house', x: 100, y: 100, id: 'cannot_afford' }
  ]);
  assert.equal(r.ok, false);
  assert.equal(r.scene, null);
  assert.equal(r.applied, 0);
  assertErrorShape(r.errors);
  assert.ok(hasError(r, 'INSUFFICIENT_MATERIALS'), `expected INSUFFICIENT_MATERIALS, got ${JSON.stringify(r.errors)}`);
  assert.deepEqual(poor.inventory, Object.assign(clone(Cat.DEFAULT_INVENTORY), { plank: 0 }),
    'failed craft/build must not partially spend or grant materials');

  assertBatchRejected(paid, [{ op: 'craft', recipe: 'plank' }, { op: 'craft', recipe: 'unobtainium_sword' }],
    'UNKNOWN_RECIPE', 'ops[1]', 'unknown recipe after valid craft');
});

test('structure update/remove, group and camera wiring work through valid ops', () => {
  const setup = Schema.applyBatchOps(fresh(), [
    { op: 'upsert_group', group: { id: 'g1', owner: 1, count: 8, formation: 'line', order: 'hold', speed: 0.8, waypoints: [[50, 50], [60, 50]] } },
    { op: 'place_structure', type: 'tower_brazier', x: 100, y: 100, id: 'beacon_a', owner: 1 }
  ]);
  assert.equal(setup.ok, true, `setup failed: ${JSON.stringify(setup.errors)}`);
  const r = Schema.applyBatchOps(setup.scene, [
    { op: 'update_structure', id: 'beacon_a', patch: { hp: 120, owner: 'cobalt', x: 102, y: 104, facing: 90, label: 'Echo' } },
    { op: 'set_camera_key', key: { id: 'cam_follow', t: 5, cmd: 'follow', targetGroupId: 'g1', x: 100, y: 100, zoom: 1.25, easing: 'smooth' } },
    { op: 'set_camera_key', key: { id: 'cam_wide', t: 1, cmd: 'wide', x: 512, y: 256, zoom: 0.16, easing: 'smooth' } },
    { op: 'set_inventory', item: 'gold', qty: 99 },
    { op: 'upsert_group', group: { id: 'g1', owner: 2, count: 20, formation: 'wedge', order: 'march', speed: 1.5, waypoints: [[620, 260]] } },
    { op: 'remove_camera_key', id: 'cam_0' }
  ]);
  assert.equal(r.ok, true, `lifecycle ops should succeed: ${JSON.stringify(r.errors)}`);
  const sc = r.scene;
  assertValid(sc, 'lifecycle scene');
  const st = sc.structures.find(s => s.id === 'beacon_a');
  assert.equal(st.hp, 120);
  assert.equal(st.owner, Cat.FACTION_BY_KEY.cobalt.id);
  assert.equal(st.x, 102); assert.equal(st.y, 104);
  assert.equal(st.facing, 90);
  assert.equal(st.label, 'Echo');
  assert.equal(sc.groups.length, 1);
  assert.equal(sc.groups[0].count, 20);
  assert.equal(sc.groups[0].owner, 2);
  assert.equal(sc.groups[0].formation, 'wedge');
  assert.equal(sc.groups[0].order, 'march');
  assert.deepEqual(sc.groups[0].waypoints, [[620, 260]]);
  assert.equal(sc.inventory.gold, 99);
  assert.deepEqual(sc.cameraKeys.map(k => k.id), ['cam_wide', 'cam_follow'], 'camera keys should be sorted by time');
  const follow = sc.cameraKeys.find(k => k.id === 'cam_follow');
  assert.equal(follow.cmd, 'follow');
  assert.equal(follow.targetGroupId, 'g1');
  assert.equal(follow.zoom, 1.25);

  const removed = Schema.applyBatchOps(sc, [
    { op: 'remove_structure', id: 'beacon_a' },
    { op: 'remove_camera_key', id: 'cam_follow' },
    { op: 'remove_group', id: 'g1' }
  ]);
  assert.equal(removed.ok, true, `removal should succeed once camera follow is gone: ${JSON.stringify(removed.errors)}`);
  assert.equal(removed.scene.structures.length, 0);
  assert.equal(removed.scene.groups.length, 0);
  assert.deepEqual(removed.scene.cameraKeys.map(k => k.id), ['cam_wide']);

  // Removing a camera key currently followed by another key should not validate.
  assertBatchRejected(sc, [{ op: 'remove_group', id: 'g1' }], 'UNKNOWN_GROUP', undefined,
    'removing group still referenced by camera follow');
});

test('save/load JSON round-trip preserves scene validity and behavior', () => {
  const built = Schema.applyBatchOps(fresh(), validBuildOps());
  assert.equal(built.ok, true, `build failed: ${JSON.stringify(built.errors)}`);
  const original = built.scene;
  const raw = JSON.stringify(original);
  const loaded = JSON.parse(raw);
  assert.deepEqual(loaded, original, 'JSON round-trip should preserve all scene data');
  assert.equal(JSON.stringify(loaded), raw, 'serialization should be stable after load');
  assertValid(loaded, 'loaded scene');
  const reserialized = JSON.stringify(loaded);
  assert.equal(reserialized, raw, 'save after load should be byte-stable');

  // Loaded scene can be edited further through the public transaction engine.
  const continued = Schema.applyBatchOps(loaded, [
    { op: 'update_structure', id: 'hall_1', patch: { hp: 111 } },
    { op: 'set_camera_key', key: { id: 'cam_loaded', t: 3, cmd: 'pan', x: 200, y: 200, zoom: 0.5, easing: 'linear' } }
  ]);
  assert.equal(continued.ok, true, `loaded scene should accept valid edits: ${JSON.stringify(continued.errors)}`);
  assert.equal(continued.scene.structures.find(s => s.id === 'hall_1').hp, 111);
  assert.ok(continued.scene.cameraKeys.some(k => k.id === 'cam_loaded'));
  assert.equal(JSON.stringify(loaded), raw, 'editing loaded scene must not mutate it');

  // Cell edits saved inside a scene can rebuild inspected world state after load.
  const edited = Schema.applyBatchOps(fresh(), [
    { op: 'set_cell', x: 80, y: 90, terrain: 'jade', elev: 133, resource: 'crystal', owner: 'emerald' }
  ]);
  assert.equal(edited.ok, true);
  const reloaded = JSON.parse(JSON.stringify(edited.scene));
  const w = World.generateWorld(reloaded.seed);
  World.applyCellEdits(w, reloaded.cellEdits, Schema.resolveTerrainId, Schema.resolveResourceId, Schema.resolveOwnerId);
  const info = World.inspectRegion(w, reloaded, 80, 90, 80, 90);
  assert.equal(info.terrains.jade, 1);
  assert.equal(info.resources.crystal, 1);
  assert.equal(info.owners.emerald, 1);
  assert.equal(w.elevation[90 * w.w + 80], 133);
});

// ---------------------------------------------------------------------------
// Atomic transaction failures
// ---------------------------------------------------------------------------

test('mixed valid+invalid op transaction is rejected with original scene untouched', () => {
  const scene = fresh();
  scene.settings.sandbox = false;
  const before = JSON.stringify(scene);
  const ops = [
    { op: 'craft', recipe: 'plank', count: 2 },                       // valid
    { op: 'set_cell', x: 20, y: 20, terrain: 'marsh', elev: 60 },     // valid
    { op: 'place_structure', type: 'house', x: 1023, y: 500, id: 'bad' }, // invalid: out of bounds
    { op: 'set_inventory', item: 'wood', qty: 1 }                     // valid but must not apply
  ];
  const r = Schema.applyBatchOps(scene, ops);
  assert.equal(r.ok, false);
  assert.equal(r.scene, null, 'failed batch must not expose partially built scene');
  assert.equal(r.applied, 0);
  assert.deepEqual(r.log, [], 'failed batch must not report applied log');
  assertErrorShape(r.errors);
  assert.ok(hasError(r, 'OUT_OF_BOUNDS', 'ops[2]'), `expected OUT_OF_BOUNDS at ops[2], got ${JSON.stringify(r.errors)}`);
  assert.equal(JSON.stringify(scene), before, 'original scene mutated by failed mixed transaction');
  assert.deepEqual(scene.inventory, Cat.DEFAULT_INVENTORY, 'inventory must be untouched after failed mixed op');
});

test('final-validation failure in transaction rolls back all earlier valid ops', () => {
  const setup = Schema.applyBatchOps(fresh(), [
    { op: 'set_inventory', item: 'gold', qty: 50 },
    { op: 'place_structure', type: 'tower_brazier', x: 100, y: 100, id: 'target_tower', owner: 1 }
  ]);
  assert.equal(setup.ok, true);
  const scene = setup.scene;
  const before = JSON.stringify(scene);

  // Op-level checks pass (structure exists, patch is object), but final hp is invalid.
  const r = Schema.applyBatchOps(scene, [
    { op: 'set_inventory', item: 'gold', qty: 1 },
    { op: 'set_cell', x: 20, y: 20, terrain: 'lava', elev: 48 },
    { op: 'update_structure', id: 'target_tower', patch: { hp: -5, label: 'Broken' } }
  ]);
  assert.equal(r.ok, false, 'final validation should reject negative hp and roll back');
  assert.equal(r.scene, null);
  assert.equal(r.applied, 0);
  assert.deepEqual(r.log, []);
  assertErrorShape(r.errors);
  assert.ok(r.errors.some(e => e.code === 'BAD_HP' && /hp/.test(e.path)),
    `expected BAD_HP error, got ${JSON.stringify(r.errors)}`);
  assert.equal(JSON.stringify(scene), before, 'scene mutated despite final-validation rollback');

  // Post-validation atomic rollback via an op that produces an invalid cross-reference.
  const camScene = fresh();
  const camBefore = JSON.stringify(camScene);
  const bad = Schema.applyBatchOps(camScene, [
    { op: 'set_cell', x: 10, y: 10, terrain: 'grass' },
    { op: 'set_camera_key', key: { id: 'dangling', t: 2, cmd: 'follow', targetGroupId: 'ghost', x: 512, y: 256, zoom: 0.5 } }
  ]);
  assert.equal(bad.ok, false);
  assert.equal(bad.scene, null);
  assert.equal(bad.applied, 0);
  assertErrorShape(bad.errors);
  assert.ok(bad.errors.some(e => e.code === 'UNKNOWN_GROUP'), `expected UNKNOWN_GROUP, got ${JSON.stringify(bad.errors)}`);
  assert.equal(JSON.stringify(camScene), camBefore);
  assert.deepEqual(camScene.cellEdits, [], 'earlier set_cell must roll back with failed camera key');

  // Changing coordinates/bounds via update_structure must also fail final validation.
  const moved = Schema.applyBatchOps(scene, [
    { op: 'update_structure', id: 'target_tower', patch: { x: 1023 } }
  ]);
  assert.equal(moved.ok, false);
  assert.equal(moved.scene, null);
  assertErrorShape(moved.errors);
  assert.ok(moved.errors.some(e => e.code === 'OUT_OF_BOUNDS'), `expected OUT_OF_BOUNDS, got ${JSON.stringify(moved.errors)}`);
  assert.equal(JSON.stringify(scene), before);
});

test('invalid craft counts must be rejected, not silently coerced (KNOWN ISSUE)', () => {
  for (const badCount of [0, -3, 1.5, '2']) {
    const scene = fresh();
    scene.settings.sandbox = false;
    const before = JSON.stringify(scene);
    const r = Schema.applyBatchOps(scene, [{ op: 'craft', recipe: 'plank', count: badCount }]);
    assert.equal(r.ok, false,
      `craft count=${JSON.stringify(badCount)} was accepted (ok=true); expected validation error. ` +
      `Recipe inputs ${JSON.stringify(r.scene && r.scene.inventory)} would have been charged as if count=1.`);
    assert.equal(r.scene, null);
    assert.equal(r.applied, 0);
    assertErrorShape(r.errors);
    assert.equal(JSON.stringify(scene), before);
  }
});

test('blueprint stamping must not bypass material costs when sandbox is disabled (KNOWN ISSUE)', () => {
  const paid = fresh();
  paid.settings.sandbox = false;
  paid.inventory = Object.assign(clone(Cat.DEFAULT_INVENTORY), { dressed_stone: 0 });
  // Baseline: placing the keep directly is correctly rejected for missing dressed_stone.
  const direct = Schema.applyBatchOps(paid, [
    { op: 'place_structure', type: 'keep', x: 200, y: 200, id: 'paid_keep', owner: 1 }
  ]);
  assert.equal(direct.ok, false, 'direct keep placement should be unaffordable in this fixture');
  assertErrorShape(direct.errors, 'direct keep');
  assert.ok(hasError(direct, 'INSUFFICIENT_MATERIALS'), `expected INSUFFICIENT_MATERIALS for direct keep, got ${JSON.stringify(direct.errors)}`);
  // The same scene stamps a citadel containing a keep and many other paid structures for free.
  const beforeInv = JSON.parse(JSON.stringify(paid.inventory));
  const stamped = Schema.applyBatchOps(paid, [
    { op: 'stamp_blueprint', blueprint: 'citadel_compound', x: 200, y: 200, owner: 1 }
  ]);
  const freeCount = stamped.scene ? stamped.scene.structures.length : 0;
  const invUnchanged = stamped.scene ? JSON.stringify(stamped.scene.inventory) === JSON.stringify(beforeInv) : true;
  assert.equal(stamped.ok, false,
    `stamp_blueprint accepted with sandbox=false and dressed_stone=0, adding ${freeCount} paid structures ` +
    `(including a keep); inventory unchanged=${invUnchanged}; expected rejection like direct placement`);
});

test('fractional inventory quantities must be rejected per schema contract (KNOWN ISSUE)', () => {
  const scene = mutation(fresh(), s => { s.inventory.plank = 1.5; });
  assertSceneError(scene, 'BAD_QTY', 'inventory.plank', 'fractional starting inventory');
  const r = Schema.applyBatchOps(fresh(), [{ op: 'set_inventory', item: 'plank', qty: 1.5 }]);
  assert.equal(r.ok, false, 'set_inventory qty=1.5 was accepted; schema documents integer quantities');
});

test('batch op errors are stable and reject atomically across common bad inputs', () => {
  assertBatchRejected(fresh(), 'not-an-array', 'BAD_OPS', 'ops', 'non-array ops');
  assertBatchRejected(fresh(), { ops: [] }, 'BAD_OPS', 'ops', 'object payload instead of array');

  const cases = [
    ['null operation', null, 'BAD_OP', 'ops[0]'],
    ['missing op name', { x: 1, y: 1 }, 'BAD_OP', 'ops[0]'],
    ['unknown operation', { op: 'terraform_everything' }, 'UNKNOWN_OP', 'ops[0]'],
    ['set_cell out of bounds', { op: 'set_cell', x: 2000, y: 10, terrain: 'grass' }, 'OUT_OF_BOUNDS', 'ops[0]'],
    ['set_cell negative coord', { op: 'set_cell', x: -1, y: 10, terrain: 'grass' }, 'OUT_OF_BOUNDS', 'ops[0]'],
    ['set_cell unknown terrain', { op: 'set_cell', x: 10, y: 10, terrain: 'plasma' }, 'UNKNOWN_TERRAIN', 'ops[0]'],
    ['set_cell bad elevation', { op: 'set_cell', x: 10, y: 10, terrain: 'grass', elev: 999 }, 'BAD_ELEV', undefined],
    ['set_cell unknown resource', { op: 'set_cell', x: 10, y: 10, terrain: 'grass', resource: 'mithril' }, 'UNKNOWN_RESOURCE', 'ops[0]'],
    ['set_cell unknown owner', { op: 'set_cell', x: 10, y: 10, terrain: 'grass', owner: 'pirates' }, 'UNKNOWN_OWNER', 'ops[0]'],
    ['paint_rect inverted', { op: 'paint_rect', x0: 20, y0: 20, x1: 10, y1: 10, terrain: 'sand' }, 'BAD_RECT', 'ops[0]'],
    ['paint_rect out of bounds', { op: 'paint_rect', x0: 1000, y0: 10, x1: 1100, y1: 10, terrain: 'sand' }, 'BAD_RECT', 'ops[0]'],
    ['paint_rect too large', { op: 'paint_rect', x0: 0, y0: 0, x1: 64, y1: 64, terrain: 'grass' }, 'RECT_TOO_LARGE', 'ops[0]'],
    ['place unknown structure', { op: 'place_structure', type: 'death_star', x: 10, y: 10 }, 'UNKNOWN_STRUCTURE', 'ops[0]'],
    ['place out of bounds', { op: 'place_structure', type: 'house', x: 1023, y: 10 }, 'OUT_OF_BOUNDS', 'ops[0]'],
    ['place unknown owner', { op: 'place_structure', type: 'house', x: 10, y: 10, owner: 'pirates' }, 'UNKNOWN_OWNER', 'ops[0]'],
    ['remove missing structure', { op: 'remove_structure', id: 'does_not_exist' }, 'NOT_FOUND', 'ops[0]'],
    ['update missing structure', { op: 'update_structure', id: 'does_not_exist', patch: { hp: 1 } }, 'NOT_FOUND', 'ops[0]'],
    ['stamp unknown blueprint', { op: 'stamp_blueprint', blueprint: 'no_such_plan', x: 100, y: 100 }, 'UNKNOWN_BLUEPRINT', 'ops[0]'],
    ['stamp blueprint out of bounds', { op: 'stamp_blueprint', blueprint: 'watch_post', x: 1023, y: 100 }, 'OUT_OF_BOUNDS', 'ops[0]'],
    ['upsert_group malformed', { op: 'upsert_group', group: null }, 'BAD_GROUP', 'ops[0]'],
    ['upsert_group invalid count', { op: 'upsert_group', group: { id: 'g', owner: 1, count: 0, formation: 'wedge', order: 'march', speed: 1, waypoints: [[10, 10]] } }, 'BAD_COUNT', undefined],
    ['remove missing group', { op: 'remove_group', id: 'ghost_group' }, 'NOT_FOUND', 'ops[0]'],
    ['set_camera_key malformed', { op: 'set_camera_key', key: { t: 0 } }, 'BAD_CAM_KEY', 'ops[0]'],
    ['remove missing camera key', { op: 'remove_camera_key', id: 'ghost_cam' }, 'NOT_FOUND', 'ops[0]'],
    ['set_inventory negative', { op: 'set_inventory', item: 'wood', qty: -5 }, 'BAD_INVENTORY', 'ops[0]'],
    ['set_inventory unknown item', { op: 'set_inventory', item: 'unobtainium', qty: 5 }, 'UNKNOWN_ITEM', undefined],
    ['craft unknown recipe', { op: 'craft', recipe: 'unobtainium_sword' }, 'UNKNOWN_RECIPE', 'ops[0]'],
    ['harvest without world', { op: 'harvest', x: 10, y: 10 }, 'NO_RESOURCE', 'ops[0]']
  ];
  for (const [label, op, code, errPath] of cases) {
    assertBatchRejected(fresh(), [op], code, errPath, label);
  }

  // A valid leading op must not commit when a later op is unknown/malformed.
  assertBatchRejected(fresh(), [
    { op: 'set_cell', x: 10, y: 10, terrain: 'grass', elev: 90 },
    { op: 'bogus', x: 1 }
  ], 'UNKNOWN_OP', 'ops[1]', 'valid op followed by unknown op');
  assertBatchRejected(fresh(), [
    { op: 'craft', recipe: 'plank', count: 2 },
    null
  ], 'BAD_OP', 'ops[1]', 'valid craft followed by null op');

  // Non-array ops even after a valid scene must not alter the scene.
  const scene = fresh();
  const before = JSON.stringify(scene);
  const r = Schema.applyBatchOps(scene, null);
  assert.equal(r.ok, false);
  assert.ok(hasError(r, 'BAD_OPS', 'ops'));
  assert.equal(JSON.stringify(scene), before);
});

test('duplicate ids and invalid pre-existing base scenes are rejected before applying ops', () => {
  const dup = fresh();
  const r1 = Schema.applyBatchOps(dup, [
    { op: 'place_structure', type: 'house', x: 100, y: 100, id: 'dup_house' },
    { op: 'place_structure', type: 'house', x: 120, y: 100, id: 'dup_house' }
  ]);
  assert.equal(r1.ok, false);
  assertErrorShape(r1.errors);
  assert.ok(hasError(r1, 'DUP_ID'), `expected DUP_ID, got ${JSON.stringify(r1.errors)}`);
  assert.equal(r1.scene, null);

  const badBase = mutation(fresh(), s => { s.seed = -7; });
  const snap = JSON.stringify(badBase);
  const r2 = Schema.applyBatchOps(badBase, [{ op: 'set_inventory', item: 'gold', qty: 999 }]);
  assert.equal(r2.ok, false, 'invalid base scene must be rejected');
  assert.equal(r2.scene, null);
  assert.equal(r2.applied, 0);
  assertErrorShape(r2.errors);
  assert.ok(r2.errors.some(e => e.code === 'BAD_SEED'), `expected BAD_SEED on invalid base, got ${JSON.stringify(r2.errors)}`);
  assert.equal(JSON.stringify(badBase), snap);
});

test('custom valid worldSize is honored by bounds validation after camera is placed in-world', () => {
  const small = fresh();
  small.worldSize = [64, 64];
  small.cameraKeys = [{ id: 'cam_0', t: 0, cmd: 'wide', x: 32, y: 32, zoom: 0.5, easing: 'smooth', label: 'Small' }];
  assertValid(small, 'small custom world');
  const ok = Schema.applyBatchOps(small, [
    { op: 'set_cell', x: 63, y: 63, terrain: 'grass', elev: 80 },
    { op: 'place_structure', type: 'house', x: 62, y: 62, id: 'edge_house' }
  ]);
  assert.equal(ok.ok, true, `in-bounds edits for 64x64 should succeed: ${JSON.stringify(ok.errors)}`);
  assertValid(ok.scene, 'small edited scene');
  assertBatchRejected(small, [{ op: 'set_cell', x: 64, y: 63, terrain: 'grass' }], 'OUT_OF_BOUNDS', 'ops[0]', 'x==worldSize rejected');
  assertBatchRejected(small, [{ op: 'place_structure', type: 'house', x: 63, y: 62, id: 'too_wide' }], 'OUT_OF_BOUNDS', 'ops[0]', 'structure spilling past edge rejected');
  // Direct schema also uses worldSize for cellEdits and structure bounds.
  assertSceneError(mutation(small, s => { s.cellEdits = [[64, 0, 'grass']]; }), 'OUT_OF_BOUNDS', 'cellEdits[0]', 'cellEdit x==64');
  assertSceneError(mutation(small, s => { s.structures = [{ id: 's', type: 'house', x: 63, y: 63, w: 2, h: 2, owner: 1, hp: 10 }]; }),
    'OUT_OF_BOUNDS', 'structures[0].x', 'structure overflow at custom world edge');
});

// ---------------------------------------------------------------------------
// Schema validation error stability
// ---------------------------------------------------------------------------

test('validateScene never throws and returns structured errors for garbage input', () => {
  for (const bad of [null, undefined, 0, 42, 'scene', true, [], [1, 2, 3]]) {
    let r;
    assert.doesNotThrow(() => { r = Schema.validateScene(bad); }, `validateScene threw on ${JSON.stringify(bad)}`);
    assert.equal(r.ok, false, `expected non-object ${JSON.stringify(bad)} to be rejected`);
    assertErrorShape(r.errors, `garbage input ${JSON.stringify(bad)}`);
    assert.equal(r.errors[0].code, 'INVALID_TYPE');
    assert.equal(r.errors[0].path, '$');
  }
  // Malformed object without throwing.
  let r;
  assert.doesNotThrow(() => { r = Schema.validateScene({}); });
  assert.equal(r.ok, false);
  assertErrorShape(r.errors, 'empty object');
  for (const code of ['MISSING_ID', 'BAD_SEED', 'BAD_DURATION', 'BAD_TYPE']) {
    assert.ok(r.errors.some(e => e.code === code), `empty object should report ${code}, got ${JSON.stringify(r.errors.map(e => e.code))}`);
  }
});

test('schema errors are stable for identity, seed, duration, worldSize, inventory and container types', () => {
  const base = fresh();
  assertValid(base, 'base scene');

  const cases = [
    ['wrong schema version', s => { s.schema = 'ashen-atlas-scene/v2'; }, 'BAD_SCHEMA', 'schema'],
    ['missing id', s => { s.id = ''; }, 'MISSING_ID', 'id'],
    ['non-string id', s => { s.id = 17; }, 'MISSING_ID', 'id'],
    ['negative seed', s => { s.seed = -1; }, 'BAD_SEED', 'seed'],
    ['fractional seed', s => { s.seed = 12.5; }, 'BAD_SEED', 'seed'],
    ['string seed', s => { s.seed = '20261201'; }, 'BAD_SEED', 'seed'],
    ['zero duration', s => { s.duration = 0; }, 'BAD_DURATION', 'duration'],
    ['negative duration', s => { s.duration = -5; }, 'BAD_DURATION', 'duration'],
    ['over-max duration', s => { s.duration = 601; }, 'BAD_DURATION', 'duration'],
    ['string duration', s => { s.duration = '20'; }, 'BAD_DURATION', 'duration'],
    ['tiny world width', s => { s.worldSize = [32, 512]; }, 'BAD_WORLD_SIZE', 'worldSize'],
    ['fractional worldSize', s => { s.worldSize = [512.5, 512]; }, 'BAD_WORLD_SIZE', 'worldSize'],
    ['short worldSize', s => { s.worldSize = [512]; }, 'BAD_WORLD_SIZE', 'worldSize'],
    ['structures wrong type', s => { s.structures = {}; }, 'BAD_TYPE', 'structures'],
    ['groups wrong type', s => { s.groups = 'none'; }, 'BAD_TYPE', 'groups'],
    ['cameraKeys wrong type', s => { s.cameraKeys = {}; }, 'BAD_TYPE', 'cameraKeys'],
    ['cellEdits wrong type', s => { s.cellEdits = {}; }, 'BAD_TYPE', 'cellEdits'],
    ['inventory wrong type', s => { s.inventory = []; }, 'BAD_INVENTORY', 'inventory'],
    ['negative inventory qty', s => { s.inventory.wood = -1; }, 'BAD_QTY', 'inventory.wood'],
    ['unknown inventory item', s => { s.inventory.mithril = 3; }, 'UNKNOWN_ITEM', 'inventory.mithril'],
    ['string inventory qty', s => { s.inventory.wood = '50'; }, 'BAD_QTY', 'inventory.wood']
  ];
  for (const [label, fn, code, errPath] of cases) {
    assertSceneError(mutation(base, fn), code, errPath, label);
  }
});

test('schema errors are stable for cellEdits', () => {
  const base = fresh();
  const cases = [
    ['cellEdit not array', s => { s.cellEdits = ['bad']; }, 'BAD_EDIT', 'cellEdits[0]'],
    ['cellEdit too short', s => { s.cellEdits = [[10, 10]]; }, 'BAD_EDIT', 'cellEdits[0]'],
    ['cellEdit out of bounds', s => { s.cellEdits = [[-1, 0, 3]]; }, 'OUT_OF_BOUNDS', 'cellEdits[0]'],
    ['cellEdit unknown terrain', s => { s.cellEdits = [[10, 10, 'plasma']]; }, 'UNKNOWN_TERRAIN', 'cellEdits[0][2]'],
    ['cellEdit bad elevation high', s => { s.cellEdits = [[10, 10, 3, 300]]; }, 'BAD_ELEV', 'cellEdits[0][3]'],
    ['cellEdit bad elevation negative', s => { s.cellEdits = [[10, 10, 3, -1]]; }, 'BAD_ELEV', 'cellEdits[0][3]'],
    ['cellEdit unknown resource', s => { s.cellEdits = [[10, 10, 3, 50, 'mithril']]; }, 'UNKNOWN_RESOURCE', 'cellEdits[0][4]'],
    ['cellEdit unknown owner', s => { s.cellEdits = [[10, 10, 3, 50, 0, 'pirates']]; }, 'UNKNOWN_OWNER', 'cellEdits[0][5]']
  ];
  for (const [label, fn, code, errPath] of cases) {
    assertSceneError(mutation(base, fn), code, errPath, label);
  }
  // Valid forms, including nulls, key aliases and zero elevation, remain accepted.
  const valid = mutation(base, s => {
    s.cellEdits = [[10, 10, 'woodland', 0, 'gold', 'crimson'], [11, 11, null, null, null, null]];
  });
  assertValid(valid, 'valid cellEdit forms');
});

test('schema errors are stable for structures', () => {
  const base = fresh();
  const struct = { id: 'test_house', type: 'house', x: 100, y: 100, owner: 1 };
  const withS = fn => mutation(base, s => { s.structures = [clone(struct)]; fn(s); });
  const cases = [
    ['structure non-object', s => { s.structures = [null]; }, 'BAD_TYPE', 'structures[0]'],
    ['structure missing id', s => { delete s.structures[0].id; }, 'MISSING_ID', 'structures[0].id'],
    ['structure duplicate id', s => { s.structures.push(clone(s.structures[0])); }, 'DUP_ID', 'structures[1].id'],
    ['structure unknown type', s => { s.structures[0].type = 'death_star'; }, 'UNKNOWN_STRUCTURE', 'structures[0].type'],
    ['structure out of bounds', s => { s.structures[0].x = 1023; }, 'OUT_OF_BOUNDS', 'structures[0].x'],
    ['structure bad width', s => { s.structures[0].w = 0; }, 'BAD_SIZE', 'structures[0].w'],
    ['structure bad height', s => { s.structures[0].h = 129; }, 'BAD_SIZE', 'structures[0].w'],
    ['structure unknown owner', s => { s.structures[0].owner = 'pirates'; }, 'UNKNOWN_OWNER', 'structures[0].owner'],
    ['structure negative hp', s => { s.structures[0].hp = -1; }, 'BAD_HP', 'structures[0].hp']
  ];
  for (const [label, fn, code, errPath] of cases) {
    assertSceneError(withS(fn), code, errPath, label);
  }
  assertValid(withS(() => {}), 'valid structure');
});

test('schema errors are stable for groups', () => {
  const base = fresh();
  const group = { id: 'g1', owner: 1, count: 10, formation: 'wedge', order: 'march', speed: 1.0, waypoints: [[100, 100]] };
  base.groups = [clone(group)];
  assertValid(base, 'valid group scene');
  const withG = fn => mutation(base, s => fn(s, s.groups[0]));
  const cases = [
    ['group non-object', s => { s.groups = [null]; }, 'BAD_TYPE', 'groups[0]'],
    ['group missing id', s => { delete s.groups[0].id; }, 'MISSING_ID', 'groups[0].id'],
    ['group duplicate id', s => { s.groups.push(clone(s.groups[0])); }, 'DUP_ID', 'groups[1].id'],
    ['group neutral owner', s => { s.groups[0].owner = 0; }, 'BAD_OWNER', 'groups[0].owner'],
    ['group unknown owner', s => { s.groups[0].owner = 'pirates'; }, 'BAD_OWNER', 'groups[0].owner'],
    ['group zero count', s => { s.groups[0].count = 0; }, 'BAD_COUNT', 'groups[0].count'],
    ['group fractional count', s => { s.groups[0].count = 2.5; }, 'BAD_COUNT', 'groups[0].count'],
    ['group huge count', s => { s.groups[0].count = 2001; }, 'BAD_COUNT', 'groups[0].count'],
    ['group unknown formation', s => { s.groups[0].formation = 'blob'; }, 'UNKNOWN_FORMATION', 'groups[0].formation'],
    ['group unknown order', s => { s.groups[0].order = 'dance'; }, 'UNKNOWN_ORDER', 'groups[0].order'],
    ['group unknown routeMode', s => { s.groups[0].routeMode = 'teleport'; }, 'UNKNOWN_ROUTE_MODE', 'groups[0].routeMode'],
    ['group negative speed', s => { s.groups[0].speed = -1; }, 'BAD_SPEED', 'groups[0].speed'],
    ['group excessive speed', s => { s.groups[0].speed = 61; }, 'BAD_SPEED', 'groups[0].speed'],
    ['group bad startTime', s => { s.groups[0].startTime = 700; }, 'BAD_TIME', 'groups[0].startTime'],
    ['group missing waypoints', s => { s.groups[0].waypoints = []; }, 'BAD_WAYPOINTS', 'groups[0].waypoints'],
    ['group waypoint out of bounds', s => { s.groups[0].waypoints = [[2000, 10]]; }, 'OUT_OF_BOUNDS', 'groups[0].waypoints[0]'],
    ['group malformed waypoint', s => { s.groups[0].waypoints = [[10]]; }, 'OUT_OF_BOUNDS', 'groups[0].waypoints[0]'],
    ['group malformed commander', s => { s.groups[0].commander = 'general'; }, 'BAD_TYPE', 'groups[0].commander']
  ];
  for (const [label, fn, code, errPath] of cases) {
    assertSceneError(withG(fn), code, errPath, label);
  }
});

test('schema errors are stable for cameraKeys', () => {
  const base = fresh();
  assertValid(base, 'base camera');
  const cam = (overrides) => mutation(base, s => { s.cameraKeys[0] = Object.assign(clone(s.cameraKeys[0]), overrides); });
  const cases = [
    ['camera non-object', s => { s.cameraKeys = [null]; }, 'BAD_TYPE', 'cameraKeys[0]'],
    ['camera negative time', s => { s.cameraKeys[0].t = -1; }, 'BAD_TIME', 'cameraKeys[0].t'],
    ['camera unknown cmd', s => { s.cameraKeys[0].cmd = 'barrel_roll'; }, 'UNKNOWN_CAM_CMD', 'cameraKeys[0].cmd'],
    ['camera unknown easing', s => { s.cameraKeys[0].easing = 'bounce'; }, 'UNKNOWN_EASING', 'cameraKeys[0].easing'],
    ['camera far out of bounds', s => { s.cameraKeys[0].x = -500; }, 'OUT_OF_BOUNDS', 'cameraKeys[0].x'],
    ['camera tiny zoom', s => { s.cameraKeys[0].zoom = 0.01; }, 'BAD_ZOOM', 'cameraKeys[0].zoom'],
    ['camera huge zoom', s => { s.cameraKeys[0].zoom = 20; }, 'BAD_ZOOM', 'cameraKeys[0].zoom']
  ];
  for (const [label, fn, code, errPath] of cases) {
    assertSceneError(mutation(base, fn), code, errPath, label);
  }
  // Follow key referencing a missing group is reported at the camera key.
  const follow = cam({ cmd: 'follow', targetGroupId: 'ghost_group' });
  assertSceneError(follow, 'UNKNOWN_GROUP', 'cameraKeys[0].targetGroupId', 'camera follow missing group');
  // Near-world padding remains valid (-100..world+100).
  assertValid(cam({ x: -100, y: -100 }), 'camera at padded minimum');
  assertValid(cam({ x: Cat.WORLD_W + 100, y: Cat.WORLD_H + 100 }), 'camera at padded maximum');

  // Unknown insignia is a warning, not a hard error, and scene remains valid.
  const insignia = Schema.validateScene(mutation(base, s => {
    s.groups = [{ id: 'g1', owner: 1, count: 5, formation: 'line', order: 'hold', speed: 1, waypoints: [[10, 10]], commander: { insignia: 'skull_and_crossbones' } }];
  }));
  assert.equal(insignia.ok, true, `non-standard insignia should not reject scene: ${JSON.stringify(insignia.errors)}`);
  assert.ok(Array.isArray(insignia.warnings) && insignia.warnings.length >= 1, 'non-standard insignia should produce warning');
});

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;
console.log(`Atlas audit against ${srcDir}`);
for (const t of tests) {
  try {
    t.fn();
    passed++;
    console.log(`PASS  ${t.name}`);
  } catch (e) {
    failed++;
    const msg = e && e.message ? e.message : String(e);
    console.log(`FAIL  ${t.name}`);
    for (const line of msg.split('\n')) console.log(`      ${line}`);
  }
}
console.log(`\n${passed} passed, ${failed} failed, ${tests.length} total`);
process.exit(failed > 0 ? 1 : 0);
