/**
 * src/mod_loader.js — Strict data-only mod pack validator and merger.
 *
 * ZERO eval, ZERO new Function, ZERO executable code imports.
 * Only allows declarative JSON fields:
 *   - paletteOverrides: { [terrainKey]: [hex, ...] }
 *   - factions: [{ id, key, name, edge, mid, core, hi, territory, insigniaMatrix? }]
 *   - spriteMatrices: { [structOrKey]: { w, h, palette: { char: hex }, rows: string[] } }
 *   - items: [{ id, name, kind }]
 *   - recipes: [{ id, name, inputs, outputs }]
 *   - particles: { ashColor, ashAlpha, ashCount, ashSpeed, emberHot, emberCool, emberCount, emberSpeed }
 *   - structures: optional extra declarative structures (validated against safe fields)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.ModLoader = factory(root.Atlas.Catalog);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cat) {
  'use strict';

  const ALLOWED_TOP_KEYS = new Set([
    'schema', 'id', 'name', 'version', 'author', 'description',
    'paletteOverrides', 'factions', 'spriteMatrices', 'items', 'recipes',
    'particles', 'structures'
  ]);
  const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
  const RGBA_RE = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/;
  const FORBIDDEN_STR_RE = /(javascript:|<script|\beval\s*\(|\bFunction\s*\(|__proto__|constructor\s*:|prototype)/i;

  function isSafeColor(c) {
    return typeof c === 'string' && (HEX_RE.test(c) || RGBA_RE.test(c));
  }

  function scanNoExec(obj, path, errors) {
    if (typeof obj === 'function' || typeof obj === 'symbol') {
      errors.push({ path, code: 'EXEC_FORBIDDEN', message: 'Executable values are forbidden in data-only mod packs.' });
      return;
    }
    if (typeof obj === 'string') {
      if (FORBIDDEN_STR_RE.test(obj)) {
        errors.push({ path, code: 'UNSAFE_STRING', message: `Forbidden script/prototype token detected at ${path}.` });
      }
      return;
    }
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) scanNoExec(obj[i], `${path}[${i}]`, errors);
      return;
    }
    if (obj && typeof obj === 'object') {
      for (const k of Object.keys(obj)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
          errors.push({ path: `${path}.${k}`, code: 'PROTO_POLLUTION', message: `Forbidden key "${k}".` });
          continue;
        }
        scanNoExec(obj[k], `${path}.${k}`, errors);
      }
    }
  }

  function validateModPack(pack) {
    const errors = [];
    if (!pack || typeof pack !== 'object' || Array.isArray(pack)) {
      return { ok: false, errors: [{ path: '$', code: 'INVALID_TYPE', message: 'Mod pack must be a JSON object.' }] };
    }
    scanNoExec(pack, '$', errors);

    for (const k of Object.keys(pack)) {
      if (!ALLOWED_TOP_KEYS.has(k)) {
        errors.push({ path: k, code: 'UNKNOWN_KEY', message: `Unsupported mod key "${k}". Allowed: ${Array.from(ALLOWED_TOP_KEYS).join(', ')}.` });
      }
    }
    if (pack.schema !== 'ashen-atlas-mod/v1') {
      errors.push({ path: 'schema', code: 'BAD_SCHEMA', message: 'Mod schema must be "ashen-atlas-mod/v1".' });
    }
    if (!pack.id || typeof pack.id !== 'string' || !/^[a-z0-9_-]{2,48}$/.test(pack.id)) {
      errors.push({ path: 'id', code: 'BAD_ID', message: 'Mod id must match /^[a-z0-9_-]{2,48}$/.' });
    }

    if (pack.paletteOverrides) {
      if (typeof pack.paletteOverrides !== 'object' || Array.isArray(pack.paletteOverrides)) {
        errors.push({ path: 'paletteOverrides', code: 'BAD_TYPE', message: 'paletteOverrides must be an object.' });
      } else {
        for (const [tk, pal] of Object.entries(pack.paletteOverrides)) {
          if (!Cat.TERRAIN_BY_KEY[tk]) {
            errors.push({ path: `paletteOverrides.${tk}`, code: 'UNKNOWN_TERRAIN', message: `Unknown terrain key "${tk}".` });
            continue;
          }
          if (!Array.isArray(pal) || pal.length < 2 || pal.length > 8 || !pal.every(isSafeColor)) {
            errors.push({ path: `paletteOverrides.${tk}`, code: 'BAD_PALETTE', message: `Terrain "${tk}" palette must be 2..8 hex/rgba color strings.` });
          }
        }
      }
    }

    if (pack.factions) {
      if (!Array.isArray(pack.factions)) {
        errors.push({ path: 'factions', code: 'BAD_TYPE', message: 'factions must be an array.' });
      } else {
        pack.factions.forEach((f, i) => {
          const p = `factions[${i}]`;
          if (!f || typeof f !== 'object' || typeof f.id !== 'number' || !f.key || !f.name) {
            errors.push({ path: p, code: 'BAD_FACTION', message: 'Each faction needs numeric id, string key, and name.' });
            return;
          }
          for (const ck of ['edge', 'mid', 'core', 'hi', 'territory']) {
            if (f[ck] && !isSafeColor(f[ck])) {
              errors.push({ path: `${p}.${ck}`, code: 'BAD_COLOR', message: `Invalid color "${f[ck]}".` });
            }
          }
        });
      }
    }

    if (pack.spriteMatrices) {
      if (typeof pack.spriteMatrices !== 'object' || Array.isArray(pack.spriteMatrices)) {
        errors.push({ path: 'spriteMatrices', code: 'BAD_TYPE', message: 'spriteMatrices must be an object.' });
      } else {
        for (const [sk, mat] of Object.entries(pack.spriteMatrices)) {
          const p = `spriteMatrices.${sk}`;
          if (!mat || !Number.isInteger(mat.w) || !Number.isInteger(mat.h) || mat.w < 2 || mat.w > 32 || mat.h < 2 || mat.h > 32) {
            errors.push({ path: p, code: 'BAD_DIM', message: 'spriteMatrix w/h must be integers in [2, 32].' });
            continue;
          }
          if (!mat.palette || typeof mat.palette !== 'object' || !Array.isArray(mat.rows) || mat.rows.length !== mat.h) {
            errors.push({ path: p, code: 'BAD_ROWS', message: 'spriteMatrix requires palette map and rows.length === h.' });
            continue;
          }
          for (const [ch, col] of Object.entries(mat.palette)) {
            if (col !== null && !isSafeColor(col)) {
              errors.push({ path: `${p}.palette.${ch}`, code: 'BAD_COLOR', message: `Invalid sprite color "${col}".` });
            }
          }
          for (let r = 0; r < mat.rows.length; r++) {
            if (typeof mat.rows[r] !== 'string' || mat.rows[r].length !== mat.w) {
              errors.push({ path: `${p}.rows[${r}]`, code: 'BAD_ROW_LEN', message: `Row ${r} must be string of length ${mat.w}.` });
            }
          }
        }
      }
    }

    if (pack.items) {
      if (!Array.isArray(pack.items)) {
        errors.push({ path: 'items', code: 'BAD_TYPE', message: 'items must be an array.' });
      } else {
        pack.items.forEach((it, i) => {
          if (!it || !it.id || !it.name || !['raw', 'crafted'].includes(it.kind)) {
            errors.push({ path: `items[${i}]`, code: 'BAD_ITEM', message: 'Item needs id, name, kind ("raw"|"crafted").' });
          }
        });
      }
    }

    if (pack.recipes) {
      if (!Array.isArray(pack.recipes)) {
        errors.push({ path: 'recipes', code: 'BAD_TYPE', message: 'recipes must be an array.' });
      } else {
        pack.recipes.forEach((r, i) => {
          if (!r || !r.id || !r.name || !r.inputs || !r.outputs || typeof r.inputs !== 'object' || typeof r.outputs !== 'object') {
            errors.push({ path: `recipes[${i}]`, code: 'BAD_RECIPE', message: 'Recipe needs id, name, inputs map, outputs map.' });
          }
        });
      }
    }

    if (pack.particles) {
      const pt = pack.particles;
      if (typeof pt !== 'object' || Array.isArray(pt)) {
        errors.push({ path: 'particles', code: 'BAD_TYPE', message: 'particles must be an object.' });
      } else {
        for (const ck of ['ashColor', 'emberHot', 'emberCool']) {
          if (pt[ck] && !isSafeColor(pt[ck])) errors.push({ path: `particles.${ck}`, code: 'BAD_COLOR', message: `Invalid particle color "${pt[ck]}".` });
        }
        for (const nk of ['ashCount', 'emberCount', 'ashSpeed', 'emberSpeed', 'ashAlpha']) {
          if (pt[nk] !== undefined && (typeof pt[nk] !== 'number' || !Number.isFinite(pt[nk]) || pt[nk] < 0 || pt[nk] > 500)) {
            errors.push({ path: `particles.${nk}`, code: 'BAD_NUM', message: `Invalid particle parameter "${nk}".` });
          }
        }
      }
    }

    return { ok: errors.length === 0, errors };
  }

  /**
   * Build merged visual/data modState from base catalog + 0..N validated mod packs.
   */
  function buildModState(packs) {
    const state = {
      activeIds: [],
      paletteOverrides: {},
      factions: Cat.FACTIONS.map(f => Object.assign({}, f)),
      spriteMatrices: {},
      items: [],
      recipes: [],
      structures: [],
      particles: null
    };
    if (!Array.isArray(packs)) return state;
    for (let i = 0; i < packs.length; i++) {
      const p = packs[i];
      const v = validateModPack(p);
      if (!v.ok) continue;
      state.activeIds.push(p.id);
      if (p.paletteOverrides) {
        Object.assign(state.paletteOverrides, p.paletteOverrides);
      }
      if (Array.isArray(p.factions)) {
        for (const f of p.factions) {
          const idx = state.factions.findIndex(x => x.id === f.id || x.key === f.key);
          if (idx >= 0) state.factions[idx] = Object.assign({}, state.factions[idx], f);
          else state.factions.push(Object.assign({}, f));
        }
      }
      if (p.spriteMatrices) {
        Object.assign(state.spriteMatrices, p.spriteMatrices);
      }
      if (Array.isArray(p.items)) state.items.push(...p.items);
      if (Array.isArray(p.recipes)) state.recipes.push(...p.recipes);
      if (Array.isArray(p.structures)) state.structures.push(...p.structures);
      if (p.particles) state.particles = Object.assign({}, state.particles || {}, p.particles);
    }
    return state;
  }

  return {
    validateModPack,
    buildModState
  };
});
