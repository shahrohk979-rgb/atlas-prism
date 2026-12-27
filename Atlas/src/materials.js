/**
 * src/materials.js — Sparse composable material grid, emergent deterministic rules,
 * fictional shielded impact pulse, and reusable component power network for Ashen Atlas Forge.
 *
 * Dual-environment UMD module: CommonJS (module.exports) in Node and window.Atlas.Materials in Browser.
 * Pure JS, zero DOM, zero eval, zero Function, zero fetch, zero prototype mutation.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.Materials = factory(root.Atlas.Catalog);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cat) {
  'use strict';

  const MAX_RULES = 32;
  const MAX_STEAM = 64;
  const MAX_DEBRIS = 96;
  const MAX_PULSES = 16;
  const MAX_OVERLAY_CELLS = 512;
  const MAX_AUTO_CELLS = 4096;
  const MAX_NEW_CELLS_PER_SUBSTEP = 128;
  const SUBSTEP_INTERVAL = 3; // 30Hz / 3 = 10Hz emergent grid update

  const FORBIDDEN_KEYS = Object.freeze({
    __proto__: true,
    constructor: true,
    prototype: true
  });

  const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,48}$/;

  const ALLOWED_RULE_KEYS = Object.freeze({ id: true, when: true, then: true, chance: true });
  const ALLOWED_WHEN_KEYS = Object.freeze({
    mat: true, adjMat: true, minHeat: true, maxHeat: true,
    minWet: true, maxWet: true, minFlow: true, minHp: true, maxHp: true
  });
  const ALLOWED_THEN_KEYS = Object.freeze({
    setMat: true, addWet: true, addHeat: true, addHp: true, emitSteam: true, emitEvent: true
  });

  /**
   * Canonical material defaults.
   * Terrain-aligned props feed movement, flammability, erosion, conductivity, and pulse shielding.
   */
  const MATERIAL_DEFS = Object.freeze({
    wood:    Object.freeze({ hp: 120, maxHp: 120, hardness: 0.30, wet: 0.15, heat: 0.05, perm: 0.65, flammable: true,  conductive: false, erodible: false, shieldFactor: 0.35, speedMult: 0.72, passable: true }),
    stone:   Object.freeze({ hp: 420, maxHp: 420, hardness: 0.85, wet: 0.05, heat: 0.05, perm: 0.10, flammable: false, conductive: false, erodible: false, shieldFactor: 0.85, speedMult: 0.85, passable: true }),
    glass:   Object.freeze({ hp: 70,  maxHp: 70,  hardness: 0.20, wet: 0.00, heat: 0.05, perm: 0.00, flammable: false, conductive: false, erodible: false, shieldFactor: 0.15, speedMult: 0.90, passable: false }),
    metal:   Object.freeze({ hp: 650, maxHp: 650, hardness: 0.95, wet: 0.00, heat: 0.05, perm: 0.00, flammable: false, conductive: true,  erodible: false, shieldFactor: 0.95, speedMult: 1.00, passable: false }),
    soil:    Object.freeze({ hp: 90,  maxHp: 90,  hardness: 0.20, wet: 0.25, heat: 0.05, perm: 0.55, flammable: false, conductive: false, erodible: true,  shieldFactor: 0.25, speedMult: 0.92, passable: true }),
    water:   Object.freeze({ hp: 999, maxHp: 999, hardness: 0.00, wet: 1.00, heat: 0.00, perm: 1.00, flammable: false, conductive: true,  erodible: false, shieldFactor: 0.05, speedMult: 0.45, passable: true }),
    lava:    Object.freeze({ hp: 999, maxHp: 999, hardness: 0.00, wet: 0.00, heat: 1.00, perm: 0.00, flammable: false, conductive: false, erodible: false, shieldFactor: 0.00, speedMult: 0.35, passable: false }),
    steam:   Object.freeze({ hp: 10,  maxHp: 10,  hardness: 0.00, wet: 0.70, heat: 0.65, perm: 1.00, flammable: false, conductive: false, erodible: false, shieldFactor: 0.00, speedMult: 1.00, passable: true }),
    air:     Object.freeze({ hp: 999, maxHp: 999, hardness: 0.00, wet: 0.00, heat: 0.05, perm: 1.00, flammable: false, conductive: false, erodible: false, shieldFactor: 0.00, speedMult: 1.00, passable: true }),
    hull:    Object.freeze({ hp: 960, maxHp: 960, hardness: 0.96, wet: 0.00, heat: 0.05, perm: 0.00, flammable: false, conductive: true,  erodible: false, shieldFactor: 0.96, speedMult: 0.00, passable: false }),
    floor:   Object.freeze({ hp: 500, maxHp: 500, hardness: 0.80, wet: 0.00, heat: 0.05, perm: 0.02, flammable: false, conductive: true,  erodible: false, shieldFactor: 0.10, speedMult: 1.15, passable: true }),
    reactor: Object.freeze({ hp: 720, maxHp: 720, hardness: 0.85, wet: 0.00, heat: 0.45, perm: 0.00, flammable: false, conductive: true,  erodible: false, shieldFactor: 0.50, speedMult: 0.00, passable: false }),
    wire:    Object.freeze({ hp: 120, maxHp: 120, hardness: 0.35, wet: 0.00, heat: 0.05, perm: 0.10, flammable: false, conductive: true,  erodible: false, shieldFactor: 0.05, speedMult: 1.00, passable: true }),
    debris:  Object.freeze({ hp: 60,  maxHp: 60,  hardness: 0.25, wet: 0.05, heat: 0.05, perm: 0.40, flammable: false, conductive: false, erodible: false, shieldFactor: 0.12, speedMult: 0.75, passable: true })
  });

  const NETWORK_STRUCT_TYPES = Object.freeze({
    water_wheel: true,
    reactor_core: true,
    junction_node: true,
    powered_gate: true,
    signal_light: true,
    airlock: true,
    grav_emitter: true,
    air_scrubber: true
  });

  const DIRS_4 = Object.freeze([
    Object.freeze([1, 0]),
    Object.freeze([-1, 0]),
    Object.freeze([0, 1]),
    Object.freeze([0, -1])
  ]);

  /* -------------------------------------------------------------------------- */
  /* Utility Helpers                                                            */
  /* -------------------------------------------------------------------------- */

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function round2(n) {
    return Math.round((n || 0) * 100) / 100;
  }

  function round3(n) {
    return Math.round((n || 0) * 1000) / 1000;
  }

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function isValidMat(name) {
    return typeof name === 'string' && !FORBIDDEN_KEYS[name] && hasOwn(MATERIAL_DEFS, name);
  }

  function structDefFor(s) {
    if (s && s.def) return s.def;
    if (Cat && Cat.STRUCTURE_BY_ID && s && hasOwn(Cat.STRUCTURE_BY_ID, s.type)) {
      return Cat.STRUCTURE_BY_ID[s.type];
    }
    return {};
  }

  function resolveStructMatProps(s) {
    const def = structDefFor(s);
    let mat = def.mat;
    if (!isValidMat(mat)) {
      const t = String((s && s.type) || '');
      if (t === 'hull_bulkhead') mat = 'hull';
      else if (t === 'deck_floor') mat = 'floor';
      else if (t === 'reactor_core') mat = 'reactor';
      else if (t.indexOf('wood') >= 0 || t === 'house' || t === 'cargo_crate' || t === 'water_wheel' || t === 'boat_dock') mat = 'wood';
      else if (t.indexOf('glass') >= 0 || t === 'view_window' || t === 'signal_light' || t === 'med_bay') mat = 'glass';
      else if (t.indexOf('metal') >= 0 || t === 'airlock' || t === 'powered_gate' || t === 'junction_node' || t === 'grav_emitter' || t === 'air_scrubber' || t === 'console_desk' || t === 'thruster_pod') mat = 'metal';
      else mat = 'stone';
    }
    const base = MATERIAL_DEFS[mat] || MATERIAL_DEFS.stone;
    return {
      mat,
      hardness: isFiniteNum(def.hardness) ? def.hardness : base.hardness,
      shieldFactor: isFiniteNum(def.shieldFactor) ? def.shieldFactor : base.shieldFactor,
      flammable: def.flammable !== undefined ? !!def.flammable : base.flammable,
      conductive: def.conductive !== undefined ? !!def.conductive : base.conductive,
      transparent: !!def.transparent
    };
  }

  function isStructFlammable(s) {
    return resolveStructMatProps(s).flammable;
  }

  function makeCellFromDef(x, y, mat) {
    const m = isValidMat(mat) ? mat : 'soil';
    const d = MATERIAL_DEFS[m];
    return {
      x,
      y,
      mat: m,
      hp: d.hp,
      maxHp: d.maxHp,
      wet: d.wet,
      heat: d.heat,
      perm: d.perm,
      flowX: 0,
      flowY: 0,
      burning: false,
      solidified: false,
      eroded: false,
      edited: false
    };
  }

  function cloneCell(c) {
    return {
      x: c.x,
      y: c.y,
      mat: c.mat,
      hp: c.hp,
      maxHp: c.maxHp,
      wet: c.wet,
      heat: c.heat,
      perm: c.perm,
      flowX: c.flowX,
      flowY: c.flowY,
      burning: c.burning,
      solidified: c.solidified,
      eroded: c.eroded,
      edited: c.edited
    };
  }

  function pushEvent(eventsOut, ev) {
    if (Array.isArray(eventsOut)) {
      eventsOut.push(ev);
    }
  }

  function pushSteam(mState, x, y, radius, intensity) {
    if (mState.steam.length >= MAX_STEAM) mState.steam.shift();
    mState.steam.push({
      x,
      y,
      r: radius || 1.4,
      intensity: clamp(isFiniteNum(intensity) ? intensity : 0.7, 0.1, 1.5),
      age: 0,
      maxAge: 1.85
    });
  }

  function pushDebris(mState, x, y, mat, vx, vy, rot) {
    if (mState.debris.length >= MAX_DEBRIS) mState.debris.shift();
    mState.debris.push({
      x,
      y,
      mat: isValidMat(mat) ? mat : 'debris',
      vx: vx || 0,
      vy: vy || 0,
      rot: rot || 0,
      age: 0,
      maxAge: 4.5
    });
  }

  /* -------------------------------------------------------------------------- */
  /* Safe Declarative JSON Rule Validator                                       */
  /* -------------------------------------------------------------------------- */

  /**
   * Strict allowlist validator for user-editable declarative material rules.
   * Zero eval, zero Function, zero prototype keys, bounded finite numbers, max 32 rules.
   *
   * @param {Array<object>|null|undefined} rules
   * @returns {{ ok: boolean, rules: Array<object>, errors: Array<string> }}
   */
  function validateRulePack(rules) {
    const errors = [];
    const normalized = [];

    if (rules === null || rules === undefined) {
      return { ok: true, rules: [], errors: [] };
    }
    if (!Array.isArray(rules)) {
      return { ok: false, rules: [], errors: ['materialRules must be an array'] };
    }
    if (rules.length > MAX_RULES) {
      errors.push(`materialRules exceeds maximum of ${MAX_RULES} rules`);
    }

    const limit = Math.min(rules.length, MAX_RULES);
    for (let i = 0; i < limit; i++) {
      const r = rules[i];
      const prefix = `rule[${i}]`;
      if (!isPlainObject(r)) {
        errors.push(`${prefix} must be a plain object`);
        continue;
      }

      const keys = Object.keys(r);
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        if (FORBIDDEN_KEYS[key] || !ALLOWED_RULE_KEYS[key]) {
          errors.push(`${prefix} contains forbidden or unknown key '${key}'`);
        }
      }

      if (typeof r.id !== 'string' || !SAFE_ID_RE.test(r.id)) {
        errors.push(`${prefix}.id must match /^[a-zA-Z0-9_-]{1,48}$/`);
      }

      let chance = 1.0;
      if (hasOwn(r, 'chance') && r.chance !== undefined) {
        if (!isFiniteNum(r.chance) || r.chance < 0 || r.chance > 1) {
          errors.push(`${prefix}.chance must be a finite number in [0, 1]`);
        } else {
          chance = r.chance;
        }
      }

      // Validate `when`
      const normWhen = {};
      if (!isPlainObject(r.when)) {
        errors.push(`${prefix}.when must be a plain object`);
      } else {
        const wKeys = Object.keys(r.when);
        for (let k = 0; k < wKeys.length; k++) {
          const wk = wKeys[k];
          if (FORBIDDEN_KEYS[wk] || !ALLOWED_WHEN_KEYS[wk]) {
            errors.push(`${prefix}.when contains forbidden or unknown key '${wk}'`);
          }
        }
        if (!isValidMat(r.when.mat)) {
          errors.push(`${prefix}.when.mat must be a valid material name`);
        } else {
          normWhen.mat = r.when.mat;
        }
        if (hasOwn(r.when, 'adjMat') && r.when.adjMat !== undefined) {
          if (!isValidMat(r.when.adjMat)) {
            errors.push(`${prefix}.when.adjMat must be a valid material name`);
          } else {
            normWhen.adjMat = r.when.adjMat;
          }
        }
        const unitRanges = ['minHeat', 'maxHeat', 'minWet', 'maxWet'];
        for (let u = 0; u < unitRanges.length; u++) {
          const f = unitRanges[u];
          if (hasOwn(r.when, f) && r.when[f] !== undefined) {
            if (!isFiniteNum(r.when[f]) || r.when[f] < 0 || r.when[f] > 2) {
              errors.push(`${prefix}.when.${f} must be a finite number in [0, 2]`);
            } else {
              normWhen[f] = r.when[f];
            }
          }
        }
        if (hasOwn(r.when, 'minFlow') && r.when.minFlow !== undefined) {
          if (!isFiniteNum(r.when.minFlow) || r.when.minFlow < 0 || r.when.minFlow > 10) {
            errors.push(`${prefix}.when.minFlow must be a finite number in [0, 10]`);
          } else {
            normWhen.minFlow = r.when.minFlow;
          }
        }
        const hpRanges = ['minHp', 'maxHp'];
        for (let u = 0; u < hpRanges.length; u++) {
          const f = hpRanges[u];
          if (hasOwn(r.when, f) && r.when[f] !== undefined) {
            if (!isFiniteNum(r.when[f]) || r.when[f] < 0 || r.when[f] > 5000) {
              errors.push(`${prefix}.when.${f} must be a finite number in [0, 5000]`);
            } else {
              normWhen[f] = r.when[f];
            }
          }
        }
      }

      // Validate `then`
      const normThen = {};
      if (!isPlainObject(r.then)) {
        errors.push(`${prefix}.then must be a plain object`);
      } else {
        const tKeys = Object.keys(r.then);
        if (tKeys.length === 0) {
          errors.push(`${prefix}.then must contain at least one action`);
        }
        for (let k = 0; k < tKeys.length; k++) {
          const tk = tKeys[k];
          if (FORBIDDEN_KEYS[tk] || !ALLOWED_THEN_KEYS[tk]) {
            errors.push(`${prefix}.then contains forbidden or unknown key '${tk}'`);
          }
        }
        if (hasOwn(r.then, 'setMat') && r.then.setMat !== undefined) {
          if (!isValidMat(r.then.setMat)) {
            errors.push(`${prefix}.then.setMat must be a valid material name`);
          } else {
            normThen.setMat = r.then.setMat;
          }
        }
        if (hasOwn(r.then, 'addWet') && r.then.addWet !== undefined) {
          if (!isFiniteNum(r.then.addWet) || r.then.addWet < -2 || r.then.addWet > 2) {
            errors.push(`${prefix}.then.addWet must be a finite number in [-2, 2]`);
          } else {
            normThen.addWet = r.then.addWet;
          }
        }
        if (hasOwn(r.then, 'addHeat') && r.then.addHeat !== undefined) {
          if (!isFiniteNum(r.then.addHeat) || r.then.addHeat < -2 || r.then.addHeat > 2) {
            errors.push(`${prefix}.then.addHeat must be a finite number in [-2, 2]`);
          } else {
            normThen.addHeat = r.then.addHeat;
          }
        }
        if (hasOwn(r.then, 'addHp') && r.then.addHp !== undefined) {
          if (!isFiniteNum(r.then.addHp) || r.then.addHp < -1000 || r.then.addHp > 1000) {
            errors.push(`${prefix}.then.addHp must be a finite number in [-1000, 1000]`);
          } else {
            normThen.addHp = r.then.addHp;
          }
        }
        if (hasOwn(r.then, 'emitSteam') && r.then.emitSteam !== undefined) {
          if (typeof r.then.emitSteam === 'boolean') {
            normThen.emitSteam = r.then.emitSteam ? 0.65 : 0;
          } else if (isFiniteNum(r.then.emitSteam) && r.then.emitSteam >= 0 && r.then.emitSteam <= 2) {
            normThen.emitSteam = r.then.emitSteam;
          } else {
            errors.push(`${prefix}.then.emitSteam must be a boolean or number in [0, 2]`);
          }
        }
        if (hasOwn(r.then, 'emitEvent') && r.then.emitEvent !== undefined) {
          if (typeof r.then.emitEvent === 'boolean') {
            if (r.then.emitEvent) normThen.emitEvent = typeof r.id === 'string' && SAFE_ID_RE.test(r.id) ? r.id : 'rule_event';
          } else if (typeof r.then.emitEvent === 'string' && SAFE_ID_RE.test(r.then.emitEvent)) {
            normThen.emitEvent = r.then.emitEvent;
          } else {
            errors.push(`${prefix}.then.emitEvent must be a boolean or match /^[a-zA-Z0-9_-]{1,48}$/`);
          }
        }
      }

      if (errors.length === 0 || (normWhen.mat && Object.keys(normThen).length > 0 && typeof r.id === 'string' && SAFE_ID_RE.test(r.id))) {
        normalized.push({ id: r.id, when: normWhen, then: normThen, chance });
      }
    }

    return { ok: errors.length === 0, rules: errors.length === 0 ? normalized : [], errors };
  }

  /* -------------------------------------------------------------------------- */
  /* Sparse Material State & Inference                                          */
  /* -------------------------------------------------------------------------- */

  function inferMaterial(mState, world, x, y) {
    const W = world.w;
    const H = world.h;
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    const idx = y * W + x;
    const tid = (mState && mState.terrainOverrides && mState.terrainOverrides.has(idx))
      ? mState.terrainOverrides.get(idx)
      : world.terrain[idx];

    let cell;
    switch (tid) {
      case 0: // deep_water
      case 1: // shallow_water
        cell = makeCellFromDef(x, y, 'water');
        cell.wet = 1.0;
        cell.heat = 0.0;
        if (mState && isFiniteNum(mState.riverFlowSpeed) && mState.riverFlowSpeed > 0) {
          cell.flowX = mState.riverFlowSpeed;
        }
        break;
      case 14: // lava
        cell = makeCellFromDef(x, y, 'lava');
        cell.heat = 1.0;
        cell.wet = 0.0;
        break;
      case 4: // woodland
        cell = makeCellFromDef(x, y, 'wood');
        cell.perm = 0.6;
        cell.wet = 0.2;
        break;
      case 2: // sand
      case 3: // grass
      case 5: // marsh
      case 6: // ash
      case 8: // rust
        cell = makeCellFromDef(x, y, 'soil');
        cell.perm = 0.5;
        if (tid === 5) cell.wet = 0.72;
        if (tid === 6) cell.heat = 0.14;
        break;
      case 13: // snow
        cell = makeCellFromDef(x, y, 'soil');
        cell.perm = 0.5;
        cell.wet = 0.85;
        cell.heat = 0.0;
        break;
      case 7: // basalt
      case 9: // jade
      case 10: // scorch
      case 11: // rock
      case 12: // mountain
      case 15: // ruins_floor
        cell = makeCellFromDef(x, y, 'stone');
        cell.perm = 0.1;
        if (tid === 10) cell.heat = 0.22;
        break;
      default:
        cell = makeCellFromDef(x, y, 'soil');
        cell.perm = 0.5;
        break;
    }
    return cell;
  }

  /**
   * Ensure cell (x, y) exists in the sparse Map and return it.
   */
  function ensureMaterialAt(mState, world, x, y) {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || iy < 0 || ix >= world.w || iy >= world.h) return null;
    const idx = iy * world.w + ix;
    let c = mState.cells.get(idx);
    if (c) return c;
    c = inferMaterial(mState, world, ix, iy);
    if (c) mState.cells.set(idx, c);
    return c;
  }

  /**
   * Read-only combined material + live structure footprint query at cell (x, y).
   * Does NOT allocate entries inside mState.cells for untouched cells.
   */
  function getMaterialAt(mState, world, structs, x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!world || ix < 0 || iy < 0 || ix >= world.w || iy >= world.h) return null;
    const idx = iy * world.w + ix;
    const base = (mState && mState.cells && mState.cells.has(idx))
      ? cloneCell(mState.cells.get(idx))
      : inferMaterial(mState, world, ix, iy);
    if (!base) return null;

    const d = MATERIAL_DEFS[base.mat] || MATERIAL_DEFS.soil;
    base.hardness = d.hardness;
    base.flammable = d.flammable;
    base.conductive = d.conductive;
    base.erodible = d.erodible;
    base.shieldFactor = d.shieldFactor;
    base.speedMult = d.speedMult;
    base.passable = d.passable;
    base.structId = null;
    base.structType = null;

    if (Array.isArray(structs)) {
      for (let i = 0; i < structs.length; i++) {
        const s = structs[i];
        if (!s || s.breached) continue;
        const sw = s.w !== undefined ? s.w : 1;
        const sh = s.h !== undefined ? s.h : 1;
        if (ix >= s.x && ix < s.x + sw && iy >= s.y && iy < s.y + sh) {
          const sp = resolveStructMatProps(s);
          const def = structDefFor(s);
          base.structId = s.id;
          base.structType = s.type;
          base.mat = sp.mat;
          base.hp = s.hp;
          base.maxHp = s.maxHp || def.hp || base.maxHp;
          base.hardness = sp.hardness;
          base.shieldFactor = (s.type === 'powered_gate' && s.powered) ? 0 : sp.shieldFactor;
          base.flammable = sp.flammable;
          base.conductive = sp.conductive;
          base.passable = s.type === 'powered_gate' ? !!s.powered : (def.passable !== false);
          if (sp.shieldFactor >= 0.35 || def.blocksEnemy) break;
        }
      }
    }

    return base;
  }

  function createMaterialState(scene, world, structs) {
    const env = (scene && scene.environment) || {};
    const riverFlow = env.riverFlow === false ? false : true;
    const riverFlowSpeed = isFiniteNum(env.riverFlow) ? Math.max(0, env.riverFlow) : 0;

    const mState = {
      w: world.w,
      h: world.h,
      cells: new Map(),
      activeCells: new Set(),
      terrainOverrides: new Map(),
      steam: [],
      debris: [],
      activePulses: [],
      pulseDone: Array.isArray(scene && scene.impactPulses) ? new Array(scene.impactPulses.length).fill(false) : [],
      stepCounter: 0,
      riverFlow,
      riverFlowSpeed,
      stats: {
        cellCount: 0,
        activeCount: 0,
        burningCount: 0,
        solidifiedCount: 0,
        erodedCount: 0,
        wetCount: 0,
        steamCount: 0,
        debrisCount: 0,
        ruleHits: 0
      }
    };

    const edits = (scene && Array.isArray(scene.materialEdits)) ? scene.materialEdits : [];
    for (let i = 0; i < edits.length; i++) {
      const e = edits[i];
      if (!Array.isArray(e) || e.length < 3) continue;
      const x = e[0] | 0;
      const y = e[1] | 0;
      if (x < 0 || y < 0 || x >= world.w || y >= world.h) continue;
      const mat = isValidMat(e[2]) ? e[2] : 'soil';
      const cell = makeCellFromDef(x, y, mat);
      if (isFiniteNum(e[3]) && e[3] >= 0) {
        cell.hp = e[3];
        if (e[3] > cell.maxHp) cell.maxHp = e[3];
      }
      if (isFiniteNum(e[4])) cell.wet = clamp(e[4], 0, 1);
      if (isFiniteNum(e[5])) cell.heat = clamp(e[5], 0, 1.5);
      if (isFiniteNum(e[6])) cell.perm = clamp(e[6], 0, 1);
      if (isFiniteNum(e[7])) cell.flowX = clamp(e[7], -10, 10);
      if (isFiniteNum(e[8])) cell.flowY = clamp(e[8], -10, 10);
      cell.edited = true;
      const idx = y * world.w + x;
      mState.cells.set(idx, cell);
      mState.activeCells.add(idx);
      if (mat === 'lava') {
        mState.terrainOverrides.set(idx, 14);
      } else if (mat === 'water' && world.terrain[idx] !== 0 && world.terrain[idx] !== 1) {
        mState.terrainOverrides.set(idx, 1);
      }
    }

    // Track if structs hint at initial heat (e.g., reactor_core nearby won't auto-burn whole ship)
    if (Array.isArray(structs)) {
      for (let i = 0; i < structs.length; i++) {
        const s = structs[i];
        if (s && s.type === 'water_wheel' && riverFlow) {
          // Intentionally keep untouched cells sparse until edited/stepped
        }
      }
    }

    updateStats(mState);
    return mState;
  }

  function cloneMaterialState(mState) {
    const cells = new Map();
    for (const [k, v] of mState.cells.entries()) {
      cells.set(k, cloneCell(v));
    }
    const activePulses = new Array(mState.activePulses.length);
    for (let i = 0; i < mState.activePulses.length; i++) {
      const p = mState.activePulses[i];
      activePulses[i] = {
        id: p.id, x: p.x, y: p.y, radius: p.radius, strength: p.strength,
        kind: p.kind, age: p.age, maxAge: p.maxAge,
        blockedRays: Array.isArray(p.blockedRays) ? p.blockedRays.map(r => Object.assign({}, r)) : []
      };
    }
    return {
      w: mState.w,
      h: mState.h,
      cells,
      activeCells: new Set(mState.activeCells),
      terrainOverrides: new Map(mState.terrainOverrides),
      steam: mState.steam.map(s => Object.assign({}, s)),
      debris: mState.debris.map(d => Object.assign({}, d)),
      activePulses,
      pulseDone: mState.pulseDone.slice(),
      stepCounter: mState.stepCounter,
      riverFlow: mState.riverFlow,
      riverFlowSpeed: mState.riverFlowSpeed,
      stats: Object.assign({}, mState.stats)
    };
  }

  function updateStats(mState) {
    let burning = 0;
    let solidified = 0;
    let eroded = 0;
    let wet = 0;
    for (const c of mState.cells.values()) {
      if (c.burning) burning++;
      if (c.solidified) solidified++;
      if (c.eroded) eroded++;
      if (c.wet >= 0.35 && c.mat !== 'water') wet++;
    }
    mState.stats.cellCount = mState.cells.size;
    mState.stats.activeCount = mState.activeCells.size;
    mState.stats.burningCount = burning;
    mState.stats.solidifiedCount = solidified;
    mState.stats.erodedCount = eroded;
    mState.stats.wetCount = wet;
    mState.stats.steamCount = mState.steam.length;
    mState.stats.debrisCount = mState.debris.length;
  }

  function ageArray(arr, dt, moveDebris) {
    let w = 0;
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      item.age += dt;
      if (moveDebris) {
        item.x += item.vx * dt;
        item.y += item.vy * dt;
        item.vx *= 0.9;
        item.vy *= 0.9;
        item.rot += (item.vx + item.vy) * dt * 2.5;
      }
      if (item.age < item.maxAge) arr[w++] = item;
    }
    arr.length = w;
  }

  /* -------------------------------------------------------------------------- */
  /* Emergent Deterministic Material Step (10 Hz sub-stepped)                   */
  /* -------------------------------------------------------------------------- */

  function damageFlammableStructsAt(structs, cx, cy, dmg, mState, simTime, eventsOut) {
    if (!Array.isArray(structs) || dmg <= 0) return false;
    let breachedAny = false;
    for (let i = 0; i < structs.length; i++) {
      const s = structs[i];
      if (!s || s.breached || !isStructFlammable(s)) continue;
      const sw = s.w !== undefined ? s.w : 1;
      const sh = s.h !== undefined ? s.h : 1;
      if (cx >= s.x && cx < s.x + sw && cy >= s.y && cy < s.y + sh) {
        s.hp -= dmg;
        if (s.hp <= 0) {
          s.hp = 0;
          s.breached = true;
          breachedAny = true;
          const scx = s.x + sw * 0.5;
          const scy = s.y + sh * 0.5;
          pushEvent(eventsOut, {
            t: round3(simTime),
            type: 'breach',
            structId: s.id,
            structType: s.type,
            x: round2(scx),
            y: round2(scy),
            cause: 'fire'
          });
          for (let k = 0; k < 3; k++) {
            const ang = (k / 3) * Math.PI * 2;
            pushDebris(mState, scx, scy, 'wood', Math.cos(ang) * 3.0, Math.sin(ang) * 3.0, ang);
          }
        }
      }
    }
    return breachedAny;
  }

  function stepMaterials(mState, world, structs, rules, dt, simTime, rngFn, eventsOut) {
    // Always advance visual FX ages smoothly at 30Hz
    ageArray(mState.steam, dt, false);
    ageArray(mState.debris, dt, true);
    ageArray(mState.activePulses, dt, false);

    mState.stepCounter++;
    if (mState.stepCounter % SUBSTEP_INTERVAL !== 1) return;
    if (mState.activeCells.size === 0) {
      updateStats(mState);
      return;
    }

    const effDt = dt * SUBSTEP_INTERVAL;
    const W = world.w;
    const H = world.h;
    const ruleList = Array.isArray(rules) ? rules : [];
    const rng = typeof rngFn === 'function' ? rngFn : function () { return 0.5; };

    const activeList = Array.from(mState.activeCells);
    const deltas = new Map(); // cellIdx -> { dWet, dHeat, erodeFlow, flowX, flowY, hotterNb, adjMats }
    const solidifySet = new Set();
    const touchedForRules = new Set(activeList);

    function getDelta(idx) {
      let d = deltas.get(idx);
      if (!d) {
        d = { dWet: 0, dHeat: 0, erodeFlow: 0, flowX: 0, flowY: 0, hotterNb: false, adjMats: null };
        deltas.set(idx, d);
      }
      return d;
    }

    for (let ai = 0; ai < activeList.length; ai++) {
      const idx = activeList[ai];
      const cell = mState.cells.get(idx);
      if (!cell) {
        mState.activeCells.delete(idx);
        continue;
      }

      const cx = cell.x;
      const cy = cell.y;
      const cellFlow = Math.hypot(cell.flowX || 0, cell.flowY || 0);
      const cellIsWet = cell.mat === 'water' || (cell.wet >= 0.7 && cell.mat !== 'lava');

      // Direct self-solidify if water drenched a lava cell directly
      if (cell.mat === 'lava' && cell.wet >= 0.7) {
        solidifySet.add(idx);
      }

      let adjMats = null;
      if (ruleList.length > 0) adjMats = Object.create(null);

      for (let d = 0; d < 4; d++) {
        const nx = cx + DIRS_4[d][0];
        const ny = cy + DIRS_4[d][1];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const nIdx = ny * W + nx;
        const nb = mState.cells.get(nIdx) || inferMaterial(mState, world, nx, ny);
        if (!nb) continue;
        if (adjMats) adjMats[nb.mat] = true;

        // 1. Water + Lava -> basalt solidification + steam
        if (cellIsWet && nb.mat === 'lava') {
          solidifySet.add(nIdx);
        } else if (cell.mat === 'lava' && (nb.mat === 'water' || (nb.wet >= 0.7 && nb.mat !== 'lava'))) {
          solidifySet.add(idx);
        }

        // 2. Water wets permeable neighbors
        if (cell.mat === 'water' && nb.perm > 0 && nb.mat !== 'water' && nb.mat !== 'lava' && nb.wet < 0.98) {
          const dl = getDelta(nIdx);
          dl.dWet += Math.min(cell.wet, 1.0) * nb.perm * effDt * 0.65;
        }

        // 3. Heat diffuses to cooler neighbors (and dries them in phase 2)
        if (cell.heat > 0.2 && nb.heat < cell.heat) {
          const dl = getDelta(nIdx);
          dl.dHeat += (cell.heat - nb.heat) * effDt * 0.42;
          dl.hotterNb = true;
        }
        if (nb.heat > cell.heat && nb.heat > 0.2) {
          const selfDl = getDelta(idx);
          selfDl.hotterNb = true;
        }

        // 4. Soil erosion with flowing water (flowMag >= 0.25)
        if (cell.mat === 'water' && cellFlow >= 0.25 && nb.mat === 'soil') {
          const dl = getDelta(nIdx);
          if (cellFlow > dl.erodeFlow) {
            dl.erodeFlow = cellFlow;
            dl.flowX = cell.flowX;
            dl.flowY = cell.flowY;
          }
        } else if (cell.mat === 'soil' && nb.mat === 'water') {
          const nbFlow = Math.hypot(nb.flowX || 0, nb.flowY || 0);
          if (nbFlow >= 0.25) {
            const selfDl = getDelta(idx);
            if (nbFlow > selfDl.erodeFlow) {
              selfDl.erodeFlow = nbFlow;
              selfDl.flowX = nb.flowX;
              selfDl.flowY = nb.flowY;
            }
          }
        }
      }

      if (adjMats) {
        getDelta(idx).adjMats = adjMats;
      }

      // Self drying & burning for wood
      if (cell.mat !== 'water' && cell.heat > 0.2 && cell.wet > 0) {
        cell.wet = Math.max(0, cell.wet - cell.heat * effDt * 0.45);
      }

      // Solidified hot quench basalt emits lingering gentle steam plumes
      if (cell.solidified && cell.heat > 0.25 && rng() < 0.06) {
        pushSteam(mState, cx + 0.5, cy + 0.5, 1.5, 0.72);
      }

      if (cell.mat === 'wood') {
        if (cell.burning) {
          if (cell.wet >= 0.45) {
            cell.burning = false;
          } else {
            cell.heat = Math.max(cell.heat, 0.88);
            const burnRate = 18 * effDt * (1 - cell.wet * 0.6);
            cell.hp -= burnRate;
            damageFlammableStructsAt(structs, cx, cy, burnRate, mState, simTime, eventsOut);
            if (rng() < 0.08) {
              pushSteam(mState, cx + 0.5, cy + 0.5, 1.1, 0.45);
            }
            if (cell.hp <= 0) {
              cell.mat = 'debris';
              cell.burning = false;
              cell.hp = 40;
              cell.maxHp = 60;
              cell.heat = 0.28;
              pushDebris(mState, cx + 0.5, cy + 0.5, 'wood', (rng() - 0.5) * 1.5, (rng() - 0.5) * 1.5, rng() * 3.14);
            }
          }
        } else if (cell.wet < 0.25 && cell.heat >= 0.55) {
          cell.burning = true;
          cell.heat = Math.max(cell.heat, 0.82);
          pushEvent(eventsOut, {
            t: round3(simTime),
            type: 'fire',
            x: cx,
            y: cy,
            mat: 'wood'
          });
        }
      }
    }

    // Phase 2: apply solidification (water + lava -> basalt crust + steam)
    for (const sIdx of solidifySet) {
      const sx = sIdx % W;
      const sy = (sIdx / W) | 0;
      const lc = ensureMaterialAt(mState, world, sx, sy);
      if (!lc || lc.solidified || lc.mat !== 'lava') continue;
      lc.mat = 'stone';
      lc.solidified = true;
      lc.hp = 300;
      lc.maxHp = 300;
      lc.heat = 0.35;
      lc.wet = 0.2;
      lc.perm = 0.1;
      lc.burning = false;
      mState.terrainOverrides.set(sIdx, 7); // 7 = basalt (passable walkable rock)
      mState.activeCells.add(sIdx);
      touchedForRules.add(sIdx);
      pushSteam(mState, sx + 0.5, sy + 0.5, 1.9, 0.95);
      pushEvent(eventsOut, {
        t: round3(simTime),
        type: 'state_transition',
        from: 'lava',
        to: 'basalt',
        x: sx,
        y: sy,
        steam: true
      });
    }

    // Phase 3: apply neighbor deltas synchronously
    let newlyCreated = 0;
    for (const [idx, dl] of deltas.entries()) {
      const significant = dl.dWet >= 0.004 || dl.dHeat >= 0.004 || dl.erodeFlow >= 0.25;
      let cell = mState.cells.get(idx);
      if (!cell) {
        if (!significant) continue;
        if (newlyCreated >= MAX_NEW_CELLS_PER_SUBSTEP || mState.cells.size >= MAX_AUTO_CELLS) continue;
        cell = ensureMaterialAt(mState, world, idx % W, (idx / W) | 0);
        if (!cell) continue;
        newlyCreated++;
      }

      if (dl.dWet > 0 && cell.mat !== 'lava') {
        cell.wet = Math.min(1, cell.wet + dl.dWet);
      }

      if (dl.dHeat > 0) {
        // Wet wood resists temperature rise significantly
        const wetRes = (cell.mat === 'wood' && cell.wet >= 0.25) ? (1 - 0.65 * Math.min(1, cell.wet)) : 1.0;
        cell.heat = Math.min(1.5, cell.heat + dl.dHeat * wetRes);
        if (cell.mat !== 'water' && cell.heat > 0.2 && cell.wet > 0) {
          cell.wet = Math.max(0, cell.wet - dl.dHeat * 0.22);
        }
      } else if (!dl.hotterNb && cell.mat !== 'lava' && !cell.burning && cell.heat > 0.05) {
        cell.heat = Math.max(0.05, cell.heat - effDt * 0.04);
      }

      if (dl.erodeFlow >= 0.25 && cell.mat === 'soil') {
        const erodeDmg = (24 + dl.erodeFlow * 28) * effDt;
        cell.hp -= erodeDmg;
        if (cell.hp <= 0) {
          cell.mat = 'water';
          cell.hp = 999;
          cell.maxHp = 999;
          cell.wet = 1.0;
          cell.perm = 1.0;
          cell.flowX = dl.flowX * 0.85;
          cell.flowY = dl.flowY * 0.85;
          cell.eroded = true;
          mState.terrainOverrides.set(idx, 1); // 1 = shallow_water (wadeable route opened!)
          pushEvent(eventsOut, {
            t: round3(simTime),
            type: 'state_transition',
            from: 'soil',
            to: 'shallow_water',
            x: cell.x,
            y: cell.y,
            reason: 'erosion'
          });
        }
      }

      if (significant) {
        mState.activeCells.add(idx);
        touchedForRules.add(idx);
      }
    }

    // Phase 4: declarative safe JSON rules on active cells
    if (ruleList.length > 0) {
      for (const idx of touchedForRules) {
        const cell = mState.cells.get(idx);
        if (!cell) continue;
        const dl = deltas.get(idx);
        let adjMats = dl && dl.adjMats;
        const flowMag = Math.hypot(cell.flowX || 0, cell.flowY || 0);

        for (let ri = 0; ri < ruleList.length; ri++) {
          const rule = ruleList[ri];
          const w = rule.when;
          if (w.mat !== cell.mat) continue;
          if (w.minHeat !== undefined && cell.heat < w.minHeat) continue;
          if (w.maxHeat !== undefined && cell.heat > w.maxHeat) continue;
          if (w.minWet !== undefined && cell.wet < w.minWet) continue;
          if (w.maxWet !== undefined && cell.wet > w.maxWet) continue;
          if (w.minFlow !== undefined && flowMag < w.minFlow) continue;
          if (w.minHp !== undefined && cell.hp < w.minHp) continue;
          if (w.maxHp !== undefined && cell.hp > w.maxHp) continue;

          if (w.adjMat) {
            if (!adjMats) {
              adjMats = Object.create(null);
              for (let d = 0; d < 4; d++) {
                const nx = cell.x + DIRS_4[d][0];
                const ny = cell.y + DIRS_4[d][1];
                const nb = mState.cells.get(ny * W + nx) || inferMaterial(mState, world, nx, ny);
                if (nb) adjMats[nb.mat] = true;
              }
            }
            if (!adjMats[w.adjMat]) continue;
          }

          if (rule.chance < 1 && rng() >= rule.chance) continue;

          const th = rule.then;
          if (th.setMat && th.setMat !== cell.mat) {
            const prevMat = cell.mat;
            const dDef = MATERIAL_DEFS[th.setMat];
            cell.mat = th.setMat;
            cell.hp = dDef.hp;
            cell.maxHp = dDef.maxHp;
            cell.perm = dDef.perm;
            if (prevMat === 'lava' && th.setMat === 'stone') {
              cell.solidified = true;
              mState.terrainOverrides.set(idx, 7);
            } else if (prevMat === 'soil' && th.setMat === 'water') {
              cell.eroded = true;
              cell.wet = 1.0;
              mState.terrainOverrides.set(idx, 1);
            } else if (th.setMat === 'debris') {
              cell.burning = false;
            }
            mState.activeCells.add(idx);
          }
          if (th.addWet !== undefined) cell.wet = clamp(cell.wet + th.addWet, 0, 1);
          if (th.addHeat !== undefined) cell.heat = clamp(cell.heat + th.addHeat, 0, 1.5);
          if (th.addHp !== undefined) cell.hp = clamp(cell.hp + th.addHp, 0, cell.maxHp || 999);
          if (th.emitSteam && th.emitSteam > 0) {
            pushSteam(mState, cell.x + 0.5, cell.y + 0.5, 1.4, th.emitSteam);
          }
          if (th.emitEvent) {
            pushEvent(eventsOut, {
              t: round3(simTime),
              type: 'rule_event',
              ruleId: rule.id,
              event: th.emitEvent,
              x: cell.x,
              y: cell.y,
              mat: cell.mat
            });
          }
          mState.stats.ruleHits++;
        }
      }
    }

    // Phase 5: prune cells that have completely stabilized
    for (const idx of mState.activeCells) {
      const c = mState.cells.get(idx);
      if (!c) {
        mState.activeCells.delete(idx);
        continue;
      }
      if (c.burning || c.mat === 'lava' || c.heat > 0.21) continue;
      if (c.mat === 'water') {
        const fm = Math.hypot(c.flowX || 0, c.flowY || 0);
        if (fm >= 0.25) continue;
        // Keep water active only if an adjacent cell still wants wetting or is lava
        let hasWork = false;
        for (let d = 0; d < 4; d++) {
          const nx = c.x + DIRS_4[d][0];
          const ny = c.y + DIRS_4[d][1];
          const nb = mState.cells.get(ny * W + nx) || inferMaterial(mState, world, nx, ny);
          if (nb && (nb.mat === 'lava' || (nb.perm > 0 && nb.mat !== 'water' && nb.wet < 0.96))) {
            hasWork = true;
            break;
          }
        }
        if (hasWork) continue;
      }
      if (c.mat === 'soil' && c.hp < c.maxHp) continue;
      if (c.edited && ruleList.length > 0) continue;
      mState.activeCells.delete(idx);
    }

    updateStats(mState);
  }

  /* -------------------------------------------------------------------------- */
  /* Synthetic Fictional Radial Impact Pulse with Wall Shielding                */
  /* -------------------------------------------------------------------------- */

  /**
   * Apply a strictly synthetic fictional radial energy wave with falloff and wall shielding.
   * Uses cell-line raycasting against intact structures' shieldFactor.
   *
   * @returns {{ shieldedCount: number, hitStructs: number, hitUnits: number, debrisSpawned: number, killedUnits: Array<object>, breachedStructs: Array<object> }}
   */
  function applyImpactPulse(mState, world, structs, units, pulse, simTime, eventsOut) {
    const W = world.w;
    const H = world.h;
    const px = isFiniteNum(pulse.x) ? pulse.x : 0;
    const py = isFiniteNum(pulse.y) ? pulse.y : 0;
    const radius = clamp(isFiniteNum(pulse.radius) ? pulse.radius : 12, 1, 64);
    const strength = clamp(isFiniteNum(pulse.strength) ? pulse.strength : 100, 1, 1000);
    const kind = typeof pulse.kind === 'string' ? pulse.kind : 'pulse';

    // Gather intact shielding structures near pulse bounds for fast raycasting
    const nearStructs = [];
    if (Array.isArray(structs)) {
      for (let i = 0; i < structs.length; i++) {
        const s = structs[i];
        if (!s || s.breached) continue;
        const sw = s.w !== undefined ? s.w : 1;
        const sh = s.h !== undefined ? s.h : 1;
        if (s.x + sw < px - radius - 1 || s.x > px + radius + 1 || s.y + sh < py - radius - 1 || s.y > py + radius + 1) continue;
        const mp = resolveStructMatProps(s);
        const effShield = (s.type === 'powered_gate' && s.powered) ? 0 : mp.shieldFactor;
        nearStructs.push({ s, sw, sh, mp, effShield });
      }
    }

    function traceTransmission(x0, y0, x1, y1, ignoreStructId) {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.25 || nearStructs.length === 0) return { transmitted: 1.0, blockedAt: null };
      const steps = Math.ceil(dist * 2); // 0.5-cell DDA marching
      const seen = new Set();
      let transmitted = 1.0;
      let blockedAt = null;
      for (let st = 1; st < steps; st++) {
        const f = st / steps;
        const rx = x0 + dx * f;
        const ry = y0 + dy * f;
        for (let i = 0; i < nearStructs.length; i++) {
          const item = nearStructs[i];
          if (item.effShield <= 0) continue;
          const sid = item.s.id;
          if (sid === ignoreStructId || seen.has(sid)) continue;
          if (rx >= item.s.x && rx < item.s.x + item.sw && ry >= item.s.y && ry < item.s.y + item.sh) {
            seen.add(sid);
            transmitted *= (1 - item.effShield);
            if (!blockedAt && item.effShield >= 0.3) {
              blockedAt = { x: rx, y: ry, dist: dist * f, shieldFactor: item.effShield, structId: sid };
            }
          }
        }
        if (transmitted <= 0.02) break;
      }
      return { transmitted, blockedAt };
    }

    // 24 radial visual rays for renderer wave-arc shielding display
    const blockedRays = [];
    for (let k = 0; k < 24; k++) {
      const angle = (k / 24) * Math.PI * 2;
      const ex = px + Math.cos(angle) * radius;
      const ey = py + Math.sin(angle) * radius;
      const res = traceTransmission(px, py, ex, ey, null);
      if (res.blockedAt) {
        blockedRays.push({
          angle: round3(angle),
          endX: round2(res.blockedAt.x),
          endY: round2(res.blockedAt.y),
          dist: round2(res.blockedAt.dist),
          blocked: true,
          shieldFactor: round2(res.blockedAt.shieldFactor)
        });
      } else {
        blockedRays.push({
          angle: round3(angle),
          endX: round2(ex),
          endY: round2(ey),
          dist: round2(radius),
          blocked: false,
          shieldFactor: 0
        });
      }
    }

    let shieldedCount = 0;
    let hitStructs = 0;
    let hitUnits = 0;
    let debrisSpawned = 0;
    const killedUnits = [];
    const breachedStructs = [];

    // Apply to structures within radius
    for (let i = 0; i < nearStructs.length; i++) {
      const item = nearStructs[i];
      const s = item.s;
      const scx = s.x + item.sw * 0.5;
      const scy = s.y + item.sh * 0.5;
      const nx = clamp(px, s.x, s.x + item.sw);
      const ny = clamp(py, s.y, s.y + item.sh);
      const d = Math.hypot(nx - px, ny - py);
      if (d > radius) continue;
      const fall = Math.max(0, 1 - d / radius);
      const effFall = fall * (0.45 + 0.55 * fall);
      const res = traceTransmission(px, py, scx, scy, s.id);
      if (res.transmitted < 0.99) shieldedCount++;

      const dmg = strength * effFall * res.transmitted * (1.2 - item.mp.hardness * 0.55);
      if (dmg <= 0.5) continue;

      s.hp -= dmg;
      hitStructs++;

      if (s.hp <= 0 && !s.breached) {
        s.hp = 0;
        s.breached = true;
        breachedStructs.push(s);
        const shardMat = (item.mp.mat === 'glass' || s.type === 'view_window' || s.type === 'wall_glass') ? 'glass' : item.mp.mat;
        const shardCount = shardMat === 'glass' ? 6 : 4;
        for (let k = 0; k < shardCount; k++) {
          const ang = Math.atan2(scy - py, scx - px) + ((k / shardCount) - 0.5) * 1.8;
          const spd = 2.0 + (k % 3) * 1.4;
          pushDebris(mState, scx, scy, shardMat, Math.cos(ang) * spd, Math.sin(ang) * spd, ang);
          debrisSpawned++;
        }
        // Record debris material cell at struct center
        const dbx = clamp(Math.floor(scx), 0, W - 1);
        const dby = clamp(Math.floor(scy), 0, H - 1);
        const dbCell = ensureMaterialAt(mState, world, dbx, dby);
        if (dbCell) {
          dbCell.mat = 'debris';
          dbCell.hp = 50;
          dbCell.maxHp = 60;
          mState.activeCells.add(dby * W + dbx);
        }
        pushEvent(eventsOut, {
          t: round3(simTime),
          type: 'breach',
          structId: s.id,
          structType: s.type,
          x: round2(scx),
          y: round2(scy),
          cause: 'pulse',
          mat: shardMat
        });
      } else if (item.mp.flammable && effFall * res.transmitted > 0.35) {
        const wx = clamp(Math.floor(scx), 0, W - 1);
        const wy = clamp(Math.floor(scy), 0, H - 1);
        const wc = ensureMaterialAt(mState, world, wx, wy);
        if (wc && wc.mat === 'wood') {
          wc.heat = clamp(wc.heat + 0.65 * effFall * res.transmitted, 0, 1.5);
          mState.activeCells.add(wy * W + wx);
        }
      }
    }

    // Apply to material cells (bounded radius cap 18 to stay fast)
    const matRad = Math.min(radius, 18);
    const x0 = clamp(Math.floor(px - matRad), 0, W - 1);
    const y0 = clamp(Math.floor(py - matRad), 0, H - 1);
    const x1 = clamp(Math.ceil(px + matRad), 0, W - 1);
    const y1 = clamp(Math.ceil(py + matRad), 0, H - 1);
    let cellsUpdated = 0;

    for (let cy = y0; cy <= y1 && cellsUpdated < 256; cy++) {
      for (let cx = x0; cx <= x1 && cellsUpdated < 256; cx++) {
        const d = Math.hypot((cx + 0.5) - px, (cy + 0.5) - py);
        if (d > matRad) continue;
        const idx = cy * W + cx;
        const existing = mState.cells.get(idx);
        const probe = existing || inferMaterial(mState, world, cx, cy);
        if (!probe) continue;
        if (!existing && probe.mat !== 'wood' && probe.mat !== 'soil' && probe.mat !== 'water') continue;

        const fall = Math.max(0, 1 - d / radius);
        const effFall = fall * (0.45 + 0.55 * fall);
        const res = traceTransmission(px, py, cx + 0.5, cy + 0.5, null);
        const localEnergy = strength * effFall * res.transmitted;
        if (localEnergy < 12) continue;

        if (probe.mat === 'wood' && probe.wet < 0.25 && localEnergy >= 25) {
          const c = ensureMaterialAt(mState, world, cx, cy);
          c.heat = clamp(c.heat + 0.65 * effFall * res.transmitted, 0, 1.5);
          if (c.heat >= 0.55) c.burning = true;
          mState.activeCells.add(idx);
          cellsUpdated++;
        } else if (probe.mat === 'soil' && localEnergy >= 24) {
          const c = ensureMaterialAt(mState, world, cx, cy);
          c.hp -= localEnergy * 0.7;
          if (c.hp <= 0) {
            c.mat = 'debris';
            c.hp = 40;
            c.maxHp = 60;
          }
          mState.activeCells.add(idx);
          cellsUpdated++;
        } else if (probe.mat === 'water' && localEnergy >= 55 && mState.steam.length < MAX_STEAM) {
          pushSteam(mState, cx + 0.5, cy + 0.5, 1.2, 0.5);
          cellsUpdated++;
        }
      }
    }

    // Apply to living units within radius
    if (Array.isArray(units)) {
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u || !u.alive || u.sinking || u.falling) continue;
        const d = Math.hypot(u.x - px, u.y - py);
        if (d > radius) continue;
        const fall = Math.max(0, 1 - d / radius);
        const effFall = fall * (0.45 + 0.55 * fall);
        const res = traceTransmission(px, py, u.x, u.y, null);
        if (res.transmitted < 0.99) shieldedCount++;

        const dmg = strength * effFall * res.transmitted * 0.95;
        if (dmg <= 0.5) continue;

        hitUnits++;
        u.hp -= dmg;
        if (u.hp <= 0) {
          u.hp = 0;
          u.causeOfDeath = 'pulse';
          killedUnits.push(u);
        } else if (d > 1e-4) {
          const pushDist = Math.min(3.5, effFall * res.transmitted * 3.8);
          const nx = clamp(u.x + ((u.x - px) / d) * pushDist, 0.5, W - 0.5);
          const ny = clamp(u.y + ((u.y - py) / d) * pushDist, 0.5, H - 0.5);
          const pRes = traceTransmission(u.x, u.y, nx, ny, null);
          if (pRes.transmitted > 0.5) {
            u.x = nx;
            u.y = ny;
          }
        }
      }
    }

    if (mState.activePulses.length >= MAX_PULSES) mState.activePulses.shift();
    mState.activePulses.push({
      id: pulse.id || ('pulse_' + (mState.activePulses.length + 1)),
      x: px,
      y: py,
      radius,
      strength,
      kind,
      age: 0,
      maxAge: 1.25,
      blockedRays
    });

    pushEvent(eventsOut, {
      t: round3(simTime),
      type: 'impact_pulse',
      pulseId: pulse.id || null,
      x: round2(px),
      y: round2(py),
      radius,
      strength,
      shieldedCount,
      hitStructs,
      hitUnits,
      debrisSpawned
    });

    updateStats(mState);
    return { shieldedCount, hitStructs, hitUnits, debrisSpawned, killedUnits, breachedStructs };
  }

  /* -------------------------------------------------------------------------- */
  /* Reusable Component Power Network                                           */
  /* -------------------------------------------------------------------------- */

  const COMPONENT_KIND_ALIASES = Object.freeze({
    reactor: 'reactor_core',
    gate: 'powered_gate',
    light: 'signal_light',
    relay: 'junction_node',
    scrubber: 'air_scrubber',
    emitter: 'grav_emitter'
  });

  function normalizeComponentType(rawType) {
    const t = String(rawType || 'junction_node');
    return hasOwn(COMPONENT_KIND_ALIASES, t) ? COMPONENT_KIND_ALIASES[t] : t;
  }

  function createNetworkState(scene, structs) {
    const nodes = [];
    const nodeById = new Map();
    const structIdToNodeId = new Map();

    // 1. Explicit scene components (accepts either `type` or `kind`)
    const comps = (scene && Array.isArray(scene.components)) ? scene.components : [];
    for (let i = 0; i < comps.length; i++) {
      const c = comps[i];
      if (!c || !c.id) continue;
      const normType = normalizeComponentType(c.type || c.kind);
      const node = {
        id: String(c.id),
        type: normType,
        structId: c.structId ? String(c.structId) : null,
        x: isFiniteNum(c.x) ? c.x : 0,
        y: isFiniteNum(c.y) ? c.y : 0,
        roomId: c.roomId ? String(c.roomId) : null,
        on: c.on !== false,
        output: isFiniteNum(c.output) ? c.output : (normType === 'reactor_core' ? 25 : normType === 'water_wheel' ? 10 : 0),
        openWhenPowered: c.openWhenPowered !== false,
        powered: false,
        active: true,
        outputActive: 0
      };
      nodes.push(node);
      nodeById.set(node.id, node);
      if (node.structId) structIdToNodeId.set(node.structId, node.id);
    }

    // 2. Auto-register structures with network roles
    if (Array.isArray(structs)) {
      for (let i = 0; i < structs.length; i++) {
        const s = structs[i];
        if (!s || !NETWORK_STRUCT_TYPES[s.type]) continue;
        if (structIdToNodeId.has(s.id) || nodeById.has(s.id)) {
          const existing = nodeById.get(structIdToNodeId.get(s.id) || s.id);
          if (existing) {
            if (!existing.structId) existing.structId = s.id;
            if (!existing.x && !existing.y) {
              existing.x = s.x + (s.w || 1) * 0.5;
              existing.y = s.y + (s.h || 1) * 0.5;
            }
          }
          continue;
        }
        const def = structDefFor(s);
        const node = {
          id: s.id,
          type: s.type,
          structId: s.id,
          x: s.x + (s.w || def.w || 1) * 0.5,
          y: s.y + (s.h || def.h || 1) * 0.5,
          roomId: s.roomId ? String(s.roomId) : null,
          on: s.on !== false,
          output: isFiniteNum(s.powerOut) ? s.powerOut : (isFiniteNum(def.powerOut) ? def.powerOut : 0),
          openWhenPowered: s.openWhenPowered !== false,
          powered: false,
          active: !s.breached,
          outputActive: 0
        };
        nodes.push(node);
        nodeById.set(node.id, node);
        structIdToNodeId.set(s.id, node.id);
      }
    }

    const rawLinks = (scene && Array.isArray(scene.links)) ? scene.links : [];
    const links = [];
    for (let i = 0; i < rawLinks.length; i++) {
      const l = rawLinks[i];
      if (!l || !l.from || !l.to) continue;
      links.push({
        id: l.id ? String(l.id) : `link_${i}`,
        from: String(l.from),
        to: String(l.to),
        active: l.active !== false,
        kind: l.kind ? String(l.kind) : 'wire',
        energized: false
      });
    }

    return {
      nodes,
      links,
      powerSources: [],
      poweredCount: 0,
      totalNodes: nodes.length,
      activeLinks: 0
    };
  }

  function cloneNetworkState(net) {
    return {
      nodes: net.nodes.map(n => Object.assign({}, n)),
      links: net.links.map(l => Object.assign({}, l)),
      powerSources: net.powerSources.slice(),
      poweredCount: net.poweredCount,
      totalNodes: net.totalNodes,
      activeLinks: net.activeLinks
    };
  }

  function hasAdjacentWaterForWheel(node, struct, mState, world) {
    const W = world.w;
    const H = world.h;
    const x0 = struct ? clamp(Math.floor(struct.x) - 1, 0, W - 1) : clamp(Math.floor(node.x) - 2, 0, W - 1);
    const y0 = struct ? clamp(Math.floor(struct.y) - 1, 0, H - 1) : clamp(Math.floor(node.y) - 2, 0, H - 1);
    const x1 = struct ? clamp(Math.floor(struct.x + (struct.w || 1)), 0, W - 1) : clamp(Math.floor(node.x) + 2, 0, W - 1);
    const y1 = struct ? clamp(Math.floor(struct.y + (struct.h || 1)), 0, H - 1) : clamp(Math.floor(node.y) + 2, 0, H - 1);

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * W + x;
        const c = mState && mState.cells ? mState.cells.get(idx) : null;
        if (c && c.mat === 'water') {
          if (Math.hypot(c.flowX || 0, c.flowY || 0) >= 0.1 || (mState && mState.riverFlow !== false)) {
            return true;
          }
        }
        const tid = (mState && mState.terrainOverrides && mState.terrainOverrides.has(idx))
          ? mState.terrainOverrides.get(idx)
          : world.terrain[idx];
        if ((tid === 0 || tid === 1) && (!mState || mState.riverFlow !== false)) {
          return true;
        }
      }
    }
    return false;
  }

  function propagatePower(net, mState, world, structs, simTime, eventsOut) {
    if (!net || net.nodes.length === 0) return net;

    const structById = new Map();
    if (Array.isArray(structs)) {
      for (let i = 0; i < structs.length; i++) {
        const s = structs[i];
        if (s && s.id) structById.set(s.id, s);
      }
    }

    const nodeById = new Map();
    const queue = [];
    const powerSources = [];

    for (let i = 0; i < net.nodes.length; i++) {
      const n = net.nodes[i];
      n.powered = false;
      n.outputActive = 0;
      nodeById.set(n.id, n);
      const s = n.structId ? structById.get(n.structId) : structById.get(n.id);
      n.active = !(s && s.breached) && n.on !== false;

      if (!n.active) continue;
      const effType = normalizeComponentType((n.type && n.type !== 'junction_node') ? n.type : (s ? s.type : n.type));
      if (effType === 'water_wheel') {
        if (hasAdjacentWaterForWheel(n, s, mState, world)) {
          n.powered = true;
          n.outputActive = n.output > 0 ? n.output : 10;
          powerSources.push(n.id);
          queue.push(n.id);
        }
      } else if (effType === 'reactor_core') {
        n.powered = true;
        n.outputActive = n.output > 0 ? n.output : 25;
        powerSources.push(n.id);
        queue.push(n.id);
      } else if (effType === 'generator' && n.output > 0) {
        n.powered = true;
        n.outputActive = n.output;
        powerSources.push(n.id);
        queue.push(n.id);
      }
    }

    // Build undirected adjacency over active links and intact endpoint nodes
    const adj = new Map();
    for (let i = 0; i < net.links.length; i++) {
      const l = net.links[i];
      l.energized = false;
      if (l.active === false) continue;
      const a = nodeById.get(l.from);
      const b = nodeById.get(l.to);
      if (!a || !b || !a.active || !b.active) continue;
      let la = adj.get(a.id);
      if (!la) { la = []; adj.set(a.id, la); }
      la.push({ link: l, next: b });
      let lb = adj.get(b.id);
      if (!lb) { lb = []; adj.set(b.id, lb); }
      lb.push({ link: l, next: a });
    }

    // Deterministic BFS from active generators
    let qHead = 0;
    while (qHead < queue.length) {
      const curId = queue[qHead++];
      const edges = adj.get(curId);
      if (!edges) continue;
      for (let i = 0; i < edges.length; i++) {
        const edge = edges[i];
        edge.link.energized = true;
        if (!edge.next.powered) {
          edge.next.powered = true;
          queue.push(edge.next.id);
        }
      }
    }

    let poweredCount = 0;
    for (let i = 0; i < net.nodes.length; i++) {
      const n = net.nodes[i];
      if (n.powered) poweredCount++;
      const s = n.structId ? structById.get(n.structId) : structById.get(n.id);
      if (!s) continue;
      const wasPowered = s.powered;
      s.powered = !!n.powered;
      if (s.type === 'powered_gate') {
        s.open = (n.openWhenPowered === false) ? !s.powered : s.powered;
      } else if (s.type === 'airlock') {
        s.sealed = s.powered && !s.breached;
        s.open = !s.breached;
      } else if (s.type === 'signal_light') {
        s.lit = s.powered && !s.breached;
      } else if (s.type === 'grav_emitter' || s.type === 'air_scrubber') {
        s.active = s.powered && !s.breached;
      }
      if (wasPowered !== undefined && wasPowered !== s.powered && simTime > 0) {
        pushEvent(eventsOut, {
          t: round3(simTime),
          type: 'power_change',
          nodeId: n.id,
          structId: s.id,
          powered: s.powered
        });
      }
    }

    let activeLinks = 0;
    for (let i = 0; i < net.links.length; i++) {
      if (net.links[i].energized) activeLinks++;
    }

    net.powerSources = powerSources;
    net.poweredCount = poweredCount;
    net.totalNodes = net.nodes.length;
    net.activeLinks = activeLinks;
    return net;
  }

  /* -------------------------------------------------------------------------- */
  /* Frame Serialization Snapshot                                               */
  /* -------------------------------------------------------------------------- */

  function serializeMaterialSnapshot(mState) {
    const overlayCells = [];
    if (mState && mState.cells) {
      for (const c of mState.cells.values()) {
        if (overlayCells.length >= MAX_OVERLAY_CELLS) break;
        if (c.edited || c.burning || c.solidified || c.eroded || c.mat === 'debris' || c.wet >= 0.35 || c.heat >= 0.25) {
          overlayCells.push({
            x: c.x,
            y: c.y,
            mat: c.mat,
            hp: round2(c.hp),
            maxHp: round2(c.maxHp),
            wet: round2(c.wet),
            heat: round2(c.heat),
            burning: c.burning,
            solidified: c.solidified,
            eroded: c.eroded,
            flowX: round2(c.flowX),
            flowY: round2(c.flowY)
          });
        }
      }
    }
    return {
      overlayCells,
      steam: mState.steam.map(s => ({ x: round2(s.x), y: round2(s.y), r: round2(s.r), intensity: round2(s.intensity), age: round3(s.age), maxAge: s.maxAge })),
      debris: mState.debris.map(d => ({ x: round2(d.x), y: round2(d.y), mat: d.mat, rot: round2(d.rot), age: round3(d.age), maxAge: d.maxAge })),
      activePulses: mState.activePulses.map(p => ({
        id: p.id, x: p.x, y: p.y, radius: p.radius, strength: p.strength,
        kind: p.kind, age: round3(p.age), maxAge: p.maxAge,
        blockedRays: p.blockedRays
      })),
      stats: Object.assign({}, mState.stats)
    };
  }

  return {
    MATERIAL_DEFS,
    validateRulePack,
    createMaterialState,
    cloneMaterialState,
    stepMaterials,
    applyImpactPulse,
    createNetworkState,
    cloneNetworkState,
    propagatePower,
    getMaterialAt,
    serializeMaterialSnapshot
  };
});
