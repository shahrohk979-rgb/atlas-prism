#!/usr/bin/env node
'use strict';

/**
 * render.cjs — Offline native CLI movie renderer for Atlas JS pixel studio.
 *
 * No browser, no Playwright, no network, no shell and no user-supplied code.
 * Node executes only the trusted Atlas engine modules listed in build.py's
 * JS_ORDER (minus browser-only ui.js), draws with @napi-rs/canvas (Skia), and
 * streams PNG frames with backpressure into ffmpeg for silent H.264 MP4.
 *
 * See README.md for the CLI contract and shot JSON schema.
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const NATIVE_DIR = __dirname;
const WORKSPACE_ROOT = path.resolve(NATIVE_DIR, '..');
const ATLAS_DIR = path.join(WORKSPACE_ROOT, 'Atlas');
const ATLAS_SRC_DIR = path.join(ATLAS_DIR, 'src');
const ATLAS_ART_DIR = path.join(ATLAS_DIR, 'art');
const ATLAS_EXAMPLES_DIR = path.join(ATLAS_DIR, 'examples');
const NEON_ASSETS_DIR = path.join(WORKSPACE_ROOT, 'neon', 'project', 'assets');
const BUILD_PY = path.join(ATLAS_DIR, 'build.py');
const DISTRICT_JSON = path.join(ATLAS_EXAMPLES_DIR, 'district.json');

const VERSION = '1.0.0';
const REALMS = Object.freeze(['tide', 'ember', 'star']);
const DEFAULT_REALM = 'tide';
const RENDER_DEFAULTS = Object.freeze({
  width: 1280,
  height: 720,
  fps: 30,
  crf: 19,
  preset: 'veryfast',
  threads: 2
});

const MAX_REEL_BYTES = 1024 * 1024;
const MAX_SHOTS = 256;
const MAX_TIME = 3600;
const MAX_LENGTH = 3600;
const MAX_TOTAL_FRAMES = 216000; // 2 hours at 30 fps safety ceiling
const TRUSTED_EXCLUDED_MODULES = new Set(['ui.js', 'cli.js']);
const SAFE_MODULE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.js$/;
const SAFE_ASSET_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.png$/i;
const SAFE_SCENE_ID = /^[a-z0-9_]{1,64}$/;
const DISTRICT_SCENE_ID = 'canal_district_base';

const MODULE_EXPORT_NAME = Object.freeze({
  'catalog.js': 'Catalog',
  'materials.js': 'Materials',
  'schema.js': 'Schema',
  'world_gen.js': 'WorldGen',
  'orbital_gen.js': 'OrbitalGen',
  'mod_loader.js': 'ModLoader',
  'scenarios.js': 'Scenarios',
  'sim.js': 'Sim',
  'editor.js': 'Editor',
  'renderer_forge.js': 'RendererForge',
  'prism_fx.js': 'PrismFX',
  'renderer.js': 'Renderer'
});

const SHOT_KEYS = new Set([
  'scene', 'district', 'links', 'start', 'length', 'camera',
  'cameraEnd', 'cameraEasing', 'easing', 'realm',
  // Non-executable metadata carried through reports.
  'name', 'label', 'notes', 'description', 'id'
]);

class RenderError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'RenderError';
    this.code = code || 'RENDER_ERROR';
  }
}

class ValidationError extends RenderError {
  constructor(errors) {
    super(errors.map(e => `${e.path}: ${e.message}`).join('; '), 'VALIDATION_ERROR');
    this.name = 'ValidationError';
    this.errors = errors;
  }
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function isPlainObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function nowMs() {
  return Number(process.hrtime.bigint()) / 1e6;
}

function roundMs(n) {
  return Math.round(n * 100) / 100;
}

function pascalCase(fileName) {
  return fileName.replace(/\.js$/i, '').split(/[^A-Za-z0-9]+/).filter(Boolean)
    .map(p => p.charAt(0).toUpperCase() + p.slice(1)).join('');
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function realOrResolved(p) {
  try { return fs.realpathSync(p); } catch (_e) { return path.resolve(p); }
}

/** Only a plain basename ending in .js is accepted as a trusted module filename. */
function isTrustedModuleFilename(name) {
  return typeof name === 'string' && SAFE_MODULE_NAME.test(name) && path.basename(name) === name && !name.includes('..');
}

function isTrustedAssetFilename(name) {
  return typeof name === 'string' && SAFE_ASSET_NAME.test(name) && path.basename(name) === name && !name.includes('..');
}

/** Refuse to write inside the read-only Atlas / Neon trees or node_modules. */
function assertSafeOutputPath(outPath) {
  if (typeof outPath !== 'string' || !outPath.trim()) {
    throw new RenderError('Missing --out path.', 'BAD_ARGS');
  }
  const abs = path.resolve(process.cwd(), outPath);
  const realTarget = (() => {
    // Resolve symlinks on the nearest existing parent so aliases cannot escape the guard.
    let dir = path.dirname(abs);
    let tail = path.basename(abs);
    while (!fs.existsSync(dir) && path.dirname(dir) !== dir) {
      tail = path.join(path.basename(dir), tail);
      dir = path.dirname(dir);
    }
    return path.join(realOrResolved(dir), tail);
  })();
  for (const guarded of [ATLAS_DIR, NEON_ASSETS_DIR]) {
    if (isInside(realTarget, realOrResolved(guarded))) {
      throw new RenderError(`Refusing to write inside read-only source tree: ${outPath}`, 'UNSAFE_OUTPUT');
    }
  }
  if (realTarget.split(path.sep).includes('node_modules')) {
    throw new RenderError(`Refusing to write inside node_modules: ${outPath}`, 'UNSAFE_OUTPUT');
  }
  if (fs.existsSync(realTarget) && fs.statSync(realTarget).isDirectory()) {
    throw new RenderError(`Output path is a directory: ${outPath}`, 'BAD_OUTPUT');
  }
  return realTarget;
}

function ensureParentDir(absOut) {
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
}

function writeFileAtomic(absOut, data) {
  ensureParentDir(absOut);
  const tmp = `${absOut}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, absOut);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (_e2) { /* ignore */ }
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Trusted build configuration (parsed from Atlas/build.py, never executed)
// ---------------------------------------------------------------------------

/**
 * Strictly parse a top-level Python list-of-strings assignment such as
 * `JS_ORDER = ["a.js", "b.js"]`. Comments, whitespace and trailing commas are
 * allowed; any other Python syntax is rejected so nothing is executed.
 */
function parsePyStringList(source, name) {
  const startRe = new RegExp(`^${name}\\s*=\\s*\\[`, 'm');
  const start = startRe.exec(source);
  if (!start) throw new RenderError(`build.py is missing a top-level ${name} = [...] list.`, 'BUILD_CONFIG');
  const out = [];
  let i = start.index + start[0].length;
  while (i < source.length) {
    const ch = source[i];
    if (ch === ']') {
      const lineEnd = source.indexOf('\n', i);
      const rest = source.slice(i + 1, lineEnd < 0 ? source.length : lineEnd).trim();
      if (rest && !rest.startsWith('#')) {
        throw new RenderError(`Unsupported trailing syntax after build.py ${name} list: ${JSON.stringify(rest.slice(0, 24))}`, 'BUILD_CONFIG');
      }
      return out;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === ',') { i++; continue; }
    if (ch === '#') {
      const nl = source.indexOf('\n', i);
      i = nl < 0 ? source.length : nl + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let value = '';
      while (j < source.length && source[j] !== quote && source[j] !== '\n') {
        if (source[j] === '\\' && j + 1 < source.length) {
          const esc = source[j + 1];
          value += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc;
          j += 2;
        } else {
          value += source[j];
          j++;
        }
      }
      if (j >= source.length || source[j] !== quote) throw new RenderError(`Unterminated string in build.py ${name}.`, 'BUILD_CONFIG');
      out.push(value);
      i = j + 1;
      continue;
    }
    throw new RenderError(`Unsupported token "${ch}" in build.py ${name}; only string lists are accepted.`, 'BUILD_CONFIG');
  }
  throw new RenderError(`Unterminated build.py ${name} list.`, 'BUILD_CONFIG');
}

function readBuildConfig() {
  const source = fs.readFileSync(BUILD_PY, 'utf8');
  const rawJsOrder = parsePyStringList(source, 'JS_ORDER');
  // Current build.py always defines SPRITE_FILES; keep a fixed fallback for future variants.
  const rawSpriteFiles = /^SPRITE_FILES\s*=\s*\[/m.test(source)
    ? parsePyStringList(source, 'SPRITE_FILES')
    : ['towers_sheet.png', 'ballista_sheet.png', 'anim_braziers.png', 'anim_crystals.png', 'anim_gears.png',
       'anim_pennants.png', 'anim_splash.png', 'tiles_terrain.png', 'tiles_roads.png', 'lava_crust.png'];
  const srcReal = realOrResolved(ATLAS_SRC_DIR);

  const jsOrder = [];
  const seen = new Set();
  for (const name of rawJsOrder) {
    if (TRUSTED_EXCLUDED_MODULES.has(name)) continue; // ui.js is browser-only; cli.js is never bundled.
    if (!isTrustedModuleFilename(name)) {
      throw new RenderError(`Unsafe module filename in build.py JS_ORDER: ${JSON.stringify(name)}`, 'UNSAFE_MODULE');
    }
    if (seen.has(name)) continue;
    const abs = path.join(ATLAS_SRC_DIR, name);
    const real = realOrResolved(abs);
    if (!isInside(real, srcReal)) {
      throw new RenderError(`Module resolves outside Atlas/src: ${name}`, 'UNSAFE_MODULE');
    }
    let st;
    try { st = fs.statSync(real); } catch (_e) {
      throw new RenderError(`Missing trusted Atlas module listed in JS_ORDER: ${name}`, 'MISSING_MODULE');
    }
    if (!st.isFile()) throw new RenderError(`Trusted Atlas module is not a file: ${name}`, 'MISSING_MODULE');
    seen.add(name);
    jsOrder.push({ name, path: real, exportName: MODULE_EXPORT_NAME[name] || pascalCase(name) });
  }
  if (!jsOrder.length) throw new RenderError('JS_ORDER resolved to zero trusted modules.', 'BUILD_CONFIG');

  const spriteFiles = [];
  const seenAssets = new Set();
  for (const name of rawSpriteFiles) {
    if (typeof name !== 'string' || !SAFE_ASSET_NAME.test(name) || path.basename(name) !== name || name.includes('..')) {
      throw new RenderError(`Unsafe asset filename in build.py SPRITE_FILES: ${JSON.stringify(name)}`, 'UNSAFE_ASSET');
    }
    if (seenAssets.has(name)) continue;
    seenAssets.add(name);
    // Original Neon W1 assets first, optional Atlas/art fallback second.
    const candidates = [path.join(NEON_ASSETS_DIR, name), path.join(ATLAS_ART_DIR, name)];
    let found = null;
    for (const c of candidates) {
      try {
        const real = realOrResolved(c);
        const baseDir = realOrResolved(c === candidates[0] ? NEON_ASSETS_DIR : ATLAS_ART_DIR);
        if (!isInside(real, baseDir)) continue;
        if (fs.statSync(real).isFile()) { found = real; break; }
      } catch (_e) { /* try next */ }
    }
    if (!found) {
      throw new RenderError(`Missing sprite asset "${name}" (looked in neon/project/assets and Atlas/art).`, 'MISSING_ASSET');
    }
    spriteFiles.push({ name, key: name.replace(/\.png$/i, ''), path: found });
  }

  // Optional extra art lists (future build.py variants): load from Atlas/art first, then Neon.
  for (const listName of ['ART_FILES', 'OPTIONAL_ART_FILES', 'EXTRA_ART_FILES']) {
    if (!new RegExp(`^${listName}\\s*=\\s*\\[`, 'm').test(source)) continue;
    for (const name of parsePyStringList(source, listName)) {
      if (typeof name !== 'string' || !SAFE_ASSET_NAME.test(name) || path.basename(name) !== name || name.includes('..')) {
        throw new RenderError(`Unsafe asset filename in build.py ${listName}: ${JSON.stringify(name)}`, 'UNSAFE_ASSET');
      }
      if (seenAssets.has(name)) continue;
      seenAssets.add(name);
      for (const c of [path.join(ATLAS_ART_DIR, name), path.join(NEON_ASSETS_DIR, name)]) {
        try {
          const real = realOrResolved(c);
          const baseDir = realOrResolved(c.startsWith(ATLAS_ART_DIR) ? ATLAS_ART_DIR : NEON_ASSETS_DIR);
          if (isInside(real, baseDir) && fs.statSync(real).isFile()) {
            spriteFiles.push({ name, key: name.replace(/\.png$/i, ''), path: real, optional: true });
            break;
          }
        } catch (_e) { /* optional art may be absent */ }
      }
    }
  }

  // Any PNGs in Atlas/art are optional extras (listed assets with the same key win).
  try {
    const artReal = realOrResolved(ATLAS_ART_DIR);
    if (fs.existsSync(artReal) && fs.statSync(artReal).isDirectory()) {
      for (const name of fs.readdirSync(artReal).sort()) {
        if (!SAFE_ASSET_NAME.test(name) || !/\.png$/i.test(name)) continue;
        const abs = path.join(artReal, name);
        const real = realOrResolved(abs);
        if (!isInside(real, artReal) || !fs.statSync(real).isFile()) continue;
        if (spriteFiles.some(s => s.key === name.replace(/\.png$/i, ''))) continue;
        spriteFiles.push({ name, key: name.replace(/\.png$/i, ''), path: real, optional: true });
      }
    }
  } catch (_e) { /* optional Atlas/art is allowed to be absent */ }

  return {
    buildPy: BUILD_PY,
    jsOrder,
    spriteFiles,
    rawJsOrder,
    excludedModules: rawJsOrder.filter(n => TRUSTED_EXCLUDED_MODULES.has(n))
  };
}

// ---------------------------------------------------------------------------
// Trusted engine loading
// ---------------------------------------------------------------------------

function ensureOffscreenCanvas() {
  const napi = require('@napi-rs/canvas');
  if (typeof globalThis.OffscreenCanvas === 'undefined') {
    // Returning the N-API Canvas from a constructor makes `new OffscreenCanvas(w, h)`
    // produce a real Skia-backed canvas accepted by drawImage().
    const OffscreenCanvasShim = function OffscreenCanvas(w, h) {
      return napi.createCanvas(Math.max(1, w | 0), Math.max(1, h | 0));
    };
    globalThis.OffscreenCanvas = OffscreenCanvasShim;
  }
}

/**
 * Load the trusted Atlas engine modules in build.py JS_ORDER order.
 * Every module is validated as a plain basename inside Atlas/src, loaded from
 * the actual source file (nothing copied or rewritten), and exposed on
 * globalThis.Atlas under the same names the browser build uses.
 */
function loadTrustedEngine(config) {
  const build = config || readBuildConfig();
  const t0 = nowMs();
  ensureOffscreenCanvas();

  // Fresh Atlas namespace per load so a reload picks up new trusted modules.
  globalThis.Atlas = {};
  const modules = {};
  const moduleList = [];
  const attached = [];

  for (const entry of build.jsOrder) {
    for (const key of Object.keys(require.cache)) {
      if (realOrResolved(key) === entry.path) delete require.cache[key];
    }
    const beforeKeys = new Set(Object.keys(globalThis.Atlas));
    let exported;
    try {
      exported = require(entry.path);
    } catch (e) {
      throw new RenderError(`Failed to load trusted module ${entry.name}: ${e && e.message ? e.message : e}`, 'ENGINE_LOAD');
    }

    const exportedKeys = (exported && (typeof exported === 'object' || typeof exported === 'function'))
      ? Object.keys(exported) : [];
    let value = null;
    if (exportedKeys.length > 0) {
      value = exported;
      globalThis.Atlas[entry.exportName] = exported;
    } else {
      // Browser-style module that attached itself to globalThis.Atlas directly.
      const newKeys = Object.keys(globalThis.Atlas).filter(k => !beforeKeys.has(k));
      if (newKeys.length) {
        value = globalThis.Atlas[newKeys[0]];
        for (const k of newKeys.slice(1)) attached.push({ file: entry.name, key: k });
      }
    }
    if (value) modules[entry.name] = value;
    moduleList.push({
      file: entry.name,
      exportName: entry.exportName,
      exported: !!value,
      exports: exportedKeys.length
    });
  }

  // Required baseline modules for the studio loop.
  const required = ['catalog.js', 'schema.js', 'world_gen.js', 'scenarios.js', 'sim.js', 'editor.js', 'renderer.js', 'mod_loader.js'];
  for (const name of required) {
    if (!modules[name]) throw new RenderError(`Trusted module ${name} did not export an API.`, 'ENGINE_LOAD');
  }

  const engine = {
    build,
    modules,
    moduleList,
    attached,
    atlas: globalThis.Atlas,
    Catalog: modules['catalog.js'],
    Schema: modules['schema.js'],
    WorldGen: modules['world_gen.js'],
    Scenarios: modules['scenarios.js'],
    Sim: modules['sim.js'],
    Editor: modules['editor.js'],
    Renderer: modules['renderer.js'],
    ModLoader: modules['mod_loader.js'],
    RendererForge: modules['renderer_forge.js'] || globalThis.Atlas.RendererForge || null,
    OrbitalGen: modules['orbital_gen.js'] || globalThis.Atlas.OrbitalGen || null,
    Materials: modules['materials.js'] || globalThis.Atlas.Materials || null,
    loadMs: roundMs(nowMs() - t0)
  };

  engine.scenarioIds = engine.Scenarios.listScenarios().map(s => s.id);
  engine.easings = (engine.Catalog && Array.isArray(engine.Catalog.EASINGS))
    ? engine.Catalog.EASINGS.slice()
    : ['smooth', 'linear', 'easeIn', 'easeOut', 'easeInOut', 'hold'];
  engine.worldW = engine.Catalog.WORLD_W;
  engine.worldH = engine.Catalog.WORLD_H;

  // Discover optional setRealm hooks (future engine update). Called per shot if present.
  const hooks = [];
  const seenFns = new Set();
  const addHook = (label, fn) => {
    if (typeof fn === 'function' && !seenFns.has(fn)) {
      seenFns.add(fn);
      hooks.push({ label, fn });
    }
  };
  for (const entry of build.jsOrder) {
    const mod = modules[entry.name];
    if (mod && typeof mod === 'object' && typeof mod.setRealm === 'function') {
      addHook(`${entry.name}:setRealm`, mod.setRealm);
    }
  }
  for (const key of Object.keys(globalThis.Atlas)) {
    const mod = globalThis.Atlas[key];
    if (mod && typeof mod === 'object' && typeof mod.setRealm === 'function') {
      addHook(`Atlas.${key}.setRealm`, mod.setRealm);
    }
  }
  engine.realmHooks = hooks;
  engine.hasApplyEasing = typeof engine.Sim.applyEasing === 'function';

  return engine;
}

async function loadTrustedAssets(config) {
  const build = config || readBuildConfig();
  const t0 = nowMs();
  const assets = {};
  const loaded = [];
  for (const entry of build.spriteFiles) {
    const img = await loadImage(entry.path);
    assets[entry.key] = img;
    loaded.push({ key: entry.key, file: entry.name, width: img.width, height: img.height, source: entry.path });
  }
  return { assets, assetsInfo: loaded, loadMs: roundMs(nowMs() - t0) };
}

function loadDistrictScene() {
  const real = realOrResolved(DISTRICT_JSON);
  if (!isInside(real, realOrResolved(ATLAS_EXAMPLES_DIR))) {
    throw new RenderError('District scene resolves outside Atlas/examples.', 'UNSAFE_SCENE');
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(real, 'utf8'));
  } catch (e) {
    throw new RenderError(`Failed to read trusted district scene: ${e.message}`, 'DISTRICT_LOAD');
  }
  if (parsed && parsed.id !== DISTRICT_SCENE_ID) {
    throw new RenderError(`Atlas/examples/district.json id mismatch (got ${JSON.stringify(parsed.id)}).`, 'DISTRICT_LOAD');
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// Easing (mirrors Atlas sim.applyEasing exactly; uses Sim.applyEasing when exported)
// ---------------------------------------------------------------------------

function fallbackApplyEasing(name, u) {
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

function applyEasing(engine, name, u) {
  if (engine && engine.Sim && typeof engine.Sim.applyEasing === 'function') {
    return engine.Sim.applyEasing(name, u);
  }
  return fallbackApplyEasing(name, u);
}

// ---------------------------------------------------------------------------
// Shot / reel validation
// ---------------------------------------------------------------------------

function validatePose(raw, pathName, engine, errors) {
  if (!Array.isArray(raw) || raw.length !== 3) {
    errors.push({ path: pathName, message: 'camera must be an array [x, y, zoom].' });
    return null;
  }
  const [x, y, zoom] = raw;
  if (!isFiniteNumber(x) || x < 0 || x > engine.worldW) {
    errors.push({ path: `${pathName}[0]`, message: `camera x must be a finite number in [0, ${engine.worldW}].` });
  }
  if (!isFiniteNumber(y) || y < 0 || y > engine.worldH) {
    errors.push({ path: `${pathName}[1]`, message: `camera y must be a finite number in [0, ${engine.worldH}].` });
  }
  if (!isFiniteNumber(zoom) || zoom < 0.05 || zoom > 8) {
    errors.push({ path: `${pathName}[2]`, message: 'camera zoom must be a finite number in [0.05, 8].' });
  }
  if (errors.length) return null;
  return [x, y, zoom];
}

/**
 * Validate and normalize one shot.
 * Returns { ok, shot, errors } and never mutates the input object.
 */
function validateShot(raw, index, engine) {
  const errors = [];
  const at = `shot[${index}]`;
  if (!isPlainObject(raw)) {
    return { ok: false, errors: [{ path: at, message: 'Shot must be a JSON object.' }] };
  }

  for (const key of Object.keys(raw)) {
    if (!SHOT_KEYS.has(key)) {
      errors.push({ path: `${at}.${key}`, message: `Unknown shot property "${key}".` });
    }
  }

  // scene
  const scene = raw.scene;
  if (typeof scene !== 'string' || !SAFE_SCENE_ID.test(scene)) {
    errors.push({ path: `${at}.scene`, message: 'scene must be a lowercase scenario id string.' });
  }

  // district
  let district = false;
  if (raw.district !== undefined) {
    if (typeof raw.district !== 'boolean') errors.push({ path: `${at}.district`, message: 'district must be a boolean.' });
    else district = raw.district;
  }
  if (district && scene !== DISTRICT_SCENE_ID) {
    errors.push({ path: `${at}.scene`, message: `district shots must use scene "${DISTRICT_SCENE_ID}" (mirrors tools/takes.py).` });
  }
  if (!district && typeof scene === 'string' && scene === DISTRICT_SCENE_ID) {
    errors.push({ path: `${at}.scene`, message: `scene "${DISTRICT_SCENE_ID}" requires "district": true.` });
  }
  if (!district && typeof scene === 'string' && scene !== DISTRICT_SCENE_ID && !engine.scenarioIds.includes(scene)) {
    errors.push({ path: `${at}.scene`, message: `Unknown scenario "${scene}". Valid: ${engine.scenarioIds.join(', ')}.` });
  }

  // links
  let links = false;
  if (raw.links !== undefined) {
    if (typeof raw.links !== 'boolean') errors.push({ path: `${at}.links`, message: 'links must be a boolean.' });
    else links = raw.links;
  }

  // start / length
  if (!isFiniteNumber(raw.start) || raw.start < 0 || raw.start > MAX_TIME) {
    errors.push({ path: `${at}.start`, message: `start must be a finite number in [0, ${MAX_TIME}].` });
  }
  if (!isFiniteNumber(raw.length) || raw.length <= 0 || raw.length > MAX_LENGTH) {
    errors.push({ path: `${at}.length`, message: `length must be a finite number in (0, ${MAX_LENGTH}].` });
  }

  // realm
  let realm = DEFAULT_REALM;
  if (raw.realm !== undefined) {
    if (typeof raw.realm !== 'string' || !REALMS.includes(raw.realm)) {
      errors.push({ path: `${at}.realm`, message: `realm must be one of: ${REALMS.join(', ')}.` });
    } else {
      realm = raw.realm;
    }
  }

  // camera pose(s) and easing
  let camera = null;
  let cameraEnd = null;
  if (raw.camera !== undefined) {
    const poseErrors = [];
    camera = validatePose(raw.camera, `${at}.camera`, engine, poseErrors);
    errors.push(...poseErrors);
  }
  if (raw.cameraEnd !== undefined) {
    if (raw.camera === undefined) errors.push({ path: `${at}.cameraEnd`, message: 'cameraEnd requires camera.' });
    const poseErrors = [];
    cameraEnd = validatePose(raw.cameraEnd, `${at}.cameraEnd`, engine, poseErrors);
    errors.push(...poseErrors);
  }
  const easingAliases = [raw.cameraEasing, raw.easing].filter(v => v !== undefined);
  if (easingAliases.length === 2 && easingAliases[0] !== easingAliases[1]) {
    errors.push({ path: `${at}.cameraEasing`, message: 'cameraEasing and easing disagree; specify only one.' });
  }
  let cameraEasing = null;
  if (easingAliases.length) {
    const e = easingAliases[0];
    if (typeof e !== 'string' || !engine.easings.includes(e)) {
      errors.push({ path: `${at}.cameraEasing`, message: `camera easing must be one of: ${engine.easings.join(', ')}.` });
    } else {
      cameraEasing = e;
    }
  }
  if (cameraEnd && !cameraEasing) cameraEasing = 'smooth';

  // Metadata (ignored by renderer)
  const meta = {};
  for (const k of ['name', 'label', 'notes', 'description', 'id']) {
    if (raw[k] !== undefined) {
      if (typeof raw[k] !== 'string' || raw[k].length > 300) {
        errors.push({ path: `${at}.${k}`, message: `${k} must be a string of at most 300 characters.` });
      } else {
        meta[k] = raw[k];
      }
    }
  }

  if (errors.length) return { ok: false, errors };

  const shot = {
    scene,
    district,
    links,
    start: raw.start,
    length: raw.length,
    realm,
    camera,
    cameraEnd,
    cameraEasing,
    meta
  };
  return { ok: true, shot, errors: [] };
}

function validateReel(raw, engine, opts) {
  const options = opts || {};
  if (!Array.isArray(raw)) throw new ValidationError([{ path: 'reel', message: 'Reel JSON must be a top-level array of shot objects.' }]);
  if (raw.length === 0) throw new ValidationError([{ path: 'reel', message: 'Reel must contain at least one shot.' }]);
  if (raw.length > MAX_SHOTS) throw new ValidationError([{ path: 'reel', message: `Reel has too many shots (max ${MAX_SHOTS}).` }]);
  const errors = [];
  const shots = [];
  for (let i = 0; i < raw.length; i++) {
    const res = validateShot(raw[i], i, engine);
    if (!res.ok) errors.push(...res.errors);
    else shots.push(res.shot);
  }
  if (errors.length) throw new ValidationError(errors);

  const fps = options.fps || RENDER_DEFAULTS.fps;
  let totalFrames = 0;
  const perShotFrames = shots.map((s, i) => {
    const n = Math.round(fps * s.length);
    if (n < 1) errors.push({ path: `shot[${i}].length`, message: `Shot is shorter than one frame at ${fps} fps.` });
    totalFrames += Math.max(0, n);
    return n;
  });
  if (errors.length) throw new ValidationError(errors);
  if (totalFrames > MAX_TOTAL_FRAMES) {
    throw new ValidationError([{ path: 'reel', message: `Reel would render ${totalFrames} frames; max is ${MAX_TOTAL_FRAMES}.` }]);
  }
  return { shots, framesPerShot: perShotFrames, totalFrames };
}

function loadReelFile(reelPath, engine, opts) {
  const abs = path.resolve(process.cwd(), reelPath);
  let st;
  try { st = fs.statSync(abs); } catch (_e) {
    throw new RenderError(`Reel file not found: ${reelPath}`, 'REEL_LOAD');
  }
  if (!st.isFile()) throw new RenderError(`Reel path is not a file: ${reelPath}`, 'REEL_LOAD');
  if (st.size > MAX_REEL_BYTES) throw new RenderError(`Reel file is too large (${st.size} bytes; max ${MAX_REEL_BYTES}).`, 'REEL_LOAD');
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    throw new ValidationError([{ path: 'reel', message: `Invalid JSON: ${e.message}` }]);
  }
  const validated = validateReel(raw, engine, opts);
  return Object.assign({ path: abs }, validated);
}

function normalizeRenderOptions(opts) {
  const o = opts || {};
  const out = {
    width: o.width === undefined ? RENDER_DEFAULTS.width : Number(o.width),
    height: o.height === undefined ? RENDER_DEFAULTS.height : Number(o.height),
    fps: o.fps === undefined ? RENDER_DEFAULTS.fps : Number(o.fps),
    crf: o.crf === undefined ? RENDER_DEFAULTS.crf : Number(o.crf),
    preset: o.preset === undefined ? RENDER_DEFAULTS.preset : String(o.preset),
    threads: o.threads === undefined ? RENDER_DEFAULTS.threads : Number(o.threads)
  };
  const errs = [];
  if (!Number.isInteger(out.width) || out.width < 64 || out.width > 3840 || out.width % 2 !== 0) errs.push({ path: 'width', message: 'width must be an even integer in [64, 3840].' });
  if (!Number.isInteger(out.height) || out.height < 64 || out.height > 2160 || out.height % 2 !== 0) errs.push({ path: 'height', message: 'height must be an even integer in [64, 2160].' });
  if (!isFiniteNumber(out.fps) || out.fps < 1 || out.fps > 120) errs.push({ path: 'fps', message: 'fps must be a finite number in [1, 120].' });
  if (!isFiniteNumber(out.crf) || out.crf < 0 || out.crf > 51) errs.push({ path: 'crf', message: 'crf must be in [0, 51].' });
  if (!/^[a-z]+$/.test(out.preset)) errs.push({ path: 'preset', message: 'preset must be a lowercase x264 preset name.' });
  if (!Number.isInteger(out.threads) || out.threads < 1 || out.threads > 64) errs.push({ path: 'threads', message: 'threads must be an integer in [1, 64].' });
  if (errs.length) throw new ValidationError(errs);
  return out;
}

// ---------------------------------------------------------------------------
// Native studio — mirrors src/ui.js boot + tools/takes.py shot setup exactly
// ---------------------------------------------------------------------------

class NativeStudio {
  constructor(engine, assets, opts) {
    const o = normalizeRenderOptions(opts);
    this.engine = engine;
    this.assets = assets;
    this.width = o.width;
    this.height = o.height;
    this.fps = o.fps;

    const Cat = engine.Catalog;
    this.catalog = Cat;
    this.canvas = createCanvas(o.width, o.height);
    this.modState = engine.ModLoader.buildModState([]);

    // Boot mirrors ui.js: initial scene is always river_works (startScenario).
    const startScenario = engine.Scenarios.getScenario('river_works');
    const startWorld = engine.WorldGen.generateWorld(startScenario.seed);
    this.editor = engine.Editor.createEditor(startScenario, startWorld, this.modState);
    this.renderer = engine.Renderer.createRenderer(this.canvas, assets, Cat, this.modState);
    this.renderer.setWorld(this.editor.getWorld(), this.modState);
    this.lastRenderedRev = this.editor.getRev();

    // Runtime state mirrors ui.js defaults before setCleanMode(true).
    this.currentTime = 0;
    this.autoCamera = true;
    this.cleanMode = false;
    this.showGrid = false;
    this.showLabels = true;
    this.showPaths = true;
    this.showTerritory = true;
    this.showMaterials = true;
    this.showLinks = true;
    this.savedPathsBeforeClean = null;
    this.selectedGroupId = startScenario.groups[0] ? startScenario.groups[0].id : null;
    this.brushRadius = 0;
    this.cam = { x: 512, y: 256, zoom: 0.16 };
    this.lastFrame = null;
    this.realm = DEFAULT_REALM;
    this.realmHistory = [];
    this.framesRendered = 0;

    // Instance-level setRealm hook if a future renderer factory exposes one.
    this.instanceRealmHook = (this.renderer && typeof this.renderer.setRealm === 'function')
      ? this.renderer.setRealm.bind(this.renderer) : null;

    // Boot: fitWorld(), then first camera key if present, then renderOnce(0).
    this.fitWorld();
    const ck0 = startScenario.cameraKeys && startScenario.cameraKeys[0];
    if (ck0) this.cam = { x: ck0.x, y: ck0.y, zoom: ck0.zoom };
    this.renderOnce(0);
  }

  fitWorld() {
    const zx = this.width / (this.catalog.WORLD_W * this.catalog.CELL_PX);
    const zy = this.height / (this.catalog.WORLD_H * this.catalog.CELL_PX);
    this.cam = { x: this.catalog.WORLD_W * 0.5, y: this.catalog.WORLD_H * 0.5, zoom: Math.min(zx, zy) * 0.98 };
  }

  clampCam() {
    this.cam.zoom = Math.max(0.10, Math.min(4.2, this.cam.zoom));
    this.cam.x = Math.max(0, Math.min(this.catalog.WORLD_W, this.cam.x));
    this.cam.y = Math.max(0, Math.min(this.catalog.WORLD_H, this.cam.y));
  }

  setCleanMode(on) {
    const next = !!on;
    if (next && !this.cleanMode) {
      this.savedPathsBeforeClean = this.showPaths;
      this.showPaths = false;
    } else if (!next && this.cleanMode && this.savedPathsBeforeClean !== null) {
      this.showPaths = this.savedPathsBeforeClean;
      this.savedPathsBeforeClean = null;
    }
    this.cleanMode = next;
  }

  setShowLabels(on) { this.showLabels = !!on; }
  setShowPaths(on) { this.showPaths = !!on; }
  setShowTerritory(on) { this.showTerritory = !!on; }
  setShowMaterials(on) { this.showMaterials = !!on; }
  setShowLinks(on) { this.showLinks = !!on; }
  setAutoCamera(on) { this.autoCamera = !!on; }

  setCamera(x, y, zoom) {
    this.autoCamera = false;
    this.cam = { x, y, zoom };
    this.clampCam();
  }

  /**
   * Call setRealm on every trusted module / renderer instance that exposes it.
   * Current Atlas has none; a future engine update adding setRealm is picked up
   * dynamically from JS_ORDER without code changes here.
   */
  applyRealm(realm) {
    this.realm = realm;
    const called = [];
    const target = this.renderer;
    const hooks = this.engine.realmHooks.slice();
    const all = hooks.map(h => ({ label: h.label, fn: h.fn, thisArg: null }));
    if (this.instanceRealmHook) all.push({ label: 'Renderer.createRenderer().setRealm', fn: this.instanceRealmHook, thisArg: target });
    for (const h of all) {
      try {
        h.fn.call(h.thisArg, realm);
        called.push(h.label);
      } catch (e) {
        throw new RenderError(`${h.label}("${realm}") failed: ${e && e.message ? e.message : e}`, 'REALM_HOOK');
      }
    }
    this.realmHistory.push({ realm, called });
    return called;
  }

  loadScenarioById(id) {
    const sc = this.engine.Scenarios.getScenario(id);
    const r = this.editor.loadScene(sc);
    if (!r || !r.ok) {
      throw new RenderError(`Scenario "${id}" failed validation: ${(r && r.errors || []).map(e => e.message).join('; ')}`, 'SCENE_LOAD');
    }
    this.currentTime = 0;
    this.autoCamera = true;
    this.selectedGroupId = sc.groups[0] ? sc.groups[0].id : null;
    this.engine.Sim.resetCache();
    this.renderer.setWorld(this.editor.getWorld(), this.modState);
    this.lastRenderedRev = this.editor.getRev();
    this.renderOnce(0);
    return this.editor.getScene().id;
  }

  loadDistrict() {
    const parsed = loadDistrictScene();
    const r = this.editor.loadScene(parsed);
    if (!r || !r.ok) {
      throw new RenderError(`Trusted district scene failed validation: ${(r && r.errors || []).map(e => e.message).join('; ')}`, 'SCENE_LOAD');
    }
    this.currentTime = 0;
    this.autoCamera = true;
    // UI JSON import marks the editor dirty; the next renderOnce rebuilds the world.
    this.engine.Sim.resetCache();
    this.renderer.setWorld(this.editor.getWorld(), this.modState);
    this.lastRenderedRev = this.editor.getRev();
    return this.editor.getScene().id;
  }

  /**
   * Mirror tools/takes.py shot setup:
   *   load scenario/district -> setShowLabels(false), setShowPaths(false),
   *   setShowTerritory(false), setShowMaterials(false), setShowLinks(!!links),
   *   setAutoCamera(!camera), if camera setCamera(...camera).
   */
  loadShot(shot) {
    const name = shot.scene;
    let loaded;
    if (shot.district) {
      if (name !== DISTRICT_SCENE_ID) {
        throw new RenderError(`district shot must use scene "${DISTRICT_SCENE_ID}", got "${name}".`, 'SHOT_SETUP');
      }
      loaded = this.loadDistrict();
    } else {
      loaded = this.loadScenarioById(name);
    }
    if (loaded !== name) {
      throw new RenderError(`Shot scene mismatch: requested "${name}", loaded "${loaded}".`, 'SHOT_SETUP');
    }

    // Future realm update: setRealm hooks (if any) run before world rebuild/simulation.
    const hooksCalled = this.applyRealm(shot.realm);
    if (hooksCalled.length) {
      this.engine.Sim.resetCache();
      this.renderer.setWorld(this.editor.getWorld(), this.modState);
      this.lastRenderedRev = this.editor.getRev();
    }

    this.setShowLabels(false);
    this.setShowPaths(false);
    this.setShowTerritory(false);
    this.setShowMaterials(false);
    this.setShowLinks(!!shot.links);
    this.setAutoCamera(!shot.camera);
    if (shot.camera) this.setCamera(shot.camera[0], shot.camera[1], shot.camera[2]);
    return loaded;
  }

  /** Position an eased camera for a shot with camera + cameraEnd. */
  applyShotCamera(shot, progress) {
    if (!shot.camera || !shot.cameraEnd) return;
    const easingName = shot.cameraEasing || 'smooth';
    const e = applyEasing(this.engine, easingName, clamp(progress, 0, 1));
    const a = shot.camera;
    const b = shot.cameraEnd;
    this.setCamera(
      a[0] + (b[0] - a[0]) * e,
      a[1] + (b[1] - a[1]) * e,
      a[2] + (b[2] - a[2]) * e
    );
  }

  /** Mirrors ui.js renderOnce(forceTime). */
  renderOnce(forceTime) {
    const sc = this.editor.getScene();
    const world = this.editor.getWorld();
    const t = forceTime !== undefined ? forceTime : this.currentTime;

    if (this.editor.getRev() !== this.lastRenderedRev) {
      this.renderer.setWorld(world, this.modState);
      this.engine.Sim.resetCache();
      this.lastRenderedRev = this.editor.getRev();
    }

    const frame = this.engine.Sim.evaluateAt(sc, world, t, { realm: this.realm });
    this.lastFrame = frame;
    if (this.autoCamera && frame.camera) {
      this.cam.x = frame.camera.x;
      this.cam.y = frame.camera.y;
      this.cam.zoom = frame.camera.zoom;
      this.clampCam();
    }

    this.renderer.render(frame, world, sc, this.cam, {
      width: this.width,
      height: this.height,
      showGrid: this.showGrid,
      showLabels: this.showLabels,
      showTerritory: this.showTerritory,
      showPaths: this.showPaths,
      showMaterials: this.showMaterials,
      showLinks: this.showLinks,
      selectedGroupId: this.cleanMode ? null : this.selectedGroupId,
      hoverCell: this.cleanMode ? null : null,
      brushRadius: this.brushRadius,
      activeTakeName: sc.name,
      realm: this.realm
    });
    this.framesRendered++;
    return frame;
  }

  renderAt(t) {
    this.currentTime = Number(t);
    return this.renderOnce(this.currentTime);
  }

  encodePng() {
    return this.canvas.toBuffer('image/png');
  }
}

// ---------------------------------------------------------------------------
// Environment setup
// ---------------------------------------------------------------------------

async function createEnvironment(opts) {
  const t0 = nowMs();
  const config = readBuildConfig();
  const engine = loadTrustedEngine(config);
  const assetsRes = await loadTrustedAssets(config);
  const studio = new NativeStudio(engine, assetsRes.assets, opts);
  studio.setCleanMode(true); // takes.py enables clean mode once before all shots
  const info = {
    engineLoadMs: engine.loadMs,
    assetLoadMs: assetsRes.loadMs,
    studioInitMs: roundMs(nowMs() - t0 - engine.loadMs - assetsRes.loadMs),
    setupMs: roundMs(nowMs() - t0),
    modules: engine.moduleList,
    excludedModules: config.excludedModules,
    assets: assetsRes.assetsInfo,
    realmHooks: engine.realmHooks.map(h => h.label),
    applyEasingFromSim: engine.hasApplyEasing
  };
  return { config, engine, assets: assetsRes.assets, studio, info };
}

function engineReport(engine, info) {
  return {
    version: VERSION,
    engine: {
      modules: info.modules,
      excludedModules: info.excludedModules,
      assets: info.assets.map(a => ({ key: a.key, width: a.width, height: a.height })),
      realmHooks: info.realmHooks,
      applyEasingFromSim: info.applyEasingFromSim,
      scenarios: engine.scenarioIds,
      easings: engine.easings
    }
  };
}

// ---------------------------------------------------------------------------
// PNG rendering
// ---------------------------------------------------------------------------

function shotMetaReport(shot) {
  return {
    scene: shot.scene,
    district: shot.district,
    links: shot.links,
    start: shot.start,
    length: shot.length,
    realm: shot.realm,
    camera: shot.camera,
    cameraEnd: shot.cameraEnd,
    cameraEasing: shot.cameraEasing
  };
}

async function renderPngForShot(shot, outPath, opts) {
  const options = opts || {};
  const renderOpts = normalizeRenderOptions(options);
  const absOut = assertSafeOutputPath(outPath);
  const t0 = nowMs();
  const env = await createEnvironment(renderOpts);
  const { studio, engine } = env;
  let frameIndex = null;
  let time;

  if (options.time !== undefined) {
    if (!isFiniteNumber(options.time) || options.time < 0 || options.time > MAX_TIME) {
      throw new ValidationError([{ path: 'time', message: `time must be a finite number in [0, ${MAX_TIME}].` }]);
    }
    time = options.time;
  } else {
    frameIndex = options.frame === undefined ? 0 : options.frame;
    const shotFrames = Math.round(renderOpts.fps * shot.length);
    if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= shotFrames) {
      throw new ValidationError([{ path: 'frame', message: `frame must be an integer in [0, ${Math.max(0, shotFrames - 1)}].` }]);
    }
    time = shot.start + frameIndex / renderOpts.fps;
  }

  studio.loadShot(shot);
  if (shot.camera && shot.cameraEnd) {
    const progress = frameIndex !== null
      ? (Math.round(renderOpts.fps * shot.length) <= 1 ? 1 : frameIndex / (Math.round(renderOpts.fps * shot.length) - 1))
      : clamp((time - shot.start) / shot.length, 0, 1);
    studio.applyShotCamera(shot, progress);
  }
  studio.renderAt(time);
  const png = studio.encodePng();
  writeFileAtomic(absOut, png);
  const elapsed = roundMs(nowMs() - t0);
  const report = Object.assign({
    ok: true,
    kind: 'png',
    output: absOut,
    bytes: png.length,
    width: renderOpts.width,
    height: renderOpts.height,
    fps: renderOpts.fps,
    time,
    frame: frameIndex,
    frames: 1,
    shot: shotMetaReport(shot),
    realm: shot.realm,
    realmHooksCalled: studio.realmHistory.length ? studio.realmHistory[studio.realmHistory.length - 1].called : [],
    camera: { x: studio.cam.x, y: studio.cam.y, zoom: studio.cam.zoom },
    timings: { totalMs: elapsed, setupMs: env.info.setupMs, engineLoadMs: env.info.engineLoadMs, assetLoadMs: env.info.assetLoadMs }
  }, engineReport(engine, env.info));
  return report;
}

// ---------------------------------------------------------------------------
// Video rendering (bounded streaming with backpressure into ffmpeg)
// ---------------------------------------------------------------------------

function ffmpegArgs(renderOpts, outFile) {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'image2pipe', '-framerate', String(renderOpts.fps), '-vcodec', 'png', '-i', 'pipe:0',
    '-vf', `scale=${renderOpts.width}:${renderOpts.height}:flags=neighbor`,
    '-an', '-c:v', 'libx264', '-threads', String(renderOpts.threads),
    '-preset', renderOpts.preset, '-crf', String(renderOpts.crf),
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    '-f', 'mp4', outFile
  ];
}

/** Write one PNG buffer to ffmpeg stdin and resolve only when the stream can take more. */
function writeFrameWithBackpressure(stream, buf, state) {
  return new Promise((resolve, reject) => {
    if (state.error) { reject(state.error); return; }
    if (stream.destroyed || stream.writableEnded) {
      reject(new RenderError('ffmpeg stdin closed before all frames were written.', 'FFMPEG_CLOSED'));
      return;
    }
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      stream.removeListener('drain', onDrain);
      stream.removeListener('error', onError);
      stream.removeListener('close', onClose);
      if (err) reject(err); else resolve();
    };
    const onDrain = () => finish(null);
    const onError = (e) => finish(new RenderError(`ffmpeg stdin error: ${e.message}`, 'FFMPEG_PIPE'));
    const onClose = () => finish(new RenderError('ffmpeg stdin closed while waiting for drain.', 'FFMPEG_CLOSED'));
    stream.once('error', onError);
    if (stream.write(buf)) {
      finish(null);
    } else {
      stream.once('drain', onDrain);
      stream.once('close', onClose);
    }
  });
}

function summarizeStderr(text) {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed.length > 2000 ? trimmed.slice(-2000) : trimmed;
}

/**
 * Render a validated reel to a silent H.264 MP4 using one frame in memory at a time.
 * options: width, height, fps, crf, preset, threads, maxFrames, shotIndices, onProgress
 */
async function renderReelToVideo(reel, outPath, opts) {
  const options = opts || {};
  const renderOpts = normalizeRenderOptions(options);
  const t0 = nowMs();
  const absOut = assertSafeOutputPath(outPath);
  if (!/\.mp4$/i.test(absOut)) {
    throw new RenderError('Video output path must end with .mp4.', 'BAD_OUTPUT');
  }

  // Frame plan (bounded by optional maxFrames for smoke tests).
  const selected = Array.isArray(options.shotIndices) && options.shotIndices.length
    ? options.shotIndices.slice() : reel.shots.map((_, i) => i);
  for (const idx of selected) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= reel.shots.length) {
      throw new ValidationError([{ path: 'shots', message: `Shot index out of range: ${idx}.` }]);
    }
  }
  const maxFrames = options.maxFrames === undefined || options.maxFrames === null ? Infinity : options.maxFrames;
  if (maxFrames !== Infinity && (!Number.isInteger(maxFrames) || maxFrames < 1)) {
    throw new ValidationError([{ path: 'maxFrames', message: 'maxFrames must be a positive integer.' }]);
  }

  const plan = [];
  let emitted = 0;
  for (const idx of selected) {
    const shot = reel.shots[idx];
    const plannedFrames = Math.round(renderOpts.fps * shot.length);
    const remaining = maxFrames === Infinity ? plannedFrames : Math.max(0, maxFrames - emitted);
    const frames = Math.min(plannedFrames, remaining);
    if (frames < 1) break;
    plan.push({ index: idx, shot, plannedFrames, frames, truncated: frames < plannedFrames });
    emitted += frames;
  }
  if (!plan.length) throw new ValidationError([{ path: 'reel', message: 'No frames to render.' }]);
  const totalFrames = emitted;

  const env = await createEnvironment(renderOpts);
  const { studio, engine } = env;

  const src = reel.path || '(inline)';
  const envReport = engineReport(engine, env.info);

  // Launch ffmpeg directly (no shell). Write to a temp file then rename atomically.
  ensureParentDir(absOut);
  const tmpOut = `${absOut}.partial-${process.pid}-${Date.now()}.mp4`;
  const args = ffmpegArgs(renderOpts, tmpOut);
  const child = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'], shell: false });
  const stderrState = { tail: '', bytes: 0 };
  child.stderr.on('data', (chunk) => {
    stderrState.bytes += chunk.length;
    stderrState.tail = (stderrState.tail + chunk.toString('utf8')).slice(-8192);
  });
  const pipeState = { error: null };
  const exitPromise = new Promise((resolve) => {
    let spawnError = null;
    child.once('error', (e) => {
      spawnError = e;
      pipeState.error = new RenderError(`Failed to start ffmpeg: ${e.message}. Is ffmpeg installed and on PATH?`, 'FFMPEG_SPAWN');
    });
    child.once('close', (code, signal) => resolve({ code, signal, spawnError }));
  });

  const report = {
    ok: false,
    kind: 'mp4',
    source: src,
    output: absOut,
    width: renderOpts.width,
    height: renderOpts.height,
    fps: renderOpts.fps,
    crf: renderOpts.crf,
    preset: renderOpts.preset,
    audio: false,
    totalFrames,
    truncated: plan.some(p => p.truncated) || plan.length < reel.shots.length,
    shots: [],
    realmHooksCalled: [],
    cameraEasing: [],
    timings: {}
  };

  let failure = null;
  let peakRss = 0;
  const sampleRss = () => { peakRss = Math.max(peakRss, process.memoryUsage().rss); };

  try {
    for (const item of plan) {
      const { shot, frames } = item;
      const shotT0 = nowMs();
      studio.loadShot(shot);
      const loadMs = roundMs(nowMs() - shotT0);
      const hooksCalled = studio.realmHistory.length
        ? studio.realmHistory[studio.realmHistory.length - 1].called : [];
      report.realmHooksCalled = hooksCalled;

      let shotRenderMs = 0;
      let shotEncodeMs = 0;
      for (let i = 0; i < frames; i++) {
        if (pipeState.error) throw pipeState.error;
        if (child.exitCode !== null) {
          throw new RenderError(`ffmpeg exited early (code ${child.exitCode}): ${summarizeStderr(stderrState.tail)}`, 'FFMPEG_EXIT');
        }
        if (shot.camera && shot.cameraEnd) {
          const progress = frames <= 1 ? 1 : i / (frames - 1);
          studio.applyShotCamera(shot, progress);
        }
        const t = shot.start + i / renderOpts.fps;
        const r0 = nowMs();
        studio.renderAt(t);
        const r1 = nowMs();
        const png = studio.encodePng();
        const r2 = nowMs();
        shotRenderMs += (r1 - r0);
        shotEncodeMs += (r2 - r1);
        await writeFrameWithBackpressure(child.stdin, png, pipeState);
        if ((i & 7) === 0) sampleRss();
        if (typeof options.onProgress === 'function') {
          options.onProgress({ shotIndex: item.index, frameInShot: i, framesInShot: frames, totalDone: report.shots.reduce((a, s) => a + s.frames, 0) + i + 1, totalFrames, scene: shot.scene });
        }
      }
      const shotEntry = Object.assign({
        index: item.index,
        frames: frames,
        plannedFrames: item.plannedFrames,
        truncated: item.truncated,
        realmHooksCalled: hooksCalled,
        timings: {
          loadMs: loadMs,
          renderMs: roundMs(shotRenderMs),
          pngEncodeMs: roundMs(shotEncodeMs),
          totalMs: roundMs(nowMs() - shotT0)
        }
      }, shotMetaReport(shot));
      report.shots.push(shotEntry);
      if (shot.camera && shot.cameraEnd) {
        report.cameraEasing.push({ shot: item.index, from: shot.camera, to: shot.cameraEnd, easing: shot.cameraEasing });
      }
      if (typeof options.onShot === 'function') options.onShot(shotEntry);
    }

    child.stdin.end();
    const exit = await exitPromise;
    if (pipeState.error) throw pipeState.error;
    if (exit.spawnError) throw pipeState.error || new RenderError(`Failed to start ffmpeg: ${exit.spawnError.message}`, 'FFMPEG_SPAWN');
    if (exit.code !== 0) {
      throw new RenderError(`ffmpeg exited with code ${exit.code}${exit.signal ? ` (signal ${exit.signal})` : ''}: ${summarizeStderr(stderrState.tail)}`, 'FFMPEG_EXIT');
    }
    const st = fs.statSync(tmpOut);
    if (!st.isFile() || st.size === 0) throw new RenderError('ffmpeg produced an empty file.', 'FFMPEG_OUTPUT');
    fs.renameSync(tmpOut, absOut);
    report.ok = true;
    report.bytes = st.size;
  } catch (e) {
    failure = e;
    try { child.stdin.destroy(); } catch (_e2) { /* ignore */ }
    try { child.kill('SIGKILL'); } catch (_e2) { /* ignore */ }
    await exitPromise.catch(() => {});
    try { fs.unlinkSync(tmpOut); } catch (_e2) { /* ignore */ }
  }

  sampleRss();
  const totalMs = roundMs(nowMs() - t0);
  report.timings = {
    totalMs,
    setupMs: env.info.setupMs,
    engineLoadMs: env.info.engineLoadMs,
    assetLoadMs: env.info.assetLoadMs,
    studioInitMs: env.info.studioInitMs,
    framesPerSecond: totalMs > 0 ? Math.round((totalFrames / (totalMs / 1000)) * 100) / 100 : 0,
    peakRssMB: Math.round((peakRss / (1024 * 1024)) * 10) / 10
  };
  Object.assign(report, envReport);

  if (failure) {
    failure.report = report;
    throw failure;
  }
  return report;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `atlas-render ${VERSION} — offline native movie renderer for Atlas JS pixel studio

USAGE
  node render.cjs png   (--reel <reel.json> --shot <index> | --scene <id> [--district])
                        [--frame <n> | --time <sceneSeconds>] --out <file.png> [options]
  node render.cjs video --reel <reel.json> --out <file.mp4> [options]
  node render.cjs validate <reel.json>
  node render.cjs info
  node render.cjs list
  node render.cjs help

COMMON OPTIONS
  --width <px>            Frame width, even integer 64..3840 (default 1280)
  --height <px>           Frame height, even integer 64..2160 (default 720)
  --fps <n>               Frames per second, 1..120 (default 30)
  --report <file.json>    Write a JSON report with per-shot timings
  --quiet                 Suppress human progress lines (errors still go to stderr)

PNG OPTIONS
  --shot <index>          Shot index in the reel (default 0)
  --frame <n>             Zero-based frame inside the shot (default 0)
  --time <seconds>        Absolute simulation/scene time (overrides --frame)
  --scene <id>            Build a single shot directly instead of --reel
  --district              With --scene canal_district_base, load Atlas/examples/district.json
  --links                 Enable link overlay (default off, same as takes.py)
  --camera <x,y,zoom>     Manual camera pose (disables auto camera)
  --camera-end <x,y,z>    Optional manual camera destination eased across the shot
  --camera-easing <name>  smooth|linear|easeIn|easeOut|easeInOut|hold (alias: --easing)
  --realm <name>          tide|ember|star (default tide; passed to opts.realm + setRealm if present)
  --length <seconds>      Shot length when building a direct --scene shot (default 1)

VIDEO OPTIONS
  --crf <0..51>           x264 CRF quality (default 19)
  --preset <name>         x264 preset (default veryfast)
  --threads <n>           ffmpeg/x264 threads (default 2)
  --max-frames <n>        Stop after n total frames (bounded smoke renders)
  --shots <a,b,...>       Render only these shot indices (in the given order)

OUTPUT
  Silent H.264 MP4 (yuv420p, faststart, -an). PNG output is a full-quality frame.
  Atlas/ and neon/ are read-only; outputs inside them are refused.

EXAMPLES
  node render.cjs png --reel examples/short-film.json --shot 0 --out out/single.png
  node render.cjs png --scene river_works --time 5.5 --camera 251,297,2.4 --realm tide --out out/river.png
  node render.cjs video --reel examples/short-film.json --out out/short-film.mp4
  node render.cjs validate ../Atlas/examples/reel.json
  node render.cjs info
`;

const COMMON_FLAGS = ['help', 'report', 'quiet'];
const COMMAND_FLAGS = {
  png: new Set([...COMMON_FLAGS, 'reel', 'scene', 'shot', 'frame', 'time', 'out', 'width', 'height', 'fps', 'district', 'links', 'camera', 'camera-end', 'camera-easing', 'easing', 'length', 'realm']),
  video: new Set([...COMMON_FLAGS, 'reel', 'out', 'width', 'height', 'fps', 'crf', 'preset', 'threads', 'max-frames', 'shots']),
  validate: new Set([...COMMON_FLAGS, 'reel', 'fps']),
  info: new Set([...COMMON_FLAGS]),
  list: new Set([...COMMON_FLAGS]),
  help: new Set([...COMMON_FLAGS])
};
for (const alias of ['reelcmd', 'film', 'mp4']) COMMAND_FLAGS[alias] = COMMAND_FLAGS.video;
COMMAND_FLAGS.scenarios = COMMAND_FLAGS.list;
COMMAND_FLAGS['reel'] = COMMAND_FLAGS.video;

function parseCliArgs(argv) {
  const args = argv.slice();
  let command = 'help';
  if (args.length && !args[0].startsWith('-')) command = args.shift();
  const flags = {};
  const booleans = new Set(['district', 'links', 'quiet', 'help']);
  const numeric = new Set(['shot', 'frame', 'time', 'width', 'height', 'fps', 'crf', 'threads', 'max-frames', 'length']);
  const allowed = COMMAND_FLAGS[command] || null;
  while (args.length) {
    const token = args.shift();
    if (token === '-h' || token === '--help') { flags.help = true; continue; }
    if (!token.startsWith('--')) {
      if (command === 'validate' && flags._reel === undefined) { flags._reel = token; continue; }
      throw new RenderError(`Unexpected argument: ${token}`, 'BAD_ARGS');
    }
    const eq = token.indexOf('=');
    const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    const inline = eq >= 0 ? token.slice(eq + 1) : null;
    if (!/^[a-z][a-z0-9-]*$/.test(key)) throw new RenderError(`Invalid option: --${key}`, 'BAD_ARGS');
    if (allowed && !allowed.has(key)) throw new RenderError(`Option --${key} is not valid for command "${command}".`, 'BAD_ARGS');
    if (booleans.has(key)) {
      let val = true;
      if (inline !== null) {
        if (inline === 'true' || inline === '1') val = true;
        else if (inline === 'false' || inline === '0') val = false;
        else throw new RenderError(`Option --${key} expects true/false.`, 'BAD_ARGS');
      }
      flags[key] = val;
      continue;
    }
    let value = inline;
    if (value === null) {
      if (!args.length) throw new RenderError(`Option --${key} requires a value.`, 'BAD_ARGS');
      value = args.shift();
    }
    if (numeric.has(key)) {
      const n = Number(value);
      if (value === '' || !Number.isFinite(n)) throw new RenderError(`Option --${key} expects a number, got ${JSON.stringify(value)}.`, 'BAD_ARGS');
      flags[key] = n;
    } else {
      flags[key] = value;
    }
  }
  return { command, flags };
}

function parsePoseFlag(text, label) {
  if (typeof text !== 'string') throw new RenderError(`Option --${label} expects "x,y,zoom".`, 'BAD_ARGS');
  const parts = text.split(',').map(s => s.trim());
  if (parts.length !== 3 || parts.some(p => p === '' || !Number.isFinite(Number(p)))) {
    throw new RenderError(`Option --${label} expects three numbers "x,y,zoom".`, 'BAD_ARGS');
  }
  return parts.map(Number);
}

function parseShotIndices(text) {
  if (typeof text !== 'string' || !text.trim()) throw new RenderError('Option --shots expects comma-separated indices.', 'BAD_ARGS');
  const parts = text.split(',').map(s => s.trim());
  const out = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) throw new RenderError(`Invalid shot index "${p}" in --shots.`, 'BAD_ARGS');
    out.push(Number(p));
  }
  return out;
}

function logLine(flags, msg) {
  if (!flags.quiet) console.log(msg);
}

async function writeReportIfRequested(reportPath, report) {
  if (!reportPath) return;
  const abs = assertSafeOutputPath(reportPath);
  writeFileAtomic(abs, JSON.stringify(report, null, 2) + '\n');
}

async function cmdValidate(flags) {
  const reelPath = flags.reel || flags._reel;
  if (!reelPath) throw new RenderError('validate requires a reel JSON path.', 'BAD_ARGS');
  const config = readBuildConfig();
  const engine = loadTrustedEngine(config);
  const fps = flags.fps === undefined ? RENDER_DEFAULTS.fps : Number(flags.fps);
  const reel = loadReelFile(reelPath, engine, { fps });
  const report = {
    ok: true,
    reel: reel.path,
    shots: reel.shots.map((s, i) => Object.assign({ index: i, frames: reel.framesPerShot[i] }, shotMetaReport(s))),
    totalShots: reel.shots.length,
    totalFrames: reel.totalFrames,
    durationSeconds: Math.round((reel.totalFrames / fps) * 1000) / 1000,
    fps
  };
  logLine(flags, `VALID ${reel.path}: ${reel.shots.length} shots, ${reel.totalFrames} frames @ ${fps} fps (${report.durationSeconds}s)`);
  for (const s of report.shots) {
    logLine(flags, `  [${s.index}] scene=${s.scene}${s.district ? ' district' : ''} start=${s.start} length=${s.length} frames=${s.frames} links=${s.links} realm=${s.realm} camera=${s.camera ? s.camera.join(',') : 'auto'}${s.cameraEnd ? ` -> ${s.cameraEnd.join(',')} (${s.cameraEasing})` : ''}`);
  }
  await writeReportIfRequested(flags.report, report);
  return report;
}

async function cmdInfo(flags) {
  const t0 = nowMs();
  const config = readBuildConfig();
  const engine = loadTrustedEngine(config);
  const assets = await loadTrustedAssets(config);
  let ffmpegVersion = null;
  try {
    const { spawnSync } = require('child_process');
    const r = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', shell: false, timeout: 5000 });
    if (r.status === 0) ffmpegVersion = (r.stdout || '').split('\n')[0].trim();
  } catch (_e) { /* optional */ }
  const report = Object.assign({
    ok: true,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    canvasModule: require('@napi-rs/canvas/package.json').version,
    ffmpeg: ffmpegVersion,
    timings: { totalMs: roundMs(nowMs() - t0), engineLoadMs: engine.loadMs, assetLoadMs: assets.loadMs }
  }, engineReport(engine, {
    modules: engine.moduleList,
    excludedModules: config.excludedModules,
    assets: assets.assetsInfo,
    realmHooks: engine.realmHooks.map(h => h.label),
    applyEasingFromSim: engine.hasApplyEasing
  }));
  logLine(flags, `atlas-render ${VERSION}  node ${process.version}  @napi-rs/canvas ${report.canvasModule}`);
  logLine(flags, `ffmpeg: ${ffmpegVersion || 'not found'}`);
  logLine(flags, `engine modules (${engine.moduleList.length}): ${engine.moduleList.map(m => m.file).join(', ')}`);
  logLine(flags, `excluded: ${config.excludedModules.join(', ') || '(none)'}`);
  logLine(flags, `assets (${assets.assetsInfo.length}): ${assets.assetsInfo.map(a => `${a.key} ${a.width}x${a.height}`).join(', ')}`);
  logLine(flags, `realm hooks: ${engine.realmHooks.map(h => h.label).join(', ') || '(none in current engine; opts.realm still passed)'}`);
  logLine(flags, `camera easings: ${engine.easings.join(', ')}`);
  await writeReportIfRequested(flags.report, report);
  return report;
}

async function cmdList(flags) {
  const config = readBuildConfig();
  const engine = loadTrustedEngine(config);
  const list = engine.Scenarios.listScenarios();
  logLine(flags, `Scenarios (${list.length}):`);
  for (const s of list) {
    logLine(flags, `  ${s.id.padEnd(22)} ${String(s.duration).padStart(5)}s  ${s.theme.padEnd(12)} groups=${s.groups} structures=${s.structures} cameraKeys=${s.cameraKeys}  ${s.name}`);
  }
  logLine(flags, `  ${DISTRICT_SCENE_ID.padEnd(22)} (import) via "district": true (Atlas/examples/district.json)`);
  return { ok: true, scenarios: list, district: DISTRICT_SCENE_ID };
}

async function cmdPng(flags) {
  if (!flags.out) throw new RenderError('png requires --out <file.png>.', 'BAD_ARGS');
  if (!/\.png$/i.test(flags.out)) throw new RenderError('PNG output path must end with .png.', 'BAD_OUTPUT');
  const renderOpts = normalizeRenderOptions({
    width: flags.width, height: flags.height, fps: flags.fps
  });

  let shot;
  let frameOpt;
  let timeOpt;
  let sourcePath = '(direct)';
  if (flags.reel) {
    const directOnly = ['scene', 'district', 'links', 'camera', 'camera-end', 'camera-easing', 'easing', 'length', 'realm'];
    const bad = directOnly.filter(k => flags[k] !== undefined);
    if (bad.length) throw new RenderError(`${bad.length === 1 ? 'Option' : 'Options'} ${bad.map(k => '--' + k).join(', ')} ${bad.length === 1 ? 'is' : 'are'} only valid with --scene, not --reel.`, 'BAD_ARGS');
    const config = readBuildConfig();
    const engine = loadTrustedEngine(config);
    const reel = loadReelFile(flags.reel, engine, { fps: renderOpts.fps });
    const idx = flags.shot === undefined ? 0 : flags.shot;
    if (!Number.isInteger(idx) || idx < 0 || idx >= reel.shots.length) {
      throw new ValidationError([{ path: 'shot', message: `shot index must be an integer in [0, ${reel.shots.length - 1}].` }]);
    }
    shot = reel.shots[idx];
    sourcePath = `${reel.path}#${idx}`;
    frameOpt = flags.frame;
    timeOpt = flags.time;
  } else {
    if (flags.shot !== undefined) throw new RenderError('Option --shot requires --reel.', 'BAD_ARGS');
    if (!flags.scene) throw new RenderError('png requires either --reel <file> [--shot <i>] or --scene <id>.', 'BAD_ARGS');
    const config = readBuildConfig();
    const engine = loadTrustedEngine(config);
    const rawShot = {
      scene: flags.scene,
      district: !!flags.district,
      links: !!flags.links,
      start: 0,
      length: flags.length === undefined ? 1 : flags.length
    };
    if (flags.realm !== undefined) rawShot.realm = flags.realm;
    if (flags.camera !== undefined) rawShot.camera = parsePoseFlag(flags.camera, 'camera');
    if (flags['camera-end'] !== undefined) rawShot.cameraEnd = parsePoseFlag(flags['camera-end'], 'camera-end');
    const easing = flags['camera-easing'] !== undefined ? flags['camera-easing'] : flags.easing;
    if (easing !== undefined) rawShot.cameraEasing = easing;
    const res = validateShot(rawShot, 0, engine);
    if (!res.ok) throw new ValidationError(res.errors);
    shot = res.shot;
    timeOpt = flags.time;
    frameOpt = flags.frame;
  }

  // Disallow mixing --frame and --time.
  if (frameOpt !== undefined && timeOpt !== undefined) {
    throw new RenderError('Specify either --frame or --time, not both.', 'BAD_ARGS');
  }

  const t0 = nowMs();
  const report = await renderPngForShot(shot, flags.out, {
    width: renderOpts.width, height: renderOpts.height, fps: renderOpts.fps,
    frame: frameOpt, time: timeOpt
  });
  report.source = sourcePath;
  await writeReportIfRequested(flags.report, report);
  logLine(flags, `PNG ${report.output} ${report.width}x${report.height} scene=${report.shot.scene}${report.shot.district ? ' (district)' : ''} t=${report.time.toFixed(3)}s realm=${report.realm} bytes=${report.bytes}`);
  logLine(flags, `timings: total=${report.timings.totalMs}ms engine=${report.timings.engineLoadMs}ms assets=${report.timings.assetLoadMs}ms`);
  return report;
}

async function cmdVideo(flags) {
  if (!flags.reel) throw new RenderError('video requires --reel <reel.json>.', 'BAD_ARGS');
  if (!flags.out) throw new RenderError('video requires --out <file.mp4>.', 'BAD_ARGS');
  const renderOpts = normalizeRenderOptions({
    width: flags.width, height: flags.height, fps: flags.fps,
    crf: flags.crf, preset: flags.preset, threads: flags.threads
  });
  const config = readBuildConfig();
  const engine = loadTrustedEngine(config);
  const reel = loadReelFile(flags.reel, engine, { fps: renderOpts.fps });
  const shotIndices = flags.shots !== undefined ? parseShotIndices(flags.shots) : undefined;
  if (shotIndices) {
    for (const idx of shotIndices) {
      if (idx >= reel.shots.length) throw new ValidationError([{ path: 'shots', message: `Shot index out of range: ${idx} (reel has ${reel.shots.length}).` }]);
    }
  }

  logLine(flags, `Rendering ${reel.path} -> ${flags.out} (${renderOpts.width}x${renderOpts.height} @ ${renderOpts.fps}fps, silent H.264)`);
  const report = await renderReelToVideo(reel, flags.out, {
    width: renderOpts.width, height: renderOpts.height, fps: renderOpts.fps,
    crf: renderOpts.crf, preset: renderOpts.preset, threads: renderOpts.threads,
    maxFrames: flags['max-frames'], shotIndices,
    onShot: (s) => {
      logLine(flags, `  shot ${s.index} ${s.scene}${s.district ? ' [district]' : ''} frames=${s.frames}/${s.plannedFrames} realm=${s.realm} camera=${s.camera ? s.camera.join(',') : 'auto'}${s.cameraEnd ? ` ->eased(${s.cameraEasing})` : ''} load=${s.timings.loadMs}ms render=${s.timings.renderMs}ms png=${s.timings.pngEncodeMs}ms`);
    }
  });
  await writeReportIfRequested(flags.report, report);
  logLine(flags, `MP4 ${report.output} frames=${report.totalFrames} bytes=${report.bytes}${report.truncated ? ' (truncated)' : ''}`);
  logLine(flags, `timings: total=${report.timings.totalMs}ms setup=${report.timings.setupMs}ms avg=${report.timings.framesPerSecond}fps peakRss=${report.timings.peakRssMB}MB`);
  return report;
}

async function main(argv) {
  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (e) {
    console.error(`atlas-render: ${e.message}`);
    console.error('Run "node render.cjs help" for usage.');
    process.exitCode = 2;
    return;
  }
  const { command, flags } = parsed;
  if (flags.help || command === 'help') {
    console.log(HELP.trim());
    return;
  }
  try {
    switch (command) {
      case 'png': await cmdPng(flags); break;
      case 'video':
      case 'reel':
      case 'film':
      case 'mp4': await cmdVideo(flags); break;
      case 'validate': await cmdValidate(flags); break;
      case 'info': await cmdInfo(flags); break;
      case 'list':
      case 'scenarios': await cmdList(flags); break;
      default:
        throw new RenderError(`Unknown command "${command}". Run "node render.cjs help" for usage.`, 'BAD_ARGS');
    }
  } catch (e) {
    const isValidation = e instanceof ValidationError;
    console.error(`atlas-render: ${isValidation ? 'invalid input' : 'error'}: ${e.message}`);
    if (e.report) {
      try {
        const pathMod = require('path');
        const dir = pathMod.join(NATIVE_DIR, 'out');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(pathMod.join(dir, 'last-failure-report.json'), JSON.stringify(e.report, null, 2) + '\n');
      } catch (_e2) { /* best effort */ }
    }
    process.exitCode = 1;
  }
}

module.exports = {
  VERSION,
  RENDER_DEFAULTS,
  REALMS,
  DEFAULT_REALM,
  DISTRICT_SCENE_ID,
  RenderError,
  ValidationError,
  parsePyStringList,
  readBuildConfig,
  isTrustedModuleFilename,
  isTrustedAssetFilename,
  loadTrustedEngine,
  loadTrustedAssets,
  loadDistrictScene,
  fallbackApplyEasing,
  validatePose,
  validateShot,
  validateReel,
  loadReelFile,
  normalizeRenderOptions,
  NativeStudio,
  createEnvironment,
  renderPngForShot,
  renderReelToVideo,
  ffmpegArgs,
  assertSafeOutputPath,
  parseCliArgs,
  parsePoseFlag,
  parseShotIndices,
  main
};

if (require.main === module) {
  main(process.argv.slice(2));
}
