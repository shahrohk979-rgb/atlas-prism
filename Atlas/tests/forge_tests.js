#!/usr/bin/env node
/**
 * tests/forge_tests.js — Forge release verification & counterfactual suite.
 * Tests emergent rules, component network counterfactuals, material physics,
 * wall variants, boundaries, wading/boat transit, death traces, orbital generator
 * (small + massive + power/air/gravity hazards), CLI integration, and 30Hz determinism.
 */
'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'cli.js');
const Cat = require(path.join(ROOT, 'src/catalog.js'));
const Schema = require(path.join(ROOT, 'src/schema.js'));
const WorldGen = require(path.join(ROOT, 'src/world_gen.js'));
const OrbitalGen = require(path.join(ROOT, 'src/orbital_gen.js'));
const Materials = require(path.join(ROOT, 'src/materials.js'));
const Scenarios = require(path.join(ROOT, 'src/scenarios.js'));
const Sim = require(path.join(ROOT, 'src/sim.js'));

const results = [];
function test(name, fn) {
  const t0 = Date.now();
  try {
    const note = fn() || '';
    const ms = Date.now() - t0;
    results.push({ name, ok: true, ms, note });
    console.log(`PASS [${ms}ms] ${name}${note ? ' — ' + note : ''}`);
  } catch (e) {
    const ms = Date.now() - t0;
    results.push({ name, ok: false, ms, error: e.message });
    console.error(`FAIL [${ms}ms] ${name} — ${e.message}`);
  }
}

function runCli(args, expectFail) {
  try {
    const out = execFileSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (expectFail) throw new Error(`Expected non-zero exit for: ${args.join(' ')}`);
    return out;
  } catch (e) {
    if (!expectFail) throw e;
    assert(e.status !== 0, 'Expected non-zero exit code');
    return e.stdout || e.stderr || '';
  }
}

test('F01_presets_order_and_all_6_valid', () => {
  const list = Scenarios.listScenarios();
  assert(list.length >= 6, `Expected >=6 scenarios, got ${list.length}`);
  assert(list[0].id === 'river_works', `Expected river_works first, got ${list[0].id}`);
  assert(list[1].id === 'orbital_showcase', `Expected orbital_showcase second, got ${list[1].id}`);
  for (const item of list) {
    const sc = Scenarios.getScenario(item.id);
    const v = Schema.validateScene(sc);
    assert(v.ok, `Scenario ${item.id} invalid: ${JSON.stringify(v.errors)}`);
  }
  return `${list.length} valid presets (${list.map(x => x.id).join(', ')})`;
});

test('F02_group_boundaries_leash_and_rect', () => {
  const sc = Schema.makeEmptyScene({ id: 'bnd_test', seed: 11, duration: 8 });
  sc.structures = [];
  sc.groups = [
    {
      id: 'g_leash', name: 'Leashed', owner: 1, count: 16, formation: 'line', cols: 8, spacing: 2.0,
      startTime: 0, speed: 5, order: 'march', routeMode: 'force_direct',
      boundary: { mode: 'leash', radius: 3.5 },
      waypoints: [[300, 220], [320, 220]], commander: null, unitStats: { hp: 100, atk: 10, def: 5, morale: 1 }
    },
    {
      id: 'g_rect', name: 'Boxed', owner: 4, count: 12, formation: 'column', cols: 2, spacing: 1.0,
      startTime: 0, speed: 12, order: 'march', routeMode: 'force_direct',
      boundary: { mode: 'rect', x0: 300, y0: 250, x1: 312, y1: 262 },
      waypoints: [[304, 256], [340, 256]], commander: null, unitStats: { hp: 100, atk: 10, def: 5, morale: 1 }
    }
  ];
  const w = WorldGen.generateWorld(11);
  Sim.resetCache();
  const f = Sim.evaluateAt(sc, w, 5.0);
  const gL = f.groups.find(g => g.id === 'g_leash');
  const uL = f.units.filter(u => u.groupId === 'g_leash' && u.alive);
  for (const u of uL) {
    assert(Math.hypot(u.x - gL.x, u.y - gL.y) <= 4.2, `Leash violated: d=${Math.hypot(u.x - gL.x, u.y - gL.y)}`);
  }
  const uR = f.units.filter(u => u.groupId === 'g_rect' && u.alive);
  for (const u of uR) {
    assert(u.x >= 299.8 && u.x <= 312.2 && u.y >= 249.8 && u.y <= 262.2, `Rect violated at (${u.x},${u.y})`);
  }
  return `leash <=3.5 & rect [300..312,250..262] enforced per soldier`;
});

test('F03_boat_transit_vs_walk_deep_water_and_wading', () => {
  const sc = Schema.makeEmptyScene({ id: 'boat_test', seed: 20261210, duration: 8 });
  sc.cellEdits = [];
  for (let x = 230; x <= 280; x++) {
    for (let y = 292; y <= 302; y++) sc.cellEdits.push([x, y, 'deep_water', 30, 0, null]);
  }
  sc.groups = [
    {
      id: 'walker', name: 'Walker', owner: 1, count: 6, formation: 'column', cols: 2, spacing: 1.0,
      startTime: 0, speed: 8, order: 'march', routeMode: 'report_block', transitMode: 'walk',
      waypoints: [[224, 297], [270, 297]], commander: null, unitStats: { hp: 100, atk: 10, def: 5, morale: 1 }
    },
    {
      id: 'boater', name: 'Boater', owner: 4, count: 6, formation: 'column', cols: 2, spacing: 1.2,
      startTime: 0, speed: 8, order: 'march', routeMode: 'force_direct', transitMode: 'boat',
      waypoints: [[234, 297], [274, 297]], commander: null, unitStats: { hp: 100, atk: 10, def: 5, morale: 1 }
    }
  ];
  const w = WorldGen.generateWorld(sc.seed);
  WorldGen.applyCellEdits(w, sc.cellEdits, Schema.resolveTerrainId, Schema.resolveResourceId, Schema.resolveOwnerId);
  Sim.resetCache();
  const f = Sim.evaluateAt(sc, w, 5.0);
  const gWalk = f.groups.find(g => g.id === 'walker');
  const gBoat = f.groups.find(g => g.id === 'boater');
  const boatUnits = f.units.filter(u => u.groupId === 'boater' && u.alive);
  assert(gWalk.x < 236 && gWalk.blocked, `Walker should be blocked at deep water, got x=${gWalk.x}`);
  assert(gBoat.x > 258, `Boat should transit deep water, got x=${gBoat.x}`);
  assert(boatUnits.some(u => u.inBoat), 'Expected inBoat=true on deep water');
  return `walker blocked@${gWalk.x.toFixed(1)}, boat crossed@${gBoat.x.toFixed(1)}`;
});

test('F04_network_counterfactual_river_works_link_cut', () => {
  const scLinked = Scenarios.getScenario('river_works');
  const scCut = Schema.clone(scLinked);
  // Remove wire link feeding the powered sluice gate & lanterns!
  scCut.links = scCut.links.filter(l => l.id !== 'lnk_r1_r2');

  const w1 = WorldGen.generateWorld(scLinked.seed);
  WorldGen.applyCellEdits(w1, scLinked.cellEdits, Schema.resolveTerrainId, Schema.resolveResourceId, Schema.resolveOwnerId);
  const w2 = WorldGen.generateWorld(scCut.seed);
  WorldGen.applyCellEdits(w2, scCut.cellEdits, Schema.resolveTerrainId, Schema.resolveResourceId, Schema.resolveOwnerId);

  Sim.resetCache();
  const fLinked = Sim.evaluateAt(scLinked, w1, 9.0);
  Sim.resetCache();
  const fCut = Sim.evaluateAt(scCut, w2, 9.0);

  const gLinked = fLinked.groups.find(g => g.id === 'rw_waders');
  const gCut = fCut.groups.find(g => g.id === 'rw_waders');
  assert(fLinked.network.poweredCount > fCut.network.poweredCount, `Expected fewer powered nodes when link cut (${fLinked.network.poweredCount} vs ${fCut.network.poweredCount})`);
  assert(gLinked.x > gCut.x + 2.0, `Expected linked sluice gate to let waders advance farther (linked=${gLinked.x.toFixed(1)} vs cut=${gCut.x.toFixed(1)})`);
  return `powered ${fLinked.network.poweredCount}->${fCut.network.poweredCount}, waders x=${gLinked.x.toFixed(1)} vs blocked x=${gCut.x.toFixed(1)}`;
});

test('F05_materials_wet_wood_water_lava_erosion_and_rules', () => {
  const sc = Scenarios.getScenario('river_works');
  const w = WorldGen.generateWorld(sc.seed);
  WorldGen.applyCellEdits(w, sc.cellEdits, Schema.resolveTerrainId, Schema.resolveResourceId, Schema.resolveOwnerId);
  Sim.resetCache();
  const f = Sim.evaluateAt(sc, w, 6.0);
  const st = f.materials.stats;
  assert(st.solidifiedCount > 0 || st.steamCount > 0, `Expected water+lava -> solid+steam (${JSON.stringify(st)})`);
  assert(st.erodedCount > 0, `Expected flowing soil erosion (${JSON.stringify(st)})`);
  // Compare wet wood HP (258,261) vs dry heated wood HP (286,261)
  const wetWood = f.materials.overlayCells.find(c => c.x === 258 && c.y === 261);
  const dryWood = f.materials.overlayCells.find(c => c.x === 286 && c.y === 261);
  assert(wetWood && dryWood, 'Expected wet and dry wood material cells in overlayCells');
  assert(wetWood.hp > dryWood.hp, `Wet wood HP (${wetWood.hp}) should stay higher than heated dry wood (${dryWood.hp})`);
  // Rule pack validator safety
  const goodRules = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples/forge_rules_pack.json'), 'utf8'));
  const badRules = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples/bad_rules_eval.json'), 'utf8'));
  assert(Materials.validateRulePack(goodRules).ok === true, 'Good rules pack rejected');
  assert(Materials.validateRulePack(badRules).ok === false, 'Unsafe eval/proto rules pack accepted!');
  return `steam=${st.steamCount}, solid=${st.solidifiedCount}, eroded=${st.erodedCount}, ruleHits=${st.ruleHits}, wetHP=${Math.round(wetWood.hp)} > dryHP=${Math.round(dryWood.hp)}`;
});

test('F06_impact_pulse_wall_shielding_and_glass_shatter', () => {
  const base = Schema.makeEmptyScene({ id: 'pulse_shield', seed: 99, duration: 4 });
  base.groups = [
    { id: 't_shielded', name: 'Shielded', owner: 1, count: 4, formation: 'line', cols: 4, spacing: 0.7, startTime: 0, speed: 0, order: 'hold', routeMode: 'report_block', waypoints: [[308, 250]], commander: null, unitStats: { hp: 100, atk: 5, def: 2, morale: 1 } }
  ];
  base.impactPulses = [{ id: 'p1', t: 0.5, x: 300, y: 250, radius: 14, strength: 160, kind: 'pulse' }];

  const scMetal = Schema.clone(base);
  scMetal.structures = [{ id: 'm1', type: 'wall_metal', x: 304, y: 246, w: 2, h: 9, owner: 1, hp: 820, maxHp: 820, facing: 0 }];

  const scGlass = Schema.clone(base);
  scGlass.structures = [{ id: 'g1', type: 'wall_glass', x: 304, y: 246, w: 2, h: 9, owner: 1, hp: 90, maxHp: 90, facing: 0 }];

  const w = WorldGen.generateWorld(99);
  Sim.resetCache();
  const fM = Sim.evaluateAt(scMetal, w, 2.0);
  Sim.resetCache();
  const fG = Sim.evaluateAt(scGlass, w, 2.0);

  const hpM = fM.groups[0].avgHp;
  const hpG = fG.groups[0].avgHp;
  const glassBreached = fG.structures[0].breached;
  const metalBreached = fM.structures[0].breached;
  assert(hpM > hpG + 15, `Metal wall should shield better than glass (metalHP=${hpM.toFixed(1)}, glassHP=${hpG.toFixed(1)})`);
  assert(glassBreached && !metalBreached, `Glass should shatter while metal stands (glass=${glassBreached}, metal=${metalBreached})`);
  return `metalShieldHP=${hpM.toFixed(1)} vs glassHP=${hpG.toFixed(1)}, glassShattered=${glassBreached}`;
});

test('F07_orbital_generator_variants_and_power_vacuum_counterfactual', () => {
  const small = OrbitalGen.generateOrbitalScene({ seed: 101, scale: 'small', shipCount: 3, rooms: 6 });
  const massive = OrbitalGen.generateOrbitalScene({ seed: 202, scale: 'massive', shipCount: 5, rooms: 12 });
  assert(Schema.validateScene(small).ok && Schema.validateScene(massive).ok, 'Orbital variants must validate');
  const variants = new Set(small.orbitalShips.map(s => s.variant));
  assert(variants.has('dreadnought') && variants.has('carrier') && variants.has('frigate'), 'Need 3 distinct ship silhouettes');
  const massiveBays = massive.orbitalShips[0].rooms.filter(r => r.kind !== 'corridor');
  assert(massive.orbitalShips.length === 5 && massiveBays.length === 12, `Massive variant scale mismatch: ships=${massive.orbitalShips.length}, bays=${massiveBays.length}`);

  // Counterfactual: breach + power off causes vacuum casualties & zero-G!
  const orbOn = OrbitalGen.generateOrbitalScene({ seed: 303, scale: 'standard', shipCount: 3, rooms: 8, vacuum: true, artificialGravity: true, powerLinked: true, breachRoom: false });
  const orbOff = OrbitalGen.generateOrbitalScene({ seed: 303, scale: 'standard', shipCount: 3, rooms: 8, vacuum: true, artificialGravity: true, powerLinked: false, breachRoom: true });
  const w = WorldGen.generateWorld(303);
  Sim.resetCache();
  const fOn = Sim.evaluateAt(orbOn, w, 6.0);
  Sim.resetCache();
  const fOff = Sim.evaluateAt(orbOff, w, 6.0);
  const dryOn = fOn.rooms.filter(r => !r.pressurized).length;
  const dryOff = fOff.rooms.filter(r => !r.pressurized).length;
  const lowGOff = fOff.rooms.filter(r => !r.hasGravity).length;
  assert(dryOff > dryOn, `Power loss + breach should depressurize rooms (${dryOn} -> ${dryOff})`);
  assert(lowGOff > 0, 'Unpowered gravity emitter should drop room gravity');
  assert(fOff.counts.totalAlive < fOn.counts.totalAlive || fOff.units.some(u => u.inVacuum), 'Expected vacuum hazard to affect crew');
  return `3 silhouettes, massive=5 ships/12 rooms, depressurized ${dryOn}->${dryOff}, lowG=${lowGOff}`;
});

test('F08_determinism_30hz_seek_river_and_orbital', () => {
  for (const sid of ['river_works', 'orbital_showcase']) {
    const sc = Scenarios.getScenario(sid);
    const w = WorldGen.generateWorld(sc.seed);
    if (sc.cellEdits && sc.cellEdits.length) {
      WorldGen.applyCellEdits(w, sc.cellEdits, Schema.resolveTerrainId, Schema.resolveResourceId, Schema.resolveOwnerId);
    }
    Sim.resetCache();
    const a = Sim.evaluateAt(sc, w, 5.5);
    Sim.evaluateAt(sc, w, 12.0);
    const b = Sim.evaluateAt(sc, w, 5.5);
    Sim.resetCache();
    const c = Sim.evaluateAt(sc, w, 5.5);
    assert.deepStrictEqual(Sim.sampleSummary(a), Sim.sampleSummary(b), `${sid} seek-back mismatch`);
    assert.deepStrictEqual(Sim.sampleSummary(a), Sim.sampleSummary(c), `${sid} cold replay mismatch`);
  }
  return 'bit-exact seek-back & cold replay on river_works + orbital_showcase';
});

test('F09_cli_generate_orbital_and_forge_ops', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-forge-'));
  try {
    const orbPath = path.join(tmp, 'orb.json');
    const gOut = JSON.parse(runCli(['generate-orbital', '--out', orbPath, '--seed', '777', '--scale', 'small', '--ships', '3', '--rooms', '6']));
    assert(gOut.ok && gOut.ships === 3 && gOut.rooms >= 6, 'CLI generate-orbital failed');
    const sOut = JSON.parse(runCli(['sample', orbPath, '--t', '4.0', '--compact']));
    assert(sOut.network && sOut.network.totalNodes > 0, 'CLI sample missing network stats');

    const basePath = path.join(tmp, 'grand.json');
    const nextPath = path.join(tmp, 'grand_forge.json');
    runCli(['save', '--scenario', 'showcase_grand', '--out', basePath]);
    const aOut = JSON.parse(runCli(['apply', basePath, '--ops', 'examples/forge_ops_sample.json', '--out', nextPath]));
    assert(aOut.ok && aOut.applied === 5, 'CLI forge ops apply failed');
    const vOut = JSON.parse(runCli(['validate', nextPath]));
    assert(vOut.ok, 'Modified scene failed validation');
    return `generate-orbital + forge_ops_sample OK (${sOut.network.poweredCount}/${sOut.network.totalNodes} powered)`;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

const passed = results.filter(r => r.ok).length;
const failed = results.length - passed;
console.log(`\nFORGE SUMMARY: ${passed}/${results.length} passed, ${failed} failed.`);
process.exitCode = failed > 0 ? 1 : 0;
