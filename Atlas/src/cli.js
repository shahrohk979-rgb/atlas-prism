/**
 * src/cli.js — Headless Node CLI sharing identical simulation, schema, world_gen,
 * mod_loader, and scenarios modules with the offline browser Canvas runtime.
 *
 * Guarantees atomic writes (temp + rename), actionable JSON error codes,
 * zero external dependencies, and low-token compact outputs for AI agents.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Cat = require('./catalog.js');
const Schema = require('./schema.js');
const WorldGen = require('./world_gen.js');
const OrbitalGen = require('./orbital_gen.js');
const ModLoader = require('./mod_loader.js');
const Scenarios = require('./scenarios.js');

function tryLoadSim() {
  try {
    return require('./sim.js');
  } catch (e) {
    return null;
  }
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function writeJsonAtomic(filePath, obj) {
  const abs = path.resolve(filePath);
  const dir = path.dirname(abs);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${abs}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, abs);
}

function parseFlags(args) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

function printJson(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
}

function loadModIfSpecified(flags) {
  if (!flags.mod) return { ok: true, pack: null, state: ModLoader.buildModState([]) };
  const pack = readJson(flags.mod);
  const v = ModLoader.validateModPack(pack);
  if (!v.ok) return { ok: false, errors: v.errors };
  return { ok: true, pack, state: ModLoader.buildModState([pack]) };
}

function buildWorldForScene(scene, modState) {
  const world = WorldGen.generateWorld(scene.seed);
  if (scene.cellEdits && scene.cellEdits.length) {
    WorldGen.applyCellEdits(
      world,
      scene.cellEdits,
      t => Schema.resolveTerrainId(t),
      r => Schema.resolveResourceId(r),
      o => Schema.resolveOwnerId(o, modState ? modState.factions : [])
    );
  }
  return world;
}

const HELP_TEXT = `Ashen Gorge Atlas CLI (v${Cat.VERSION}) — deterministic two-continent war film director
Usage: node cli.js <command> [args]

Commands:
  help                                             Show this help text
  catalog                                          Dump machine catalog JSON
  scenarios                                        List built-in scenarios
  save [scene.json] --out <f> [--scenario <id>]    Export/roundtrip UTF-8 scene JSON
  validate <scene.json> [--mod <pack.json>]        Validate scene schema & references
  inspect <scene.json> [--x0 N --y0 N --x1 N --y1 N] [--compact]
                                                   Inspect region + inventory
  apply <scene.json> --ops <ops.json> --out <f> [--mod <pack.json>]
                                                   Atomic batch transaction (no corrupt writes)
  sample <scene.json> --t <sec> [--mod <pack.json>]
                                                   Deterministic frame sample at seconds
  generate-orbital --out <f> [--seed N] [--scale small|standard|massive]
                   [--ships N] [--rooms N] [--vacuum 0|1] [--gravity 0|1] [--linked 0|1] [--breach 0|1]
                                                   Generate orbital fleet parade + cutaway JSON
  mod-check <pack.json>                            Validate data-only mod pack
`;

function runCli(argv) {
  const { pos, flags } = parseFlags(argv);
  const cmd = pos[0] || 'help';

  try {
    if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
      process.stdout.write(HELP_TEXT);
      return 0;
    }

    if (cmd === 'catalog') {
      printJson({
        schema: Schema.SCHEMA_ID,
        version: Cat.VERSION,
        worldSize: [Cat.WORLD_W, Cat.WORLD_H],
        cellPx: Cat.CELL_PX,
        terrains: Cat.TERRAINS.map(t => ({ id: t.id, key: t.key, passable: t.passable, speed: t.speed, cover: t.cover, lethal: t.lethal })),
        resources: Cat.RESOURCES.map(r => ({ id: r.id, key: r.key, harvestItem: r.harvestItem, harvestQty: r.harvestQty })),
        factions: Cat.FACTIONS.map(f => ({ id: f.id, key: f.key, name: f.name })),
        items: Cat.ITEMS,
        recipes: Cat.RECIPES,
        structures: Cat.STRUCTURES.map(s => ({ id: s.id, w: s.w, h: s.h, passable: s.passable, bridgeSafe: s.bridgeSafe, hp: s.hp, cost: s.cost, range: s.range, captureRadius: s.captureRadius })),
        blueprints: Cat.BLUEPRINTS.map(b => ({ id: b.id, name: b.name, items: b.items.length })),
        formations: Cat.FORMATIONS,
        orders: Cat.ORDERS,
        routeModes: Cat.ROUTE_MODES,
        cameraCmds: Cat.CAMERA_CMDS,
        easings: Cat.EASINGS,
        continents: Cat.CONTINENTS
      });
      return 0;
    }

    if (cmd === 'scenarios') {
      printJson({ scenarios: Scenarios.listScenarios() });
      return 0;
    }

    if (cmd === 'mod-check') {
      const f = pos[1];
      if (!f) { printJson({ ok: false, error: 'Missing <pack.json> argument.' }); return 2; }
      const pack = readJson(f);
      const res = ModLoader.validateModPack(pack);
      printJson(res);
      return res.ok ? 0 : 1;
    }

    if (cmd === 'generate-orbital') {
      if (!flags.out) { printJson({ ok: false, error: 'Missing --out <file.json>.' }); return 2; }
      const scene = OrbitalGen.generateOrbitalScene({
        seed: flags.seed !== undefined ? parseInt(flags.seed, 10) : 20261299,
        scale: flags.scale || 'standard',
        shipCount: flags.ships !== undefined ? parseInt(flags.ships, 10) : 3,
        rooms: flags.rooms !== undefined ? parseInt(flags.rooms, 10) : undefined,
        vacuum: flags.vacuum !== undefined ? (flags.vacuum !== '0' && flags.vacuum !== 'false') : true,
        artificialGravity: flags.gravity !== undefined ? (flags.gravity !== '0' && flags.gravity !== 'false') : true,
        powerLinked: flags.linked !== undefined ? (flags.linked !== '0' && flags.linked !== 'false') : true,
        breachRoom: flags.breach === '1' || flags.breach === 'true'
      });
      const v = Schema.validateScene(scene);
      if (!v.ok) { printJson({ ok: false, errors: v.errors }); return 1; }
      writeJsonAtomic(flags.out, scene);
      printJson({
        ok: true,
        out: flags.out,
        id: scene.id,
        theme: scene.theme,
        scale: scene.environment.scale,
        ships: scene.orbitalShips.length,
        rooms: scene.orbitalShips[0].rooms.filter(r => r.kind !== 'corridor').length, corridors: scene.orbitalShips[0].rooms.filter(r => r.kind === 'corridor').length,
        structures: scene.structures.length,
        components: scene.components.length,
        links: scene.links.length,
        groups: scene.groups.length
      });
      return 0;
    }

    if (cmd === 'save') {
      if (!flags.out) { printJson({ ok: false, error: 'Missing --out <file.json>.' }); return 2; }
      let scene;
      if (flags.scenario) {
        scene = Scenarios.getScenario(flags.scenario);
      } else if (pos[1]) {
        scene = readJson(pos[1]);
      } else {
        scene = Scenarios.getScenario(Scenarios.DEFAULT_SCENARIO_ID);
      }
      const mod = loadModIfSpecified(flags);
      if (!mod.ok) { printJson({ ok: false, errors: mod.errors }); return 1; }
      const v = Schema.validateScene(scene, mod.state);
      if (!v.ok) { printJson({ ok: false, errors: v.errors }); return 1; }
      writeJsonAtomic(flags.out, scene);
      printJson({ ok: true, out: flags.out, id: scene.id, structures: scene.structures.length, groups: scene.groups.length, cellEdits: (scene.cellEdits || []).length });
      return 0;
    }

    if (cmd === 'validate') {
      const f = pos[1];
      if (!f) { printJson({ ok: false, error: 'Missing <scene.json> argument.' }); return 2; }
      const scene = readJson(f);
      const mod = loadModIfSpecified(flags);
      if (!mod.ok) { printJson({ ok: false, errors: mod.errors }); return 1; }
      const v = Schema.validateScene(scene, mod.state);
      printJson({ ok: v.ok, id: scene.id || null, errors: v.errors, warnings: v.warnings });
      return v.ok ? 0 : 1;
    }

    if (cmd === 'inspect') {
      const f = pos[1];
      if (!f) { printJson({ ok: false, error: 'Missing <scene.json> argument.' }); return 2; }
      const scene = readJson(f);
      const mod = loadModIfSpecified(flags);
      if (!mod.ok) { printJson({ ok: false, errors: mod.errors }); return 1; }
      const v = Schema.validateScene(scene, mod.state);
      if (!v.ok) { printJson({ ok: false, errors: v.errors }); return 1; }
      const world = buildWorldForScene(scene, mod.state);
      const x0 = flags.x0 !== undefined ? Number(flags.x0) : 0;
      const y0 = flags.y0 !== undefined ? Number(flags.y0) : 0;
      const x1 = flags.x1 !== undefined ? Number(flags.x1) : Cat.WORLD_W - 1;
      const y1 = flags.y1 !== undefined ? Number(flags.y1) : Cat.WORLD_H - 1;
      const info = WorldGen.inspectRegion(world, scene, x0, y0, x1, y1);
      if (flags.compact) {
        process.stdout.write(JSON.stringify(info) + '\n');
      } else {
        printJson(info);
      }
      return 0;
    }

    if (cmd === 'apply') {
      const f = pos[1];
      if (!f || !flags.ops || !flags.out) {
        printJson({ ok: false, error: 'Usage: node cli.js apply <scene.json> --ops <ops.json> --out <out.json>' });
        return 2;
      }
      const scene = readJson(f);
      const opsPayload = readJson(flags.ops);
      const ops = Array.isArray(opsPayload) ? opsPayload : opsPayload.ops;
      const mod = loadModIfSpecified(flags);
      if (!mod.ok) { printJson({ ok: false, errors: mod.errors }); return 1; }
      const world = buildWorldForScene(scene, mod.state);
      const res = Schema.applyBatchOps(scene, ops, { modPack: mod.state, world });
      if (!res.ok) {
        printJson({ ok: false, applied: 0, errors: res.errors, message: 'Transaction aborted; no files modified.' });
        return 1;
      }
      writeJsonAtomic(flags.out, res.scene);
      printJson({ ok: true, applied: res.applied, out: flags.out, log: res.log, warnings: res.warnings });
      return 0;
    }

    if (cmd === 'sample') {
      const f = pos[1];
      if (!f) { printJson({ ok: false, error: 'Usage: node cli.js sample <scene.json> --t <seconds>' }); return 2; }
      const Sim = tryLoadSim();
      if (!Sim) { printJson({ ok: false, error: 'src/sim.js not available yet.' }); return 1; }
      const t = flags.t !== undefined ? Number(flags.t) : 0;
      if (!Number.isFinite(t) || t < 0) {
        printJson({ ok: false, error: `Invalid --t "${flags.t}". Must be >= 0.` });
        return 2;
      }
      const scene = readJson(f);
      const mod = loadModIfSpecified(flags);
      if (!mod.ok) { printJson({ ok: false, errors: mod.errors }); return 1; }
      const v = Schema.validateScene(scene, mod.state);
      if (!v.ok) { printJson({ ok: false, errors: v.errors }); return 1; }
      const world = buildWorldForScene(scene, mod.state);
      const frame = Sim.evaluateAt(scene, world, t);
      const summary = Sim.sampleSummary ? Sim.sampleSummary(frame) : frame;
      if (flags.compact) process.stdout.write(JSON.stringify(summary) + '\n');
      else printJson(summary);
      return 0;
    }

    printJson({ ok: false, error: `Unknown command "${cmd}". Run "node cli.js help".` });
    return 2;
  } catch (e) {
    printJson({ ok: false, error: e.message || String(e), code: e.code || 'RUNTIME_ERROR' });
    return 1;
  }
}

module.exports = { runCli };
