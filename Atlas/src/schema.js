/**
 * src/schema.js — Validation, normalization, and atomic batch transaction engine
 * for Ashen Gorge Atlas scene UTF-8 JSON documents.
 *
 * Shared by Node CLI and Browser runtime so validation/error semantics are identical.
 * Never mutates input on failure; returns actionable { path, code, message } errors.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.Schema = factory(root.Atlas.Catalog);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cat) {
  'use strict';

  const SCHEMA_ID = 'ashen-atlas-scene/v1';

  function err(path, code, message) {
    return { path, code, message };
  }

  function isInt(v) {
    return typeof v === 'number' && Number.isFinite(v) && Math.floor(v) === v;
  }

  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function inBounds(x, y, w, h) {
    const ww = w || Cat.WORLD_W;
    const hh = h || Cat.WORLD_H;
    return isInt(x) && isInt(y) && x >= 0 && y >= 0 && x < ww && y < hh;
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function resolveTerrainId(t) {
    if (typeof t === 'number' && isInt(t) && t >= 0 && t < Cat.TERRAINS.length) return t;
    if (typeof t === 'string' && Cat.TERRAIN_BY_KEY[t]) return Cat.TERRAIN_BY_KEY[t].id;
    return -1;
  }

  function resolveResourceId(r) {
    if (typeof r === 'number' && isInt(r) && r >= 0 && r < Cat.RESOURCES.length) return r;
    if (typeof r === 'string' && Cat.RESOURCE_BY_KEY[r]) return Cat.RESOURCE_BY_KEY[r].id;
    return -1;
  }

  function resolveOwnerId(o, modFactions) {
    const maxF = Cat.FACTIONS.length + (Array.isArray(modFactions) ? modFactions.length : 0);
    if (typeof o === 'number' && isInt(o) && o >= 0 && o < maxF) return o;
    if (typeof o === 'string') {
      if (Cat.FACTION_BY_KEY[o]) return Cat.FACTION_BY_KEY[o].id;
      if (Array.isArray(modFactions)) {
        const hit = modFactions.find(f => f && f.key === o);
        if (hit && isInt(hit.id)) return hit.id;
      }
    }
    return -1;
  }

  function makeEmptyScene(opts) {
    opts = opts || {};
    return {
      schema: SCHEMA_ID,
      id: opts.id || 'custom_scene',
      name: opts.name || 'Untitled Film Take',
      description: opts.description || '',
      seed: isInt(opts.seed) ? opts.seed : 20261201,
      worldSize: [Cat.WORLD_W, Cat.WORLD_H],
      duration: isNum(opts.duration) && opts.duration > 0 ? opts.duration : 20.0,
      settings: {
        sandbox: true,
        lavaSinking: true,
        lavaSinkDuration: 0.65,
        unitSizePx: 6,
        captureTime: 2.0,
        showTerritoryOverview: true
      },
      inventory: clone(Cat.DEFAULT_INVENTORY),
      cellEdits: [],
      structures: [],
      groups: [],
      cameraKeys: [
        { id: 'cam_0', t: 0, cmd: 'wide', x: 512, y: 256, zoom: 0.16, easing: 'smooth', label: 'Two-Continent Wide' }
      ],
      customPrefabs: [],
      activeModIds: [],
      theme: opts.theme || 'terrestrial',
      environment: opts.environment ? clone(opts.environment) : { vacuum: false, gravity: 1.0, ambientTemp: 293, airPressure: 1.0, riverFlow: true },
      orbitalShips: [],
      components: [],
      links: [],
      materialEdits: [],
      materialRules: [],
      impactPulses: []
    };
  }

  /**
   * Validate a scene object thoroughly without throwing.
   * Returns { ok: boolean, errors: Array<{path,code,message}>, warnings: Array<string> }
   */
  function validateScene(scene, modPack) {
    const errors = [];
    const warnings = [];
    const modFactions = modPack && Array.isArray(modPack.factions) ? modPack.factions : [];
    const modStructs = modPack && Array.isArray(modPack.structures) ? modPack.structures : [];
    const modItems = modPack && Array.isArray(modPack.items) ? modPack.items : [];

    function hasItem(id) {
      return !!Cat.ITEM_BY_ID[id] || modItems.some(it => it && it.id === id);
    }

    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) {
      return { ok: false, errors: [err('$', 'INVALID_TYPE', 'Scene must be a JSON object.')], warnings };
    }
    if (scene.schema && scene.schema !== SCHEMA_ID) {
      errors.push(err('schema', 'BAD_SCHEMA', `Expected "${SCHEMA_ID}", got "${scene.schema}".`));
    }
    if (!scene.id || typeof scene.id !== 'string') {
      errors.push(err('id', 'MISSING_ID', 'Scene "id" must be a non-empty string.'));
    }
    if (!isInt(scene.seed) || scene.seed < 0) {
      errors.push(err('seed', 'BAD_SEED', 'Scene "seed" must be a non-negative integer.'));
    }
    let ww = Cat.WORLD_W, hh = Cat.WORLD_H;
    if (scene.worldSize !== undefined) {
      if (!Array.isArray(scene.worldSize) || scene.worldSize.length !== 2 || !isInt(scene.worldSize[0]) || !isInt(scene.worldSize[1]) || scene.worldSize[0] < 64 || scene.worldSize[1] < 64) {
        errors.push(err('worldSize', 'BAD_WORLD_SIZE', 'worldSize must be [width>=64, height>=64] integers.'));
      } else {
        ww = scene.worldSize[0];
        hh = scene.worldSize[1];
      }
    }
    if (!isNum(scene.duration) || scene.duration <= 0 || scene.duration > 600) {
      errors.push(err('duration', 'BAD_DURATION', 'Scene "duration" must be a number in (0, 600] seconds.'));
    }

    if (scene.inventory !== undefined) {
      if (!scene.inventory || typeof scene.inventory !== 'object' || Array.isArray(scene.inventory)) {
        errors.push(err('inventory', 'BAD_INVENTORY', 'inventory must be an object mapping item ID -> integer qty.'));
      } else {
        for (const [k, v] of Object.entries(scene.inventory)) {
          if (!hasItem(k)) errors.push(err(`inventory.${k}`, 'UNKNOWN_ITEM', `Unknown item ID "${k}".`));
          if (!isInt(v) || v < 0) errors.push(err(`inventory.${k}`, 'BAD_QTY', `Inventory quantity for "${k}" must be an integer >= 0.`));
        }
      }
    }

    // cellEdits: [x, y, terrainId?, elev?, resourceId?, ownerId?]
    if (scene.cellEdits !== undefined) {
      if (!Array.isArray(scene.cellEdits)) {
        errors.push(err('cellEdits', 'BAD_TYPE', 'cellEdits must be an array.'));
      } else {
        for (let i = 0; i < scene.cellEdits.length; i++) {
          const e = scene.cellEdits[i];
          if (!Array.isArray(e) || e.length < 3) {
            errors.push(err(`cellEdits[${i}]`, 'BAD_EDIT', 'Each cellEdit must be [x, y, terrain, elev?, resource?, owner?].'));
            continue;
          }
          if (!inBounds(e[0], e[1], ww, hh)) {
            errors.push(err(`cellEdits[${i}]`, 'OUT_OF_BOUNDS', `Cell (${e[0]}, ${e[1]}) outside world ${ww}x${hh}.`));
          }
          if (e[2] !== null && e[2] !== undefined && resolveTerrainId(e[2]) < 0) {
            errors.push(err(`cellEdits[${i}][2]`, 'UNKNOWN_TERRAIN', `Unknown terrain "${e[2]}".`));
          }
          if (e[3] !== null && e[3] !== undefined && (!isNum(e[3]) || e[3] < 0 || e[3] > 255)) {
            errors.push(err(`cellEdits[${i}][3]`, 'BAD_ELEV', `Elevation must be 0..255, got "${e[3]}".`));
          }
          if (e[4] !== null && e[4] !== undefined && resolveResourceId(e[4]) < 0) {
            errors.push(err(`cellEdits[${i}][4]`, 'UNKNOWN_RESOURCE', `Unknown resource "${e[4]}".`));
          }
          if (e[5] !== null && e[5] !== undefined && resolveOwnerId(e[5], modFactions) < 0) {
            errors.push(err(`cellEdits[${i}][5]`, 'UNKNOWN_OWNER', `Unknown faction owner "${e[5]}".`));
          }
        }
      }
    }

    // structures
    const structIds = new Set();
    if (!Array.isArray(scene.structures)) {
      errors.push(err('structures', 'BAD_TYPE', 'structures must be an array.'));
    } else {
      for (let i = 0; i < scene.structures.length; i++) {
        const s = scene.structures[i];
        const p = `structures[${i}]`;
        if (!s || typeof s !== 'object') {
          errors.push(err(p, 'BAD_TYPE', 'Structure must be an object.'));
          continue;
        }
        if (!s.id || typeof s.id !== 'string') {
          errors.push(err(`${p}.id`, 'MISSING_ID', 'Structure id must be a non-empty string.'));
        } else if (structIds.has(s.id)) {
          errors.push(err(`${p}.id`, 'DUP_ID', `Duplicate structure id "${s.id}".`));
        } else {
          structIds.add(s.id);
        }
        const def = Cat.STRUCTURE_BY_ID[s.type] || modStructs.find(ms => ms && ms.id === s.type);
        if (!def) {
          errors.push(err(`${p}.type`, 'UNKNOWN_STRUCTURE', `Unknown structure type "${s.type}". Valid: ${Cat.STRUCTURES.map(x => x.id).join(', ')}.`));
        }
        const sw = s.w !== undefined ? s.w : (def ? def.w : 1);
        const sh = s.h !== undefined ? s.h : (def ? def.h : 1);
        if (!isInt(sw) || !isInt(sh) || sw < 1 || sh < 1 || sw > 128 || sh > 128) {
          errors.push(err(`${p}.w`, 'BAD_SIZE', `Structure size (${sw}x${sh}) must be integers in [1, 128].`));
        }
        if (!inBounds(s.x, s.y, ww, hh) || !inBounds(s.x + sw - 1, s.y + sh - 1, ww, hh)) {
          errors.push(err(`${p}.x`, 'OUT_OF_BOUNDS', `Structure "${s.id}" at (${s.x},${s.y}) size ${sw}x${sh} exceeds world ${ww}x${hh}.`));
        }
        if (resolveOwnerId(s.owner === undefined ? 0 : s.owner, modFactions) < 0) {
          errors.push(err(`${p}.owner`, 'UNKNOWN_OWNER', `Unknown faction owner "${s.owner}".`));
        }
        if (s.hp !== undefined && (!isNum(s.hp) || s.hp < 0)) {
          errors.push(err(`${p}.hp`, 'BAD_HP', `Structure hp must be >= 0, got "${s.hp}".`));
        }
      }
    }

    // groups
    const groupIds = new Set();
    if (!Array.isArray(scene.groups)) {
      errors.push(err('groups', 'BAD_TYPE', 'groups must be an array.'));
    } else {
      for (let i = 0; i < scene.groups.length; i++) {
        const g = scene.groups[i];
        const p = `groups[${i}]`;
        if (!g || typeof g !== 'object') {
          errors.push(err(p, 'BAD_TYPE', 'Group must be an object.'));
          continue;
        }
        if (!g.id || typeof g.id !== 'string') {
          errors.push(err(`${p}.id`, 'MISSING_ID', 'Group id must be a non-empty string.'));
        } else if (groupIds.has(g.id)) {
          errors.push(err(`${p}.id`, 'DUP_ID', `Duplicate group id "${g.id}".`));
        } else {
          groupIds.add(g.id);
        }
        const ow = resolveOwnerId(g.owner, modFactions);
        if (ow <= 0) {
          errors.push(err(`${p}.owner`, 'BAD_OWNER', `Group owner must be an active faction (1..4 or key), got "${g.owner}".`));
        }
        if (!isInt(g.count) || g.count < 1 || g.count > 2000) {
          errors.push(err(`${p}.count`, 'BAD_COUNT', `Group count must be integer in [1, 2000], got "${g.count}".`));
        }
        if (g.formation && !Cat.FORMATIONS.includes(g.formation)) {
          errors.push(err(`${p}.formation`, 'UNKNOWN_FORMATION', `Unknown formation "${g.formation}". Valid: ${Cat.FORMATIONS.join(', ')}.`));
        }
        if (g.order && !Cat.ORDERS.includes(g.order)) {
          errors.push(err(`${p}.order`, 'UNKNOWN_ORDER', `Unknown order "${g.order}". Valid: ${Cat.ORDERS.join(', ')}.`));
        }
        if (g.routeMode && !Cat.ROUTE_MODES.includes(g.routeMode)) {
          errors.push(err(`${p}.routeMode`, 'UNKNOWN_ROUTE_MODE', `Unknown routeMode "${g.routeMode}". Valid: ${Cat.ROUTE_MODES.join(', ')}.`));
        }
        if (!isNum(g.speed) || g.speed < 0 || g.speed > 60) {
          errors.push(err(`${p}.speed`, 'BAD_SPEED', `Group speed must be in [0, 60] cells/sec, got "${g.speed}".`));
        }
        if (g.startTime !== undefined && (!isNum(g.startTime) || g.startTime < -10 || g.startTime > 600)) {
          errors.push(err(`${p}.startTime`, 'BAD_TIME', `Group startTime must be in [-10, 600].`));
        }
        if (!Array.isArray(g.waypoints) || g.waypoints.length < 1) {
          errors.push(err(`${p}.waypoints`, 'BAD_WAYPOINTS', 'Group must have at least 1 waypoint [x, y].'));
        } else {
          for (let j = 0; j < g.waypoints.length; j++) {
            const wp = g.waypoints[j];
            if (!Array.isArray(wp) || wp.length < 2 || !isNum(wp[0]) || !isNum(wp[1]) || wp[0] < 0 || wp[1] < 0 || wp[0] >= ww || wp[1] >= hh) {
              errors.push(err(`${p}.waypoints[${j}]`, 'OUT_OF_BOUNDS', `Waypoint (${wp && wp[0]}, ${wp && wp[1]}) out of world bounds ${ww}x${hh}.`));
            }
          }
        }
        if (g.commander !== undefined && g.commander !== null) {
          if (typeof g.commander !== 'object') {
            errors.push(err(`${p}.commander`, 'BAD_TYPE', 'commander must be an object or null.'));
          } else if (g.commander.insignia && !Cat.INSIGNIAS.includes(g.commander.insignia)) {
            warnings.push(`Group "${g.id}" uses non-standard insignia "${g.commander.insignia}"; renderer falls back to "star".`);
          }
        }
        if (g.transitMode !== undefined && !Cat.TRANSIT_MODES.includes(g.transitMode)) {
          errors.push(err(`${p}.transitMode`, 'UNKNOWN_TRANSIT', `Unknown transitMode "${g.transitMode}". Valid: ${Cat.TRANSIT_MODES.join(', ')}.`));
        }
        if (g.boundary !== undefined && g.boundary !== null) {
          if (typeof g.boundary !== 'object' || Array.isArray(g.boundary)) {
            errors.push(err(`${p}.boundary`, 'BAD_BOUNDARY', 'Group boundary must be an object or null.'));
          } else if (g.boundary.mode && !Cat.BOUNDARY_MODES.includes(g.boundary.mode)) {
            errors.push(err(`${p}.boundary.mode`, 'BAD_BOUNDARY_MODE', `Unknown boundary mode "${g.boundary.mode}".`));
          } else if (g.boundary.mode === 'leash' && (!isNum(g.boundary.radius) || g.boundary.radius <= 0 || g.boundary.radius > 200)) {
            errors.push(err(`${p}.boundary.radius`, 'BAD_BOUNDARY_RADIUS', 'Leash radius must be in (0, 200].'));
          } else if (g.boundary.mode === 'rect') {
            if (!isNum(g.boundary.x0) || !isNum(g.boundary.y0) || !isNum(g.boundary.x1) || !isNum(g.boundary.y1) || g.boundary.x1 <= g.boundary.x0 || g.boundary.y1 <= g.boundary.y0) {
              errors.push(err(`${p}.boundary`, 'BAD_BOUNDARY_RECT', 'Rect boundary requires x1>x0 and y1>y0.'));
            }
          }
        }
      }
    }

    // Optional Forge fields
    if (scene.theme !== undefined && !['terrestrial', 'orbital'].includes(scene.theme)) {
      errors.push(err('theme', 'BAD_THEME', `Unknown theme "${scene.theme}". Valid: terrestrial, orbital.`));
    }
    if (scene.materialEdits !== undefined) {
      if (!Array.isArray(scene.materialEdits)) {
        errors.push(err('materialEdits', 'BAD_TYPE', 'materialEdits must be an array.'));
      } else {
        for (let i = 0; i < scene.materialEdits.length; i++) {
          const me = scene.materialEdits[i];
          if (!Array.isArray(me) || me.length < 3 || !inBounds(me[0], me[1], ww, hh) || typeof me[2] !== 'string') {
            errors.push(err(`materialEdits[${i}]`, 'BAD_MATERIAL_EDIT', 'Each materialEdit must be [x, y, mat, hp?, wet?, heat?, perm?, flowX?, flowY?].'));
          }
        }
      }
    }
    if (scene.materialRules !== undefined) {
      if (!Array.isArray(scene.materialRules) || scene.materialRules.length > 32) {
        errors.push(err('materialRules', 'BAD_RULES', 'materialRules must be an array of at most 32 safe rule objects.'));
      } else {
        const badStrRe = /(eval\s*\(|Function\s*\(|__proto__|constructor|prototype|<script)/i;
        for (let i = 0; i < scene.materialRules.length; i++) {
          const r = scene.materialRules[i];
          const rp = `materialRules[${i}]`;
          if (!r || typeof r !== 'object' || Array.isArray(r) || !r.id || !r.when || !r.then) {
            errors.push(err(rp, 'BAD_RULE', 'Rule requires { id, when, then }.'));
            continue;
          }
          if (badStrRe.test(JSON.stringify(r))) {
            errors.push(err(rp, 'UNSAFE_RULE', 'Executable or prototype tokens forbidden in materialRules.'));
          }
        }
      }
    }
    if (scene.components !== undefined) {
      if (!Array.isArray(scene.components)) errors.push(err('components', 'BAD_TYPE', 'components must be an array.'));
      else {
        const cids = new Set();
        for (let i = 0; i < scene.components.length; i++) {
          const c = scene.components[i];
          if (!c || typeof c !== 'object' || !c.id || !c.kind) {
            errors.push(err(`components[${i}]`, 'BAD_COMPONENT', 'Component requires { id, kind, x, y }.'));
          } else if (cids.has(c.id)) {
            errors.push(err(`components[${i}].id`, 'DUP_ID', `Duplicate component id "${c.id}".`));
          } else {
            cids.add(c.id);
          }
        }
      }
    }
    if (scene.links !== undefined) {
      if (!Array.isArray(scene.links)) errors.push(err('links', 'BAD_TYPE', 'links must be an array.'));
      else {
        for (let i = 0; i < scene.links.length; i++) {
          const l = scene.links[i];
          if (!l || typeof l !== 'object' || !l.from || !l.to) {
            errors.push(err(`links[${i}]`, 'BAD_LINK', 'Link requires { id?, from, to, active? }.'));
          }
        }
      }
    }
    if (scene.impactPulses !== undefined) {
      if (!Array.isArray(scene.impactPulses)) errors.push(err('impactPulses', 'BAD_TYPE', 'impactPulses must be an array.'));
      else {
        for (let i = 0; i < scene.impactPulses.length; i++) {
          const ip = scene.impactPulses[i];
          if (!ip || typeof ip !== 'object' || !isNum(ip.t) || !isNum(ip.x) || !isNum(ip.y) || !isNum(ip.radius) || ip.radius <= 0 || ip.radius > 80 || !isNum(ip.strength) || ip.strength < 0 || ip.strength > 500) {
            errors.push(err(`impactPulses[${i}]`, 'BAD_PULSE', 'Impact pulse requires { t, x, y, radius (0..80], strength [0..500] }.'));
          }
        }
      }
    }

    // cameraKeys
    if (scene.cameraKeys !== undefined) {
      if (!Array.isArray(scene.cameraKeys)) {
        errors.push(err('cameraKeys', 'BAD_TYPE', 'cameraKeys must be an array.'));
      } else {
        for (let i = 0; i < scene.cameraKeys.length; i++) {
          const ck = scene.cameraKeys[i];
          const p = `cameraKeys[${i}]`;
          if (!ck || typeof ck !== 'object') {
            errors.push(err(p, 'BAD_TYPE', 'Camera keyframe must be an object.'));
            continue;
          }
          if (!isNum(ck.t) || ck.t < 0 || ck.t > 600) {
            errors.push(err(`${p}.t`, 'BAD_TIME', `Camera key t must be in [0, 600].`));
          }
          if (ck.cmd && !Cat.CAMERA_CMDS.includes(ck.cmd)) {
            errors.push(err(`${p}.cmd`, 'UNKNOWN_CAM_CMD', `Unknown camera cmd "${ck.cmd}". Valid: ${Cat.CAMERA_CMDS.join(', ')}.`));
          }
          if (ck.easing && !Cat.EASINGS.includes(ck.easing)) {
            errors.push(err(`${p}.easing`, 'UNKNOWN_EASING', `Unknown easing "${ck.easing}". Valid: ${Cat.EASINGS.join(', ')}.`));
          }
          if (!isNum(ck.x) || !isNum(ck.y) || ck.x < -100 || ck.y < -100 || ck.x > ww + 100 || ck.y > hh + 100) {
            errors.push(err(`${p}.x`, 'OUT_OF_BOUNDS', `Camera key coords (${ck.x},${ck.y}) wildly out of bounds.`));
          }
          if (!isNum(ck.zoom) || ck.zoom < 0.05 || ck.zoom > 8.0) {
            errors.push(err(`${p}.zoom`, 'BAD_ZOOM', `Camera zoom must be in [0.05, 8.0], got "${ck.zoom}".`));
          }
          if (ck.cmd === 'follow' && ck.targetGroupId && !groupIds.has(ck.targetGroupId)) {
            errors.push(err(`${p}.targetGroupId`, 'UNKNOWN_GROUP', `Camera follow references unknown group "${ck.targetGroupId}".`));
          }
        }
      }
    }

    return { ok: errors.length === 0, errors, warnings };
  }

  /**
   * Check whether inventory can cover cost map.
   */
  function canAfford(inventory, cost) {
    if (!cost) return { ok: true, missing: {} };
    const missing = {};
    let ok = true;
    for (const [k, v] of Object.entries(cost)) {
      const have = (inventory && inventory[k]) || 0;
      if (have < v) {
        ok = false;
        missing[k] = v - have;
      }
    }
    return { ok, missing };
  }

  function payCost(inventory, cost) {
    for (const [k, v] of Object.entries(cost || {})) {
      inventory[k] = Math.max(0, (inventory[k] || 0) - v);
    }
  }

  /**
   * Atomic batch transaction engine.
   * Clones scene, applies every operation strictly, validates final scene.
   * If ANY op or final validation fails, returns { ok: false, errors, scene: null }.
   */
  function applyBatchOps(inputScene, ops, opts) {
    opts = opts || {};
    const modPack = opts.modPack || null;
    const modFactions = modPack && Array.isArray(modPack.factions) ? modPack.factions : [];
    const modRecipes = modPack && Array.isArray(modPack.recipes) ? modPack.recipes : [];
    const modStructs = modPack && Array.isArray(modPack.structures) ? modPack.structures : [];
    const world = opts.world || null;

    if (!Array.isArray(ops)) {
      return { ok: false, errors: [err('ops', 'BAD_OPS', 'Operations payload must be a JSON array (or object with "ops" array).')], applied: 0, scene: null };
    }

    const baseVal = validateScene(inputScene, modPack);
    if (!baseVal.ok) {
      return { ok: false, errors: baseVal.errors.map(e => err('base.' + e.path, e.code, e.message)), applied: 0, scene: null };
    }

    const sc = clone(inputScene);
    sc.cellEdits = sc.cellEdits || [];
    sc.inventory = sc.inventory || clone(Cat.DEFAULT_INVENTORY);
    sc.cameraKeys = sc.cameraKeys || [];
    sc.customPrefabs = sc.customPrefabs || [];
    const errors = [];
    const log = [];
    const ww = sc.worldSize ? sc.worldSize[0] : Cat.WORLD_W;
    const hh = sc.worldSize ? sc.worldSize[1] : Cat.WORLD_H;

    function upsertCellEdit(x, y, t, el, r, ow) {
      // Keep last edit compact by replacing identical (x,y)
      for (let i = sc.cellEdits.length - 1; i >= 0; i--) {
        if (sc.cellEdits[i][0] === x && sc.cellEdits[i][1] === y) {
          const prev = sc.cellEdits[i];
          sc.cellEdits[i] = [
            x, y,
            t !== undefined ? t : prev[2],
            el !== undefined ? el : prev[3],
            r !== undefined ? r : prev[4],
            ow !== undefined ? ow : prev[5]
          ];
          return;
        }
      }
      sc.cellEdits.push([x, y, t === undefined ? null : t, el === undefined ? null : el, r === undefined ? null : r, ow === undefined ? null : ow]);
    }

    function structDef(typeId) {
      return Cat.STRUCTURE_BY_ID[typeId] || modStructs.find(s => s && s.id === typeId) || null;
    }

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      const p = `ops[${i}]`;
      if (!op || typeof op !== 'object' || !op.op) {
        errors.push(err(p, 'BAD_OP', 'Each op must be an object with an "op" string.'));
        continue;
      }

      switch (op.op) {
        case 'set_cell': {
          if (!inBounds(op.x, op.y, ww, hh)) {
            errors.push(err(p, 'OUT_OF_BOUNDS', `set_cell (${op.x},${op.y}) outside ${ww}x${hh}.`));
            break;
          }
          const tId = op.terrain !== undefined ? resolveTerrainId(op.terrain) : undefined;
          if (op.terrain !== undefined && tId < 0) { errors.push(err(p, 'UNKNOWN_TERRAIN', `Unknown terrain "${op.terrain}".`)); break; }
          const rId = op.resource !== undefined ? resolveResourceId(op.resource) : undefined;
          if (op.resource !== undefined && rId < 0) { errors.push(err(p, 'UNKNOWN_RESOURCE', `Unknown resource "${op.resource}".`)); break; }
          const owId = op.owner !== undefined ? resolveOwnerId(op.owner, modFactions) : undefined;
          if (op.owner !== undefined && owId < 0) { errors.push(err(p, 'UNKNOWN_OWNER', `Unknown owner "${op.owner}".`)); break; }
          upsertCellEdit(op.x, op.y, tId, op.elev, rId, owId);
          log.push(`set_cell(${op.x},${op.y})`);
          break;
        }
        case 'paint_rect': {
          const { x0, y0, x1, y1 } = op;
          if (!inBounds(x0, y0, ww, hh) || !inBounds(x1, y1, ww, hh) || x1 < x0 || y1 < y0) {
            errors.push(err(p, 'BAD_RECT', `Invalid paint_rect (${x0},${y0})..(${x1},${y1}).`));
            break;
          }
          if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) {
            errors.push(err(p, 'RECT_TOO_LARGE', 'paint_rect area exceeds 4096 cells per op.'));
            break;
          }
          const tId = op.terrain !== undefined ? resolveTerrainId(op.terrain) : undefined;
          if (op.terrain !== undefined && tId < 0) { errors.push(err(p, 'UNKNOWN_TERRAIN', `Unknown terrain "${op.terrain}".`)); break; }
          const rId = op.resource !== undefined ? resolveResourceId(op.resource) : undefined;
          if (op.resource !== undefined && rId < 0) { errors.push(err(p, 'UNKNOWN_RESOURCE', `Unknown resource "${op.resource}".`)); break; }
          const owId = op.owner !== undefined ? resolveOwnerId(op.owner, modFactions) : undefined;
          if (op.owner !== undefined && owId < 0) { errors.push(err(p, 'UNKNOWN_OWNER', `Unknown owner "${op.owner}".`)); break; }
          for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
              upsertCellEdit(x, y, tId, op.elev, rId, owId);
            }
          }
          log.push(`paint_rect(${x0},${y0},${x1},${y1})`);
          break;
        }
        case 'place_structure': {
          const def = structDef(op.type);
          if (!def) { errors.push(err(p, 'UNKNOWN_STRUCTURE', `Unknown structure type "${op.type}".`)); break; }
          const sid = op.id || `str_${op.type}_${op.x}_${op.y}_${i}`;
          if (sc.structures.some(s => s.id === sid)) {
            errors.push(err(p, 'DUP_ID', `Structure id "${sid}" already exists.`));
            break;
          }
          const sw = op.w !== undefined ? op.w : def.w;
          const sh = op.h !== undefined ? op.h : def.h;
          const ow = op.owner !== undefined ? resolveOwnerId(op.owner, modFactions) : 0;
          if (ow < 0) { errors.push(err(p, 'UNKNOWN_OWNER', `Unknown owner "${op.owner}".`)); break; }
          if (!inBounds(op.x, op.y, ww, hh) || !inBounds(op.x + sw - 1, op.y + sh - 1, ww, hh)) {
            errors.push(err(p, 'OUT_OF_BOUNDS', `Structure "${sid}" at (${op.x},${op.y}) ${sw}x${sh} outside world.`));
            break;
          }
          const sandbox = sc.settings && sc.settings.sandbox;
          if (!sandbox && def.cost) {
            const aff = canAfford(sc.inventory, def.cost);
            if (!aff.ok) {
              errors.push(err(p, 'INSUFFICIENT_MATERIALS', `Need ${JSON.stringify(aff.missing)} to build "${op.type}" (set settings.sandbox=true to bypass).`));
              break;
            }
            payCost(sc.inventory, def.cost);
          }
          sc.structures.push({
            id: sid,
            type: op.type,
            x: op.x,
            y: op.y,
            w: sw,
            h: sh,
            owner: ow,
            hp: op.hp !== undefined ? op.hp : def.hp,
            maxHp: def.hp,
            facing: isNum(op.facing) ? op.facing : 180,
            label: op.label || ''
          });
          log.push(`place_structure(${sid}:${op.type})`);
          break;
        }
        case 'remove_structure': {
          const idx = sc.structures.findIndex(s => s.id === op.id);
          if (idx < 0) { errors.push(err(p, 'NOT_FOUND', `Structure "${op.id}" not found.`)); break; }
          sc.structures.splice(idx, 1);
          log.push(`remove_structure(${op.id})`);
          break;
        }
        case 'update_structure': {
          const st = sc.structures.find(s => s.id === op.id);
          if (!st) { errors.push(err(p, 'NOT_FOUND', `Structure "${op.id}" not found.`)); break; }
          const patch = op.patch || {};
          if (patch.owner !== undefined) {
            const ow = resolveOwnerId(patch.owner, modFactions);
            if (ow < 0) { errors.push(err(p, 'UNKNOWN_OWNER', `Unknown owner "${patch.owner}".`)); break; }
            st.owner = ow;
          }
          if (patch.hp !== undefined) st.hp = patch.hp;
          if (patch.facing !== undefined) st.facing = patch.facing;
          if (patch.x !== undefined) st.x = patch.x;
          if (patch.y !== undefined) st.y = patch.y;
          if (patch.label !== undefined) st.label = String(patch.label);
          log.push(`update_structure(${op.id})`);
          break;
        }
        case 'stamp_blueprint': {
          const bp = Cat.BLUEPRINT_BY_ID[op.blueprint] || sc.customPrefabs.find(b => b.id === op.blueprint);
          if (!bp) { errors.push(err(p, 'UNKNOWN_BLUEPRINT', `Unknown blueprint "${op.blueprint}".`)); break; }
          const ow = op.owner !== undefined ? resolveOwnerId(op.owner, modFactions) : 1;
          if (ow < 0) { errors.push(err(p, 'UNKNOWN_OWNER', `Unknown owner "${op.owner}".`)); break; }
          const prefix = op.prefix || `${op.blueprint}_${op.x}_${op.y}`;
          const totalCost = {};
          for (let j = 0; j < bp.items.length; j++) {
            const it = bp.items[j];
            const def = structDef(it.type);
            if (!def) continue;
            if (def.cost) {
              for (const [k, v] of Object.entries(def.cost)) {
                totalCost[k] = (totalCost[k] || 0) + v;
              }
            }
          }
          const sandbox = sc.settings && sc.settings.sandbox;
          let shouldPay = !sandbox && Object.keys(totalCost).length > 0;
          if (shouldPay) {
            const aff = canAfford(sc.inventory, totalCost);
            if (!aff.ok) {
              errors.push(err(p, 'INSUFFICIENT_MATERIALS', `Need ${JSON.stringify(aff.missing)} to stamp blueprint "${op.blueprint}" (set settings.sandbox=true to bypass).`));
              break;
            }
          }
          const newStructures = [];
          for (let j = 0; j < bp.items.length; j++) {
            const it = bp.items[j];
            const def = structDef(it.type);
            if (!def) continue;
            const sx = op.x + it.dx;
            const sy = op.y + it.dy;
            const sw = it.w || def.w;
            const sh = it.h || def.h;
            if (!inBounds(sx, sy, ww, hh) || !inBounds(sx + sw - 1, sy + sh - 1, ww, hh)) {
              errors.push(err(p, 'OUT_OF_BOUNDS', `Blueprint item ${it.type} at (${sx},${sy}) out of bounds.`));
              break;
            }
            const sid = `${prefix}_${j}`;
            newStructures.push({
              id: sid, type: it.type, x: sx, y: sy, w: sw, h: sh,
              owner: ow, hp: def.hp, maxHp: def.hp, facing: it.facing || 180, label: ''
            });
          }
          if (errors.some(e => e.path === p && e.code === 'OUT_OF_BOUNDS')) break;
          if (shouldPay) payCost(sc.inventory, totalCost);
          for (const st of newStructures) sc.structures.push(st);
          log.push(`stamp_blueprint(${op.blueprint}@${op.x},${op.y})`);
          break;
        }
        case 'upsert_group': {
          const g = op.group;
          if (!g || typeof g !== 'object' || !g.id) {
            errors.push(err(p, 'BAD_GROUP', 'upsert_group requires group object with id.'));
            break;
          }
          const idx = sc.groups.findIndex(x => x.id === g.id);
          if (idx >= 0) sc.groups[idx] = clone(g);
          else sc.groups.push(clone(g));
          log.push(`upsert_group(${g.id})`);
          break;
        }
        case 'remove_group': {
          const idx = sc.groups.findIndex(x => x.id === op.id);
          if (idx < 0) { errors.push(err(p, 'NOT_FOUND', `Group "${op.id}" not found.`)); break; }
          sc.groups.splice(idx, 1);
          log.push(`remove_group(${op.id})`);
          break;
        }
        case 'set_camera_key': {
          const ck = op.key;
          if (!ck || typeof ck !== 'object' || !ck.id) {
            errors.push(err(p, 'BAD_CAM_KEY', 'set_camera_key requires key object with id.'));
            break;
          }
          const idx = sc.cameraKeys.findIndex(k => k.id === ck.id);
          if (idx >= 0) sc.cameraKeys[idx] = clone(ck);
          else sc.cameraKeys.push(clone(ck));
          sc.cameraKeys.sort((a, b) => a.t - b.t);
          log.push(`set_camera_key(${ck.id})`);
          break;
        }
        case 'remove_camera_key': {
          const idx = sc.cameraKeys.findIndex(k => k.id === op.id);
          if (idx < 0) { errors.push(err(p, 'NOT_FOUND', `Camera key "${op.id}" not found.`)); break; }
          sc.cameraKeys.splice(idx, 1);
          log.push(`remove_camera_key(${op.id})`);
          break;
        }
        case 'set_inventory': {
          if (!op.item || !isNum(op.qty) || op.qty < 0) {
            errors.push(err(p, 'BAD_INVENTORY', 'set_inventory requires item and qty>=0.'));
            break;
          }
          if (!isInt(op.qty)) {
            errors.push(err(p, 'BAD_QTY', 'set_inventory requires an integer qty.'));
            break;
          }
          sc.inventory[op.item] = op.qty;
          log.push(`set_inventory(${op.item}=${op.qty})`);
          break;
        }
        case 'craft': {
          const rec = Cat.RECIPE_BY_ID[op.recipe] || modRecipes.find(r => r && r.id === op.recipe);
          if (!rec) { errors.push(err(p, 'UNKNOWN_RECIPE', `Unknown recipe "${op.recipe}".`)); break; }
          if (op.count !== undefined && (!isInt(op.count) || op.count < 1)) {
            errors.push(err(p, 'BAD_COUNT', `Craft count must be a positive integer, got "${op.count}".`));
            break;
          }
          const times = op.count === undefined ? 1 : op.count;
          const totalIn = {};
          for (const [k, v] of Object.entries(rec.inputs)) totalIn[k] = v * times;
          const aff = canAfford(sc.inventory, totalIn);
          if (!aff.ok) {
            errors.push(err(p, 'INSUFFICIENT_MATERIALS', `Craft "${op.recipe}" x${times} missing ${JSON.stringify(aff.missing)}.`));
            break;
          }
          payCost(sc.inventory, totalIn);
          for (const [k, v] of Object.entries(rec.outputs)) {
            sc.inventory[k] = (sc.inventory[k] || 0) + v * times;
          }
          log.push(`craft(${op.recipe}x${times})`);
          break;
        }
        case 'harvest': {
          if (!inBounds(op.x, op.y, ww, hh)) {
            errors.push(err(p, 'OUT_OF_BOUNDS', `harvest (${op.x},${op.y}) outside world.`));
            break;
          }
          let rId = null;
          for (let j = sc.cellEdits.length - 1; j >= 0; j--) {
            const e = sc.cellEdits[j];
            if (e[0] === op.x && e[1] === op.y && e[4] !== null && e[4] !== undefined) {
              rId = resolveResourceId(e[4]);
              break;
            }
          }
          if (rId === null) {
            rId = 0;
            if (world && world.resource) rId = world.resource[op.y * world.w + op.x];
          }
          const resDef = Cat.RESOURCES[rId];
          if (!resDef || !resDef.harvestItem) {
            errors.push(err(p, 'NO_RESOURCE', `No harvestable resource at (${op.x},${op.y}).`));
            break;
          }
          sc.inventory[resDef.harvestItem] = (sc.inventory[resDef.harvestItem] || 0) + resDef.harvestQty;
          upsertCellEdit(op.x, op.y, undefined, undefined, 0, undefined);
          log.push(`harvest(${resDef.harvestItem}+${resDef.harvestQty}@${op.x},${op.y})`);
          break;
        }
        case 'set_settings': {
          sc.settings = Object.assign({}, sc.settings, op.settings || {});
          if (op.duration !== undefined) sc.duration = op.duration;
          if (op.name !== undefined) sc.name = String(op.name);
          log.push('set_settings');
          break;
        }
        case 'set_material': {
          if (!inBounds(op.x, op.y, ww, hh) || typeof op.mat !== 'string') {
            errors.push(err(p, 'BAD_MATERIAL', 'set_material requires in-bounds x, y, and string mat.'));
            break;
          }
          sc.materialEdits = sc.materialEdits || [];
          const row = [op.x, op.y, op.mat, op.hp ?? null, op.wet ?? null, op.heat ?? null, op.perm ?? null, op.flowX ?? null, op.flowY ?? null];
          const idx = sc.materialEdits.findIndex(e => e[0] === op.x && e[1] === op.y);
          if (idx >= 0) sc.materialEdits[idx] = row;
          else sc.materialEdits.push(row);
          log.push(`set_material(${op.mat}@${op.x},${op.y})`);
          break;
        }
        case 'paint_material_rect': {
          const { x0, y0, x1, y1 } = op;
          if (!inBounds(x0, y0, ww, hh) || !inBounds(x1, y1, ww, hh) || x1 < x0 || y1 < y0 || (x1 - x0 + 1) * (y1 - y0 + 1) > 1024 || typeof op.mat !== 'string') {
            errors.push(err(p, 'BAD_MATERIAL_RECT', 'paint_material_rect requires valid rect <= 1024 cells and string mat.'));
            break;
          }
          sc.materialEdits = sc.materialEdits || [];
          for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
              const row = [x, y, op.mat, op.hp ?? null, op.wet ?? null, op.heat ?? null, op.perm ?? null, op.flowX ?? null, op.flowY ?? null];
              const idx = sc.materialEdits.findIndex(e => e[0] === x && e[1] === y);
              if (idx >= 0) sc.materialEdits[idx] = row;
              else sc.materialEdits.push(row);
            }
          }
          log.push(`paint_material_rect(${op.mat}@${x0},${y0}..${x1},${y1})`);
          break;
        }
        case 'trigger_pulse': {
          if (!isNum(op.x) || !isNum(op.y) || !isNum(op.radius) || op.radius <= 0 || op.radius > 80 || !isNum(op.strength) || op.strength < 0 || op.strength > 500) {
            errors.push(err(p, 'BAD_PULSE', 'trigger_pulse requires x, y, radius (0..80], strength [0..500].'));
            break;
          }
          sc.impactPulses = sc.impactPulses || [];
          const pid = op.id || `pulse_${Math.round(op.x)}_${Math.round(op.y)}_${i}`;
          sc.impactPulses.push({ id: pid, t: isNum(op.t) ? op.t : 0.2, x: op.x, y: op.y, radius: op.radius, strength: op.strength, kind: op.kind || 'pulse' });
          log.push(`trigger_pulse(${pid})`);
          break;
        }
        case 'upsert_component': {
          const c = op.component;
          if (!c || typeof c !== 'object' || !c.id || !c.kind) {
            errors.push(err(p, 'BAD_COMPONENT', 'upsert_component requires component { id, kind, x, y }.'));
            break;
          }
          sc.components = sc.components || [];
          const idx = sc.components.findIndex(x => x.id === c.id);
          if (idx >= 0) sc.components[idx] = clone(c);
          else sc.components.push(clone(c));
          log.push(`upsert_component(${c.id})`);
          break;
        }
        case 'remove_component': {
          sc.components = sc.components || [];
          const idx = sc.components.findIndex(x => x.id === op.id);
          if (idx < 0) { errors.push(err(p, 'NOT_FOUND', `Component "${op.id}" not found.`)); break; }
          sc.components.splice(idx, 1);
          sc.links = (sc.links || []).filter(l => l.from !== op.id && l.to !== op.id);
          log.push(`remove_component(${op.id})`);
          break;
        }
        case 'add_link': {
          if (!op.from || !op.to) {
            errors.push(err(p, 'BAD_LINK', 'add_link requires from and to component IDs.'));
            break;
          }
          sc.links = sc.links || [];
          const lid = op.id || `lnk_${op.from}_${op.to}`;
          const existing = sc.links.find(l => l.id === lid || (l.from === op.from && l.to === op.to));
          if (existing) existing.active = op.active !== false;
          else sc.links.push({ id: lid, from: op.from, to: op.to, active: op.active !== false, kind: op.kind || 'wire' });
          log.push(`add_link(${op.from}->${op.to})`);
          break;
        }
        case 'remove_link': {
          sc.links = sc.links || [];
          const before = sc.links.length;
          sc.links = sc.links.filter(l => {
            if (op.id) return l.id !== op.id;
            return !(l.from === op.from && l.to === op.to);
          });
          if (sc.links.length === before) { errors.push(err(p, 'NOT_FOUND', 'Matching link not found.')); break; }
          log.push(`remove_link(${op.id || (op.from + '->' + op.to)})`);
          break;
        }
        case 'set_material_rules': {
          if (!Array.isArray(op.rules) || op.rules.length > 32) {
            errors.push(err(p, 'BAD_RULES', 'set_material_rules requires rules array (max 32).'));
            break;
          }
          sc.materialRules = clone(op.rules);
          log.push(`set_material_rules(${op.rules.length})`);
          break;
        }
        case 'set_group_boundary': {
          const grp = sc.groups.find(g => g.id === op.id);
          if (!grp) { errors.push(err(p, 'NOT_FOUND', `Group "${op.id}" not found.`)); break; }
          grp.boundary = op.boundary ? clone(op.boundary) : null;
          if (op.transitMode) grp.transitMode = op.transitMode;
          log.push(`set_group_boundary(${op.id})`);
          break;
        }
        case 'set_environment': {
          sc.environment = Object.assign({}, sc.environment || {}, op.environment || {});
          if (op.theme) sc.theme = op.theme;
          log.push('set_environment');
          break;
        }
        default:
          errors.push(err(p, 'UNKNOWN_OP', `Unknown operation "${op.op}".`));
      }
    }

    if (errors.length > 0) {
      return { ok: false, errors, applied: 0, log: [], scene: null };
    }
    const postVal = validateScene(sc, modPack);
    if (!postVal.ok) {
      return { ok: false, errors: postVal.errors, applied: 0, log: [], scene: null };
    }
    return { ok: true, errors: [], warnings: postVal.warnings, applied: ops.length, log, scene: sc };
  }

  return {
    SCHEMA_ID,
    validateScene,
    applyBatchOps,
    makeEmptyScene,
    resolveTerrainId,
    resolveResourceId,
    resolveOwnerId,
    canAfford,
    payCost,
    clone
  };
});
