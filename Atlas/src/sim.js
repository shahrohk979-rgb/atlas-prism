/**
 * src/sim.js — Deterministic 30 Hz fixed-timestep simulation kernel for Ashen Gorge Atlas.
 *
 * Dual-environment UMD module: CommonJS (module.exports) in Node and window.Atlas.Sim in Browser.
 * Pure JS, zero DOM, zero ES modules, zero fetch, zero eval.
 *
 * Architecture & Determinism Guarantees:
 *   - Fixed timestep SIM_DT = 1/30 s; all randomness uses Mulberry32 seeded from scene.seed.
 *   - Checkpoint cache stores deep-cloned state snapshots every 1.0 s (up to MAX_CACHE_FRAMES = 60)
 *     keyed by a fast deterministic hash of scene geometry/groups/structures + world.seed + cellEdits.
 *     Scrubbing forward or backward to any timestamp t is bit-exact identical to stepping from t = 0.
 *   - Spatial structure footprint index maps (x, y) -> linked list of structure indices in O(1),
 *     evaluating live breached/owner state without per-step grid rebuilds.
 *   - Spatial unit hash (BUCKET_SIZE = 4 cells) keeps melee, aura, siege, tower targeting,
 *     and territory capture O(N) — running 1000+ markers in ~1-2 ms/step in Node.
 *
 * Equations:
 *   - Melee ATK: effAtk = atk * (1 + cmdAtkBonus) * (0.55 + 0.45 * min(1, effMorale))
 *                         * (0.7 + 0.3 * hp / maxHp) * (wavering ? 0.72 : 1.0)
 *   - Melee DEF: effDef = def * (1 + terrainCover + structCover)
 *   - Melee DMG: dmg = max(2.0, effAtk - effDef * 0.45) * dt * 2.2
 *   - Siege DMG: dmg = effAtk * dt * 1.4  (applied within 1.8 cells of intact enemy blocksEnemy structs)
 *   - Tower cooldown: 1 / fireRate; bolt speed: 52 cells/s; recoil duration: 0.18 s
 *   - Ballistic knock-off arc: ~0.55 s parabolic z = sin(frac * PI) * 3.2, fatal on landing
 *   - Lava sinking: sinkFrac 0 -> 1 over (settings.lavaSinkDuration || 0.65) s, then fatal
 *   - Territory capture: invader > defender inside captureRadius for (settings.captureTime || 2.0) s
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'), require('./materials.js'));
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.Sim = factory(root.Atlas.Catalog, root.Atlas.Materials);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cat, Mat) {
  'use strict';

  const SIM_DT = 1 / 30;
  const STEPS_PER_SEC = 30;
  const MAX_CACHE_FRAMES = 60;
  const BUCKET_SIZE = 4;
  const BOLT_SPEED = 52.0;
  const RECOIL_DURATION = 0.18;
  const FALL_DURATION = 0.55;
  const MAX_EVENTS = 60;
  const MAX_IMPACTS = 80;
  const MAX_SPLASHES = 40;
  const MAX_DEATH_PARTICLES = 180;
  const MAX_DEATH_TRACES = 160;
  const CAPTURE_PULSE_AGE = 2.2;
  const EMPTY_CAUSES = Object.freeze({ melee: 0, bolt: 0, lava: 0, pulse: 0, vacuum: 0, fire: 0 });

  /* -------------------------------------------------------------------------- */
  /* Numeric & Deterministic PRNG Helpers                                       */
  /* -------------------------------------------------------------------------- */

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  /**
   * Mulberry32 deterministic PRNG.
   * Advances state.rng in place and returns float in [0, 1).
   * @param {{ rng: number }} state
   * @returns {number}
   */
  function mulberry32Next(state) {
    state.rng = (state.rng + 0x6D2B79F5) | 0;
    let t = Math.imul(state.rng ^ (state.rng >>> 15), 1 | state.rng);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Create a standalone Mulberry32 generator function for external callers/tests.
   * @param {number} seed
   * @returns {function(): number}
   */
  function createRng(seed) {
    const box = { rng: (seed >>> 0) || 1 };
    return function () {
      return mulberry32Next(box);
    };
  }

  function hashStr(h, s) {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function hashNum(h, n) {
    const v = Math.round((Number(n) || 0) * 1000) | 0;
    h ^= v & 0xff; h = Math.imul(h, 16777619);
    h ^= (v >>> 8) & 0xff; h = Math.imul(h, 16777619);
    h ^= (v >>> 16) & 0xff; h = Math.imul(h, 16777619);
    h ^= (v >>> 24) & 0xff; h = Math.imul(h, 16777619);
    return h >>> 0;
  }

  /**
   * Compute fast deterministic FNV-1a hash of simulation-affecting scene & world fields.
   * @param {object} scene
   * @param {object} world
   * @returns {string}
   */
  function computeSceneHash(scene, world) {
    let h = 2166136261;
    h = hashStr(h, String(scene.id || ''));
    h = hashNum(h, scene.seed);
    h = hashNum(h, scene.duration);
    h = hashNum(h, world.seed);
    h = hashNum(h, world.w);
    h = hashNum(h, world.h);

    const edits = scene.cellEdits || [];
    h = hashNum(h, edits.length);
    for (let i = 0; i < edits.length; i++) {
      const e = edits[i];
      h = hashNum(h, e[0]);
      h = hashNum(h, e[1]);
      if (e[2] !== null && e[2] !== undefined) h = hashStr(h, String(e[2]));
      if (e[3] !== null && e[3] !== undefined) h = hashNum(h, e[3]);
      if (e[4] !== null && e[4] !== undefined) h = hashStr(h, String(e[4]));
      if (e[5] !== null && e[5] !== undefined) h = hashStr(h, String(e[5]));
    }

    const st = scene.settings || {};
    h = hashNum(h, st.lavaSinking === false ? 0 : 1);
    h = hashNum(h, st.lavaSinkDuration || 0.65);
    h = hashNum(h, st.captureTime || 2.0);
    h = hashStr(h, String(scene.theme || 'terrestrial'));

    const env = scene.environment || {};
    h = hashStr(h, JSON.stringify(env));

    const matEdits = scene.materialEdits || [];
    h = hashNum(h, matEdits.length);
    for (let i = 0; i < matEdits.length; i++) {
      const e = matEdits[i];
      if (!Array.isArray(e)) continue;
      for (let k = 0; k < e.length; k++) {
        const v = e[k];
        if (typeof v === 'string') h = hashStr(h, v);
        else if (v !== null && v !== undefined) h = hashNum(h, v);
        else h = hashNum(h, -999);
      }
    }

    const matRules = scene.materialRules || [];
    h = hashNum(h, matRules.length);
    if (matRules.length > 0) h = hashStr(h, JSON.stringify(matRules));

    const pulses = scene.impactPulses || [];
    h = hashNum(h, pulses.length);
    for (let i = 0; i < pulses.length; i++) {
      const p = pulses[i];
      h = hashStr(h, String(p.id || ''));
      h = hashNum(h, p.t || 0);
      h = hashNum(h, p.x || 0);
      h = hashNum(h, p.y || 0);
      h = hashNum(h, p.radius || 0);
      h = hashNum(h, p.strength || 0);
      h = hashStr(h, String(p.kind || ''));
    }

    const comps = scene.components || [];
    h = hashNum(h, comps.length);
    for (let i = 0; i < comps.length; i++) {
      const c = comps[i];
      h = hashStr(h, String(c.id || ''));
      h = hashStr(h, String(c.type || ''));
      h = hashStr(h, String(c.structId || ''));
      h = hashStr(h, String(c.roomId || ''));
      h = hashNum(h, c.on === false ? 0 : 1);
      h = hashNum(h, c.output || 0);
      h = hashNum(h, c.openWhenPowered === false ? 0 : 1);
    }

    const links = scene.links || [];
    h = hashNum(h, links.length);
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      h = hashStr(h, String(l.id || ''));
      h = hashStr(h, String(l.from || ''));
      h = hashStr(h, String(l.to || ''));
      h = hashNum(h, l.active === false ? 0 : 1);
      h = hashStr(h, String(l.kind || 'wire'));
    }

    const ships = scene.orbitalShips || [];
    h = hashNum(h, ships.length);
    for (let i = 0; i < ships.length; i++) {
      const sh = ships[i];
      h = hashStr(h, String(sh.id || ''));
      const rms = sh.rooms || [];
      h = hashNum(h, rms.length);
      for (let r = 0; r < rms.length; r++) {
        const rm = rms[r];
        h = hashStr(h, String(rm.id || ''));
        h = hashNum(h, rm.x || 0);
        h = hashNum(h, rm.y || 0);
        h = hashNum(h, rm.w || 0);
        h = hashNum(h, rm.h || 0);
      }
    }

    const topRooms = scene.rooms || [];
    if (topRooms.length > 0) h = hashStr(h, JSON.stringify(topRooms));

    const structs = scene.structures || [];
    h = hashNum(h, structs.length);
    for (let i = 0; i < structs.length; i++) {
      const s = structs[i];
      h = hashStr(h, String(s.id || ''));
      h = hashStr(h, String(s.type || ''));
      h = hashNum(h, s.x);
      h = hashNum(h, s.y);
      h = hashNum(h, s.w || 0);
      h = hashNum(h, s.h || 0);
      h = hashStr(h, String(s.owner === undefined ? 0 : s.owner));
      h = hashNum(h, s.hp === undefined ? -1 : s.hp);
      h = hashNum(h, s.facing || 0);
      if (s.roomId) h = hashStr(h, String(s.roomId));
      if (s.on === false) h = hashNum(h, 0);
      if (s.openWhenPowered === false) h = hashNum(h, 2);
      if (s.powerOut !== undefined) h = hashNum(h, s.powerOut);
    }

    const groups = scene.groups || [];
    h = hashNum(h, groups.length);
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      h = hashStr(h, String(g.id || ''));
      h = hashStr(h, String(g.owner));
      h = hashNum(h, g.count);
      h = hashStr(h, String(g.formation || 'block'));
      h = hashNum(h, g.cols || 0);
      h = hashNum(h, g.spacing || 0.9);
      h = hashNum(h, g.startTime || 0);
      h = hashNum(h, g.speed || 0);
      h = hashNum(h, g.direction || 1);
      h = hashStr(h, String(g.order || 'march'));
      h = hashStr(h, String(g.routeMode || 'report_block'));
      h = hashStr(h, String(g.transitMode || 'walk'));
      if (g.boundary) {
        h = hashStr(h, String(g.boundary.mode || 'none'));
        h = hashNum(h, g.boundary.radius || 0);
        h = hashNum(h, g.boundary.x0 || 0);
        h = hashNum(h, g.boundary.y0 || 0);
        h = hashNum(h, g.boundary.x1 || 0);
        h = hashNum(h, g.boundary.y1 || 0);
      }
      const wps = g.waypoints || [];
      h = hashNum(h, wps.length);
      for (let j = 0; j < wps.length; j++) {
        h = hashNum(h, wps[j][0]);
        h = hashNum(h, wps[j][1]);
      }
      if (g.commander) {
        h = hashStr(h, String(g.commander.insignia || 'star'));
        h = hashNum(h, g.commander.bonusAtk || 0);
        h = hashNum(h, g.commander.bonusMorale || 0);
        h = hashNum(h, g.commander.auraRadius || 6);
      }
      if (g.unitStats) {
        h = hashNum(h, g.unitStats.hp || 100);
        h = hashNum(h, g.unitStats.atk || 16);
        h = hashNum(h, g.unitStats.def || 5);
        h = hashNum(h, g.unitStats.morale || 1);
      }
      if (Array.isArray(g.knockoffScript)) {
        h = hashNum(h, g.knockoffScript.length);
        for (let k = 0; k < g.knockoffScript.length; k++) {
          const ko = g.knockoffScript[k];
          h = hashNum(h, ko.t);
          h = hashNum(h, ko.slot);
          h = hashNum(h, ko.dx);
          h = hashNum(h, ko.dy);
        }
      }
    }

    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function resolveOwner(o, modPack) {
    if (typeof o === 'number' && Number.isFinite(o)) return o | 0;
    if (typeof o === 'string') {
      if (Cat.FACTION_BY_KEY[o]) return Cat.FACTION_BY_KEY[o].id;
      const mf = modPack && Array.isArray(modPack.factions) ? modPack.factions : null;
      if (mf) {
        for (let i = 0; i < mf.length; i++) {
          if (mf[i] && mf[i].key === o) return mf[i].id | 0;
        }
      }
    }
    return 0;
  }

  function resolveStructDef(typeId, modPack) {
    if (Cat.STRUCTURE_BY_ID[typeId]) return Cat.STRUCTURE_BY_ID[typeId];
    const ms = modPack && Array.isArray(modPack.structures) ? modPack.structures : null;
    if (ms) {
      for (let i = 0; i < ms.length; i++) {
        if (ms[i] && ms[i].id === typeId) return ms[i];
      }
    }
    return {
      id: typeId, w: 1, h: 1, passable: true, speedMult: 1.0, coverBonus: 0,
      bridgeSafe: false, blocksEnemy: false, blocksProj: false, hp: 200,
      range: 0, damage: 0, fireRate: 0, captureRadius: 0
    };
  }

  /* -------------------------------------------------------------------------- */
  /* Spatial Structure Grid Helper                                              */
  /* -------------------------------------------------------------------------- */

  /**
   * Build static cell -> structure-index linked list for O(1) lookup of covering structures.
   * Because footprints (x, y, w, h) do not move, this index is built once per simulation
   * and evaluates live `breached` and `owner` dynamically via `structs[idx]`.
   *
   * @param {Array<object>} structs
   * @param {number} w
   * @param {number} h
   * @param {object} [modPack]
   * @returns {{ head: Int32Array, nodeStruct: Int32Array, nodeNext: Int32Array, structAt: function(number, number): object|null }}
   */
  function buildStructIndex(structs, w, h, modPack) {
    const head = new Int32Array(w * h);
    head.fill(-1);
    const ns = [];
    const nn = [];

    for (let i = 0; i < structs.length; i++) {
      const s = structs[i];
      const def = s.def || resolveStructDef(s.type, modPack);
      const sw = s.w !== undefined ? s.w : (def.w || 1);
      const sh = s.h !== undefined ? s.h : (def.h || 1);
      const x0 = Math.max(0, s.x | 0);
      const y0 = Math.max(0, s.y | 0);
      const x1 = Math.min(w - 1, (s.x + sw - 1) | 0);
      const y1 = Math.min(h - 1, (s.y + sh - 1) | 0);
      for (let y = y0; y <= y1; y++) {
        const row = y * w;
        for (let x = x0; x <= x1; x++) {
          const cell = row + x;
          const nodeIdx = ns.length;
          ns.push(i);
          nn.push(head[cell]);
          head[cell] = nodeIdx;
        }
      }
    }

    const nodeStruct = Int32Array.from(ns);
    const nodeNext = Int32Array.from(nn);

    function structAt(x, y) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      if (ix < 0 || iy < 0 || ix >= w || iy >= h) return null;
      let ptr = head[iy * w + ix];
      if (ptr < 0) return null;

      const list = [];
      let bridgeSafe = false;
      let passable = true;
      let speedMult = 0;
      let coverBonus = 0;
      let blocksEnemy = false;
      let blocksProj = false;
      let allBreached = true;
      let owner = 0;
      let primary = null;

      while (ptr >= 0) {
        const st = structs[nodeStruct[ptr]];
        const def = st.def || resolveStructDef(st.type, modPack);
        list.push(st);
        if (!primary) {
          primary = st;
          owner = st.owner;
        }
        if (!st.breached) {
          allBreached = false;
          if (def.bridgeSafe) bridgeSafe = true;
          if (def.speedMult > speedMult) speedMult = def.speedMult;
          if ((def.coverBonus || 0) > coverBonus) coverBonus = def.coverBonus || 0;
          if (def.blocksEnemy) {
            blocksEnemy = true;
            owner = st.owner;
            primary = st;
          }
          if (def.blocksProj) blocksProj = true;
          if (def.passable === false) {
            passable = false;
            owner = st.owner;
            primary = st;
          }
        } else {
          if (coverBonus < 0.08) coverBonus = 0.08;
        }
        ptr = nodeNext[ptr];
      }

      if (speedMult <= 0) speedMult = 1.0;
      return {
        structs: list,
        primary,
        breached: allBreached,
        bridgeSafe,
        passable,
        speedMult,
        coverBonus,
        blocksEnemy,
        blocksProj,
        owner
      };
    }

    return { head, nodeStruct, nodeNext, structAt };
  }

  /**
   * Public convenience helper: build a standalone `structAt(x, y)` lookup function.
   * @param {Array<object>} structures
   * @param {number} [w]
   * @param {number} [h]
   * @param {object} [modPack]
   * @returns {function(number, number): object|null}
   */
  function createStructLookup(structures, w, h, modPack) {
    const ww = w || Cat.WORLD_W;
    const hh = h || Cat.WORLD_H;
    const normalized = (structures || []).map(s => {
      const def = resolveStructDef(s.type, modPack);
      return {
        id: s.id,
        type: s.type,
        x: s.x,
        y: s.y,
        w: s.w !== undefined ? s.w : def.w,
        h: s.h !== undefined ? s.h : def.h,
        owner: resolveOwner(s.owner === undefined ? 0 : s.owner, modPack),
        hp: s.hp !== undefined ? s.hp : def.hp,
        maxHp: s.maxHp !== undefined ? s.maxHp : def.hp,
        breached: s.breached !== undefined ? !!s.breached : (s.hp !== undefined && s.hp <= 0),
        def
      };
    });
    return buildStructIndex(normalized, ww, hh, modPack).structAt;
  }

  /**
   * Zero-allocation internal cell navigation query using the spatial structure index.
   * Respects terrainOverrides (eroded soil, solidified basalt), powered_gate open/closed,
   * and optional boat transit across deep_water.
   */
  function queryCellFast(ix, iy, world, index, unitOwner, modPack, canBoat) {
    const w = world.w;
    const h = world.h;
    if (ix < 0 || iy < 0 || ix >= w || iy >= h) {
      return { passable: false, lethal: false, speedMult: 0, cover: 0, terrainId: 0, reason: 'bounds', blockingStruct: null, isDock: false };
    }
    const cellIdx = iy * w + ix;
    const overrides = index && index._terrainOverrides;
    const tid = (overrides && overrides.has(cellIdx)) ? overrides.get(cellIdx) : world.terrain[cellIdx];
    const tDef = Cat.TERRAINS[tid] || Cat.TERRAINS[3];
    let bridgeSafe = false;
    let structPassable = true;
    let structBlocksEnemy = false;
    let structSpeed = 0;
    let structCover = 0;
    let hasIntactBridgeOrRoad = false;
    let blockingStruct = null;
    let isDock = false;

    if (index) {
      let ptr = index.head[cellIdx];
      while (ptr >= 0) {
        const st = index._structs[index.nodeStruct[ptr]];
        const def = st.def || resolveStructDef(st.type, modPack);
        if (!st.breached) {
          if (st.type === 'boat_dock') isDock = true;
          if (def.bridgeSafe) {
            bridgeSafe = true;
            hasIntactBridgeOrRoad = true;
          }
          if (def.speedMult > structSpeed) {
            structSpeed = def.speedMult;
            if (def.passable || (st.type === 'powered_gate' && st.open)) hasIntactBridgeOrRoad = true;
          }
          if ((def.coverBonus || 0) > structCover) structCover = def.coverBonus || 0;
          if (st.type === 'powered_gate') {
            if (!st.open) {
              structPassable = false;
              structBlocksEnemy = true;
              blockingStruct = st;
            }
          } else {
            if (def.passable === false) {
              structPassable = false;
              blockingStruct = st;
            }
            if (def.blocksEnemy && st.owner !== unitOwner) {
              structBlocksEnemy = true;
              blockingStruct = st;
            }
          }
        } else if (structCover < 0.08) {
          structCover = 0.08;
        }
        ptr = index.nodeNext[ptr];
      }
    }

    const cover = tDef.cover + structCover;
    const boatWaterPassable = canBoat && (tid === 0 || tid === 1);
    const speedMult = boatWaterPassable
      ? 0.90
      : (hasIntactBridgeOrRoad && structSpeed > 0 ? structSpeed : tDef.speed);

    if (!structPassable || structBlocksEnemy) {
      return {
        passable: false,
        lethal: !bridgeSafe && !!tDef.lethal,
        speedMult: 0,
        cover,
        terrainId: tid,
        reason: blockingStruct ? blockingStruct.type : 'structure',
        blockingStruct,
        isDock
      };
    }

    if (!bridgeSafe && !tDef.passable && !boatWaterPassable) {
      return {
        passable: false,
        lethal: !!tDef.lethal,
        speedMult: tDef.lethal ? tDef.speed : 0,
        cover,
        terrainId: tid,
        reason: tDef.key,
        blockingStruct: null,
        isDock
      };
    }

    return {
      passable: true,
      lethal: false,
      speedMult: speedMult > 0 ? speedMult : 0.35,
      cover,
      terrainId: tid,
      reason: null,
      blockingStruct: null,
      isDock
    };
  }

  /* -------------------------------------------------------------------------- */
  /* Deterministic A* Detour Pathfinder                                         */
  /* -------------------------------------------------------------------------- */

  // Reusable stamped scratch arrays for A* (pure/deterministic because stamp invalidates old entries)
  let pfCapacity = 0;
  let pfStamp = 0;
  let pfStampArr = null;
  let pfG = null;
  let pfParent = null;
  let pfClosed = null;

  function ensurePathScratch(size) {
    if (size > pfCapacity) {
      pfCapacity = size;
      pfStampArr = new Uint32Array(size);
      pfG = new Float32Array(size);
      pfParent = new Int32Array(size);
      pfClosed = new Uint8Array(size);
      pfStamp = 0;
    }
    pfStamp++;
    if (pfStamp >= 0xFFFFFFFE) {
      pfStampArr.fill(0);
      pfStamp = 1;
    }
  }

  const DIRS_8 = [
    [1, 0, 1.0], [-1, 0, 1.0], [0, 1, 1.0], [0, -1, 1.0],
    [1, 1, 1.41421356], [1, -1, 1.41421356], [-1, 1, 1.41421356], [-1, -1, 1.41421356]
  ];

  /**
   * Lightweight deterministic A* detour pathfinder on the integer cell grid.
   * Avoids deep_water, mountain, lava (unless bridgeSafe), and intact blocking structures
   * (including intact enemy gates/walls). Prefers roads/bridges via lower traversal cost.
   *
   * @param {number} x0
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   * @param {object} world
   * @param {function(number, number): object|null} structAt
   * @param {number} owner
   * @param {number} [maxNodes=3000]
   * @returns {Array<[number, number]>|null}
   */
  function findPath(x0, y0, x1, y1, world, structAt, owner, maxNodes, terrainOverrides, canBoat) {
    const W = world.w;
    const H = world.h;
    const sx = clamp(Math.round(x0), 0, W - 1);
    const sy = clamp(Math.round(y0), 0, H - 1);
    const gx = clamp(Math.round(x1), 0, W - 1);
    const gy = clamp(Math.round(y1), 0, H - 1);
    const limit = maxNodes === undefined ? 3000 : maxNodes;

    if (sx === gx && sy === gy) return [[gx, gy]];

    function cellCost(cx, cy) {
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) return -1;
      const cellIdx = cy * W + cx;
      const tid = (terrainOverrides && terrainOverrides.has(cellIdx)) ? terrainOverrides.get(cellIdx) : world.terrain[cellIdx];
      const tDef = Cat.TERRAINS[tid] || Cat.TERRAINS[3];
      const sInfo = structAt ? structAt(cx, cy) : null;

      if (sInfo && !sInfo.breached) {
        if (!sInfo.passable) return -1;
        if (sInfo.blocksEnemy && sInfo.owner !== owner) return -1;
        if (sInfo.bridgeSafe || sInfo.speedMult > 1.0) {
          return 1.0 / sInfo.speedMult;
        }
      }
      if (canBoat && (tid === 0 || tid === 1)) return 1.0 / 0.90;
      if (!tDef.passable) return -1;
      return 1.0 / (tDef.speed > 0 ? tDef.speed : 0.25);
    }

    if (cellCost(gx, gy) < 0) return null;

    ensurePathScratch(W * H);
    const stamp = pfStamp;

    // Binary min-heap storing [fScore, nodeIdx] in parallel arrays
    const heapF = [];
    const heapN = [];

    function heapPush(f, n) {
      let i = heapF.length;
      heapF.push(f);
      heapN.push(n);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= heapF[i]) break;
        const tf = heapF[p]; heapF[p] = heapF[i]; heapF[i] = tf;
        const tn = heapN[p]; heapN[p] = heapN[i]; heapN[i] = tn;
        i = p;
      }
    }

    function heapPop() {
      const top = heapN[0];
      const lastF = heapF.pop();
      const lastN = heapN.pop();
      if (heapF.length > 0) {
        heapF[0] = lastF;
        heapN[0] = lastN;
        let i = 0;
        const len = heapF.length;
        while (true) {
          let best = i;
          const l = (i << 1) + 1;
          const r = l + 1;
          if (l < len && heapF[l] < heapF[best]) best = l;
          if (r < len && heapF[r] < heapF[best]) best = r;
          if (best === i) break;
          const tf = heapF[i]; heapF[i] = heapF[best]; heapF[best] = tf;
          const tn = heapN[i]; heapN[i] = heapN[best]; heapN[best] = tn;
          i = best;
        }
      }
      return top;
    }

    const startIdx = sy * W + sx;
    const goalIdx = gy * W + gx;
    pfStampArr[startIdx] = stamp;
    pfG[startIdx] = 0;
    pfParent[startIdx] = -1;
    pfClosed[startIdx] = 0;
    // Scale heuristic by minimum possible road cost (1/1.45) to keep A* admissible
    const hScale = 0.68;
    heapPush(Math.hypot(gx - sx, gy - sy) * hScale, startIdx);

    let expanded = 0;
    let found = false;

    while (heapF.length > 0 && expanded < limit) {
      const cur = heapPop();
      if (pfStampArr[cur] === stamp && pfClosed[cur] === 1) continue;
      pfClosed[cur] = 1;
      expanded++;

      if (cur === goalIdx) {
        found = true;
        break;
      }

      const cx = cur % W;
      const cy = (cur / W) | 0;
      const gCur = pfG[cur];

      for (let d = 0; d < 8; d++) {
        const dx = DIRS_8[d][0];
        const dy = DIRS_8[d][1];
        const stepLen = DIRS_8[d][2];
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;

        const c = cellCost(nx, ny);
        if (c < 0) continue;

        // Prevent diagonal corner-cutting across blocked cells
        if (dx !== 0 && dy !== 0) {
          if (cellCost(cx + dx, cy) < 0 || cellCost(cx, cy + dy) < 0) continue;
        }

        const nIdx = ny * W + nx;
        if (pfStampArr[nIdx] === stamp && pfClosed[nIdx] === 1) continue;

        const ng = gCur + stepLen * c;
        if (pfStampArr[nIdx] !== stamp || ng < pfG[nIdx]) {
          pfStampArr[nIdx] = stamp;
          pfG[nIdx] = ng;
          pfParent[nIdx] = cur;
          pfClosed[nIdx] = 0;
          const f = ng + Math.hypot(gx - nx, gy - ny) * hScale;
          heapPush(f, nIdx);
        }
      }
    }

    if (!found) return null;

    // Reconstruct & prune collinear intermediate points
    const raw = [];
    let p = goalIdx;
    while (p >= 0) {
      raw.push([p % W, (p / W) | 0]);
      if (p === startIdx) break;
      p = pfParent[p];
    }
    raw.reverse();
    if (raw.length <= 2) return raw;

    const pruned = [raw[0]];
    for (let i = 1; i < raw.length - 1; i++) {
      const prev = pruned[pruned.length - 1];
      const curr = raw[i];
      const next = raw[i + 1];
      const dx1 = curr[0] - prev[0];
      const dy1 = curr[1] - prev[1];
      const dx2 = next[0] - curr[0];
      const dy2 = next[1] - curr[1];
      if (dx1 * dy2 !== dy1 * dx2) {
        pruned.push(curr);
      }
    }
    pruned.push(raw[raw.length - 1]);
    return pruned;
  }

  /* -------------------------------------------------------------------------- */
  /* Camera Evaluation                                                          */
  /* -------------------------------------------------------------------------- */

  function applyEasing(name, u) {
    const t = clamp(u, 0, 1);
    switch (name) {
      case 'linear': return t;
      case 'easeIn': return t * t;
      case 'easeOut': return 1 - (1 - t) * (1 - t);
      case 'easeInOut': return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      case 'hold': return t >= 1 ? 1 : 0;
      case 'smooth':
      default:
        return t * t * (3 - 2 * t);
    }
  }

  function resolveCamKeyPose(ck, groupCentroids) {
    let x = ck.x;
    let y = ck.y;
    if (ck.cmd === 'follow' && ck.targetGroupId && groupCentroids && groupCentroids[ck.targetGroupId]) {
      const c = groupCentroids[ck.targetGroupId];
      if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) {
        x = c.x;
        y = c.y;
      }
    }
    return {
      x,
      y,
      zoom: clamp(ck.zoom !== undefined ? ck.zoom : 0.5, 0.05, 8.0),
      cmd: ck.cmd || 'wide',
      label: ck.label || ''
    };
  }

  /**
   * Evaluate camera pose at timestamp t from cameraKeys without any forced zoom.
   * Supports commands: wide, close, pan, follow, hold.
   * Supports easings: smooth, linear, easeIn, easeOut, easeInOut, hold.
   *
   * @param {Array<object>} cameraKeys
   * @param {number} t
   * @param {object} [groupCentroids]
   * @param {object} [fallback]
   * @returns {{ x: number, y: number, zoom: number, cmd: string, label: string }}
   */
  function computeCamera(cameraKeys, t, groupCentroids, fallback) {
    const fb = fallback || { x: 512, y: 256, zoom: 0.16, cmd: 'wide', label: '' };
    if (!Array.isArray(cameraKeys) || cameraKeys.length === 0) {
      return {
        x: fb.x,
        y: fb.y,
        zoom: clamp(fb.zoom !== undefined ? fb.zoom : 0.16, 0.05, 8.0),
        cmd: fb.cmd || 'wide',
        label: fb.label || ''
      };
    }

    const keys = cameraKeys.slice().sort((a, b) => a.t - b.t);
    if (t <= keys[0].t) return resolveCamKeyPose(keys[0], groupCentroids);
    if (t >= keys[keys.length - 1].t) return resolveCamKeyPose(keys[keys.length - 1], groupCentroids);

    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const k0 = keys[i];
    const k1 = keys[i + 1];
    const span = k1.t - k0.t;
    if (span <= 1e-9) return resolveCamKeyPose(k1, groupCentroids);

    const u = clamp((t - k0.t) / span, 0, 1);
    const easingName = k0.easing === 'hold' ? 'hold' : (k1.easing || k0.easing || 'smooth');
    const e = applyEasing(easingName, u);

    const p0 = resolveCamKeyPose(k0, groupCentroids);
    const p1 = resolveCamKeyPose(k1, groupCentroids);

    return {
      x: lerp(p0.x, p1.x, e),
      y: lerp(p0.y, p1.y, e),
      zoom: clamp(lerp(p0.zoom, p1.zoom, e), 0.05, 8.0),
      cmd: k1.cmd || k0.cmd || 'wide',
      label: u < 0.5 ? (p0.label || p1.label) : (p1.label || p0.label)
    };
  }

  /* -------------------------------------------------------------------------- */
  /* Formation Slot Layout                                                      */
  /* -------------------------------------------------------------------------- */

  /**
   * Compute local (fwd, right) offset in cell units for unit `slot` within group `g`.
   * Slot 0 is the commander (when g.commander is present) leading at the front.
   */
  function computeSlotOffset(g, slot, hasCommander) {
    const spacing = g.spacing || 0.88;
    const count = g.count || 1;
    const formation = g.formation || 'block';
    const cols = Math.max(1, g.cols || (formation === 'line' ? Math.max(8, Math.ceil(count / 3)) : Math.ceil(Math.sqrt(count))));

    if (hasCommander && slot === 0) {
      return { fwd: 0.4 * spacing, right: 0 };
    }

    const idx = hasCommander ? slot - 1 : slot;
    const bodyCount = Math.max(1, hasCommander ? count - 1 : count);

    if (formation === 'wedge') {
      // Triangular wedge widening rearward: row r holds (r + 1) soldiers
      let r = 0;
      let rem = idx;
      while (rem >= r + 1) {
        rem -= (r + 1);
        r++;
      }
      const inRow = r + 1;
      return {
        fwd: -r * spacing * 0.92,
        right: (rem - (inRow - 1) * 0.5) * spacing
      };
    }

    if (formation === 'phalanx') {
      const pCols = Math.max(cols, Math.ceil(Math.sqrt(bodyCount * 1.8)));
      const row = Math.floor(idx / pCols);
      const col = idx % pCols;
      const rowCount = Math.min(pCols, bodyCount - row * pCols);
      const tight = spacing * 0.78;
      return {
        fwd: -row * tight,
        right: (col - (rowCount - 1) * 0.5) * tight
      };
    }

    if (formation === 'line') {
      const lCols = Math.max(cols, Math.ceil(bodyCount / 3));
      const row = Math.floor(idx / lCols);
      const col = idx % lCols;
      const rowCount = Math.min(lCols, bodyCount - row * lCols);
      return {
        fwd: -row * spacing * 1.05,
        right: (col - (rowCount - 1) * 0.5) * spacing
      };
    }

    if (formation === 'scatter') {
      const row = Math.floor(idx / cols);
      const col = idx % cols;
      const rowCount = Math.min(cols, bodyCount - row * cols);
      // Deterministic per-slot jitter
      let h = Math.imul(slot + 17, 374761393);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      const jx = (((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5) * spacing * 0.95;
      const jy = ((((Math.imul(h, 668265263)) >>> 0) / 4294967296) - 0.5) * spacing * 0.95;
      return {
        fwd: -row * spacing * 1.2 + jx,
        right: (col - (rowCount - 1) * 0.5) * spacing * 1.2 + jy
      };
    }

    // 'column' and 'block'
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const rowCount = Math.min(cols, bodyCount - row * cols);
    return {
      fwd: -row * spacing,
      right: (col - (rowCount - 1) * 0.5) * spacing
    };
  }

  /* -------------------------------------------------------------------------- */
  /* Boundary, Room & Death Helpers                                             */
  /* -------------------------------------------------------------------------- */

  function normalizeBoundary(b) {
    if (!b || typeof b !== 'object' || !b.mode || b.mode === 'none') return null;
    if (b.mode === 'leash') {
      return { mode: 'leash', radius: Math.max(0.5, Number(b.radius) || 6) };
    }
    if (b.mode === 'rect') {
      const x0 = Number.isFinite(b.x0) ? b.x0 : (Array.isArray(b.rect) ? Number(b.rect[0]) || 0 : 0);
      const y0 = Number.isFinite(b.y0) ? b.y0 : (Array.isArray(b.rect) ? Number(b.rect[1]) || 0 : 0);
      const x1 = Number.isFinite(b.x1) ? b.x1 : (Array.isArray(b.rect) ? Number(b.rect[2]) || 0 : 0);
      const y1 = Number.isFinite(b.y1) ? b.y1 : (Array.isArray(b.rect) ? Number(b.rect[3]) || 0 : 0);
      return {
        mode: 'rect',
        x0: Math.min(x0, x1),
        y0: Math.min(y0, y1),
        x1: Math.max(x0, x1),
        y1: Math.max(y0, y1)
      };
    }
    return null;
  }

  function applyBoundaryClamp(x, y, g, W, H) {
    let rx = clamp(x, 0.5, W - 0.5);
    let ry = clamp(y, 0.5, H - 0.5);
    const b = g && g.boundary;
    if (!b) return [rx, ry];
    if (b.mode === 'leash') {
      const dx = rx - g.ax;
      const dy = ry - g.ay;
      const d = Math.hypot(dx, dy);
      if (d > b.radius && d > 1e-6) {
        rx = clamp(g.ax + (dx / d) * b.radius, 0.5, W - 0.5);
        ry = clamp(g.ay + (dy / d) * b.radius, 0.5, H - 0.5);
      }
    } else if (b.mode === 'rect') {
      rx = clamp(rx, Math.max(0.5, b.x0), Math.min(W - 0.5, b.x1));
      ry = clamp(ry, Math.max(0.5, b.y0), Math.min(H - 0.5, b.y1));
    }
    return [rx, ry];
  }

  function buildRoomsList(scene) {
    const rooms = [];
    const ships = (scene && Array.isArray(scene.orbitalShips)) ? scene.orbitalShips : [];
    for (let si = 0; si < ships.length; si++) {
      const sh = ships[si];
      const rms = sh && Array.isArray(sh.rooms) ? sh.rooms : [];
      for (let ri = 0; ri < rms.length; ri++) {
        const r = rms[ri];
        if (!r || !r.id) continue;
        rooms.push({
          id: String(r.id),
          shipId: sh.id ? String(sh.id) : null,
          name: r.name || String(r.id),
          kind: r.kind || 'bay',
          x: Number(r.x) || 0,
          y: Number(r.y) || 0,
          w: Number(r.w) || 8,
          h: Number(r.h) || 6,
          pressurized: true,
          hasGravity: true,
          lit: true,
          breached: false
        });
      }
    }
    const topRooms = (scene && Array.isArray(scene.rooms)) ? scene.rooms : [];
    for (let ri = 0; ri < topRooms.length; ri++) {
      const r = topRooms[ri];
      if (!r || !r.id) continue;
      if (rooms.some(x => x.id === String(r.id))) continue;
      rooms.push({
        id: String(r.id),
        shipId: r.shipId ? String(r.shipId) : null,
        name: r.name || String(r.id),
        kind: r.kind || 'bay',
        x: Number(r.x) || 0,
        y: Number(r.y) || 0,
        w: Number(r.w) || 8,
        h: Number(r.h) || 6,
        pressurized: true,
        hasGravity: true,
        lit: true,
        breached: false
      });
    }
    return rooms;
  }

  function structTouchesRoom(s, r, pad) {
    const p = pad || 0;
    return !(s.x + s.w <= r.x - p || s.x >= r.x + r.w + p || s.y + s.h <= r.y - p || s.y >= r.y + r.h + p);
  }

  function roomsAdjacent(a, b) {
    return !(a.x + a.w < b.x - 1 || a.x > b.x + b.w + 1 || a.y + a.h < b.y - 1 || a.y > b.y + b.h + 1);
  }

  function evaluateOrbitalRooms(st) {
    const rooms = st.rooms;
    if (!rooms || rooms.length === 0) return;
    const env = st.environment || {};
    const envVacuum = env.vacuum === true;
    const envZeroG = env.gravity === 0 || env.gravity === false;

    const shipScrubbers = new Map();
    const shipEmitters = new Map();
    const shipLights = new Map();
    for (let i = 0; i < st.structs.length; i++) {
      const s = st.structs[i];
      if (s.type === 'air_scrubber' || s.type === 'grav_emitter' || s.type === 'signal_light') {
        const key = s.shipId || '__global__';
        if (s.type === 'air_scrubber') {
          if (!shipScrubbers.has(key)) shipScrubbers.set(key, []);
          shipScrubbers.get(key).push(s);
        } else if (s.type === 'grav_emitter') {
          if (!shipEmitters.has(key)) shipEmitters.set(key, []);
          shipEmitters.get(key).push(s);
        } else {
          if (!shipLights.has(key)) shipLights.set(key, []);
          shipLights.get(key).push(s);
        }
      }
    }

    // Pass 1: per-room intrinsic breach, scrubber, gravity, lights
    for (let ri = 0; ri < rooms.length; ri++) {
      const r = rooms[ri];
      let hasOwnBreach = false;
      const rScrubbers = [];
      const rEmitters = [];
      const rLights = [];
      const rAirlocks = [];

      for (let i = 0; i < st.structs.length; i++) {
        const s = st.structs[i];
        const byId = s.roomId && s.roomId === r.id;
        const near = byId || structTouchesRoom(s, r, 1);
        if (!near) continue;
        if ((s.type === 'view_window' || s.type === 'hull_bulkhead') && s.breached) {
          hasOwnBreach = true;
        }
        if (s.type === 'air_scrubber' && (byId || structTouchesRoom(s, r, 0))) rScrubbers.push(s);
        if (s.type === 'grav_emitter' && (byId || structTouchesRoom(s, r, 0))) rEmitters.push(s);
        if (s.type === 'signal_light' && (byId || structTouchesRoom(s, r, 0))) rLights.push(s);
        if (s.type === 'airlock') rAirlocks.push(s);
      }

      const fallbackScrubbers = shipScrubbers.get(r.shipId || '__global__') || shipScrubbers.get('__global__') || [];
      const fallbackEmitters = shipEmitters.get(r.shipId || '__global__') || shipEmitters.get('__global__') || [];
      const fallbackLights = shipLights.get(r.shipId || '__global__') || shipLights.get('__global__') || [];

      const activeScrubberList = rScrubbers.length > 0 ? rScrubbers : fallbackScrubbers;
      const scrubberOk = activeScrubberList.length > 0
        ? activeScrubberList.some(s => s.powered && !s.breached)
        : !envVacuum;

      r.breached = hasOwnBreach;
      r._hasSealedAirlock = rAirlocks.some(s => s.sealed && s.powered && !s.breached);
      r.pressurized = !hasOwnBreach && scrubberOk && !(envVacuum && activeScrubberList.length === 0);

      const activeEmitterList = rEmitters.length > 0 ? rEmitters : fallbackEmitters;
      if (envZeroG) {
        r.hasGravity = false;
      } else if (activeEmitterList.length > 0) {
        r.hasGravity = activeEmitterList.some(s => s.powered && !s.breached);
      } else {
        r.hasGravity = true;
      }

      const activeLightList = rLights.length > 0 ? rLights : fallbackLights;
      r.lit = activeLightList.length > 0 ? activeLightList.some(s => s.powered && !s.breached) : true;
    }

    // Pass 2: propagate vacuum loss across adjacent rooms unless isolated by a sealed powered airlock
    for (let ri = 0; ri < rooms.length; ri++) {
      const r = rooms[ri];
      if (!r.pressurized || r._hasSealedAirlock) continue;
      for (let rj = 0; rj < rooms.length; rj++) {
        if (ri === rj) continue;
        const other = rooms[rj];
        if (other.breached && roomsAdjacent(r, other) && (!r.shipId || !other.shipId || r.shipId === other.shipId)) {
          if (!other._hasSealedAirlock) {
            r.pressurized = false;
            break;
          }
        }
      }
    }
  }

  function findRoomAt(rooms, x, y) {
    if (!rooms) return null;
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i];
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r;
    }
    return null;
  }

  function recordDeath(st, u, cause, simTime) {
    if (!u || !u.alive) return;
    const cKey = cause || 'melee';
    u.alive = false;
    u.hp = 0;
    u.sinking = false;
    u.falling = false;
    u.causeOfDeath = cKey;
    st.casualtiesByCause[cKey] = (st.casualtiesByCause[cKey] || 0) + 1;
    st.aggregateDeaths++;

    // Deterministic 3-particle burst per death
    for (let p = 0; p < 3; p++) {
      if (st.deathParticles.length >= MAX_DEATH_PARTICLES) st.deathParticles.shift();
      const ang = mulberry32Next(st) * Math.PI * 2;
      const spd = 2.0 + mulberry32Next(st) * 4.5;
      st.deathParticles.push({
        x: u.x,
        y: u.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        owner: u.owner,
        cause: cKey,
        age: 0,
        maxAge: 0.9
      });
    }

    // Merge into nearby death trace (within 2.5 cells & same cause) or create new
    let mergedTrace = null;
    for (let i = st.deathTraces.length - 1; i >= 0; i--) {
      const tr = st.deathTraces[i];
      if (tr.cause === cKey) {
        const dx = tr.x - u.x;
        const dy = tr.y - u.y;
        if (dx * dx + dy * dy <= 6.25) {
          mergedTrace = tr;
          break;
        }
      }
    }
    if (mergedTrace) {
      mergedTrace.count++;
      mergedTrace.age = 0;
    } else {
      if (st.deathTraces.length >= MAX_DEATH_TRACES) st.deathTraces.shift();
      st.deathTraces.push({
        x: u.x,
        y: u.y,
        cause: cKey,
        owner: u.owner,
        count: 1,
        age: 0,
        maxAge: 18.0
      });
    }

    // Aggregate nearby multi-casualty events into compact casualty_cluster event
    let mergedEv = null;
    for (let i = st.events.length - 1; i >= 0; i--) {
      const ev = st.events[i];
      if (ev.type === 'casualty_cluster' && ev.cause === cKey && (simTime - ev.t) <= 1.2) {
        const dx = ev.x - u.x;
        const dy = ev.y - u.y;
        if (dx * dx + dy * dy <= 12.25) {
          mergedEv = ev;
          break;
        }
      }
    }
    if (mergedEv) {
      mergedEv.count++;
      mergedEv.t = round3(simTime);
    } else {
      pushEvent(st, {
        t: round3(simTime),
        type: 'casualty_cluster',
        cause: cKey,
        count: 1,
        owner: u.owner,
        x: round2(u.x),
        y: round2(u.y)
      });
    }

    const g = st.groups[u.groupIdx];
    if (g) {
      if (u.commander) {
        pushEvent(st, { t: round3(simTime), type: 'commander_down', groupId: u.groupId, unitId: u.id, owner: u.owner, x: round2(u.x), y: round2(u.y), cause: cKey });
        for (let j = g.unitStartIdx; j < g.unitEndIdx; j++) {
          const ally = st.units[j];
          if (ally.alive) ally.morale = Math.max(0.05, ally.morale - 0.18);
        }
      } else {
        for (let j = g.unitStartIdx; j < g.unitEndIdx; j++) {
          const ally = st.units[j];
          if (ally.alive) {
            const dx = ally.x - u.x;
            const dy = ally.y - u.y;
            if (dx * dx + dy * dy <= 25) {
              ally.morale = Math.max(0.05, ally.morale - 0.025);
            }
          }
        }
      }
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Simulation State Initialization & Deep Cloning for Bit-Exact Caching       */
  /* -------------------------------------------------------------------------- */

  function initSimState(scene, world, sceneHash, modPack) {
    const W = world.w;
    const H = world.h;
    const duration = scene.duration || 20.0;
    const settings = scene.settings || {};
    const environment = scene.environment ? Object.assign({}, scene.environment) : {};
    const theme = scene.theme || 'terrestrial';

    const structs = (scene.structures || []).map(s => {
      const def = resolveStructDef(s.type, modPack);
      const ow = resolveOwner(s.owner === undefined ? 0 : s.owner, modPack);
      const maxHp = s.maxHp !== undefined ? s.maxHp : def.hp;
      const hp = s.hp !== undefined ? s.hp : maxHp;
      const facing = s.facing !== undefined ? s.facing : 0;
      return {
        id: s.id,
        type: s.type,
        x: s.x,
        y: s.y,
        w: s.w !== undefined ? s.w : def.w,
        h: s.h !== undefined ? s.h : def.h,
        owner: ow,
        origOwner: ow,
        hp,
        maxHp,
        breached: hp <= 0,
        facing,
        aimRad: (facing * Math.PI) / 180,
        recoil: false,
        recoilTimer: 0,
        cooldown: 0,
        tracking: false,
        captureProgress: 0,
        capturingOwner: 0,
        roomId: s.roomId || null,
        shipId: s.shipId || null,
        on: s.on !== false,
        powerOut: s.powerOut,
        openWhenPowered: s.openWhenPowered !== false,
        powered: false,
        open: s.type === 'powered_gate' ? false : (s.type === 'airlock' ? hp > 0 : false),
        sealed: false,
        lit: false,
        active: hp > 0,
        def
      };
    });

    const structIndex = buildStructIndex(structs, W, H, modPack);
    structIndex._structs = structs;

    const ruleCheck = Mat ? Mat.validateRulePack(scene.materialRules) : { ok: true, rules: [] };
    const matRules = ruleCheck.ok ? ruleCheck.rules : [];
    const matState = Mat ? Mat.createMaterialState(scene, world, structs) : {
      w: W, h: H, cells: new Map(), activeCells: new Set(), terrainOverrides: new Map(),
      steam: [], debris: [], activePulses: [], pulseDone: [], stepCounter: 0,
      stats: { cellCount: 0, activeCount: 0, burningCount: 0, solidifiedCount: 0, erodedCount: 0, wetCount: 0, steamCount: 0, debrisCount: 0, ruleHits: 0 }
    };
    structIndex._terrainOverrides = matState.terrainOverrides;

    const netState = Mat ? Mat.createNetworkState(scene, structs) : {
      nodes: [], links: [], powerSources: [], poweredCount: 0, totalNodes: 0, activeLinks: 0
    };
    if (Mat && netState.nodes.length > 0) {
      Mat.propagatePower(netState, matState, world, structs, 0, []);
    }

    const rooms = buildRoomsList(scene);
    const impactPulses = Array.isArray(scene.impactPulses) ? scene.impactPulses.map(p => Object.assign({}, p)) : [];

    const units = [];
    const groups = [];
    const sceneGroups = scene.groups || [];

    for (let gi = 0; gi < sceneGroups.length; gi++) {
      const g = sceneGroups[gi];
      const ow = resolveOwner(g.owner, modPack);
      const wps = (g.waypoints && g.waypoints.length) ? g.waypoints.map(p => [p[0], p[1]]) : [[W * 0.5, H * 0.5]];
      const p0 = wps[0];
      let dirX = (g.direction !== undefined && g.direction < 0) ? -1 : 1;
      let dirY = 0;
      if (wps.length >= 2) {
        const dx = wps[1][0] - p0[0];
        const dy = wps[1][1] - p0[1];
        const len = Math.hypot(dx, dy);
        if (len > 1e-6) {
          dirX = dx / len;
          dirY = dy / len;
        }
      }

      const boundary = normalizeBoundary(g.boundary);
      const transitMode = g.transitMode === 'boat' ? 'boat' : 'walk';
      const canBoat = transitMode === 'boat';

      const hasCmd = !!g.commander;
      const stats = g.unitStats || {};
      const baseHp = stats.hp !== undefined ? stats.hp : 100;
      const baseAtk = stats.atk !== undefined ? stats.atk : 18;
      const baseDef = stats.def !== undefined ? stats.def : 5;
      const baseMorale = stats.morale !== undefined ? stats.morale : 1.0;

      const count = g.count || 1;
      const unitStartIdx = units.length;

      for (let slot = 0; slot < count; slot++) {
        const isCmd = hasCmd && slot === 0;
        const off = computeSlotOffset(g, slot, hasCmd);
        const rx = -dirY;
        const ry = dirX;
        let ux = clamp(p0[0] + dirX * off.fwd + rx * off.right, 0.5, W - 0.5);
        let uy = clamp(p0[1] + dirY * off.fwd + ry * off.right, 0.5, H - 0.5);
        // If a wide formation slightly overhangs deep_water/lava/walls on spawn, tuck toward anchor unless march+force_direct
        if (g.order === 'cross_bridge' || g.routeMode !== 'force_direct') {
          const spawnCell = queryCellFast(Math.floor(ux), Math.floor(uy), world, structIndex, ow, modPack, canBoat);
          if (!spawnCell.passable) {
            for (let step = 1; step <= 4; step++) {
              const frac = 1 - step * 0.25;
              const tx = clamp(p0[0] + (ux - p0[0]) * frac, 0.5, W - 0.5);
              const ty = clamp(p0[1] + (uy - p0[1]) * frac, 0.5, H - 0.5);
              if (queryCellFast(Math.floor(tx), Math.floor(ty), world, structIndex, ow, modPack, canBoat).passable) {
                ux = tx;
                uy = ty;
                break;
              }
            }
          }
        }
        const maxHp = isCmd ? baseHp * 1.8 : baseHp;
        const initCell = queryCellFast(Math.floor(ux), Math.floor(uy), world, structIndex, ow, modPack, canBoat);
        const initInWater = initCell.terrainId === 1;
        const initInBoat = canBoat && (initCell.terrainId === 0 || initCell.terrainId === 1);

        units.push({
          id: `${g.id}_${slot}`,
          groupId: g.id,
          groupIdx: gi,
          slot,
          owner: ow,
          x: ux,
          y: uy,
          prevX: ux,
          prevY: uy,
          z: 0,
          alive: true,
          hp: maxHp,
          maxHp,
          atk: baseAtk,
          def: baseDef,
          morale: baseMorale,
          falling: false,
          fallT: 0,
          fallDuration: FALL_DURATION,
          fallStartX: ux,
          fallStartY: uy,
          fallEndX: ux,
          fallEndY: uy,
          sinking: false,
          sinkFrac: 0,
          rot: 0,
          hot: false,
          commander: isCmd,
          insignia: isCmd ? (g.commander.insignia || 'star') : null,
          auraRadius: isCmd ? (g.commander.auraRadius !== undefined ? g.commander.auraRadius : 6) : 0,
          bonusAtk: isCmd ? (g.commander.bonusAtk || 0.2) : 0,
          bonusMorale: isCmd ? (g.commander.bonusMorale || 0.15) : 0,
          dirX,
          dirY,
          scale: isCmd ? 1.35 : 1.0,
          wavering: baseMorale < 0.25,
          localFwd: off.fwd,
          localRight: off.right,
          cmdAtkBonus: 0,
          effMorale: baseMorale,
          effAtk: baseAtk,
          inWater: initInWater,
          inBoat: initInBoat,
          inVacuum: false,
          lowGrav: false,
          bobZ: 0,
          causeOfDeath: null
        });
      }

      groups.push({
        id: g.id,
        name: g.name || g.id,
        owner: ow,
        count,
        unitStartIdx,
        unitEndIdx: units.length,
        formation: g.formation || 'block',
        order: g.order || 'march',
        routeMode: g.routeMode || 'report_block',
        boundary,
        transitMode,
        speed: g.speed !== undefined ? g.speed : 6.0,
        startTime: g.startTime !== undefined ? g.startTime : 0,
        direction: g.direction !== undefined ? g.direction : 1,
        waypoints: wps,
        wpIdx: wps.length >= 2 ? 1 : 0,
        ax: p0[0],
        ay: p0[1],
        dirX,
        dirY,
        blocked: false,
        blockReason: null,
        blockEventEmitted: false,
        detourActive: false,
        detourEventEmitted: false,
        lastRetryBreachCount: -1,
        lastRetryStep: -999,
        lavaSunkCount: 0,
        knockoffScript: Array.isArray(g.knockoffScript) ? g.knockoffScript : null,
        knockoffDone: Array.isArray(g.knockoffScript) ? new Array(g.knockoffScript.length).fill(false) : null
      });
    }

    const baseState = {
      step: 0,
      t: 0,
      duration,
      sceneHash,
      theme,
      environment,
      rng: (scene.seed >>> 0) || 1,
      settings: {
        lavaSinking: settings.lavaSinking !== false,
        lavaSinkDuration: settings.lavaSinkDuration || 0.65,
        captureTime: settings.captureTime || 2.0
      },
      units,
      groups,
      structs,
      structIndex,
      matState,
      matRules,
      netState,
      impactPulses,
      pulseDone: matState.pulseDone,
      rooms,
      terrainOverrides: matState.terrainOverrides,
      bolts: [],
      nextBoltId: 1,
      impacts: [],
      splashes: [],
      captures: [],
      ownerChanges: [],
      events: [],
      deathTraces: [],
      deathParticles: [],
      aggregateDeaths: 0,
      casualtiesByCause: Object.assign({}, EMPTY_CAUSES),
      totalLavaSunk: 0,
      breachedCount: structs.filter(s => s.breached).length,
      captureCount: 0
    };

    if (rooms.length > 0) evaluateOrbitalRooms(baseState);
    return baseState;
  }

  function cloneUnit(u) {
    return {
      id: u.id,
      groupId: u.groupId,
      groupIdx: u.groupIdx,
      slot: u.slot,
      owner: u.owner,
      x: u.x,
      y: u.y,
      prevX: u.prevX,
      prevY: u.prevY,
      z: u.z,
      alive: u.alive,
      hp: u.hp,
      maxHp: u.maxHp,
      atk: u.atk,
      def: u.def,
      morale: u.morale,
      falling: u.falling,
      fallT: u.fallT,
      fallDuration: u.fallDuration,
      fallStartX: u.fallStartX,
      fallStartY: u.fallStartY,
      fallEndX: u.fallEndX,
      fallEndY: u.fallEndY,
      sinking: u.sinking,
      sinkFrac: u.sinkFrac,
      rot: u.rot,
      hot: u.hot,
      commander: u.commander,
      insignia: u.insignia,
      auraRadius: u.auraRadius,
      bonusAtk: u.bonusAtk,
      bonusMorale: u.bonusMorale,
      dirX: u.dirX,
      dirY: u.dirY,
      scale: u.scale,
      wavering: u.wavering,
      localFwd: u.localFwd,
      localRight: u.localRight,
      cmdAtkBonus: u.cmdAtkBonus,
      effMorale: u.effMorale,
      effAtk: u.effAtk,
      inWater: u.inWater,
      inBoat: u.inBoat,
      inVacuum: u.inVacuum,
      lowGrav: u.lowGrav,
      bobZ: u.bobZ,
      causeOfDeath: u.causeOfDeath
    };
  }

  function cloneState(st) {
    const structs = new Array(st.structs.length);
    for (let i = 0; i < st.structs.length; i++) {
      const s = st.structs[i];
      structs[i] = {
        id: s.id, type: s.type, x: s.x, y: s.y, w: s.w, h: s.h,
        owner: s.owner, origOwner: s.origOwner, hp: s.hp, maxHp: s.maxHp,
        breached: s.breached, facing: s.facing, aimRad: s.aimRad,
        recoil: s.recoil, recoilTimer: s.recoilTimer, cooldown: s.cooldown,
        tracking: s.tracking, captureProgress: s.captureProgress,
        capturingOwner: s.capturingOwner,
        roomId: s.roomId, shipId: s.shipId, on: s.on, powerOut: s.powerOut,
        openWhenPowered: s.openWhenPowered, powered: s.powered, open: s.open,
        sealed: s.sealed, lit: s.lit, active: s.active, def: s.def
      };
    }

    const units = new Array(st.units.length);
    for (let i = 0; i < st.units.length; i++) {
      units[i] = cloneUnit(st.units[i]);
    }

    const groups = new Array(st.groups.length);
    for (let i = 0; i < st.groups.length; i++) {
      const g = st.groups[i];
      groups[i] = {
        id: g.id, name: g.name, owner: g.owner, count: g.count,
        unitStartIdx: g.unitStartIdx, unitEndIdx: g.unitEndIdx,
        formation: g.formation, order: g.order, routeMode: g.routeMode,
        boundary: g.boundary ? Object.assign({}, g.boundary) : null,
        transitMode: g.transitMode,
        speed: g.speed, startTime: g.startTime, direction: g.direction,
        waypoints: g.waypoints.map(p => [p[0], p[1]]),
        wpIdx: g.wpIdx, ax: g.ax, ay: g.ay, dirX: g.dirX, dirY: g.dirY,
        blocked: g.blocked, blockReason: g.blockReason,
        blockEventEmitted: g.blockEventEmitted,
        detourActive: g.detourActive, detourEventEmitted: g.detourEventEmitted,
        lastRetryBreachCount: g.lastRetryBreachCount,
        lastRetryStep: g.lastRetryStep,
        lavaSunkCount: g.lavaSunkCount,
        knockoffScript: g.knockoffScript,
        knockoffDone: g.knockoffDone ? g.knockoffDone.slice() : null
      };
    }

    const matState = Mat ? Mat.cloneMaterialState(st.matState) : {
      w: st.matState.w, h: st.matState.h, cells: new Map(), activeCells: new Set(),
      terrainOverrides: new Map(), steam: [], debris: [], activePulses: [],
      pulseDone: [], stepCounter: 0, stats: Object.assign({}, st.matState.stats)
    };
    const netState = Mat ? Mat.cloneNetworkState(st.netState) : {
      nodes: [], links: [], powerSources: [], poweredCount: 0, totalNodes: 0, activeLinks: 0
    };

    // Reuse static footprint index arrays while binding live cloned structs & terrainOverrides
    const structIndex = {
      head: st.structIndex.head,
      nodeStruct: st.structIndex.nodeStruct,
      nodeNext: st.structIndex.nodeNext,
      structAt: st.structIndex.structAt,
      _structs: structs,
      _terrainOverrides: matState.terrainOverrides
    };

    return {
      step: st.step,
      t: st.t,
      duration: st.duration,
      sceneHash: st.sceneHash,
      theme: st.theme,
      environment: st.environment,
      rng: st.rng,
      settings: st.settings,
      units,
      groups,
      structs,
      structIndex,
      matState,
      matRules: st.matRules,
      netState,
      impactPulses: st.impactPulses,
      pulseDone: matState.pulseDone,
      rooms: st.rooms.map(r => Object.assign({}, r)),
      terrainOverrides: matState.terrainOverrides,
      bolts: st.bolts.map(b => Object.assign({}, b)),
      nextBoltId: st.nextBoltId,
      impacts: st.impacts.map(x => Object.assign({}, x)),
      splashes: st.splashes.map(x => Object.assign({}, x)),
      captures: st.captures.map(x => Object.assign({}, x)),
      ownerChanges: st.ownerChanges.map(x => Object.assign({}, x)),
      events: st.events.map(x => Object.assign({}, x)),
      deathTraces: st.deathTraces.map(x => Object.assign({}, x)),
      deathParticles: st.deathParticles.map(x => Object.assign({}, x)),
      aggregateDeaths: st.aggregateDeaths,
      casualtiesByCause: Object.assign({}, st.casualtiesByCause),
      totalLavaSunk: st.totalLavaSunk,
      breachedCount: st.breachedCount,
      captureCount: st.captureCount
    };
  }

  /* -------------------------------------------------------------------------- */
  /* Event & Visual FX Helpers                                                  */
  /* -------------------------------------------------------------------------- */

  function pushEvent(st, ev) {
    st.events.push(ev);
    if (st.events.length > MAX_EVENTS) {
      st.events.splice(0, st.events.length - MAX_EVENTS);
    }
  }

  function pushImpact(st, x, y, kind, maxAge) {
    if (st.impacts.length >= MAX_IMPACTS) st.impacts.shift();
    st.impacts.push({ x, y, kind: kind || 'spark', age: 0, maxAge: maxAge || 0.28 });
  }

  function pushSplash(st, x, y, kind, maxAge) {
    if (st.splashes.length >= MAX_SPLASHES) st.splashes.shift();
    st.splashes.push({ x, y, kind: kind || 'water', age: 0, maxAge: maxAge || 0.65 });
  }

  function ageFxList(arr, dt) {
    let w = 0;
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      item.age += dt;
      if (item.age < item.maxAge) {
        arr[w++] = item;
      }
    }
    arr.length = w;
  }

  /* -------------------------------------------------------------------------- */
  /* Spatial Bucket Grid Scratch (rebuilt per step in O(N))                     */
  /* -------------------------------------------------------------------------- */

  let bucketHead = new Int32Array(0);
  let unitNext = new Int32Array(0);

  function rebuildUnitBuckets(st, W, H) {
    const bw = Math.ceil(W / BUCKET_SIZE);
    const bh = Math.ceil(H / BUCKET_SIZE);
    const totalB = bw * bh;
    if (bucketHead.length < totalB) bucketHead = new Int32Array(totalB);
    bucketHead.fill(-1, 0, totalB);

    const n = st.units.length;
    if (unitNext.length < n) unitNext = new Int32Array(n);

    for (let i = 0; i < n; i++) {
      const u = st.units[i];
      if (!u.alive || u.sinking || u.falling) {
        unitNext[i] = -1;
        continue;
      }
      const bx = clamp((u.x / BUCKET_SIZE) | 0, 0, bw - 1);
      const by = clamp((u.y / BUCKET_SIZE) | 0, 0, bh - 1);
      const bIdx = by * bw + bx;
      unitNext[i] = bucketHead[bIdx];
      bucketHead[bIdx] = i;
    }
    return { bw, bh };
  }

  /* -------------------------------------------------------------------------- */
  /* Fixed-Timestep Simulation Step                                             */
  /* -------------------------------------------------------------------------- */

  function triggerKnockoff(st, u, destX, destY, source, t) {
    u.falling = true;
    u.fallT = 0;
    u.fallDuration = FALL_DURATION;
    u.fallStartX = u.x;
    u.fallStartY = u.y;
    u.fallEndX = destX;
    u.fallEndY = destY;
    u.hot = true;
    pushEvent(st, {
      t: Number(t.toFixed(3)),
      type: 'knockoff',
      groupId: u.groupId,
      unitId: u.id,
      x: Number(u.x.toFixed(2)),
      y: Number(u.y.toFixed(2)),
      destX: Number(destX.toFixed(2)),
      destY: Number(destY.toFixed(2)),
      source
    });
  }

  function findNearbyLavaCell(x, y, dirX, dirY, world, index, modPack) {
    // Check direct destination and lateral bridge-edge cells within 2.5 cells
    const candidates = [
      [x, y],
      [x - dirY * 1.5, y + dirX * 1.5],
      [x + dirY * 1.5, y - dirX * 1.5],
      [x - dirY * 2.4, y + dirX * 2.4],
      [x + dirY * 2.4, y - dirX * 2.4]
    ];
    for (let i = 0; i < candidates.length; i++) {
      const cx = Math.floor(candidates[i][0]);
      const cy = Math.floor(candidates[i][1]);
      if (cx < 0 || cy < 0 || cx >= world.w || cy >= world.h) continue;
      const cell = queryCellFast(cx, cy, world, index, 0, modPack);
      if (cell.lethal) {
        return { x: cx + 0.5, y: cy + 0.5 };
      }
    }
    return null;
  }

  function stepSimulation(st, world, modPack) {
    const dt = SIM_DT;
    const W = world.w;
    const H = world.h;
    st.step++;
    st.t = st.step / STEPS_PER_SEC;
    const simTime = st.t;
    const index = st.structIndex;
    index._structs = st.structs;
    index._terrainOverrides = st.matState.terrainOverrides;

    // 1. Age transient FX, death particles & fading traces
    ageFxList(st.impacts, dt);
    ageFxList(st.splashes, dt);
    ageFxList(st.captures, dt);
    ageFxList(st.deathTraces, dt);
    let dpWrite = 0;
    for (let i = 0; i < st.deathParticles.length; i++) {
      const dp = st.deathParticles[i];
      dp.age += dt;
      dp.x += dp.vx * dt;
      dp.y += dp.vy * dt;
      dp.vx *= 0.88;
      dp.vy *= 0.88;
      if (dp.age < dp.maxAge) st.deathParticles[dpWrite++] = dp;
    }
    st.deathParticles.length = dpWrite;

    // 1b. Emergent materials, scheduled fictional impact pulses, power network & orbital rooms
    if (Mat) {
      const hasMatWork = st.matState.activeCells.size > 0 ||
        st.matState.steam.length > 0 ||
        st.matState.debris.length > 0 ||
        st.matState.activePulses.length > 0;
      if (hasMatWork) {
        const matEvs = [];
        Mat.stepMaterials(st.matState, world, st.structs, st.matRules, dt, simTime, () => mulberry32Next(st), matEvs);
        for (let i = 0; i < matEvs.length; i++) {
          pushEvent(st, matEvs[i]);
          if (matEvs[i].type === 'breach') st.breachedCount++;
        }
      }

      if (st.impactPulses.length > 0) {
        for (let pi = 0; pi < st.impactPulses.length; pi++) {
          if (st.matState.pulseDone[pi]) continue;
          const p = st.impactPulses[pi];
          if (simTime >= (p.t || 0)) {
            st.matState.pulseDone[pi] = true;
            const pulseEvs = [];
            const res = Mat.applyImpactPulse(st.matState, world, st.structs, st.units, p, simTime, pulseEvs);
            for (let i = 0; i < pulseEvs.length; i++) pushEvent(st, pulseEvs[i]);
            if (res.breachedStructs.length > 0) st.breachedCount += res.breachedStructs.length;
            for (let i = 0; i < res.killedUnits.length; i++) {
              recordDeath(st, res.killedUnits[i], 'pulse', simTime);
            }
          }
        }
      }

      if (st.netState.nodes.length > 0) {
        const netEvs = [];
        Mat.propagatePower(st.netState, st.matState, world, st.structs, simTime, netEvs);
        for (let i = 0; i < netEvs.length; i++) pushEvent(st, netEvs[i]);
      }
    }

    if (st.rooms.length > 0) {
      evaluateOrbitalRooms(st);
    }

    // 2. Spatial hash & commander aura refresh
    const { bw, bh } = rebuildUnitBuckets(st, W, H);
    const commanders = [];
    for (let i = 0; i < st.units.length; i++) {
      const u = st.units[i];
      u.prevX = u.x;
      u.prevY = u.y;
      if (u.alive && !u.sinking && !u.falling && u.commander) {
        commanders.push(u);
      }
    }

    for (let i = 0; i < st.units.length; i++) {
      const u = st.units[i];
      if (!u.alive) continue;
      let atkBonus = 0;
      let morBonus = 0;
      for (let c = 0; c < commanders.length; c++) {
        const cmd = commanders[c];
        if (cmd.owner !== u.owner) continue;
        const r = cmd.auraRadius || 6;
        const dx = u.x - cmd.x;
        const dy = u.y - cmd.y;
        if (dx * dx + dy * dy <= r * r) {
          if (cmd.bonusAtk > atkBonus) atkBonus = cmd.bonusAtk;
          if (cmd.bonusMorale > morBonus) morBonus = cmd.bonusMorale;
        }
      }
      u.cmdAtkBonus = atkBonus;
      u.effMorale = Math.min(1.25, u.morale + morBonus);
      u.wavering = (u.morale + morBonus * 0.5) < 0.25;
      const hpRatio = u.maxHp > 0 ? u.hp / u.maxHp : 0;
      u.effAtk = u.atk * (1 + atkBonus) * (0.55 + 0.45 * Math.min(1, u.effMorale)) * (0.7 + 0.3 * hpRatio) * (u.wavering ? 0.72 : 1.0);
    }

    // 3. Evaluate per-group engagement ratio & authored knockoff scripts
    const groupEngaged = new Int32Array(st.groups.length);
    const groupLiving = new Int32Array(st.groups.length);
    for (let i = 0; i < st.units.length; i++) {
      const u = st.units[i];
      if (!u.alive || u.sinking || u.falling) continue;
      groupLiving[u.groupIdx]++;
      const bx = clamp((u.x / BUCKET_SIZE) | 0, 0, bw - 1);
      const by = clamp((u.y / BUCKET_SIZE) | 0, 0, bh - 1);
      let hitEnemy = false;
      for (let oy = -1; oy <= 1 && !hitEnemy; oy++) {
        const ny = by + oy;
        if (ny < 0 || ny >= bh) continue;
        for (let ox = -1; ox <= 1 && !hitEnemy; ox++) {
          const nx = bx + ox;
          if (nx < 0 || nx >= bw) continue;
          let ptr = bucketHead[ny * bw + nx];
          while (ptr >= 0) {
            const v = st.units[ptr];
            if (v.owner !== u.owner) {
              const dx = v.x - u.x;
              const dy = v.y - u.y;
              if (dx * dx + dy * dy <= 2.25) {
                hitEnemy = true;
                break;
              }
            }
            ptr = unitNext[ptr];
          }
        }
      }
      if (hitEnemy) groupEngaged[u.groupIdx]++;
    }

    // Trigger authored knockoff scripts
    for (let gi = 0; gi < st.groups.length; gi++) {
      const g = st.groups[gi];
      if (!g.knockoffScript) continue;
      for (let k = 0; k < g.knockoffScript.length; k++) {
        if (g.knockoffDone[k]) continue;
        const ko = g.knockoffScript[k];
        if (simTime >= ko.t) {
          g.knockoffDone[k] = true;
          let target = st.units[g.unitStartIdx + clamp(ko.slot | 0, 0, g.count - 1)];
          if (!target || !target.alive || target.sinking || target.falling) {
            // Fallback to nearest living unit in group
            target = null;
            for (let ui = g.unitStartIdx; ui < g.unitEndIdx; ui++) {
              const cand = st.units[ui];
              if (cand.alive && !cand.sinking && !cand.falling) {
                target = cand;
                break;
              }
            }
          }
          if (target) {
            triggerKnockoff(st, target, clamp(target.x + ko.dx, 0.5, W - 0.5), clamp(target.y + ko.dy, 0.5, H - 0.5), 'script', simTime);
          }
        }
      }
    }

    // 4. Advance group anchors along authored waypoints (with routeMode rules)
    function structAtAdapter(x, y) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      if (ix < 0 || iy < 0 || ix >= W || iy >= H) return null;
      let ptr = index.head[iy * W + ix];
      if (ptr < 0) return null;
      let bridgeSafe = false;
      let passable = true;
      let speedMult = 0;
      let blocksEnemy = false;
      let owner = 0;
      let allBreached = true;
      while (ptr >= 0) {
        const s = st.structs[index.nodeStruct[ptr]];
        const def = s.def;
        if (!s.breached) {
          allBreached = false;
          if (def.bridgeSafe) bridgeSafe = true;
          if (def.speedMult > speedMult) speedMult = def.speedMult;
          if (s.type === 'powered_gate') {
            if (!s.open) { passable = false; blocksEnemy = true; owner = s.owner; }
          } else {
            if (def.blocksEnemy) { blocksEnemy = true; owner = s.owner; }
            if (def.passable === false) { passable = false; owner = s.owner; }
          }
        }
        ptr = index.nodeNext[ptr];
      }
      return { breached: allBreached, bridgeSafe, passable, speedMult: speedMult || 1.0, blocksEnemy, owner };
    }

    for (let gi = 0; gi < st.groups.length; gi++) {
      const g = st.groups[gi];
      if (simTime < g.startTime) continue;
      if (g.order === 'halt' || g.order === 'hold') continue;
      if (g.waypoints.length < 2 || g.wpIdx >= g.waypoints.length) continue;

      const living = groupLiving[gi];
      if (living <= 0) continue;
      const gCanBoat = g.transitMode === 'boat';

      // Retry route_around if a new breach occurred or periodically while blocked
      if (g.blocked && g.routeMode === 'route_around' &&
          (g.lastRetryBreachCount !== st.breachedCount || st.step - g.lastRetryStep >= 30)) {
        g.lastRetryBreachCount = st.breachedCount;
        g.lastRetryStep = st.step;
        const goal = g.waypoints[g.wpIdx];
        const path = findPath(g.ax, g.ay, goal[0], goal[1], world, structAtAdapter, g.owner, 3000, st.matState.terrainOverrides, gCanBoat);
        if (path && path.length > 0) {
          const rest = g.waypoints.slice(g.wpIdx + 1);
          g.waypoints = g.waypoints.slice(0, g.wpIdx).concat(path, rest);
          g.blocked = false;
          g.blockReason = null;
          g.detourActive = true;
          if (!g.detourEventEmitted) {
            g.detourEventEmitted = true;
            pushEvent(st, { t: Number(simTime.toFixed(3)), type: 'route_detour', groupId: g.id, x: Number(g.ax.toFixed(2)), y: Number(g.ay.toFixed(2)) });
          }
        }
      }

      if (g.blocked) continue;

      const targetWp = g.waypoints[g.wpIdx];
      const dx = targetWp[0] - g.ax;
      const dy = targetWp[1] - g.ay;
      const dist = Math.hypot(dx, dy);

      if (dist <= 0.35) {
        g.ax = targetWp[0];
        g.ay = targetWp[1];
        g.wpIdx++;
        continue;
      }

      g.dirX = dx / dist;
      g.dirY = dy / dist;

      const anchorCell = queryCellFast(Math.floor(g.ax), Math.floor(g.ay), world, index, g.owner, modPack, gCanBoat);
      const engagedRatio = groupEngaged[gi] / Math.max(1, living);
      const engageFactor = engagedRatio > 0 ? Math.max(0.10, 1.0 - engagedRatio * 2.4) : 1.0;
      const retreatMult = g.order === 'retreat' ? 1.15 : 1.0;
      const anchorSpeed = g.speed * retreatMult * (anchorCell.speedMult > 0 ? anchorCell.speedMult : 0.7) * engageFactor;
      const stepDist = Math.min(dist, anchorSpeed * dt);

      const nextX = g.ax + g.dirX * stepDist;
      const nextY = g.ay + g.dirY * stepDist;

      // Look ahead 1.4 cells along heading to detect obstacles cleanly
      const lookX = Math.floor(g.ax + g.dirX * Math.min(dist, Math.max(stepDist, 1.4)));
      const lookY = Math.floor(g.ay + g.dirY * Math.min(dist, Math.max(stepDist, 1.4)));
      const lookCell = queryCellFast(lookX, lookY, world, index, g.owner, modPack, gCanBoat);

      if (!lookCell.passable) {
        if (g.routeMode === 'force_direct') {
          // Force direct allows stepping onto lethal lava (fall takes) but pauses against intact walls/gates until breached
          if (lookCell.blockingStruct) {
            // Let front units engage/siege the blocking structure without phasing through walls
          } else {
            g.ax = nextX;
            g.ay = nextY;
          }
        } else if (g.routeMode === 'route_around') {
          g.lastRetryBreachCount = st.breachedCount;
          g.lastRetryStep = st.step;
          const path = findPath(g.ax, g.ay, targetWp[0], targetWp[1], world, structAtAdapter, g.owner, 3000, st.matState.terrainOverrides, gCanBoat);
          if (path && path.length > 0) {
            const rest = g.waypoints.slice(g.wpIdx + 1);
            g.waypoints = g.waypoints.slice(0, g.wpIdx).concat(path, rest);
            g.detourActive = true;
            if (!g.detourEventEmitted) {
              g.detourEventEmitted = true;
              pushEvent(st, { t: Number(simTime.toFixed(3)), type: 'route_detour', groupId: g.id, x: Number(g.ax.toFixed(2)), y: Number(g.ay.toFixed(2)) });
            }
          } else {
            g.blocked = true;
            g.blockReason = lookCell.reason || 'blocked';
            if (!g.blockEventEmitted) {
              g.blockEventEmitted = true;
              pushEvent(st, { t: Number(simTime.toFixed(3)), type: 'blockage', groupId: g.id, x: lookX, y: lookY, reason: g.blockReason });
            }
          }
        } else {
          // report_block
          g.blocked = true;
          g.blockReason = lookCell.reason || 'blocked';
          if (!g.blockEventEmitted) {
            g.blockEventEmitted = true;
            pushEvent(st, { t: Number(simTime.toFixed(3)), type: 'blockage', groupId: g.id, x: lookX, y: lookY, reason: g.blockReason });
          }
        }
      } else {
        g.ax = nextX;
        g.ay = nextY;
      }
    }

    // 5. Per-unit movement, boundaries, wading/boat transit, orbital hazards, ballistic falls & lava sinking
    const sinkDur = Math.max(0.1, st.settings.lavaSinkDuration || 0.65);
    const hasOrbital = st.theme === 'orbital' || st.rooms.length > 0;
    const hasMatCells = st.matState && st.matState.cells.size > 0;
    const envVac = st.environment && st.environment.vacuum === true;
    const envZeroG = st.environment && (st.environment.gravity === 0 || st.environment.gravity === false);

    for (let i = 0; i < st.units.length; i++) {
      const u = st.units[i];
      if (!u.alive) continue;

      if (u.falling) {
        u.fallT = Math.min(1, u.fallT + dt / (u.fallDuration || FALL_DURATION));
        u.x = lerp(u.fallStartX, u.fallEndX, u.fallT);
        u.y = lerp(u.fallStartY, u.fallEndY, u.fallT);
        u.z = Math.sin(u.fallT * Math.PI) * 3.2;
        u.rot += dt * 11.0;
        u.hot = true;

        if (u.fallT >= 1) {
          u.falling = false;
          u.z = 0;
          const landCell = queryCellFast(Math.floor(u.x), Math.floor(u.y), world, index, u.owner, modPack, false);
          if (landCell.lethal || landCell.terrainId === 14) {
            pushSplash(st, u.x, u.y, 'lava', 0.85);
            st.totalLavaSunk++;
            st.groups[u.groupIdx].lavaSunkCount++;
            pushEvent(st, { t: Number(simTime.toFixed(3)), type: 'lava_sink', groupId: u.groupId, unitId: u.id, x: Number(u.x.toFixed(2)), y: Number(u.y.toFixed(2)) });
            recordDeath(st, u, 'lava', simTime);
          } else if (landCell.terrainId === 0 || landCell.terrainId === 1) {
            pushSplash(st, u.x, u.y, 'water', 0.65);
            recordDeath(st, u, 'melee', simTime);
          } else {
            pushImpact(st, u.x, u.y, 'spark', 0.3);
            recordDeath(st, u, 'melee', simTime);
          }
        }
        continue;
      }

      if (u.sinking) {
        u.sinkFrac = Math.min(1, u.sinkFrac + dt / sinkDur);
        u.hot = true;
        if (u.sinkFrac >= 1) {
          u.sinking = false;
          st.totalLavaSunk++;
          st.groups[u.groupIdx].lavaSunkCount++;
          recordDeath(st, u, 'lava', simTime);
        }
        continue;
      }

      // Orbital room hazards (vacuum & low/zero gravity)
      u.inVacuum = false;
      u.lowGrav = false;
      u.bobZ = 0;
      if (hasOrbital) {
        const room = findRoomAt(st.rooms, u.x, u.y);
        if (room) {
          if (!room.pressurized) {
            u.inVacuum = true;
            u.hp -= 10 * dt;
            if (u.hp <= 0) {
              recordDeath(st, u, 'vacuum', simTime);
              continue;
            }
          }
          if (!room.hasGravity) {
            u.lowGrav = true;
            u.bobZ = Math.sin(simTime * 2.4 + u.slot * 1.1) * 0.55;
          }
        } else if (st.theme === 'orbital') {
          if (envVac) {
            u.inVacuum = true;
            u.hp -= 10 * dt;
            if (u.hp <= 0) {
              recordDeath(st, u, 'vacuum', simTime);
              continue;
            }
          }
          if (envZeroG) {
            u.lowGrav = true;
            u.bobZ = Math.sin(simTime * 2.4 + u.slot * 1.1) * 0.55;
          }
        }
      }

      // Standing on actively burning wood material cell deals gentle fire damage
      if (hasMatCells) {
        const mCell = st.matState.cells.get(Math.floor(u.y) * W + Math.floor(u.x));
        if (mCell && mCell.burning) {
          u.hot = true;
          u.hp -= 14 * dt;
          if (u.hp <= 0) {
            recordDeath(st, u, 'fire', simTime);
            continue;
          }
        }
      }

      const g = st.groups[u.groupIdx];
      if (simTime < g.startTime) continue;

      const curCanBoatProbe = g.transitMode === 'boat' || u.inBoat;
      const curCell = queryCellFast(Math.floor(u.x), Math.floor(u.y), world, index, u.owner, modPack, curCanBoatProbe);
      const canBoat = g.transitMode === 'boat' || u.inBoat || curCell.isDock;

      const rx = -g.dirY;
      const ry = g.dirX;
      let targetX = clamp(g.ax + g.dirX * u.localFwd + rx * u.localRight, 0.5, W - 0.5);
      let targetY = clamp(g.ay + g.dirY * u.localFwd + ry * u.localRight, 0.5, H - 0.5);
      if (g.boundary) {
        const clampedT = applyBoundaryClamp(targetX, targetY, g, W, H);
        targetX = clampedT[0];
        targetY = clampedT[1];
      }

      const dx = targetX - u.x;
      const dy = targetY - u.y;
      const dist = Math.hypot(dx, dy);

      if (dist > 0.04) {
        const gravMult = u.lowGrav ? 0.55 : 1.0;
        const baseSpd = curCanBoatProbe && (curCell.terrainId === 0 || curCell.terrainId === 1) ? 0.90 : (curCell.speedMult > 0 ? curCell.speedMult : 0.45);
        const maxSpd = g.speed * 1.18 * baseSpd * gravMult * (u.wavering ? 0.72 : 1.0) * (g.order === 'retreat' ? 1.15 : 1.0);
        const moveDist = Math.min(dist, maxSpd * dt);
        let nx = u.x + (dx / dist) * moveDist;
        let ny = u.y + (dy / dist) * moveDist;
        if (g.boundary) {
          const clampedN = applyBoundaryClamp(nx, ny, g, W, H);
          nx = clampedN[0];
          ny = clampedN[1];
        }
        const nextCell = queryCellFast(Math.floor(nx), Math.floor(ny), world, index, u.owner, modPack, canBoat);

        let canMove = nextCell.passable;
        if (!canMove && g.routeMode === 'force_direct' && g.order !== 'cross_bridge' && !nextCell.blockingStruct) {
          canMove = true;
        }

        if (canMove) {
          u.x = nx;
          u.y = ny;
          u.dirX = dx / dist;
          u.dirY = dy / dist;

          const onWater = nextCell.terrainId === 0 || nextCell.terrainId === 1;
          if (onWater && canBoat) {
            u.inBoat = true;
            u.inWater = false;
            if (mulberry32Next(st) < 0.16) {
              pushSplash(st, u.x, u.y, 'wake', 0.60);
            }
          } else if (nextCell.terrainId === 1) {
            u.inBoat = false;
            u.inWater = true;
            if (mulberry32Next(st) < 0.18) {
              pushSplash(st, u.x, u.y, 'water', 0.55);
            }
          } else {
            if (!nextCell.isDock) u.inBoat = false;
            u.inWater = false;
          }

          // Exposed lava -> sinking
          if (nextCell.lethal && st.settings.lavaSinking) {
            u.sinking = true;
            u.sinkFrac = 0;
            u.hot = true;
            pushSplash(st, u.x, u.y, 'lava', 0.75);
            pushEvent(st, { t: Number(simTime.toFixed(3)), type: 'lava_sink', groupId: u.groupId, unitId: u.id, x: Number(u.x.toFixed(2)), y: Number(u.y.toFixed(2)) });
          }
        } else {
          // Slide individual flank units laterally/axially along obstacles without blocking the whole group
          const slideX = queryCellFast(Math.floor(nx), Math.floor(u.y), world, index, u.owner, modPack, canBoat);
          const slideY = queryCellFast(Math.floor(u.x), Math.floor(ny), world, index, u.owner, modPack, canBoat);
          if (slideX.passable) {
            u.x = nx;
            u.dirX = dx >= 0 ? 1 : -1;
            u.dirY = 0;
          } else if (slideY.passable) {
            u.y = ny;
            u.dirX = 0;
            u.dirY = dy >= 0 ? 1 : -1;
          }
        }
      } else {
        u.dirX = g.dirX;
        u.dirY = g.dirY;
        const standingOnWater = curCell.terrainId === 0 || curCell.terrainId === 1;
        u.inBoat = canBoat && standingOnWater;
        u.inWater = !u.inBoat && curCell.terrainId === 1;
      }

      if (g.boundary) {
        const enforced = applyBoundaryClamp(u.x, u.y, g, W, H);
        u.x = enforced[0];
        u.y = enforced[1];
      }
    }

    // 6. Melee combat on contact (within 1.5 cells using spatial hash)
    rebuildUnitBuckets(st, W, H);
    const pendingDeaths = [];

    for (let i = 0; i < st.units.length; i++) {
      const u = st.units[i];
      if (!u.alive || u.sinking || u.falling) continue;

      const bx = clamp((u.x / BUCKET_SIZE) | 0, 0, bw - 1);
      const by = clamp((u.y / BUCKET_SIZE) | 0, 0, bh - 1);
      let bestTarget = null;
      let bestD2 = 2.25; // 1.5^2

      for (let oy = -1; oy <= 1; oy++) {
        const ny = by + oy;
        if (ny < 0 || ny >= bh) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = bx + ox;
          if (nx < 0 || nx >= bw) continue;
          let ptr = bucketHead[ny * bw + nx];
          while (ptr >= 0) {
            const v = st.units[ptr];
            if (v.owner !== u.owner && v.hp > 0) {
              const dx = v.x - u.x;
              const dy = v.y - u.y;
              const d2 = dx * dx + dy * dy;
              if (d2 <= bestD2) {
                bestD2 = d2;
                bestTarget = v;
              }
            }
            ptr = unitNext[ptr];
          }
        }
      }

      if (bestTarget) {
        const d = Math.sqrt(bestD2);
        if (d > 1e-4) {
          u.dirX = (bestTarget.x - u.x) / d;
          u.dirY = (bestTarget.y - u.y) / d;
        }
        const vCell = queryCellFast(Math.floor(bestTarget.x), Math.floor(bestTarget.y), world, index, bestTarget.owner, modPack);
        const effDef = bestTarget.def * (1 + vCell.cover);
        const dmg = Math.max(2.0, u.effAtk - effDef * 0.45) * dt * 2.2;
        bestTarget.hp -= dmg;

        if (mulberry32Next(st) < 0.035) {
          pushImpact(st, (u.x + bestTarget.x) * 0.5, (u.y + bestTarget.y) * 0.5, 'spark', 0.25);
        }

        if (bestTarget.hp <= 0) {
          bestTarget.hp = 0;
          pendingDeaths.push(bestTarget);
        }
      }
    }

    for (let i = 0; i < pendingDeaths.length; i++) {
      const dead = pendingDeaths[i];
      if (!dead.alive) continue;
      recordDeath(st, dead, 'melee', simTime);
    }

    // 7. Siege damage against intact enemy walls/gates/towers/keeps (within 1.8 cells)
    for (let si = 0; si < st.structs.length; si++) {
      const s = st.structs[si];
      if (s.breached || s.hp <= 0 || !s.def.blocksEnemy) continue;

      const bx0 = clamp(((s.x - 2) / BUCKET_SIZE) | 0, 0, bw - 1);
      const by0 = clamp(((s.y - 2) / BUCKET_SIZE) | 0, 0, bh - 1);
      const bx1 = clamp(((s.x + s.w + 2) / BUCKET_SIZE) | 0, 0, bw - 1);
      const by1 = clamp(((s.y + s.h + 2) / BUCKET_SIZE) | 0, 0, bh - 1);

      let totalSiegeDmg = 0;
      let lastAttackerOwner = 0;

      for (let by = by0; by <= by1; by++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          let ptr = bucketHead[by * bw + bx];
          while (ptr >= 0) {
            const u = st.units[ptr];
            if (u.alive && u.owner !== s.owner) {
              const dx = u.x < s.x ? s.x - u.x : (u.x > s.x + s.w ? u.x - (s.x + s.w) : 0);
              const dy = u.y < s.y ? s.y - u.y : (u.y > s.y + s.h ? u.y - (s.y + s.h) : 0);
              if (dx * dx + dy * dy <= 3.24) {
                totalSiegeDmg += u.effAtk * dt * 1.4;
                lastAttackerOwner = u.owner;
                if (mulberry32Next(st) < 0.04) {
                  pushImpact(st, clamp(u.x, s.x, s.x + s.w), clamp(u.y, s.y, s.y + s.h), 'spark', 0.28);
                }
              }
            }
            ptr = unitNext[ptr];
          }
        }
      }

      if (totalSiegeDmg > 0) {
        s.hp -= totalSiegeDmg;
        if (s.hp <= 0) {
          s.hp = 0;
          s.breached = true;
          st.breachedCount++;
          const cx = s.x + s.w * 0.5;
          const cy = s.y + s.h * 0.5;
          pushEvent(st, { t: Number(simTime.toFixed(3)), type: 'breach', structId: s.id, structType: s.type, x: Number(cx.toFixed(2)), y: Number(cy.toFixed(2)), byOwner: lastAttackerOwner });
          if (st.matState && st.matState.debris) {
            const shardMat = (s.type === 'wall_glass' || s.type === 'view_window') ? 'glass' : ((s.def && s.def.mat) || 'stone');
            const shardCount = shardMat === 'glass' ? 6 : 3;
            for (let k = 0; k < shardCount; k++) {
              const ang = mulberry32Next(st) * Math.PI * 2;
              const spd = 1.8 + mulberry32Next(st) * 2.5;
              st.matState.debris.push({ x: cx, y: cy, mat: shardMat, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, rot: ang, age: 0, maxAge: 4.5 });
            }
          }
          for (let k = 0; k < 4; k++) {
            pushImpact(st, cx + (mulberry32Next(st) - 0.5) * s.w * 0.6, cy + (mulberry32Next(st) - 0.5) * s.h * 0.6, 'breach', 0.45);
          }
        }
      }
    }

    // 8. Tower projectiles (intact ranged structures)
    for (let si = 0; si < st.structs.length; si++) {
      const s = st.structs[si];
      if (s.recoilTimer > 0) {
        s.recoilTimer = Math.max(0, s.recoilTimer - dt);
        s.recoil = s.recoilTimer > 0;
      } else {
        s.recoil = false;
      }
      if (s.cooldown > 0) s.cooldown = Math.max(0, s.cooldown - dt);

      const range = s.def.range || 0;
      if (s.breached || s.hp <= 0 || range <= 0 || s.owner <= 0) {
        s.tracking = false;
        continue;
      }

      const tx = s.x + s.w * 0.5;
      const ty = s.y + s.h * 0.5;
      const bx0 = clamp(((tx - range) / BUCKET_SIZE) | 0, 0, bw - 1);
      const by0 = clamp(((ty - range) / BUCKET_SIZE) | 0, 0, bh - 1);
      const bx1 = clamp(((tx + range) / BUCKET_SIZE) | 0, 0, bw - 1);
      const by1 = clamp(((ty + range) / BUCKET_SIZE) | 0, 0, bh - 1);

      let nearest = null;
      let bestD2 = range * range;
      for (let by = by0; by <= by1; by++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          let ptr = bucketHead[by * bw + bx];
          while (ptr >= 0) {
            const u = st.units[ptr];
            if (u.alive && u.owner !== s.owner) {
              const dx = u.x - tx;
              const dy = u.y - ty;
              const d2 = dx * dx + dy * dy;
              if (d2 <= bestD2) {
                bestD2 = d2;
                nearest = u;
              }
            }
            ptr = unitNext[ptr];
          }
        }
      }

      if (nearest) {
        s.tracking = true;
        const targetRad = Math.atan2(nearest.y - ty, nearest.x - tx);
        let diff = targetRad - s.aimRad;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const maxTurn = 4.8 * dt;
        s.aimRad += clamp(diff, -maxTurn, maxTurn);

        if (s.cooldown <= 0) {
          const rate = s.def.fireRate || 1.0;
          s.cooldown = 1.0 / rate;
          s.recoilTimer = RECOIL_DURATION;
          s.recoil = true;
          const fireCos = Math.cos(s.aimRad);
          const fireSin = Math.sin(s.aimRad);
          st.bolts.push({
            id: st.nextBoltId++,
            x: tx + fireCos * (s.w * 0.5),
            y: ty + fireSin * (s.h * 0.5),
            vx: fireCos * BOLT_SPEED,
            vy: fireSin * BOLT_SPEED,
            tx: nearest.x,
            ty: nearest.y,
            owner: s.owner,
            damage: s.def.damage || 24,
            age: 0,
            maxAge: range / BOLT_SPEED + 0.25
          });
        }
      } else {
        s.tracking = false;
      }
    }

    // Advance bolts & resolve hits + knockback / bridge knock-offs
    const activeBolts = [];
    for (let bi = 0; bi < st.bolts.length; bi++) {
      const b = st.bolts[bi];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.age += dt;

      let hit = false;
      let hitUnit = null;
      const bx = clamp((b.x / BUCKET_SIZE) | 0, 0, bw - 1);
      const by = clamp((b.y / BUCKET_SIZE) | 0, 0, bh - 1);
      let bestD2 = 1.69; // 1.3^2

      for (let oy = -1; oy <= 1; oy++) {
        const ny = by + oy;
        if (ny < 0 || ny >= bh) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = bx + ox;
          if (nx < 0 || nx >= bw) continue;
          let ptr = bucketHead[ny * bw + nx];
          while (ptr >= 0) {
            const u = st.units[ptr];
            if (u.alive && !u.sinking && !u.falling && u.owner !== b.owner) {
              const dx = u.x - b.x;
              const dy = u.y - b.y;
              const d2 = dx * dx + dy * dy;
              if (d2 <= bestD2) {
                bestD2 = d2;
                hitUnit = u;
              }
            }
            ptr = unitNext[ptr];
          }
        }
      }

      if (hitUnit || Math.hypot(b.tx - b.x, b.ty - b.y) < BOLT_SPEED * dt * 0.9 || b.age >= b.maxAge) {
        hit = true;
        const hx = hitUnit ? hitUnit.x : b.x;
        const hy = hitUnit ? hitUnit.y : b.y;
        pushImpact(st, hx, hy, 'bolt', 0.35);

        const bSpd = Math.hypot(b.vx, b.vy) || 1;
        const dirX = b.vx / bSpd;
        const dirY = b.vy / bSpd;

        // Splash damage & knockback around impact point
        const hbx = clamp((hx / BUCKET_SIZE) | 0, 0, bw - 1);
        const hby = clamp((hy / BUCKET_SIZE) | 0, 0, bh - 1);
        for (let oy = -1; oy <= 1; oy++) {
          const ny = hby + oy;
          if (ny < 0 || ny >= bh) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = hbx + ox;
            if (nx < 0 || nx >= bw) continue;
            let ptr = bucketHead[ny * bw + nx];
            while (ptr >= 0) {
              const u = st.units[ptr];
              if (u.alive && !u.sinking && !u.falling && u.owner !== b.owner) {
                const d = Math.hypot(u.x - hx, u.y - hy);
                if (d <= 1.8) {
                  const dmg = u === hitUnit ? b.damage : b.damage * 0.5;
                  u.hp -= dmg;
                  if (u.hp <= 0) {
                    recordDeath(st, u, 'bolt', simTime);
                  } else if (u === hitUnit) {
                    const kb = 2.2 + mulberry32Next(st) * 1.3;
                    const kx = clamp(u.x + dirX * kb, 0.5, W - 0.5);
                    const ky = clamp(u.y + dirY * kb, 0.5, H - 0.5);
                    const curCellInfo = structAtAdapter(u.x, u.y);
                    const lavaDest = findNearbyLavaCell(kx, ky, dirX, dirY, world, index, modPack);
                    if (lavaDest && (curCellInfo && curCellInfo.bridgeSafe || queryCellFast(Math.floor(kx), Math.floor(ky), world, index, u.owner, modPack).lethal)) {
                      triggerKnockoff(st, u, lavaDest.x, lavaDest.y, 'bolt', simTime);
                    } else {
                      const dstCell = queryCellFast(Math.floor(kx), Math.floor(ky), world, index, u.owner, modPack);
                      if (dstCell.passable) {
                        u.x = kx;
                        u.y = ky;
                      }
                    }
                  }
                }
              }
              ptr = unitNext[ptr];
            }
          }
        }
      }

      if (!hit && b.x >= 0 && b.y >= 0 && b.x < W && b.y < H) {
        activeBolts.push(b);
      }
    }
    st.bolts = activeBolts;

    // 9. Territory capture evaluation (intact + breached capturable structures with captureRadius > 0)
    const captureTime = Math.max(0.2, st.settings.captureTime || 2.0);
    for (let si = 0; si < st.structs.length; si++) {
      const s = st.structs[si];
      const rad = s.def.captureRadius || 0;
      if (rad <= 0) continue;

      const cx = s.x + s.w * 0.5;
      const cy = s.y + s.h * 0.5;
      const bx0 = clamp(((cx - rad) / BUCKET_SIZE) | 0, 0, bw - 1);
      const by0 = clamp(((cy - rad) / BUCKET_SIZE) | 0, 0, bh - 1);
      const bx1 = clamp(((cx + rad) / BUCKET_SIZE) | 0, 0, bw - 1);
      const by1 = clamp(((cy + rad) / BUCKET_SIZE) | 0, 0, bh - 1);
      const r2 = rad * rad;

      const fCounts = {};
      for (let by = by0; by <= by1; by++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          let ptr = bucketHead[by * bw + bx];
          while (ptr >= 0) {
            const u = st.units[ptr];
            if (u.alive && !u.sinking && !u.falling && u.owner > 0) {
              const dx = u.x - cx;
              const dy = u.y - cy;
              if (dx * dx + dy * dy <= r2) {
                fCounts[u.owner] = (fCounts[u.owner] || 0) + 1;
              }
            }
            ptr = unitNext[ptr];
          }
        }
      }

      const defCount = s.owner > 0 ? (fCounts[s.owner] || 0) : 0;
      let topInv = 0;
      let topCount = 0;
      for (const fKey in fCounts) {
        const fid = Number(fKey);
        if (fid !== s.owner && fCounts[fKey] > topCount) {
          topCount = fCounts[fKey];
          topInv = fid;
        }
      }

      if (topInv > 0 && topCount > defCount) {
        if (s.capturingOwner === topInv) {
          s.captureProgress = Math.min(1, s.captureProgress + dt / captureTime);
        } else {
          s.capturingOwner = topInv;
          s.captureProgress = Math.min(1, dt / captureTime);
        }
        if (s.captureProgress >= 1) {
          const prevOwner = s.owner;
          s.owner = topInv;
          s.captureProgress = 0;
          s.capturingOwner = 0;
          st.captureCount++;
          const oc = { x: cx, y: cy, radius: rad, owner: topInv };
          // Update existing ownerChange at same center or append
          let foundOc = false;
          for (let k = 0; k < st.ownerChanges.length; k++) {
            if (st.ownerChanges[k].x === cx && st.ownerChanges[k].y === cy) {
              st.ownerChanges[k].owner = topInv;
              foundOc = true;
              break;
            }
          }
          if (!foundOc) st.ownerChanges.push(oc);
          st.captures.push({ x: cx, y: cy, radius: rad, owner: topInv, age: 0, maxAge: CAPTURE_PULSE_AGE });
          pushEvent(st, { t: Number(simTime.toFixed(3)), type: 'capture', structId: s.id, structType: s.type, x: Number(cx.toFixed(2)), y: Number(cy.toFixed(2)), prevOwner, owner: topInv });
        }
      } else {
        s.captureProgress = Math.max(0, s.captureProgress - dt * 0.5);
        if (s.captureProgress === 0) s.capturingOwner = 0;
      }
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Output Frame Assembly                                                      */
  /* -------------------------------------------------------------------------- */

  function buildOutputFrame(st, scene, world, requestedT) {
    const byFaction = {};
    let totalAlive = 0;
    let totalDead = 0;

    function ensureFaction(fid) {
      if (!byFaction[fid]) {
        byFaction[fid] = { alive: 0, dead: 0, lavaSunk: 0, structures: 0 };
      }
      return byFaction[fid];
    }

    const outGroups = new Array(st.groups.length);
    const groupCentroids = {};

    for (let gi = 0; gi < st.groups.length; gi++) {
      const g = st.groups[gi];
      let aliveCount = 0;
      let deadCount = 0;
      let sumX = 0;
      let sumY = 0;
      let sumHp = 0;
      let sumMorale = 0;
      let cmdAlive = false;

      for (let ui = g.unitStartIdx; ui < g.unitEndIdx; ui++) {
        const u = st.units[ui];
        if (u.alive) {
          aliveCount++;
          sumX += u.x;
          sumY += u.y;
          sumHp += u.hp;
          sumMorale += u.morale;
          if (u.commander) cmdAlive = true;
        } else {
          deadCount++;
        }
      }

      const cx = aliveCount > 0 ? sumX / aliveCount : g.ax;
      const cy = aliveCount > 0 ? sumY / aliveCount : g.ay;
      groupCentroids[g.id] = { x: cx, y: cy };

      const fb = ensureFaction(g.owner);
      fb.alive += aliveCount;
      fb.dead += deadCount;
      fb.lavaSunk += g.lavaSunkCount;
      totalAlive += aliveCount;
      totalDead += deadCount;

      outGroups[gi] = {
        id: g.id,
        name: g.name,
        owner: g.owner,
        count: g.count,
        aliveCount,
        deadCount,
        lavaSunkCount: g.lavaSunkCount,
        x: cx,
        y: cy,
        dirX: g.dirX,
        dirY: g.dirY,
        formation: g.formation,
        order: g.order,
        routeMode: g.routeMode,
        boundary: g.boundary ? Object.assign({}, g.boundary) : null,
        transitMode: g.transitMode,
        blocked: g.blocked,
        blockReason: g.blockReason,
        detourActive: g.detourActive,
        commanderAlive: cmdAlive,
        avgHp: aliveCount > 0 ? sumHp / aliveCount : 0,
        avgMorale: aliveCount > 0 ? sumMorale / aliveCount : 0
      };
    }

    const outStructs = new Array(st.structs.length);
    for (let i = 0; i < st.structs.length; i++) {
      const s = st.structs[i];
      ensureFaction(s.owner).structures++;
      outStructs[i] = {
        id: s.id,
        type: s.type,
        x: s.x,
        y: s.y,
        w: s.w,
        h: s.h,
        owner: s.owner,
        origOwner: s.origOwner,
        hp: s.hp,
        maxHp: s.maxHp,
        breached: s.breached,
        facing: s.facing,
        aimRad: s.aimRad,
        recoil: s.recoil,
        tracking: s.tracking,
        captureProgress: s.captureProgress,
        capturingOwner: s.capturingOwner,
        roomId: s.roomId,
        powered: s.powered,
        open: s.open,
        sealed: s.sealed,
        lit: s.lit,
        active: s.active
      };
    }

    const outUnits = new Array(st.units.length);
    for (let i = 0; i < st.units.length; i++) {
      const u = st.units[i];
      outUnits[i] = {
        id: u.id,
        groupId: u.groupId,
        owner: u.owner,
        x: u.x,
        y: u.y,
        prevX: u.prevX,
        prevY: u.prevY,
        z: u.z,
        alive: u.alive,
        hp: u.hp,
        maxHp: u.maxHp,
        morale: u.morale,
        falling: u.falling,
        fallT: u.fallT,
        sinking: u.sinking,
        sinkFrac: u.sinkFrac,
        rot: u.rot,
        hot: u.hot,
        commander: u.commander,
        insignia: u.insignia,
        auraRadius: u.auraRadius,
        dirX: u.dirX,
        dirY: u.dirY,
        scale: u.scale,
        wavering: u.wavering,
        inWater: u.inWater,
        inBoat: u.inBoat,
        inVacuum: u.inVacuum,
        lowGrav: u.lowGrav,
        bobZ: u.bobZ,
        causeOfDeath: u.causeOfDeath
      };
    }

    const camera = computeCamera(scene.cameraKeys, requestedT, groupCentroids, {
      x: world.w * 0.5,
      y: world.h * 0.5,
      zoom: 0.16,
      cmd: 'wide',
      label: ''
    });

    const materialsSnap = Mat ? Mat.serializeMaterialSnapshot(st.matState) : {
      overlayCells: [], steam: [], debris: [], activePulses: [], stats: {}
    };
    const networkSnap = {
      nodes: st.netState.nodes.map(n => Object.assign({}, n)),
      links: st.netState.links.map(l => Object.assign({}, l)),
      powerSources: st.netState.powerSources.slice(),
      poweredCount: st.netState.poweredCount,
      totalNodes: st.netState.totalNodes,
      activeLinks: st.netState.activeLinks
    };

    return {
      t: requestedT,
      duration: st.duration,
      sceneHash: st.sceneHash,
      units: outUnits,
      groups: outGroups,
      structures: outStructs,
      bolts: st.bolts.map(b => ({ id: b.id, x: b.x, y: b.y, vx: b.vx, vy: b.vy, owner: b.owner, age: b.age })),
      impacts: st.impacts.map(x => ({ x: x.x, y: x.y, kind: x.kind, age: x.age, maxAge: x.maxAge })),
      splashes: st.splashes.map(x => ({ x: x.x, y: x.y, kind: x.kind, age: x.age, maxAge: x.maxAge })),
      captures: st.captures.map(x => ({ x: x.x, y: x.y, radius: x.radius, owner: x.owner, age: x.age, maxAge: x.maxAge })),
      ownerChanges: st.ownerChanges.map(x => ({ x: x.x, y: x.y, radius: x.radius, owner: x.owner })),
      events: st.events.map(e => Object.assign({}, e)),
      materials: materialsSnap,
      network: networkSnap,
      deathTraces: st.deathTraces.map(x => ({ x: round2(x.x), y: round2(x.y), cause: x.cause, owner: x.owner, count: x.count, age: round3(x.age), maxAge: x.maxAge })),
      deathParticles: st.deathParticles.map(x => ({ x: round2(x.x), y: round2(x.y), owner: x.owner, cause: x.cause, age: round3(x.age), maxAge: x.maxAge })),
      rooms: st.rooms.map(r => ({ id: r.id, shipId: r.shipId, name: r.name, kind: r.kind, x: r.x, y: r.y, w: r.w, h: r.h, pressurized: r.pressurized, hasGravity: r.hasGravity, lit: r.lit, breached: r.breached })),
      camera,
      counts: {
        byFaction,
        totalAlive,
        totalDead,
        totalLavaSunk: st.totalLavaSunk,
        breachedCount: st.breachedCount,
        captureCount: st.captureCount,
        aggregateDeaths: st.aggregateDeaths,
        casualtiesByCause: Object.assign({}, st.casualtiesByCause)
      }
    };
  }

  /* -------------------------------------------------------------------------- */
  /* Deterministic Checkpoint Cache & Public API                                */
  /* -------------------------------------------------------------------------- */

  let cacheEntry = null;

  /**
   * Clear the deterministic simulation checkpoint cache.
   */
  function resetCache() {
    cacheEntry = null;
  }

  function saveCheckpoint(entry, step, state) {
    if (entry.checkpoints.has(step)) return;
    if (entry.checkpoints.size >= MAX_CACHE_FRAMES) {
      // Evict oldest checkpoint > 0 (keep step 0 anchored)
      for (const k of entry.checkpoints.keys()) {
        if (k !== 0) {
          entry.checkpoints.delete(k);
          break;
        }
      }
    }
    entry.checkpoints.set(step, cloneState(state));
  }

  /**
   * Evaluate deterministic simulation state at timestamp `targetTime` in [0, duration].
   * Uses 1.0s checkpoint snapshots + sequential cursor so scrubbing forward/backward
   * is bit-exact identical to stepping from t = 0.
   *
   * @param {object} scene
   * @param {object} world
   * @param {number} targetTime
   * @param {object} [opts]
   * @returns {object} frame
   */
  function evaluateAt(scene, world, targetTime, opts) {
    opts = opts || {};
    const modPack = opts.modPack || opts.modState || null;
    const duration = scene.duration || 20.0;
    const clampedT = clamp(Number.isFinite(targetTime) ? targetTime : 0, 0, duration);
    const targetStep = Math.max(0, Math.round(clampedT * STEPS_PER_SEC));
    const sceneHash = computeSceneHash(scene, world);

    let state;
    if (opts.noCache) {
      state = initSimState(scene, world, sceneHash, modPack);
      while (state.step < targetStep) {
        stepSimulation(state, world, modPack);
      }
      return buildOutputFrame(state, scene, world, clampedT);
    }

    if (!cacheEntry || cacheEntry.sceneHash !== sceneHash) {
      const base = initSimState(scene, world, sceneHash, modPack);
      cacheEntry = {
        sceneHash,
        checkpoints: new Map([[0, cloneState(base)]]),
        lastState: base
      };
    }

    const entry = cacheEntry;

    if (entry.lastState && entry.lastState.step === targetStep) {
      state = entry.lastState;
    } else if (entry.lastState && entry.lastState.step < targetStep) {
      // Check if a closer 1.0s checkpoint exists between lastState and targetStep
      let bestCkStep = -1;
      for (const k of entry.checkpoints.keys()) {
        if (k <= targetStep && k > entry.lastState.step && k > bestCkStep) {
          bestCkStep = k;
        }
      }
      state = bestCkStep >= 0 ? cloneState(entry.checkpoints.get(bestCkStep)) : entry.lastState;
      while (state.step < targetStep) {
        stepSimulation(state, world, modPack);
        if (state.step % STEPS_PER_SEC === 0) {
          saveCheckpoint(entry, state.step, state);
        }
      }
      entry.lastState = state;
    } else {
      // Backward seek: restore nearest 1.0s checkpoint <= targetStep
      let bestCkStep = 0;
      for (const k of entry.checkpoints.keys()) {
        if (k <= targetStep && k > bestCkStep) {
          bestCkStep = k;
        }
      }
      state = cloneState(entry.checkpoints.get(bestCkStep));
      while (state.step < targetStep) {
        stepSimulation(state, world, modPack);
        if (state.step % STEPS_PER_SEC === 0) {
          saveCheckpoint(entry, state.step, state);
        }
      }
      entry.lastState = state;
    }

    return buildOutputFrame(state, scene, world, clampedT);
  }

  function round2(n) {
    return Math.round((n || 0) * 100) / 100;
  }

  function round3(n) {
    return Math.round((n || 0) * 1000) / 1000;
  }

  /**
   * Build compact low-token summary of a frame for CLI `sample` and automated QA.
   * Omits full unit arrays while preserving faction totals, group summaries,
   * breached/captured structure IDs, blockage alerts, FX counts, camera pose, and last 10 events.
   *
   * @param {object} frame
   * @returns {object}
   */
  function sampleSummary(frame) {
    const breachedIds = [];
    const capturedIds = [];
    for (let i = 0; i < frame.structures.length; i++) {
      const s = frame.structures[i];
      if (s.breached) breachedIds.push(s.id);
      if (s.owner !== s.origOwner) {
        capturedIds.push({ id: s.id, owner: s.owner, origOwner: s.origOwner });
      }
    }

    const blockages = [];
    for (let i = 0; i < frame.events.length; i++) {
      const e = frame.events[i];
      if (e.type === 'blockage') {
        blockages.push({ t: e.t, groupId: e.groupId, x: e.x, y: e.y, reason: e.reason });
      }
    }

    const rms = frame.rooms || [];
    let rmPressurized = 0;
    let rmUnpressurized = 0;
    let rmGrav = 0;
    let rmZeroG = 0;
    let rmBreached = 0;
    for (let i = 0; i < rms.length; i++) {
      if (rms[i].pressurized) rmPressurized++; else rmUnpressurized++;
      if (rms[i].hasGravity) rmGrav++; else rmZeroG++;
      if (rms[i].breached) rmBreached++;
    }

    return {
      t: frame.t,
      duration: frame.duration,
      sceneHash: frame.sceneHash,
      counts: frame.counts,
      groups: frame.groups.map(g => ({
        id: g.id,
        owner: g.owner,
        alive: g.aliveCount,
        dead: g.deadCount,
        lavaSunk: g.lavaSunkCount,
        x: round2(g.x),
        y: round2(g.y),
        order: g.order,
        blocked: g.blocked,
        detourActive: g.detourActive,
        commanderAlive: g.commanderAlive,
        avgMorale: round2(g.avgMorale)
      })),
      breachedIds,
      capturedIds,
      blockages,
      fxCounts: {
        bolts: frame.bolts.length,
        impacts: frame.impacts.length,
        splashes: frame.splashes.length,
        captures: frame.captures.length,
        ownerChanges: frame.ownerChanges.length
      },
      materials: frame.materials ? Object.assign({}, frame.materials.stats) : {},
      network: frame.network ? {
        poweredCount: frame.network.poweredCount,
        totalNodes: frame.network.totalNodes,
        activeLinks: frame.network.activeLinks
      } : { poweredCount: 0, totalNodes: 0, activeLinks: 0 },
      casualtiesByCause: frame.counts && frame.counts.casualtiesByCause ? Object.assign({}, frame.counts.casualtiesByCause) : {},
      roomStats: {
        total: rms.length,
        pressurized: rmPressurized,
        unpressurized: rmUnpressurized,
        hasGravity: rmGrav,
        zeroGrav: rmZeroG,
        breached: rmBreached
      },
      camera: {
        x: round2(frame.camera.x),
        y: round2(frame.camera.y),
        zoom: round3(frame.camera.zoom),
        cmd: frame.camera.cmd,
        label: frame.camera.label || ''
      },
      events: frame.events.slice(-10)
    };
  }

  return {
    SIM_DT,
    MAX_CACHE_FRAMES,
    createRng,
    computeSceneHash,
    createStructLookup,
    buildStructIndex,
    findPath,
    computeCamera,
    evaluateAt,
    resetCache,
    sampleSummary
  };
});
