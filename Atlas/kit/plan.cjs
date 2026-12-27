#!/usr/bin/env node
/**
 * kit/plan.cjs - tiny deterministic architectural planner for Ashen Gorge Atlas.
 * Zero dependencies. Pure CommonJS. Emits a safe { ops: [...] } batch for cli.js apply.
 * No network, shell, eval, or dynamic code. Catalog is the single source of truth
 * for structure types, sizes, terrains, factions, and material costs.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Cat = require('../src/catalog.js');

const DEFAULTS = {
  maxOps: 5000,
  maxArea: 4096,
  maxDepth: 12,
  maxPaintCells: 32768,
  maxPathCells: 20000,
  maxStepsPerOp: 12,
  maxFileBytes: 131072,
  maxRepeat: 256,
  maxPoints: 256,
  maxWidth: 4,
  maxCamera: 16,
  maxNodes: 30000,
  maxStructuralDepth: 40
};
const HARD = { maxOps: 20000, maxArea: 16384, maxDepth: 24 };
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const TOP_KEYS = ['version', 'name', 'description', 'frame', 'owner', 'modules', 'stamps', 'layout'];
const FRAME_KEYS = ['x', 'y', 'w', 'h'];
const PLACE_KEYS = ['place', 'x', 'y', 'id', 'owner', 'w', 'h', 'facing', 'label', 'hp'];
const RECT_KEYS = ['rect', 'terrain', 'owner', 'resource', 'elev'];
const PATH_KEYS = ['path', 'owner', 'id'];
const PATH_BODY_KEYS = ['points', 'type', 'width'];
const CAMERA_KEYS = ['camera'];
const CAMERA_BODY_KEYS = ['id', 't', 'cmd', 'x', 'y', 'zoom', 'easing', 'label'];
const USE_KEYS = ['use', 'as', 'at', 'mirror', 'axis', 'repeat', 'grid'];
const WRAP_KEYS = ['of', 'at', 'mirror', 'axis', 'repeat', 'grid'];
const NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/;

class PlanError extends Error {
  constructor(code, where, message) {
    super(message);
    this.name = 'PlanError';
    this.code = code;
    this.path = where || '$';
  }
}

function fail(code, where, message) { throw new PlanError(code, where, message); }
function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isInt(v) { return typeof v === 'number' && Number.isFinite(v) && Math.floor(v) === v; }
function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function joinPath(base, key) { return /^\d+$/.test(String(key)) ? `${base}[${key}]` : `${base}.${key}`; }

function checkObject(v, where, code) {
  if (!isObj(v)) fail(code || 'BAD_TYPE', where, 'Expected a JSON object.');
}
function checkKeys(obj, allowed, where) {
  checkObject(obj, where);
  for (const k of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(k) || k.startsWith('__')) {
      fail('FORBIDDEN_KEY', joinPath(where, k), `Key "${k}" is forbidden.`);
    }
    if (!allowed.includes(k)) {
      fail('UNKNOWN_KEY', joinPath(where, k), `Unknown key "${k}". Allowed: ${allowed.join(', ')}.`);
    }
  }
}

/** Scan the raw parsed tree before anything else: forbids prototype/code keys and absurd trees. */
function scanData(v, where, depth, budget) {
  if (depth > DEFAULTS.maxStructuralDepth) fail('MAX_DEPTH', where, `JSON nesting exceeds ${DEFAULTS.maxStructuralDepth}.`);
  budget.nodes++;
  if (budget.nodes > DEFAULTS.maxNodes) fail('TOO_COMPLEX', where, 'Plan contains too many JSON values.');
  if (Array.isArray(v)) {
    if (v.length > 5000) fail('TOO_COMPLEX', where, 'Array is too long.');
    for (let i = 0; i < v.length; i++) scanData(v[i], joinPath(where, i), depth + 1, budget);
    return;
  }
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (keys.length > 512) fail('TOO_COMPLEX', where, 'Object has too many keys.');
    for (const k of keys) {
      const p = joinPath(where, k);
      if (FORBIDDEN_KEYS.has(k) || k.startsWith('__')) {
        fail('FORBIDDEN_KEY', p, `Key "${k}" is forbidden (prototype/code keys are never allowed).`);
      }
      scanData(v[k], p, depth + 1, budget);
    }
  }
}

function checkIntIn(v, where, min, max, code) {
  if (!isInt(v)) fail(code || 'BAD_INT', where, `Expected an integer, got ${JSON.stringify(v)}.`);
  if (v < min || v > max) fail(code || 'OUT_OF_RANGE', where, `Integer ${v} outside [${min}, ${max}].`);
  return v;
}
function checkOwner(v, where) {
  if (typeof v !== 'string' || !Cat.FACTION_BY_KEY[v]) {
    fail('UNKNOWN_OWNER', where, `Unknown faction "${v}". Valid: ${Cat.FACTIONS.map(f => f.key).join(', ')}.`);
  }
  return v;
}
function checkTerrain(v, where) {
  if (typeof v !== 'string' || !Cat.TERRAIN_BY_KEY[v]) {
    fail('UNKNOWN_TERRAIN', where, `Unknown terrain "${v}".`);
  }
  return v;
}
function checkResource(v, where) {
  if (typeof v !== 'string' || !Cat.RESOURCE_BY_KEY[v]) {
    fail('UNKNOWN_RESOURCE', where, `Unknown resource "${v}".`);
  }
  return v;
}

function parseAt(v, where) {
  if (!Array.isArray(v) || v.length !== 2 || !isInt(v[0]) || !isInt(v[1])) {
    fail('BAD_AT', where, '"at" must be [dx, dy] integers.');
  }
  if (Math.abs(v[0]) > 1024 || Math.abs(v[1]) > 1024) fail('OUT_OF_RANGE', where, '"at" offset is too large.');
  return v;
}
function parseMirror(v, where) {
  if (typeof v !== 'string' || !['x', 'y', 'xy'].includes(v)) {
    fail('BAD_MIRROR', where, '"mirror" must be "x", "y", or "xy".');
  }
  return v;
}
function parseRepeat(v, where) {
  checkKeys(v, ['count', 'offset'], where);
  const count = checkIntIn(v.count, joinPath(where, 'count'), 1, DEFAULTS.maxRepeat);
  const offset = parseAt(v.offset, joinPath(where, 'offset'));
  if (offset[0] === 0 && offset[1] === 0 && count > 1) {
    fail('ZERO_REPEAT', joinPath(where, 'offset'), 'repeat offset must not be [0, 0] when count > 1.');
  }
  return { count, offset };
}
function parseGrid(v, where) {
  checkKeys(v, ['cols', 'rows', 'offset'], where);
  const cols = checkIntIn(v.cols, joinPath(where, 'cols'), 1, DEFAULTS.maxRepeat);
  const rows = checkIntIn(v.rows, joinPath(where, 'rows'), 1, DEFAULTS.maxRepeat);
  if (cols * rows > DEFAULTS.maxRepeat) {
    fail('LIMIT_EXCEEDED', where, `grid ${cols}x${rows} exceeds ${DEFAULTS.maxRepeat} placements per wrapper.`);
  }
  const offset = parseAt(v.offset, joinPath(where, 'offset'));
  if ((offset[0] === 0 || offset[1] === 0) && cols * rows > 1) {
    // A one-dimensional grid is valid; [0,0] would stack duplicates and is rejected.
    if (offset[0] === 0 && offset[1] === 0) {
      fail('ZERO_GRID', joinPath(where, 'offset'), 'grid offset must not be [0, 0] when cols*rows > 1.');
    }
  }
  return { cols, rows, offset };
}

function identity() { return { sx: 1, tx: 0, sy: 1, ty: 0 }; }
function translate(T, dx, dy) {
  return { sx: T.sx, tx: T.tx + T.sx * dx, sy: T.sy, ty: T.ty + T.sy * dy };
}
function reflect(T, axis, a) {
  const out = { sx: T.sx, tx: T.tx, sy: T.sy, ty: T.ty };
  if (axis.includes('x')) { out.sx = -T.sx; out.tx = T.tx + 2 * a * T.sx; }
  if (axis.includes('y')) { out.sy = -T.sy; out.ty = T.ty + 2 * a * T.sy; }
  return out;
}
function mapStartX(T, x, w) { return T.sx === 1 ? x + T.tx : T.tx - (x + w - 1); }
function mapStartY(T, y, h) { return T.sy === 1 ? y + T.ty : T.ty - (y + h - 1); }
function mapPoint(T, x, y) { return [T.sx * x + T.tx, T.sy * y + T.ty]; }

function parseModifiers(node, where, baseT) {
  let T = baseT ? { sx: baseT.sx, tx: baseT.tx, sy: baseT.sy, ty: baseT.ty } : identity();
  if (own(node, 'at')) {
    const at = parseAt(node.at, joinPath(where, 'at'));
    T = translate(T, at[0], at[1]);
  }
  if (own(node, 'mirror')) {
    const m = parseMirror(node.mirror, joinPath(where, 'mirror'));
    let a = -0.5;
    if (own(node, 'axis')) {
      if (!isNum(node.axis) || Math.abs(node.axis) > 1024) fail('BAD_AXIS', joinPath(where, 'axis'), '"axis" must be a finite number.');
      a = node.axis;
    }
    T = reflect(T, m, a);
  } else if (own(node, 'axis')) {
    fail('BAD_AXIS', joinPath(where, 'axis'), '"axis" requires "mirror".');
  }
  const rep = own(node, 'repeat') ? parseRepeat(node.repeat, joinPath(where, 'repeat')) : null;
  const grid = own(node, 'grid') ? parseGrid(node.grid, joinPath(where, 'grid')) : null;
  const total = (rep ? rep.count : 1) * (grid ? grid.cols * grid.rows : 1);
  if (total > DEFAULTS.maxRepeat) {
    fail('LIMIT_EXCEEDED', where, `repeat*grid produces ${total} placements; maximum is ${DEFAULTS.maxRepeat}.`);
  }
  return { T, rep, grid, total };
}

function forEachModified(mods, cb) {
  const rn = mods.rep ? mods.rep.count : 1;
  const gn = mods.grid ? mods.grid.cols * mods.grid.rows : 1;
  for (let r = 0; r < rn; r++) {
    for (let g = 0; g < gn; g++) {
      const gc = mods.grid ? g % mods.grid.cols : 0;
      const gr = mods.grid ? Math.floor(g / mods.grid.cols) : 0;
      let dx = 0, dy = 0;
      if (mods.rep) { dx += mods.rep.offset[0] * r; dy += mods.rep.offset[1] * r; }
      if (mods.grid) { dx += mods.grid.offset[0] * gc; dy += mods.grid.offset[1] * gr; }
      cb(translate(mods.T, dx, dy), r, g);
    }
  }
}

/** Shape-only precheck: catches typos and bad modifiers even in unused modules. */
function precheckNode(node, where, depth) {
  if (depth > DEFAULTS.maxStructuralDepth) fail('MAX_DEPTH', where, 'Node nesting is too deep.');
  checkObject(node, where, 'BAD_NODE');
  if (own(node, 'of')) {
    checkKeys(node, WRAP_KEYS, where);
    if (!Array.isArray(node.of) || node.of.length < 1 || node.of.length > 256) {
      fail('BAD_GROUP', joinPath(where, 'of'), '"of" must be a non-empty array (max 256 nodes).');
    }
    parseModifiers(node, where);
    for (let i = 0; i < node.of.length; i++) precheckNode(node.of[i], joinPath(joinPath(where, 'of'), i), depth + 1);
    return;
  }
  if (own(node, 'use')) {
    checkKeys(node, USE_KEYS, where);
    if (typeof node.use !== 'string' || !NAME_RE.test(node.use)) fail('BAD_MODULE_NAME', joinPath(where, 'use'), 'Module name is invalid.');
    if (own(node, 'as') && (typeof node.as !== 'string' || !NAME_RE.test(node.as))) fail('BAD_ID', joinPath(where, 'as'), '"as" must be a valid name.');
    parseModifiers(node, where);
    return;
  }
  const kinds = ['rect', 'path', 'place', 'camera'].filter(k => own(node, k));
  if (kinds.length !== 1) fail('UNKNOWN_NODE', where, 'Node must be a wrapper ("of"), a "use", or exactly one of rect/path/place/camera.');
  const kind = kinds[0];
  if (kind === 'place') {
    checkKeys(node, PLACE_KEYS, where);
    if (typeof node.place !== 'string' || !node.place) fail('BAD_PLACE', joinPath(where, 'place'), '"place" must be a structure type.');
  } else if (kind === 'rect') {
    checkKeys(node, RECT_KEYS, where);
    checkKeys(node.rect, ['x', 'y', 'w', 'h'], joinPath(where, 'rect'));
  } else if (kind === 'path') {
    checkKeys(node, PATH_KEYS, where);
    checkKeys(node.path, PATH_BODY_KEYS, joinPath(where, 'path'));
  } else {
    checkKeys(node, CAMERA_KEYS, where);
    checkKeys(node.camera, CAMERA_BODY_KEYS, joinPath(where, 'camera'));
  }
}

function collectUses(node, out) {
  if (!isObj(node)) return;
  if (own(node, 'use')) out.push(node.use);
  if (Array.isArray(node.of)) for (const child of node.of) collectUses(child, out);
}

function staticCycleCheck(mods) {
  const marks = new Map(); // 0 unvisited, 1 visiting, 2 done
  function visit(name, trail) {
    const st = marks.get(name) || 0;
    if (st === 1) fail('MODULE_RECURSION', `modules.${name}`, `Recursive module cycle: ${trail.concat(name).join(' -> ')}.`);
    if (st === 2) return;
    marks.set(name, 1);
    const uses = [];
    for (const n of mods.get(name)) collectUses(n, uses);
    for (const u of uses) {
      if (!mods.has(u)) fail('UNKNOWN_MODULE', `modules.${name}`, `Module "${name}" uses undefined module "${u}".`);
      visit(u, trail.concat(name));
    }
    marks.set(name, 2);
  }
  for (const name of mods.keys()) visit(name, []);
}

function normalizePlan(input, opts) {
  const limits = {
    maxOps: opts.maxOps || DEFAULTS.maxOps,
    maxArea: opts.maxArea || DEFAULTS.maxArea,
    maxDepth: opts.maxDepth || DEFAULTS.maxDepth
  };
  if (!isInt(limits.maxOps) || limits.maxOps < 1 || limits.maxOps > HARD.maxOps) fail('BAD_LIMIT', '--max-ops', `maxOps must be 1..${HARD.maxOps}.`);
  if (!isInt(limits.maxArea) || limits.maxArea < 1 || limits.maxArea > HARD.maxArea) fail('BAD_LIMIT', '--max-area', `maxArea must be 1..${HARD.maxArea}.`);
  if (!isInt(limits.maxDepth) || limits.maxDepth < 1 || limits.maxDepth > HARD.maxDepth) fail('BAD_LIMIT', '--max-depth', `maxDepth must be 1..${HARD.maxDepth}.`);

  checkObject(input, '$', 'BAD_PLAN');
  checkKeys(input, TOP_KEYS, '$');
  if (own(input, 'version') && input.version !== 1) fail('BAD_VERSION', 'version', 'Only plan version 1 is supported.');
  if (own(input, 'name') && (typeof input.name !== 'string' || input.name.length > 120)) fail('BAD_NAME', 'name', 'name must be a string (max 120 chars).');
  if (own(input, 'description') && (typeof input.description !== 'string' || input.description.length > 500)) fail('BAD_DESCRIPTION', 'description', 'description must be a string (max 500 chars).');

  checkObject(input.frame, 'frame', 'BAD_FRAME');
  checkKeys(input.frame, FRAME_KEYS, 'frame');
  const fx = own(input.frame, 'x') ? checkIntIn(input.frame.x, 'frame.x', 0, Cat.WORLD_W - 1) : 0;
  const fy = own(input.frame, 'y') ? checkIntIn(input.frame.y, 'frame.y', 0, Cat.WORLD_H - 1) : 0;
  const fw = checkIntIn(input.frame.w, 'frame.w', 1, Cat.WORLD_W);
  const fh = checkIntIn(input.frame.h, 'frame.h', 1, Cat.WORLD_H);
  if (fx + fw > Cat.WORLD_W || fy + fh > Cat.WORLD_H) {
    fail('FRAME_OUT_OF_WORLD', 'frame', `Frame (${fx},${fy}) ${fw}x${fh} exceeds Atlas world ${Cat.WORLD_W}x${Cat.WORLD_H}.`);
  }
  if (fw * fh > limits.maxArea) fail('AREA_LIMIT', 'frame', `Frame area ${fw * fh} exceeds max area ${limits.maxArea}.`);

  const owner = own(input, 'owner') ? checkOwner(input.owner, 'owner') : 'emerald';

  const mods = new Map();
  for (const section of ['modules', 'stamps']) {
    if (!own(input, section)) continue;
    checkObject(input[section], section, 'BAD_MODULES');
    for (const name of Object.keys(input[section])) {
      if (!NAME_RE.test(name)) fail('BAD_MODULE_NAME', `${section}.${name}`, 'Module names must match [A-Za-z][A-Za-z0-9_-]{0,47}.');
      if (mods.has(name)) fail('DUPLICATE_MODULE', `${section}.${name}`, `Module "${name}" is defined twice (modules/stamps).`);
      const def = input[section][name];
      if (!Array.isArray(def) || def.length < 1 || def.length > 256) fail('BAD_MODULE', `${section}.${name}`, 'A module must be a non-empty array of nodes (max 256).');
      for (let i = 0; i < def.length; i++) precheckNode(def[i], `${section}.${name}[${i}]`, 1);
      mods.set(name, def);
    }
  }
  // Every module use must resolve, including inside unused modules; every cycle is rejected.
  for (const name of mods.keys()) {
    const uses = [];
    for (const n of mods.get(name)) collectUses(n, uses);
    for (const u of uses) if (!mods.has(u)) fail('UNKNOWN_MODULE', `modules.${name}`, `Module "${name}" uses undefined module "${u}".`);
  }
  staticCycleCheck(mods);

  if (!Array.isArray(input.layout) || input.layout.length < 1 || input.layout.length > 2000) {
    fail('BAD_LAYOUT', 'layout', '"layout" must be a non-empty array of nodes (max 2000).');
  }
  for (let i = 0; i < input.layout.length; i++) precheckNode(input.layout[i], `layout[${i}]`, 1);

  return {
    name: input.name || 'untitled',
    frame: { x: fx, y: fy, w: fw, h: fh },
    owner,
    mods,
    layout: input.layout,
    limits
  };
}

function compilePlan(input, opts) {
  opts = opts || {};
  scanData(input, '$', 0, { nodes: 0 });
  const plan = normalizePlan(input, opts);
  const frame = plan.frame;
  const limits = plan.limits;
  const ctx = {
    plan,
    mods: plan.mods,
    ops: [],
    ids: new Set(),
    cameras: new Set(),
    occ: new Map(),       // "x,y" -> { id, type, path }
    pathCells: new Map(), // "x,y" -> path structure type
    steps: 0,
    maxSteps: limits.maxOps * DEFAULTS.maxStepsPerOp + 2000,
    paintWork: 0,
    pathWork: 0,
    callStack: []
  };

  function tick(where, n) {
    ctx.steps += n || 1;
    if (ctx.steps > ctx.maxSteps) fail('EXPANSION_LIMIT', where, `Expansion work exceeded ${ctx.maxSteps} steps.`);
  }
  function pushOp(op, where) {
    if (ctx.ops.length >= limits.maxOps) fail('OPS_LIMIT', where, `Generated operations exceed --max-ops ${limits.maxOps}.`);
    ctx.ops.push(op);
  }
  function sanitize(s) {
    let out = String(s).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    if (!out) out = 'x';
    if (out.length > 48) out = out.slice(0, 48);
    return out;
  }
  function autoId(base) {
    let s = sanitize(base);
    if (s.length > 60) s = s.slice(0, 60);
    if (ctx.ids.has(s)) {
      let n = 2;
      while (ctx.ids.has(`${s}_${n}`)) n++;
      s = `${s}_${n}`;
    }
    ctx.ids.add(s);
    return s;
  }
  function inFrame(x, y) { return x >= 0 && y >= 0 && x < frame.w && y < frame.h; }
  function keyOf(x, y) { return `${x},${y}`; }
  function globalOwner(node, where) {
    return own(node, 'owner') ? checkOwner(node.owner, joinPath(where, 'owner')) : plan.owner;
  }

  function expandRect(node, where, T) {
    const r = node.rect;
    checkKeys(r, ['x', 'y', 'w', 'h'], joinPath(where, 'rect'));
    const x = checkIntIn(r.x, joinPath(joinPath(where, 'rect'), 'x'), -2048, 2048);
    const y = checkIntIn(r.y, joinPath(joinPath(where, 'rect'), 'y'), -2048, 2048);
    const w = checkIntIn(r.w, joinPath(joinPath(where, 'rect'), 'w'), 1, 512);
    const h = checkIntIn(r.h, joinPath(joinPath(where, 'rect'), 'h'), 1, 512);
    const gx = mapStartX(T, x, w);
    const gy = mapStartY(T, y, h);
    if (gx < 0 || gy < 0 || gx + w > frame.w || gy + h > frame.h) {
      fail('OUT_OF_FRAME', where, `rect (${gx},${gy}) ${w}x${h} leaves frame ${frame.w}x${frame.h}.`);
    }
    ctx.paintWork += w * h;
    if (ctx.paintWork > DEFAULTS.maxPaintCells) fail('PAINT_LIMIT', where, `Total painted cells exceed ${DEFAULTS.maxPaintCells}.`);
    const op = {
      op: 'paint_rect',
      x0: frame.x + gx,
      y0: frame.y + gy,
      x1: frame.x + gx + w - 1,
      y1: frame.y + gy + h - 1
    };
    if (own(node, 'terrain')) op.terrain = checkTerrain(node.terrain, joinPath(where, 'terrain'));
    op.owner = globalOwner(node, where);
    if (own(node, 'resource')) op.resource = checkResource(node.resource, joinPath(where, 'resource'));
    if (own(node, 'elev')) op.elev = checkIntIn(node.elev, joinPath(where, 'elev'), 0, 255);
    pushOp(op, where);
  }

  function expandPlace(node, where, T) {
    const type = node.place;
    if (typeof type !== 'string' || !Cat.STRUCTURE_BY_ID[type]) {
      fail('UNKNOWN_STRUCTURE', joinPath(where, 'place'), `Unknown structure type "${type}".`);
    }
    const def = Cat.STRUCTURE_BY_ID[type];
    let x, y;
    if (!own(node, 'x') || !own(node, 'y')) fail('BAD_COORD', where, '"place" needs integer x and y.');
    x = checkIntIn(node.x, joinPath(where, 'x'), -2048, 2048);
    y = checkIntIn(node.y, joinPath(where, 'y'), -2048, 2048);
    const w = own(node, 'w') ? checkIntIn(node.w, joinPath(where, 'w'), 1, 128) : def.w;
    const h = own(node, 'h') ? checkIntIn(node.h, joinPath(where, 'h'), 1, 128) : def.h;
    const gx = mapStartX(T, x, w);
    const gy = mapStartY(T, y, h);
    if (gx < 0 || gy < 0 || gx + w > frame.w || gy + h > frame.h) {
      fail('OUT_OF_FRAME', where, `${type} (${gx},${gy}) ${w}x${h} leaves frame ${frame.w}x${frame.h}.`);
    }
    let local = type;
    if (own(node, 'id')) {
      if (typeof node.id !== 'string' || !ID_RE.test(node.id)) fail('BAD_ID', joinPath(where, 'id'), '"id" must match [A-Za-z0-9][A-Za-z0-9_.-]{0,47}.');
      local = node.id;
    }
    const id = autoId(`${ctx.scope || 'n'}_${local}`);
    const owner = globalOwner(node, where);
    const op = { op: 'place_structure', id, type, x: frame.x + gx, y: frame.y + gy, w, h, owner };
    if (own(node, 'facing')) {
      if (!isNum(node.facing) || node.facing < -360 || node.facing > 360) fail('BAD_FACING', joinPath(where, 'facing'), 'facing must be a number in [-360, 360].');
      op.facing = node.facing;
    }
    if (own(node, 'label')) {
      if (typeof node.label !== 'string' || node.label.length > 80) fail('BAD_LABEL', joinPath(where, 'label'), 'label must be a string (max 80).');
      op.label = node.label;
    }
    if (own(node, 'hp')) {
      if (!isNum(node.hp) || node.hp <= 0 || node.hp > 1e6) fail('BAD_HP', joinPath(where, 'hp'), 'hp must be > 0 and <= 1000000.');
      op.hp = node.hp;
    }
    for (let yy = gy; yy < gy + h; yy++) {
      for (let xx = gx; xx < gx + w; xx++) {
        const k = keyOf(xx, yy);
        if (ctx.occ.has(k)) {
          const prev = ctx.occ.get(k);
          fail('OVERLAP', where, `${type} "${id}" cell (${frame.x + xx},${frame.y + yy}) is already occupied by "${prev.id}" (${prev.type}).`);
        }
      }
    }
    pushOp(op, where);
    for (let yy = gy; yy < gy + h; yy++) {
      for (let xx = gx; xx < gx + w; xx++) ctx.occ.set(keyOf(xx, yy), { id, type, path: false });
    }
  }

  function lineCells(x0, y0, x1, y1) {
    const out = [];
    let x = x0, y = y0;
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let guard = 0; guard < 2048; guard++) {
      out.push([x, y]);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
    return out;
  }

  function expandPath(node, where, T) {
    const body = node.path;
    checkKeys(body, PATH_BODY_KEYS, joinPath(where, 'path'));
    const type = own(body, 'type') ? body.type : 'road';
    if (typeof type !== 'string' || !Cat.STRUCTURE_BY_ID[type] || Cat.STRUCTURE_BY_ID[type].cat !== 'paths') {
      fail('UNKNOWN_STRUCTURE', joinPath(joinPath(where, 'path'), 'type'), `Path type must be a catalog path structure (road, road_slate), got "${type}".`);
    }
    const width = own(body, 'width') ? checkIntIn(body.width, joinPath(joinPath(where, 'path'), 'width'), 1, DEFAULTS.maxWidth) : 1;
    if (!Array.isArray(body.points) || body.points.length < 2 || body.points.length > DEFAULTS.maxPoints) {
      fail('BAD_PATH', joinPath(joinPath(where, 'path'), 'points'), `"points" must contain 2..${DEFAULTS.maxPoints} [x,y] pairs.`);
    }
    const raw = [];
    for (let i = 0; i < body.points.length; i++) {
      const p = body.points[i];
      const pw = joinPath(joinPath(joinPath(where, 'path'), 'points'), i);
      if (!Array.isArray(p) || p.length !== 2 || !isInt(p[0]) || !isInt(p[1]) || Math.abs(p[0]) > 2048 || Math.abs(p[1]) > 2048) {
        fail('BAD_PATH', pw, 'Each point must be [x, y] integers.');
      }
      raw.push(mapPoint(T, p[0], p[1]));
    }
    const cellSet = new Set();
    const cells = [];
    function addCell(cx, cy) {
      const k = keyOf(cx, cy);
      if (cellSet.has(k)) return;
      cellSet.add(k);
      cells.push([cx, cy]);
    }
    for (let i = 0; i < raw.length - 1; i++) {
      const a = raw[i], b = raw[i + 1];
      if (width === 1) {
        for (const c of lineCells(a[0], a[1], b[0], b[1])) addCell(c[0], c[1]);
      } else if (a[1] === b[1]) {
        const xmin = Math.min(a[0], b[0]), xmax = Math.max(a[0], b[0]);
        for (let x = xmin; x <= xmax; x++) for (let o = 0; o < width; o++) addCell(x, a[1] + o);
      } else if (a[0] === b[0]) {
        const ymin = Math.min(a[1], b[1]), ymax = Math.max(a[1], b[1]);
        for (let y = ymin; y <= ymax; y++) for (let o = 0; o < width; o++) addCell(a[0] + o, y);
      } else {
        fail('BAD_PATH', where, `Path width ${width} requires axis-aligned segments; use width 1 for diagonals.`);
      }
    }
    ctx.pathWork += cells.length;
    if (ctx.pathWork > DEFAULTS.maxPathCells) fail('PATH_LIMIT', where, `Total path cells exceed ${DEFAULTS.maxPathCells}.`);
    let local = type;
    if (own(node, 'id')) {
      if (typeof node.id !== 'string' || !ID_RE.test(node.id)) fail('BAD_ID', joinPath(where, 'id'), '"id" must match [A-Za-z0-9][A-Za-z0-9_.-]{0,47}.');
      local = node.id;
    }
    const owner = globalOwner(node, where);
    for (let i = 0; i < cells.length; i++) {
      const cx = cells[i][0], cy = cells[i][1];
      if (!inFrame(cx, cy)) fail('OUT_OF_FRAME', where, `Path cell (${frame.x + cx},${frame.y + cy}) leaves frame ${frame.w}x${frame.h}.`);
      const k = keyOf(cx, cy);
      if (ctx.pathCells.has(k)) {
        if (ctx.pathCells.get(k) !== type) {
          fail('OVERLAP', where, `Path "${type}" crosses existing "${ctx.pathCells.get(k)}" at (${frame.x + cx},${frame.y + cy}).`);
        }
        continue; // identical path cells are merged (and billed once)
      }
      if (ctx.occ.has(k)) {
        const prev = ctx.occ.get(k);
        fail('OVERLAP', where, `Path "${type}" cell (${frame.x + cx},${frame.y + cy}) is occupied by "${prev.id}" (${prev.type}).`);
      }
      const id = autoId(`${ctx.scope || 'n'}_${local}_${i}`);
      pushOp({ op: 'place_structure', id, type, x: frame.x + cx, y: frame.y + cy, w: 1, h: 1, owner }, where);
      ctx.occ.set(k, { id, type, path: true });
      ctx.pathCells.set(k, type);
    }
  }

  function expandCamera(node, where, T) {
    const c = node.camera;
    checkKeys(c, CAMERA_BODY_KEYS, joinPath(where, 'camera'));
    const wp = joinPath(where, 'camera');
    if (typeof c.id !== 'string' || !ID_RE.test(c.id)) fail('BAD_ID', joinPath(wp, 'id'), 'camera.id must match [A-Za-z0-9][A-Za-z0-9_.-]{0,47}.');
    if (ctx.cameras.has(c.id)) fail('DUP_CAMERA', joinPath(wp, 'id'), `Duplicate camera id "${c.id}".`);
    const t = own(c, 't') ? c.t : 0;
    if (!isNum(t) || t < 0 || t > 600) fail('BAD_TIME', joinPath(wp, 't'), 'camera.t must be in [0, 600].');
    const cmd = own(c, 'cmd') ? c.cmd : 'close';
    if (!Cat.CAMERA_CMDS.includes(cmd)) fail('UNKNOWN_CAMERA_CMD', joinPath(wp, 'cmd'), `Unknown camera cmd "${cmd}".`);
    const easing = own(c, 'easing') ? c.easing : 'smooth';
    if (!Cat.EASINGS.includes(easing)) fail('UNKNOWN_EASING', joinPath(wp, 'easing'), `Unknown easing "${easing}".`);
    const zoom = own(c, 'zoom') ? c.zoom : 1.8;
    if (!isNum(zoom) || zoom < 0.05 || zoom > 8) fail('BAD_ZOOM', joinPath(wp, 'zoom'), 'camera.zoom must be in [0.05, 8].');
    let lx, ly;
    if (c.x === 'center' && c.y === 'center') {
      lx = frame.w / 2; ly = frame.h / 2;
    } else if (isNum(c.x) && isNum(c.y) && Math.abs(c.x) <= 2048 && Math.abs(c.y) <= 2048) {
      lx = c.x; ly = c.y; // frame-local cell coordinates
    } else {
      fail('BAD_CAMERA', wp, 'camera.x/camera.y must be finite numbers (frame-local cells), or both "center".');
    }
    const mapped = mapPoint(T, lx, ly);
    const gx = frame.x + mapped[0], gy = frame.y + mapped[1];
    if (gx < -100 || gy < -100 || gx > Cat.WORLD_W + 100 || gy > Cat.WORLD_H + 100) {
      fail('OUT_OF_WORLD', wp, `Camera (${gx},${gy}) is wildly outside world.`);
    }
    const key = { id: c.id, t, cmd, x: gx, y: gy, zoom, easing };
    if (own(c, 'label')) {
      if (typeof c.label !== 'string' || c.label.length > 80) fail('BAD_LABEL', joinPath(wp, 'label'), 'camera.label must be a string (max 80).');
      key.label = c.label;
    }
    pushOp({ op: 'set_camera_key', key }, where);
    ctx.cameras.add(c.id);
  }

  function expandList(list, listPath, T, scope, depth) {
    for (let i = 0; i < list.length; i++) {
      if (depth > limits.maxDepth) fail('MAX_DEPTH', joinPath(listPath, i), `Expansion nesting exceeds --max-depth ${limits.maxDepth}.`);
      expandNode(list[i], joinPath(listPath, i), { T, scope: `${scope}_${i}`, depth });
    }
  }

  function expandNode(node, where, st) {
    tick(where, 1);
    if (st.depth > limits.maxDepth) fail('MAX_DEPTH', where, `Expansion nested deeper than --max-depth ${limits.maxDepth}.`);
    const T = st.T, scope = st.scope, depth = st.depth;
    ctx.scope = scope;
    checkObject(node, where, 'BAD_NODE');

    if (own(node, 'of')) {
      checkKeys(node, WRAP_KEYS, where);
      if (!Array.isArray(node.of) || node.of.length < 1 || node.of.length > 256) fail('BAD_GROUP', joinPath(where, 'of'), '"of" must be a non-empty array (max 256).');
      const mods = parseModifiers(node, where, T);
      let n = 0;
      forEachModified(mods, (Ti, r, g) => {
        const subScope = `${scope}_${n++}`;
        const childT = Ti;
        const childList = node.of;
        // Absolute child index inside the repeated group keeps generated ids unique.
        for (let i = 0; i < childList.length; i++) {
          tick(where, 1);
          expandNode(childList[i], joinPath(joinPath(where, 'of'), i), { T: childT, scope: `${subScope}_${i}`, depth: depth + 1 });
        }
      });
      return;
    }

    if (own(node, 'use')) {
      checkKeys(node, USE_KEYS, where);
      const name = node.use;
      if (typeof name !== 'string' || !ctx.mods.has(name)) fail('UNKNOWN_MODULE', joinPath(where, 'use'), `Unknown module "${name}".`);
      if (ctx.callStack.includes(name)) {
        fail('MODULE_RECURSION', where, `Runtime recursion detected: ${ctx.callStack.concat(name).join(' -> ')}.`);
      }
      if (ctx.callStack.length + 1 > limits.maxDepth) fail('MAX_DEPTH', where, `Module recursion exceeds --max-depth ${limits.maxDepth}.`);
      const alias = own(node, 'as') ? (typeof node.as === 'string' && NAME_RE.test(node.as) ? node.as : fail('BAD_ID', joinPath(where, 'as'), 'Invalid "as" name.')) : name;
      const mods = parseModifiers(node, where, T);
      const def = ctx.mods.get(name);
      let n = 0;
      forEachModified(mods, (Ti) => {
        const callScope = `${scope}_${alias}${n++}`;
        ctx.callStack.push(name);
        const nextDepth = Math.max(depth, ctx.callStack.length) + 1;
        try {
          for (let i = 0; i < def.length; i++) {
            tick(where, 1);
            expandNode(def[i], `${where} -> module ${name}[${i}]`, { T: Ti, scope: `${callScope}_${i}`, depth: nextDepth });
          }
        } finally {
          ctx.callStack.pop();
        }
      });
      return;
    }

    const kinds = ['rect', 'path', 'place', 'camera'].filter(k => own(node, k));
    if (kinds.length !== 1) fail('UNKNOWN_NODE', where, 'Node must be a wrapper, a use, or exactly one of rect/path/place/camera.');
    const kind = kinds[0];
    if (kind === 'rect') { checkKeys(node, RECT_KEYS, where); expandRect(node, where, T); }
    else if (kind === 'path') { checkKeys(node, PATH_KEYS, where); expandPath(node, where, T); }
    else if (kind === 'place') { checkKeys(node, PLACE_KEYS, where); expandPlace(node, where, T); }
    else { checkKeys(node, CAMERA_KEYS, where); expandCamera(node, where, T); }
  }

  for (let i = 0; i < plan.layout.length; i++) {
    expandNode(plan.layout[i], `layout[${i}]`, { T: identity(), scope: `n${i}`, depth: 1 });
  }
  if (ctx.ops.length === 0) fail('EMPTY_PLAN', 'layout', 'Plan produced zero operations.');
  return { ok: true, ops: ctx.ops };
}

/** Bill from generated operations using the game's canonical catalog costs. */
function billFromOps(ops) {
  const byTypeCounts = new Map();
  const mat = new Map();
  let structures = 0;
  for (const op of ops) {
    if (!op || op.op !== 'place_structure') continue;
    const def = Cat.STRUCTURE_BY_ID[op.type];
    if (!def) fail('UNKNOWN_STRUCTURE', 'bill', `Unknown structure type "${op.type}".`);
    structures++;
    byTypeCounts.set(op.type, (byTypeCounts.get(op.type) || 0) + 1);
    const cost = def.cost || {};
    for (const [k, v] of Object.entries(cost)) mat.set(k, (mat.get(k) || 0) + v);
  }
  const byType = {};
  for (const def of Cat.STRUCTURES) if (byTypeCounts.has(def.id)) byType[def.id] = byTypeCounts.get(def.id);
  const materials = {};
  let totalMaterials = 0;
  for (const it of Cat.ITEMS) {
    if (mat.has(it.id)) { materials[it.id] = mat.get(it.id); totalMaterials += mat.get(it.id); }
  }
  return { structures, byType, materials, totalMaterials };
}

function readPlanFile(file) {
  let stat;
  try { stat = fs.statSync(file); } catch (e) { fail('IO_ERROR', file, `Cannot read plan: ${e.message}`); }
  if (!stat.isFile()) fail('IO_ERROR', file, 'Plan path is not a file.');
  if (stat.size > DEFAULTS.maxFileBytes) fail('FILE_TOO_LARGE', file, `Plan exceeds ${DEFAULTS.maxFileBytes} bytes.`);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { fail('IO_ERROR', file, `Cannot read plan: ${e.message}`); }
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) { fail('BAD_JSON', '$', `Malformed JSON: ${e.message}`); }
  scanData(parsed, '$', 0, { nodes: 0 });
  return parsed;
}

function compileFile(file, opts) {
  const plan = readPlanFile(file);
  return compilePlan(plan, opts);
}

function parseCli(argv) {
  const out = { file: null, bill: false, help: false, opts: {}, errors: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--bill') out.bill = true;
    else if (['--max-ops', '--max-area', '--max-depth'].includes(a)) {
      const val = argv[++i];
      if (val === undefined || !/^\d+$/.test(val)) { out.errors.push({ path: a, code: 'USAGE', message: `Option ${a} needs a positive integer.` }); continue; }
      const map = { '--max-ops': 'maxOps', '--max-area': 'maxArea', '--max-depth': 'maxDepth' };
      out.opts[map[a]] = Number(val);
    } else if (a.startsWith('--')) {
      out.errors.push({ path: a, code: 'USAGE', message: `Unknown option "${a}".` });
    } else if (out.file === null) out.file = a;
    else out.errors.push({ path: a, code: 'USAGE', message: 'Only one plan file may be given.' });
  }
  return out;
}

function errorPayload(e) {
  if (e instanceof PlanError) return { ok: false, errors: [{ path: e.path, code: e.code, message: e.message }] };
  return { ok: false, errors: [{ path: '$', code: 'INTERNAL_ERROR', message: e && e.message ? e.message : String(e) }] };
}

function main(argv) {
  const args = parseCli(argv || []);
  if (args.help) {
    process.stdout.write(
      'Usage: node kit/plan.cjs <plan.json> [--bill] [--max-ops N] [--max-area N] [--max-depth N]\n' +
      '  default : print { "ops": [...] } for: node cli.js apply base.json --ops ops.json --out scene.json\n' +
      '  --bill  : print catalog-cost material bill JSON instead of ops\n'
    );
    return 0;
  }
  if (args.errors.length) { process.stderr.write(JSON.stringify({ ok: false, errors: args.errors }) + '\n'); return 2; }
  if (!args.file) {
    process.stderr.write(JSON.stringify({ ok: false, errors: [{ path: '$', code: 'USAGE', message: 'Missing plan.json. Try --help.' }] }) + '\n');
    return 2;
  }
  try {
    const res = compileFile(args.file, args.opts);
    if (args.bill) {
      const bill = billFromOps(res.ops);
      process.stdout.write(JSON.stringify({ ok: true, bill }, null, 2) + '\n');
    } else {
      process.stdout.write(JSON.stringify({ ops: res.ops }, null, 2) + '\n');
    }
    return 0;
  } catch (e) {
    const payload = errorPayload(e);
    process.stderr.write(JSON.stringify(payload) + '\n');
    return e instanceof PlanError ? 1 : 1;
  }
}

module.exports = {
  DEFAULTS,
  HARD,
  PlanError,
  scanData,
  normalizePlan,
  compilePlan,
  compileFile,
  billFromOps,
  main
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
