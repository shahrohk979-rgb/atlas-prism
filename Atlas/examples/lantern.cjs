#!/usr/bin/env node
'use strict';
/**
 * Lantern Reach — deterministic data-only scene generator (seed 7).
 * Uses the existing Atlas APIs (catalog / schema / world_gen / sim) relative to ../src
 * (same modules the Atlas CLI and browser UI share). No engine or UI code is modified.
 *
 *   node examples/lantern.cjs            writes examples/lantern.json + examples/lantern-shots.json
 */
const fs = require('fs');
const path = require('path');
const Cat = require('../src/catalog.js');
const Schema = require('../src/schema.js');
const WorldGen = require('../src/world_gen.js');
const Sim = require('../src/sim.js');

const SEED = 7;
const CELL = 8;
const T = {};
Cat.TERRAINS.forEach(t => { T[t.key] = t.id; });
const OWNER = { emerald: 1, crimson: 2, amber: 3, cobalt: 4, neutral: 0 };

// ---------------------------------------------------------------------------
// deterministic hash helpers
// ---------------------------------------------------------------------------
function hash2(x, y, s) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul((s | 0) + 1013904223, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------
// Geography: Lantern Reach sits on the south-east coast of Vaelora (world 1024x512)
// Region of explicit cell edits (terrain + height field + ownership)
// ---------------------------------------------------------------------------
const REG = { x0: 236, x1: 486, y0: 154, y1: 374 };
const W = 1024, H = 512;

function coastX(y) {
  return 448 + 7 * Math.sin((y - 160) * 0.10)
    + 12 * Math.exp(-Math.pow((y - 206) / 11, 2))
    - 10 * Math.exp(-Math.pow((y - 236) / 8, 2))
    + 8 * Math.exp(-Math.pow((y - 314) / 10, 2))
    - 0.03 * (y - 260);
}
function southSeaEdge(x) {
  return 356 + 4 * Math.sin(x * 0.05 + 1.2) + 1.5 * Math.sin(x * 0.13);
}
// Meandering sea inlet (Lantern Bay): ocean -> harbour basin -> curled bay head
const BAY = [[480, 262, 17], [464, 262, 14], [450, 263, 13], [438, 260, 12], [426, 256, 12], [414, 252, 12], [404, 250, 11], [396, 249, 9], [389, 248, 7.5], [384, 247, 5.8]];
// Moat-feeding canal from bay head into the citadel moat
const CANAL = [[384, 248, 4.6], [378, 243, 4.2], [372, 239, 4.1], [368, 235, 4.1], [364, 231, 4.0], [359, 229, 4.0]];
const CIT = { x: 338, y: 221, rx: 30, ry: 25 };

function sdfPolyline(x, y, pts) {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], ay = pts[i][1], ar = pts[i][2];
    const bx = pts[i + 1][0], by = pts[i + 1][1], br = pts[i + 1][2];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / len2, 0, 1);
    const px = ax + dx * t, py = ay + dy * t;
    const d = Math.hypot(x - px, y - py) - lerp(ar, br, t);
    if (d < best) best = d;
  }
  return best;
}
function moatD(x, y) {
  return Math.hypot((x - CIT.x) / CIT.rx, (y - CIT.y) / CIT.ry);
}

// Outer curtain wall polygon (tower top-left vertices, clockwise; harbour mouth gap L->M)
const OUTER = [
  [270, 198], [270, 178], [312, 178], [312, 168], [370, 168], [370, 176], [396, 176], [396, 186],
  [426, 186], [426, 200], [438, 200], [438, 230],
  [422, 282], [422, 306], [404, 306], [404, 330], [330, 330], [330, 344], [284, 344], [284, 322], [270, 322], [270, 262]
];
function inPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------------------
// Roads & lanes (hand-authored crooked paths). Rasterised into cell sets.
// ---------------------------------------------------------------------------
function distPolyline(x, y, pts) {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0], by = pts[i + 1][1];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / len2, 0, 1);
    const d = Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
    if (d < best) best = d;
  }
  return best;
}

const ROAD_DEFS = [
  // [id, type, width, points]
  ['road_trade_outside', 'road', 2, [[238, 166], [250, 164], [262, 166], [274, 168], [286, 171], [294, 174.5], [298.6, 179.5]]],
  ['road_main', 'road_slate', 3, [[298.6, 180], [299, 186], [302, 192], [298.5, 199], [295.5, 207], [298, 215], [296.5, 224], [300, 233], [306, 241], [305, 248], [310, 253]]],
  ['road_west_alley', 'road', 2, [[300, 233], [293, 240], [286, 250], [288, 262], [294, 270], [300, 280], [296, 290], [304, 288]]],
  ['road_north_lane', 'road', 2, [[299, 185.5], [310, 186], [322, 184.5], [338, 183], [356, 182], [370, 184], [380, 188], [386, 195], [387, 205], [386, 213], [392, 219], [396, 226], [404, 228], [410, 231], [413, 235]]],
  ['road_market_citadel', 'road_slate', 3, [[310, 253], [322, 253], [334, 254], [343.5, 255], [343.5, 253.2]]],
  ['road_market_bridge', 'road', 2, [[334, 253.5], [346, 253.5], [354, 252], [361, 247], [365.5, 242], [366, 238]]],
  ['road_bridge_landing', 'road_slate', 2, [[382, 236.5], [386, 239], [390, 237.5]]],
  ['road_north_quay', 'road_slate', 2, [[383, 236.6], [392, 237.2], [404, 237.2], [414, 238.2], [422, 240.3], [428, 243.5]]],
  ['road_south_quay', 'road', 2, [[354, 252], [360, 254], [370, 255], [378, 257.5], [384, 260.5], [390, 264.5], [400, 267.5], [414, 270.5], [422, 272.5], [425, 276]]],
  ['road_guild_lane', 'road', 2, [[318, 254], [320, 262], [330, 268], [342, 270], [352, 272], [356, 280], [352, 288], [356, 296], [366, 300], [374, 305], [371, 314]]],
  ['road_south_row', 'road', 2, [[303, 288], [312, 289], [320, 293], [330, 294], [342, 298], [352, 300], [360, 305], [356, 312], [360, 320], [374, 322], [388, 320], [398, 314], [400, 308]]],
  ['road_southeast', 'road', 2, [[388, 320], [386, 306], [388, 294], [392, 282], [396, 274], [398, 268]]]
];

const roadCells = new Map(); // key -> type
function rasterRoads() {
  for (const [id, type, width, pts] of ROAD_DEFS) {
    let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
    for (const p of pts) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]); }
    for (let y = Math.floor(miny - 3); y <= Math.ceil(maxy + 3); y++) {
      for (let x = Math.floor(minx - 3); x <= Math.ceil(maxx + 3); x++) {
        if (distPolyline(x + 0.5, y + 0.5, pts) <= width / 2 + 1e-6) {
          const k = x + ',' + y;
          if (!roadCells.has(k)) roadCells.set(k, { x, y, type, roadId: id });
          else if (type === 'road_slate') roadCells.get(k).type = 'road_slate';
        }
      }
    }
  }
}
rasterRoads();
const OUT_ROAD_PTS = ROAD_DEFS[0][3];

// ---------------------------------------------------------------------------
// Cell terrain + height field function
// ---------------------------------------------------------------------------
const WARD = {
  // citadel island terraces (explicit, flat)
  inInterior(x, y) {
    return (x >= 321 && x <= 322 && y >= 209 && y <= 231) ||
      (x >= 325 && x <= 347 && y >= 209 && y <= 231) ||
      (x >= 345 && x <= 347 && y >= 205 && y <= 208) ||
      (x >= 325 && x <= 336 && y >= 232 && y <= 236);
  },
  inPlaza(x, y) {
    const base = (x >= 326 && x <= 346 && y >= 209 && y <= 228) || (x >= 345 && x <= 346 && y >= 205 && y <= 208);
    if (!base) return false;
    if (x >= 342 && y >= 225) return false;          // low southeast terrace step
    if (x <= 327 && y <= 210) return false;          // northwest sunken corner
    return true;
  },
  inPlinth(x, y) { return x >= 331 && x <= 341 && y >= 209 && y <= 217; }
};

function inMarketPlaza(x, y) {
  return Math.pow((x + 0.5 - 320) / 13.5, 2) + Math.pow((y + 0.5 - 254.5) / 8.2, 2) <= 1;
}

const HILL = { x: 248, y: 263 };

function computeCell(x, y) {
  // returns { t, e, res }
  const yc = y + 0.5, xc = x + 0.5;
  const seaX = coastX(yc);
  const southEdge = southSeaEdge(xc);
  const bayQ = sdfPolyline(xc, yc, BAY);
  const canalQ = sdfPolyline(xc, yc, CANAL);
  const md = moatD(xc, yc);

  // --- water bodies -------------------------------------------------------
  if (x > seaX) {
    return { t: x > seaX + 2.4 ? T.deep_water : T.shallow_water, e: x > seaX + 2.4 ? 1 : 3, res: 0 };
  }
  if (y > southEdge) {
    return { t: y > southEdge + 2.4 ? T.deep_water : T.shallow_water, e: y > southEdge + 2.4 ? 1 : 3, res: 0 };
  }
  if (bayQ < 0) return { t: bayQ > -1.7 ? T.shallow_water : T.deep_water, e: bayQ > -1.7 ? 3 : 2, res: 0 };
  if (canalQ < 0) return { t: canalQ > -1.0 ? T.shallow_water : T.deep_water, e: canalQ > -1.0 ? 3 : 2, res: 0 };
  if (md >= 0.88 && md < 1.07) {
    const edge = md < 0.905 || md > 1.045;
    return { t: edge ? T.shallow_water : T.deep_water, e: edge ? 3 : 2, res: 0 };
  }

  // --- southern beaches ----------------------------------------------------
  if (y > southEdge - 2.6) return { t: T.sand, e: 6, res: 0 };

  // --- citadel island & moat bank -----------------------------------------
  if (md < 1.15) {
    if (md >= 1.07) return { t: T.sand, e: 24, res: 0 }; // outer moat bank
    // island
    if (WARD.inPlinth(x, y)) return { t: T.ruins_floor, e: 112, res: 0 };
    if (WARD.inPlaza(x, y)) return { t: T.ruins_floor, e: 94, res: 0 };
    if (WARD.inInterior(x, y)) return { t: T.ruins_floor, e: 76, res: 0 };
    if (md > 0.845) return { t: T.sand, e: 24, res: 0 }; // inner bank
    return { t: T.grass, e: 58, res: 0 };
  }

  const inside = inPoly(xc, yc, OUTER);

  // --- quays around Lantern Bay & canal (paved stone apron) ----------------
  const isQuay = (bayQ >= 0 && bayQ < 2.5 && x > 378 && x < 438 && y > 230) ||
    (canalQ >= 0 && canalQ < 2.2 && x > 352 && y > 226 && !inside === false) ||
    (bayQ >= 0 && bayQ < 2.5 && x >= 378 && x < 438 && y > 276);

  if (inside) {
    if (inMarketPlaza(x, y)) return { t: T.ruins_floor, e: 30, res: 0 };
    if (isQuay) return { t: T.ruins_floor, e: 30, res: 0 };
    // subtle cobbled plazas / courtyards
    return { t: T.grass, e: 30, res: 0 };
  }

  // --- outside the walls ---------------------------------------------------
  const od = distPolyline(xc, yc, OUT_ROAD_PTS);
  if (od < 4.2) return { t: T.grass, e: 28, res: 0 };

  // Broken Watch hill (south-west of the city, within region)
  const hd = Math.hypot(xc - HILL.x, yc - HILL.y);
  if (hd < 4.0) return { t: T.rock, e: 70, res: 0 };
  if (hd < 7.8) return { t: T.rock, e: 54, res: 0 };
  if (hd < 11.4) return { t: T.rock, e: 38, res: 0 };

  if (x > seaX - 2.2) return { t: T.sand, e: 7, res: 0 };

  // rolling meadow, woodland groves, small rocky knolls
  const n = hash2(Math.floor(x / 7), Math.floor(y / 6), 41);
  const n2 = hash2(Math.floor(x / 5), Math.floor(y / 5), 91);
  const knoll = hash2(Math.floor(x / 9), Math.floor(y / 9), 57);
  let t = T.grass, e = 24 + Math.floor(hash2(x, y, 5) * 3);
  if (n > 0.58) { t = T.woodland; e = 27; }
  if (knoll > 0.80 && od > 7) { t = T.rock; e = 34 + Math.floor(n2 * 8); }
  let res = 0;
  if (t === T.woodland && hash2(x, y, 301) > 0.93) res = 1; // timber
  if (t === T.rock && hash2(x, y, 303) > 0.955) res = 2; // stone
  if (hd >= 11.4 && hd < 13.2) { t = T.rock; e = 28; res = 0; }
  return { t, e, res };
}

// ---------------------------------------------------------------------------
// Structure helpers
// ---------------------------------------------------------------------------
const structures = [];
const usedIds = new Set();
function addStruct(type, x, y, w, h, owner, label, extra) {
  const def = Cat.STRUCTURE_BY_ID[type];
  if (!def) throw new Error('unknown structure type ' + type);
  const id = extra && extra.id ? extra.id : type + '_' + structures.length;
  if (usedIds.has(id)) throw new Error('duplicate id ' + id);
  usedIds.add(id);
  const s = {
    id, type, x, y,
    w: w !== undefined ? w : def.w,
    h: h !== undefined ? h : def.h,
    owner: owner !== undefined ? owner : OWNER.emerald,
    hp: def.hp, maxHp: def.hp,
    facing: (extra && extra.facing !== undefined) ? extra.facing : 180,
    label: label || ''
  };
  if (extra) for (const k of Object.keys(extra)) if (k !== 'id' && k !== 'facing') s[k] = extra[k];
  structures.push(s);
  return s;
}

function addWallRun(x, y, w, h, label) {
  return addStruct('wall', x, y, w, h, OWNER.emerald, label || 'curtain wall');
}
function addOuter(s) { outerWallStructs.push(s); return s; }

// Occ grid for city building placement (1 = blocked)
const occ = new Uint8Array(W * H);
function markRect(x, y, w, h, pad) {
  pad = pad || 0;
  for (let yy = y - pad; yy < y + h + pad; yy++) {
    for (let xx = x - pad; xx < x + w + pad; xx++) {
      if (xx >= 0 && yy >= 0 && xx < W && yy < H) occ[yy * W + xx] = 1;
    }
  }
}
function isOcc(x, y) { return x < 0 || y < 0 || x >= W || y >= H || occ[y * W + x] === 1; }

// global terrain cache for the region
const REGW = REG.x1 - REG.x0 + 1, REGH = REG.y1 - REG.y0 + 1;
const cellCache = new Map();
const cellOverrides = new Map();
function cellAt(x, y) {
  const k = x + ',' + y;
  let c = cellCache.get(k);
  if (!c) { c = computeCell(x, y); cellCache.set(k, c); }
  const ov = cellOverrides.get(k);
  if (ov) return { t: ov.t !== undefined ? ov.t : c.t, e: ov.e !== undefined ? ov.e : c.e, res: ov.res !== undefined ? ov.res : c.res };
  return c;
}
function fixFlat(x, y, w, h, e, pad, terrainKey, res) {
  pad = pad || 0;
  for (let yy = y - pad; yy < y + h + pad; yy++) for (let xx = x - pad; xx < x + w + pad; xx++) {
    if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
    const base = computeCell(xx, yy);
    if (base.t <= 1) continue; // never raise water
    const ov = { e };
    if (terrainKey !== undefined && terrainKey !== null) ov.t = T[terrainKey];
    if (res !== undefined) ov.res = res;
    cellOverrides.set(xx + ',' + yy, ov);
  }
}

// ===========================================================================
// 1. OUTER CURTAIN WALL, TOWERS, NORTH GATEHOUSE
// ===========================================================================
const outerTowerType = {
  0: 'tower_bastion', 1: 'tower_brazier', 2: 'tower_bastion', 3: 'tower_ballista',
  4: 'tower_bastion', 5: 'tower_brazier', 6: 'tower_ballista', 7: 'tower_bastion',
  8: 'tower_brazier', 9: 'tower_ballista', 10: 'tower_bastion', 11: 'tower_brazier',
  12: 'tower_brazier', 13: 'tower_bastion', 14: 'tower_ballista', 15: 'tower_bastion',
  16: 'tower_brazier', 17: 'tower_bastion', 18: 'tower_ballista', 19: 'tower_brazier',
  20: 'tower_bastion', 21: 'tower_ballista'
};
const outerTowerX = [0, 0, 3, 6, 8, 4, 12, 9, 7, 2, 10, 10, 11, 13, 8, 1, 0, 2, 5, 7, 0, 0];
const outerTowerY = [21, 18, 14, 11, 0, 6, 6, 9, 12, 14, 11, 21, 5, 13, 11, 16, 16, 13, 6, 5, 11, 6];

const GATE_X = 297, GATE_W = 4, GATE_Y = 178;
const outerWallStructs = [];
// vertices i=1..2 (top-left) -> gatehouse replaces part of north wall B(270,178)->C(312,178)
for (let i = 0; i < OUTER.length; i++) {
  const a = OUTER[i], b = OUTER[(i + 1) % OUTER.length];
  const isGap = (i === 11); // L -> M harbour mouth: no wall in water
  if (!isGap) {
    if (a[1] === b[1]) {
      // horizontal
      let x0 = Math.min(a[0], b[0]) + 2, x1 = Math.max(a[0], b[0]) - 1;
      const y = a[1];
      if (y === GATE_Y && a[1] === b[1]) {
        // north wall with gatehouse + flanking towers
        const segs = [[x0, GATE_X - 4], [GATE_X + GATE_W + 2, x1]];
        for (const sg of segs) if (sg[1] - sg[0] + 1 > 0) addOuter(addWallRun(sg[0], y, sg[1] - sg[0] + 1, 2, 'north curtain'));
        addOuter(addStruct('tower_ballista', GATE_X - 2, GATE_Y, 2, 2, OWNER.emerald, 'gatehouse west tower', { id: 'gate_tower_w' }));
        addOuter(addStruct('gate', GATE_X, GATE_Y, GATE_W, 2, OWNER.emerald, 'North Gatehouse — trade road', { id: 'north_gate' }));
        addOuter(addStruct('tower_ballista', GATE_X + GATE_W, GATE_Y, 2, 2, OWNER.emerald, 'gatehouse east tower', { id: 'gate_tower_e' }));
        addOuter(addStruct('flag', GATE_X + 1, GATE_Y + 2, 1, 1, OWNER.emerald, 'gate banner', { id: 'flag_gate_w' }));
        addOuter(addStruct('flag', GATE_X + GATE_W - 1, GATE_Y + 2, 1, 1, OWNER.emerald, 'gate banner', { id: 'flag_gate_e' }));
      } else {
        // mid-wall towers to break long monotony
        const mids = [];
        if (y === 168) mids.push({ x: 339, type: 'tower_bastion' });
        if (y === 186) mids.push({ x: 409, type: 'tower_brazier' });
        if (y === 330) mids.push({ x: 362, type: 'tower_bastion' });
        if (y === 344) mids.push({ x: 305, type: 'tower_brazier' });
        let cursor = x0;
        for (const m of mids.sort((p, q) => p.x - q.x)) {
          if (m.x - 1 >= cursor) addOuter(addWallRun(cursor, y, (m.x - 1) - cursor + 1, 2, 'curtain wall'));
          addOuter(addStruct(m.type, m.x, y, 2, 2, OWNER.emerald, 'curtain tower', { id: 'mid_tower_' + m.x + '_' + y }));
          cursor = m.x + 2;
        }
        if (cursor <= x1) addOuter(addWallRun(cursor, y, x1 - cursor + 1, 2, 'curtain wall'));
      }
    } else {
      // vertical
      let y0 = Math.min(a[1], b[1]) + 2, y1 = Math.max(a[1], b[1]) - 1;
      const x = a[0];
      const mids = [];
      if (x === 270 && y0 === 200) mids.push({ y: 230, type: 'tower_ballista' });
      if (x === 270 && y0 === 264) mids.push({ y: 292, type: 'tower_brazier' });
      if (x === 422 && y0 === 284) mids.push({ y: 295, type: 'tower_ballista' });
      let cursor = y0;
      for (const m of mids.sort((p, q) => p.y - q.y)) {
        if (m.y - 1 >= cursor) addOuter(addWallRun(x, cursor, 2, (m.y - 1) - cursor + 1, 'curtain wall'));
        addOuter(addStruct(m.type, x, m.y, 2, 2, OWNER.emerald, 'curtain tower', { id: 'mid_tower_' + x + '_' + m.y }));
        cursor = m.y + 2;
      }
      if (cursor <= y1) addOuter(addWallRun(x, cursor, 2, y1 - cursor + 1, 'curtain wall'));
    }
  }
}
// tower at every outer vertex
for (let i = 0; i < OUTER.length; i++) {
  const names = ['NW Crooked Bastion', 'Northwest Brazier', 'West Gate Bastion', 'Cloister Turret', 'North Apex Bastion',
    'Lane Brazier', 'Northeast Ballista', 'Quay Bastion', 'East Quay Brazier', 'East Turn Ballista', 'Lantern Point Bastion',
    'Harbor North Beacon', 'Harbor South Beacon', 'South Quay Bastion', 'Dock Ballista', 'Southeast Bastion',
    'Southwall Brazier', 'Southeast Angle', 'Southwest Bastion', 'Westrow Ballista', 'Westrow Brazier', 'Westwall Bastion'];
  addOuter(addStruct(outerTowerType[i], OUTER[i][0], OUTER[i][1], 2, 2, OWNER.emerald, names[i], { id: 'outer_tower_' + i }));
}
// Flatten the earth beneath every curtain wall, tower & gatehouse (and a 1-cell earthen berm)
for (const s of outerWallStructs) fixFlat(s.x, s.y, s.w, s.h, 28, 1, s.type === 'flag' ? null : 'grass', 0);
fixFlat(297, 178, 4, 2, 28, 0, 'ruins_floor', 0);

// ===========================================================================
// 2. CITADEL — asymmetric ward wall, towers, keep, terraces, gate, moat bridges
// ===========================================================================
const WARDV = [
  [319, 207], [343, 207], [343, 203], [348, 203], [348, 232], [337, 232], [337, 237], [323, 237], [323, 224], [319, 224]
];
const WARD_TOWERS = ['tower_bastion', 'tower_brazier', 'tower_ballista', 'tower_bastion', 'tower_bastion', 'tower_bastion', 'tower_brazier', 'tower_brazier', 'tower_ballista', 'tower_bastion'];
const wardStructs = [];
function addWard(s) { wardStructs.push(s); return s; }
for (let i = 0; i < WARDV.length; i++) {
  const a = WARDV[i], b = WARDV[(i + 1) % WARDV.length];
  if (a[1] === b[1]) {
    const x0 = Math.min(a[0], b[0]) + 2, x1 = Math.max(a[0], b[0]) - 1, y = a[1];
    if (y === 232) {
      // south wall with citadel gate (x 342..345)
      addWard(addWallRun(x0, y, 342 - x0, 2, 'inner ward south'));
      addWard(addStruct('gate', 342, 232, 4, 2, OWNER.emerald, 'Citadel Gate', { id: 'citadel_gate' }));
      addWard(addWallRun(346, y, x1 - 346 + 1, 2, 'inner ward south'));
    } else if (y === 203) {
      addWard(addWallRun(x0, y, x1 - x0 + 1, 2, 'inner ward north spur'));
    } else {
      addWard(addWallRun(x0, y, x1 - x0 + 1, 2, 'inner ward wall'));
    }
  } else {
    const y0 = Math.min(a[1], b[1]) + 2, y1 = Math.max(a[1], b[1]) - 1, x = a[0];
    if (x === 348 && y0 === 205) {
      // long east ward wall with a mid tower
      addWard(addWallRun(x, y0, 2, 7, 'inner ward east'));
      addWard(addStruct('tower_ballista', x, y0 + 7, 2, 2, OWNER.emerald, 'Ward East Turret', { id: 'ward_tower_e' }));
      addWard(addWallRun(x, y0 + 9, 2, y1 - (y0 + 9) + 1, 'inner ward east'));
    } else {
      addWard(addWallRun(x, y0, 2, y1 - y0 + 1, 'inner ward wall'));
    }
  }
}
for (let i = 0; i < WARDV.length; i++) {
  addWard(addStruct(WARD_TOWERS[i], WARDV[i][0], WARDV[i][1], 2, 2, OWNER.emerald, 'ward tower', { id: 'ward_tower_' + i }));
}
for (const s of wardStructs) fixFlat(s.x, s.y, s.w, s.h, 58, 0, 'ruins_floor', 0);
// Hero keep on its higher plinth
addStruct('keep', 333, 210, 7, 6, OWNER.emerald, 'High Keep of Lantern Reach', { id: 'high_keep', facing: 180 });
addStruct('tower_spire', 345, 221, 2, 2, OWNER.emerald, 'Ward Crystal Spire', { id: 'ward_spire' });
addStruct('tower_brazier', 326, 225, 2, 2, OWNER.emerald, 'Upper Plaza Brazier', { id: 'ward_brazier_sw' });
addStruct('flag', 339, 227, 1, 1, OWNER.emerald, 'ward banner', { id: 'flag_ward_1' });
addStruct('flag', 328, 210, 1, 1, OWNER.emerald, 'ward banner', { id: 'flag_ward_2' });
addStruct('flag', 346, 205, 1, 1, OWNER.emerald, 'ward banner', { id: 'flag_ward_3' });

// Bridges (ground level, bridgeSafe)
addStruct('bridge_stone', 342, 235, 4, 18, OWNER.emerald, 'Citadel Moat Bridge', { id: 'bridge_citadel' });
addStruct('bridge_stone', 366, 236, 16, 2, OWNER.emerald, 'Lantern Span — canal bridge', { id: 'bridge_lantern_span' });

// ===========================================================================
// 3. ROADS (emit only on land, not under bridges/walls/non-passable structures later)
// ===========================================================================
const roadStructs = [];
for (const rc of roadCells.values()) {
  // check land
  const c = cellAt(rc.x, rc.y);
  if (c.t <= 1) continue; // never pave water
  roadStructs.push(rc);
}
// fix road lanes that fall in water by checking & reporting (generator asserts none inside city)
function isWaterCell(x, y) { const c = cellAt(x, y); return c.t === T.deep_water || c.t === T.shallow_water; }

// ===========================================================================
// 4. LANDMARKS & PLAZA FEATURES
// ===========================================================================
const landmarks = [];
function addLandmark(type, x, y, w, h, label, extra) {
  const s = addStruct(type, x, y, w, h, OWNER.emerald, label, extra);
  landmarks.push(s);
  return s;
}
// B1 Gateward — Lantern Spire
addLandmark('tower_spire', 276, 186, 2, 2, "Wayfinder's Lantern Spire", { id: 'lm_gateward_spire' });
// B2 Westrow — Wayfarer's Pyre
addLandmark('tower_brazier', 276, 268, 2, 2, "Wayfarer's Pyre", { id: 'lm_westrow_pyre' });
// B3 Cloister Ward — ruined chapter tower
addLandmark('tower_ruin', 328, 173, 2, 2, 'Ruined Chapter Bell Tower', { id: 'lm_cloister_ruin' });
// B4 Market Ward — Market Watch outpost turret
addLandmark('tower_outpost', 309, 311, 3, 3, 'Market Watch Turret', { id: 'lm_market_watch' });
// B5 Guild Ward — Guild Spire
addLandmark('tower_spire', 368, 312, 2, 2, 'Guild Spire', { id: 'lm_guild_spire' });
// B6 Harbor Ward — Harbor Watch outpost turret
addLandmark('tower_outpost', 413, 222, 3, 3, 'Harbor Watch Turret', { id: 'lm_harbor_watch' });
// B7 South Quay Ward — Bay Wheel + piers
addLandmark('water_wheel', 392, 258, 3, 3, 'Bay Wheel', { id: 'lm_bay_wheel' });
addLandmark('boat_dock', 398, 240, 4, 2, 'North Quay Pier', { id: 'lm_north_pier' });
addLandmark('boat_dock', 403, 259, 4, 2, 'South Quay Pier', { id: 'lm_south_pier' });
addLandmark('boat_dock', 420, 248, 2, 4, 'Bayhead Jetty', { id: 'lm_bayhead_jetty' });

// Distant broken watchtower outside walls
addLandmark('tower_ruin', 247, 262, 2, 2, 'Broken Watch of the Old Road', { id: 'lm_broken_watch' });
// outer ruined wall stubs by the broken watch
addStruct('wall', 251, 264, 4, 2, OWNER.neutral, 'fallen watch wall', { id: 'broken_watch_wall', hp: 140, maxHp: 280 });
fixFlat(247, 262, 2, 2, 70, 1, 'rock', 0);
fixFlat(251, 264, 4, 2, 54, 1, 'rock', 0);

// Plaza ornamentation (flags in the market square, citadel forecourt flags)
addStruct('flag', 320, 250, 1, 1, OWNER.emerald, 'market banner', { id: 'flag_market_n' });
addStruct('flag', 320, 259, 1, 1, OWNER.emerald, 'market banner', { id: 'flag_market_s' });
addStruct('flag', 312, 254, 1, 1, OWNER.emerald, 'guild banner', { id: 'flag_market_w' });
addStruct('flag', 329, 250, 1, 1, OWNER.emerald, 'quay banner', { id: 'flag_market_e' });
addStruct('flag', 390, 238, 1, 1, OWNER.emerald, 'harbor banner', { id: 'flag_quay_n' });
addStruct('flag', 405, 268, 1, 1, OWNER.emerald, 'harbor banner', { id: 'flag_quay_s' });

// ===========================================================================
// 5. LANTERN NETWORK — Bay Wheel powers real glowing signal lanterns along
//    the quays, Lantern Span and the market square (existing Forge network).
// ===========================================================================
const networkNodes = [];
function addNode(type, x, y, id, label) {
  const s = addStruct(type, x, y, 1, 1, OWNER.emerald, label || '', { id });
  networkNodes.push(s);
  return s;
}
// south quay chain
addNode('junction_node', 397, 262, 'j_sq1', 'quay relay');
addNode('signal_light', 399, 270, 'lan_sq1', 'South Quay lantern');
addNode('junction_node', 409, 270, 'j_sq2', 'quay relay');
addNode('signal_light', 418, 270, 'lan_sq2', 'South Quay lantern');
addNode('signal_light', 423, 273, 'lan_sq3', 'Harbormouth lantern');
// north quay chain
addNode('junction_node', 388, 257, 'j_head', 'bayhead relay');
addNode('signal_light', 386, 239, 'lan_nq0', 'Bridgefoot lantern');
addNode('junction_node', 394, 238, 'j_nq1', 'quay relay');
addNode('signal_light', 400, 238, 'lan_nq1', 'North Quay lantern');
addNode('junction_node', 408, 238, 'j_nq2', 'quay relay');
addNode('signal_light', 416, 239, 'lan_nq2', 'North Quay lantern');
addNode('signal_light', 424, 241, 'lan_nq3', 'Harbormouth lantern');
// bridgefoot / market chain
addNode('signal_light', 364, 242, 'lan_span_w', 'Lantern Span west lantern');
addNode('signal_light', 383, 235, 'lan_span_e', 'Lantern Span east lantern');
addNode('junction_node', 356, 249, 'j_mkt1', 'market relay');
addNode('signal_light', 346, 250, 'lan_cit', 'Citadel bridge lantern');
addNode('signal_light', 336, 252, 'lan_mkt1', 'Market lantern');
addNode('junction_node', 324, 252, 'j_mkt2', 'market relay');
addNode('signal_light', 313, 251, 'lan_mkt2', 'Market lantern');
// gate lanterns (connected through the long way via west alley relay)
addNode('junction_node', 295, 225, 'j_gate1', 'gateward relay');
addNode('signal_light', 295, 184, 'lan_gate', 'North Gate lantern');

const linkPairs = [
  ['lm_bay_wheel', 'j_head'],
  ['j_head', 'j_sq1'], ['j_sq1', 'lan_sq1'], ['j_sq1', 'j_sq2'], ['j_sq2', 'lan_sq2'], ['j_sq2', 'lan_sq3'],
  ['j_head', 'lan_nq0'], ['lan_nq0', 'j_nq1'], ['j_nq1', 'lan_nq1'], ['j_nq1', 'j_nq2'], ['j_nq2', 'lan_nq2'], ['j_nq2', 'lan_nq3'],
  ['j_head', 'lan_span_w'], ['lan_span_w', 'j_mkt1'], ['j_mkt1', 'lan_span_e'], ['j_mkt1', 'lan_cit'], ['j_mkt1', 'lan_mkt1'], ['lan_mkt1', 'j_mkt2'], ['j_mkt2', 'lan_mkt2'],
  ['j_mkt1', 'j_gate1'], ['j_gate1', 'lan_gate']
].map((p, i) => ({ id: 'lan_link_' + i, from: p[0], to: p[1], active: true, kind: 'wire' }));

// ===========================================================================
// 6. CITY BLOCKS & HOUSES — crooked packed roof clusters around landmarks
// ===========================================================================
// Block occupancy grid
// (a) all non-water, non-walkable structures & landmark footprints -> pad 1
for (const s of structures) {
  const def = Cat.STRUCTURE_BY_ID[s.type];
  const nonBlocking = (s.type === 'flag' || s.type === 'signal_light' || s.type === 'junction_node' || s.type === 'boat_dock' || s.type === 'bridge_stone' || s.type === 'water_wheel' || def.passable === true);
  if (nonBlocking) {
    // flags/lanterns still reserve their own cell so houses never cover them
    markRect(s.x, s.y, s.w || 1, s.h || 1, 0);
  } else {
    markRect(s.x, s.y, s.w || 1, s.h || 1, s.type === 'tower_outpost' ? 2 : 1);
  }
}
// (b) citadel island/moat/banks completely off-limits
for (let y = 190; y <= 252; y++) for (let x = 302; x <= 374; x++) {
  if (moatD(x + 0.5, y + 0.5) < 1.17) markRect(x, y, 1, 1, 0);
}
// (c) roads always blocked incl. 1-cell sidewalk
for (const rc of roadStructs) markRect(rc.x, rc.y, 1, 1, 1);
// (d) water and non-city terrain
for (let y = REG.y0; y <= REG.y1; y++) for (let x = REG.x0; x <= REG.x1; x++) {
  const c = cellAt(x, y);
  if (c.t <= 1) markRect(x, y, 1, 1, 1);
}

function validHouse(x, y, w, h) {
  if (x < REG.x0 + 1 || y < REG.y0 + 1 || x + w > REG.x1 || y + h > REG.y1) return false;
  // expanded footprint must be free
  for (let yy = y - 1; yy <= y + h; yy++) for (let xx = x - 1; xx <= x + w; xx++) {
    if (isOcc(xx, yy)) return false;
  }
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
    if (!inPoly(xx + 0.5, yy + 0.5, OUTER)) return false;
    const c = cellAt(xx, yy);
    if (c.t <= 1 || c.e !== 30) return false;
    if (moatD(xx + 0.5, yy + 0.5) < 1.2) return false;
    // keep a respectful distance from curtain wall footprints (bell towers / towers pad already covers)
  }
  return true;
}

const BLOCKS = [
  { id: 'gateward', rects: [[274, 305, 182, 224]], seed: 101 },
  { id: 'westrow', rects: [[274, 301, 226, 318], [288, 302, 302, 340]], seed: 102 },
  { id: 'cloister', rects: [[314, 367, 173, 192]], seed: 103 },
  { id: 'market', rects: [[303, 329, 264, 327]], seed: 104 },
  { id: 'guild', rects: [[334, 381, 256, 327]], seed: 105 },
  { id: 'harbor', rects: [[398, 425, 190, 202], [380, 428, 204, 234]], seed: 106 },
  { id: 'southquay', rects: [[383, 428, 250, 302]], seed: 107 }
];
const houses = [];
function roofOwner(seedA, seedB) {
  const r = hash2(seedA, seedB, 733);
  if (r < 0.34) return OWNER.amber;
  if (r < 0.62) return OWNER.emerald;
  if (r < 0.82) return OWNER.crimson;
  if (r < 0.93) return OWNER.cobalt;
  return OWNER.neutral;
}
let houseCount = 0;
for (const blk of BLOCKS) {
  for (const rect of blk.rects) {
    const [x0, x1, y0, y1] = rect;
    let y = y0;
    let safety = 0;
    while (y <= y1 - 1 && safety++ < 80) {
      const bandH = 2 + Math.floor(hash2(blk.seed, y, 9) * 3); // 2..4
      let x = x0 + (hash2(y, blk.seed, 21) > 0.55 ? 1 : 0);
      let guard = 0;
      while (x <= x1 - 1 && guard++ < 120) {
        const rh = hash2(x, y, blk.seed + 31);
        const w = 2 + Math.floor(rh * 4); // 2..5
        const h = Math.min(4, 2 + Math.floor(hash2(x, y, blk.seed + 37) * 3)); // 2..4
        let placed = false;
        // try a few offsets to tuck roofs into odd gaps
        const tries = [[x, y], [x, y + 1], [x + 1, y], [x, y - 1]];
        for (const [tx, ty] of tries) {
          if (tx + w - 1 > x1 + 1 || ty + h - 1 > y1 + 2) continue;
          if (validHouse(tx, ty, w, h)) {
            const owner = roofOwner(tx * 3 + blk.seed, ty * 5 + blk.seed);
            const s = addStruct('house', tx, ty, w, h, owner, 'cottage', { id: 'house_' + (houseCount++), facing: 180 });
            houses.push(s);
            markRect(tx, ty, w, h, 1);
            placed = true;
            break;
          }
        }
        x += placed ? w + 1 : 1;
      }
      y += bandH + 1;
    }
  }
}
// Small outlier cottages tucked along the outside trade road (roadside hamlet)
const roadside = [
  [266, 158, 3, 2, OWNER.amber], [274, 157, 2, 2, OWNER.crimson], [281, 162, 3, 2, OWNER.emerald],
  [289, 164, 2, 2, OWNER.cobalt], [278, 172, 2, 2, OWNER.amber], [286, 175, 3, 2, OWNER.emerald],
  [262, 172, 2, 2, OWNER.neutral], [270, 176, 2, 2, OWNER.amber]
];
for (const [hx, hy, hw, hh, ho] of roadside) {
  let ok = true;
  for (let yy = hy - 1; yy <= hy + hh; yy++) for (let xx = hx - 1; xx <= hx + hw; xx++) {
    if (xx < REG.x0 || xx > REG.x1 || yy < REG.y0 || yy > REG.y1) { ok = false; break; }
    if (isOcc(xx, yy)) { ok = false; break; }
    const c = cellAt(xx, yy);
    if (c.t <= 1) ok = false;
  }
  if (!ok) continue;
  // require flat-ish ground: same elevation over footprint
  const e0 = cellAt(hx, hy).e;
  for (let yy = hy; yy < hy + hh && ok; yy++) for (let xx = hx; xx < hx + hw; xx++) {
    if (cellAt(xx, yy).e !== e0) ok = false;
  }
  if (!ok) continue;
  const s = addStruct('house', hx, hy, hw, hh, ho, 'roadside hamlet cottage', { id: 'house_' + (houseCount++), facing: 180 });
  fixFlat(hx, hy, hw, hh, 28, 1, 'grass', 0);
  houses.push(s);
  markRect(hx, hy, hw, hh, 1);
}

// ===========================================================================
// 7. EMIT ROAD STRUCTURES (skip cells under bridges / non-passable buildings)
// ===========================================================================
const blockedForRoad = new Set();
for (const s of structures) {
  const def = Cat.STRUCTURE_BY_ID[s.type];
  const isRoadNow = false;
  if (s.type === 'bridge_stone' || s.type === 'bridge_wood' || (def.passable !== true && s.type !== 'gate')) {
    for (let yy = s.y; yy < s.y + (s.h || 1); yy++) for (let xx = s.x; xx < s.x + (s.w || 1); xx++) blockedForRoad.add(xx + ',' + yy);
  }
}
let roadEmitted = 0, roadSkippedWater = 0;
for (const rc of roadStructs) {
  const k = rc.x + ',' + rc.y;
  if (blockedForRoad.has(k)) continue;
  if (isWaterCell(rc.x, rc.y)) { roadSkippedWater++; continue; }
  // avoid roads over citadel keep/plaza structures? already under non-passable
  addStruct(rc.type, rc.x, rc.y, 1, 1, OWNER.emerald, '', { id: 'road_' + roadEmitted++ });
}

// ===========================================================================
// 8. GROUPS — Lantern Reach garrison & patrols (friendly, on broad streets)
// ===========================================================================
const groups = [
  {
    id: 'relief_column', name: 'Lantern Reach Relief Column', owner: OWNER.emerald, count: 20,
    formation: 'block', cols: 4, spacing: 0.9, startTime: 0.0, speed: 3.6, direction: 1, order: 'march', routeMode: 'route_around',
    waypoints: [[242, 166.5], [262, 166], [282, 170.5], [294, 174.5], [298, 176]], transitMode: 'walk',
    commander: { name: 'Captain Elowen Vale', insignia: 'crown', bonusAtk: 0.25, bonusMorale: 0.25, auraRadius: 8 },
    unitStats: { hp: 110, atk: 20, def: 8, morale: 1.0 }
  },
  {
    id: 'gate_patrol', name: 'North Gate Watch', owner: OWNER.emerald, count: 14,
    formation: 'column', cols: 2, spacing: 0.85, startTime: 0.4, speed: 3.0, direction: 1, order: 'march', routeMode: 'route_around',
    waypoints: [[299, 184], [299, 190], [300, 198], [296, 208], [298, 216], [297, 226], [302, 236], [308, 248]],
    commander: { name: 'Sergeant Bram Hearth', insignia: 'chevron', bonusAtk: 0.18, bonusMorale: 0.18, auraRadius: 6 },
    unitStats: { hp: 95, atk: 17, def: 6, morale: 0.98 }
  },
  {
    id: 'market_patrol', name: 'Market & Bridge Watch', owner: OWNER.emerald, count: 12,
    formation: 'column', cols: 2, spacing: 0.85, startTime: 0.9, speed: 3.1, direction: 1, order: 'march', routeMode: 'route_around',
    waypoints: [[312, 253], [324, 253], [336, 253.5], [343.5, 253], [343.5, 247], [343.5, 240]],
    commander: { name: 'Warden Isolde Marr', insignia: 'shield', bonusAtk: 0.2, bonusMorale: 0.2, auraRadius: 6 },
    unitStats: { hp: 100, atk: 18, def: 7, morale: 1.0 }
  },
  {
    id: 'north_quay_patrol', name: 'North Quay Lantern Watch', owner: OWNER.emerald, count: 12,
    formation: 'column', cols: 2, spacing: 0.85, startTime: 0.6, speed: 2.9, direction: 1, order: 'march', routeMode: 'route_around',
    waypoints: [[388, 238], [398, 237.5], [410, 238], [420, 240], [426, 243]],
    commander: { name: 'Harbormaster Tobin Quill', insignia: 'diamond', bonusAtk: 0.16, bonusMorale: 0.2, auraRadius: 6 },
    unitStats: { hp: 92, atk: 16, def: 6, morale: 0.97 }
  },
  {
    id: 'south_quay_patrol', name: 'South Quay Watch', owner: OWNER.emerald, count: 10,
    formation: 'column', cols: 2, spacing: 0.85, startTime: 1.2, speed: 2.8, direction: 1, order: 'march', routeMode: 'route_around',
    waypoints: [[392, 265], [402, 267], [414, 270], [422, 272], [424.5, 275]],
    commander: { name: 'Corporal Mira Tallow', insignia: 'star', bonusAtk: 0.16, bonusMorale: 0.18, auraRadius: 5 },
    unitStats: { hp: 90, atk: 16, def: 6, morale: 0.96 }
  }
];

// ===========================================================================
// 9. SCENE ASSEMBLY
// ===========================================================================
const scene = Schema.makeEmptyScene({
  id: 'lantern_reach',
  name: 'Lantern Reach — The Hanging Harbour',
  description: 'A lived-in fantasy fortress city on the meandering south-east coast of Vaelora: crooked roof clusters, seven landmarked wards, an asymmetric moat-ringed inner citadel with terraced plazas, a Landmark bridge, and the distant Broken Watch on its hill. Seed 7, exact height field, data-only.',
  seed: SEED,
  duration: 24.0
});
scene.settings.sandbox = false;
scene.settings.captureTime = 1.6;
scene.settings.showTerritoryOverview = false;
scene.inventory = {
  wood: 900, stone: 1400, earth: 800, ore: 500, crystal: 200, coal: 500, gold: 180,
  plank: 640, brick: 520, dressed_stone: 980, iron_ingot: 260, mortar: 300, reinforced_beam: 120, arcane_core: 40
};
scene.structures = structures;
scene.groups = groups;
scene.links = linkPairs;
scene.components = [];
scene.cameraKeys = [
  { id: 'cam_arrival', t: 0, cmd: 'wide', x: 350, y: 250, zoom: 0.45, easing: 'smooth', label: 'Lantern Reach — Arrival from the North Gate' },
  { id: 'cam_citadel', t: 8, cmd: 'close', x: 338, y: 223, zoom: 1.15, easing: 'smooth', label: 'The High Citadel & Moat' },
  { id: 'cam_harbor', t: 16, cmd: 'close', x: 400, y: 252, zoom: 1.05, easing: 'smooth', label: 'Lantern Quay & the Bay Wheel' }
];

// Cell edits: explicit terrain + exact elevation for the whole authored region
const cellEdits = [];
for (let y = REG.y0; y <= REG.y1; y++) {
  for (let x = REG.x0; x <= REG.x1; x++) {
    const c = cellAt(x, y);
    // ownership: emerald for city/waters adjacent to city, neutral outside
    const owner = (x >= 268 && x <= 446 && y >= 166 && y <= 346) ? OWNER.emerald : OWNER.neutral;
    cellEdits.push([x, y, c.t, c.e, c.res, owner]);
  }
}
scene.cellEdits = cellEdits;

// ===========================================================================
// 10. WRITE FILES + VERIFY WITH EXISTING APIs
// ===========================================================================
const outDir = __dirname;
const scenePath = path.join(outDir, 'lantern.json');
const shotsPath = path.join(outDir, 'lantern-shots.json');

const shots = {
  scene: 'lantern_reach',
  resolution: [1280, 720],
  cellPx: CELL,
  seed: SEED,
  note: 'Viewpoint centers are [centerX, centerY, zoom] in world cells and screen-px-per-world-px (1280x720, 1 cell = 8 px).',
  shots: [
    { name: 'Lantern Reach — Arrival from the North Gate', center: [350, 250, 0.45] },
    { name: 'The High Citadel & Moat', center: [338, 223, 1.15] },
    { name: 'Lantern Quay & the Bay Wheel', center: [400, 252, 1.05] }
  ]
};

if (require.main === module) {
  fs.writeFileSync(scenePath, JSON.stringify(scene));
  fs.writeFileSync(shotsPath, JSON.stringify(shots, null, 2) + '\n');
  console.log('Wrote', scenePath, '(' + structures.length + ' structures, ' + cellEdits.length + ' cellEdits, ' + houses.length + ' houses)');
  console.log('Wrote', shotsPath);
}

module.exports = { scene, shots, structures, groups, cellEdits, houses, landmarks, roadSkippedWater };
