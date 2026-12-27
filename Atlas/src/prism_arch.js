/**
 * src/prism_arch.js — Kiln & Tide Modular Architecture & Ship Surface Renderer
 *
 * Dual-environment UMD module (Browser: window.Atlas.PrismArch, Node: module.exports).
 * Pure Canvas 2D API only (Skia-compatible): zero DOM, zero ctx.filter, zero Math.random,
 * zero wall clock, zero network calls.
 *
 * Visual grammar (Atlas Forge W5 "Kiln & Tide"):
 *   - Shared upper-left (NW) key light
 *   - Two-pixel stepped offset shadows (+2,+2 / +2,+3)
 *   - Recurring split lozenge inlays & paired offset notches
 *   - Jade highlights (#6EE4D2) against black plum key lines (#160F1D)
 *   - Soot-hugged warm/jade slit light sources; focal white extremely rare
 *   - Neighbor-aware connected masonry, battlements, crenel shadows, roof ribs,
 *     ridge caps, dormer chimneys, staggered awnings, buttressed gates,
 *     swallowtail pennants, and distinct realm themes ('tide', 'ember', 'star').
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.PrismArch = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CELL_PX = 8;
  const TAU = Math.PI * 2;

  // ---------------------------------------------------------------------------
  // Pure Deterministic Helpers & Color Utilities
  // ---------------------------------------------------------------------------

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function posmod(n, m) {
    return ((n % m) + m) % m;
  }

  function hashInt(x, y, seed) {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul((seed || 0) | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function hash2(x, y, seed) {
    return hashInt(x, y, seed) / 4294967296;
  }

  function parseRGB(hex, fallback) {
    if (Array.isArray(hex) && hex.length >= 3) return [hex[0] | 0, hex[1] | 0, hex[2] | 0];
    if (typeof hex !== 'string') return fallback || [120, 120, 130];
    let s = hex.trim();
    if (s[0] === '#') s = s.slice(1);
    if (s.length === 3) {
      return [
        parseInt(s[0] + s[0], 16) || 0,
        parseInt(s[1] + s[1], 16) || 0,
        parseInt(s[2] + s[2], 16) || 0
      ];
    }
    if (s.length >= 6) {
      return [
        parseInt(s.slice(0, 2), 16) || 0,
        parseInt(s.slice(2, 4), 16) || 0,
        parseInt(s.slice(4, 6), 16) || 0
      ];
    }
    return fallback || [120, 120, 130];
  }

  function rgbCss(rgb, a) {
    if (a === undefined || a >= 1) {
      return 'rgb(' + (rgb[0] | 0) + ',' + (rgb[1] | 0) + ',' + (rgb[2] | 0) + ')';
    }
    return 'rgba(' + (rgb[0] | 0) + ',' + (rgb[1] | 0) + ',' + (rgb[2] | 0) + ',' + a.toFixed(3) + ')';
  }

  function lerpRGB(a, b, t) {
    const it = 1 - t;
    return [
      clamp(Math.round(a[0] * it + b[0] * t), 0, 255),
      clamp(Math.round(a[1] * it + b[1] * t), 0, 255),
      clamp(Math.round(a[2] * it + b[2] * t), 0, 255)
    ];
  }

  function shadeRGB(rgb, f) {
    return [
      clamp(Math.round(rgb[0] * f), 0, 255),
      clamp(Math.round(rgb[1] * f), 0, 255),
      clamp(Math.round(rgb[2] * f), 0, 255)
    ];
  }

  function normalizeRealm(name) {
    const s = String(name || 'tide').trim().toLowerCase();
    if (s === 'ember' || s === 'ember_rift' || s === 'emberrift' || s === 'kiln') return 'ember';
    if (s === 'star' || s === 'star_salt' || s === 'starsalt' || s === 'salt' || s === 'orbital') return 'star';
    return 'tide';
  }

  // ---------------------------------------------------------------------------
  // Realm Architectural Palettes (distinct stone, roof, timber, soot, inlay)
  // ---------------------------------------------------------------------------

  const REALM_PALETTES = {
    tide: {
      id: 'tide',
      ink: '#15111E',          // black plum key line
      shadow: 'rgba(14,10,22,0.56)',
      shadowDeep: 'rgba(10,7,18,0.70)',
      soot: '#1E1924',
      stoneDeep: '#243538',
      stoneDark: '#31494A',
      stoneMid: '#4E6B67',
      stoneLit: '#7A9687',
      stoneRim: '#A5B69A',
      mortar: '#1E2C30',
      roadBase: '#4C645E',
      roadHi: '#7D9681',
      roadLo: '#324646',
      slateBase: '#3A4D52',
      slateHi: '#627E7D',
      slateLo: '#253338',
      timberDk: '#3B2922',
      timberMid: '#6E4F37',
      timberHi: '#9C784E',
      plaster: '#A8A38A',
      plasterLo: '#7D7A67',
      roofs: ['#35584F', '#476A58', '#6D543D', '#3B4F5A'],
      awnings: ['#B88D4C', '#3F7D72', '#8A563E'],
      jade: '#6EE4D2',
      jadeDk: '#2B6E68',
      slitOuter: '#C4682E',
      slitCore: '#EBB05A',
      slitGlint: '#F8DF9C',
      ironDk: '#201B29',
      ironMid: '#46455A',
      ironHi: '#798192',
      brass: '#BE924A',
      brassHi: '#E0BA6E',
      reflA: '#8EDBD0',
      reflB: '#3F8488',
      shipHull: '#2F4649',
      shipHullHi: '#567572',
      shipHullDk: '#1E2D32',
      shipConduit: '#6EE4D2',
      shipThrusterA: '#48A9A6',
      shipThrusterB: '#95EDE0',
      shipThrusterSoot: '#181421'
    },
    ember: {
      id: 'ember',
      ink: '#180E19',          // black plum key line
      shadow: 'rgba(16,8,18,0.62)',
      shadowDeep: 'rgba(11,5,14,0.74)',
      soot: '#201319',
      stoneDeep: '#241B29',
      stoneDark: '#3A232D',
      stoneMid: '#5C3A3C',
      stoneLit: '#865A51',
      stoneRim: '#B08572',
      mortar: '#1F141D',
      roadBase: '#482F36',
      roadHi: '#7A504A',
      roadLo: '#2A1B24',
      slateBase: '#332430',
      slateHi: '#624148',
      slateLo: '#201620',
      timberDk: '#2E1A18',
      timberMid: '#5A3126',
      timberHi: '#8D5236',
      plaster: '#8E7364',
      plasterLo: '#5D4842',
      roofs: ['#6E2E2B', '#542B36', '#7A3E2A', '#3D2732'],
      awnings: ['#C45A28', '#8A302B', '#B8843E'],
      jade: '#62C7B5',
      jadeDk: '#275955',
      slitOuter: '#B83D18',
      slitCore: '#EF6426',
      slitGlint: '#FFBF55',
      ironDk: '#1D141F',
      ironMid: '#493944',
      ironHi: '#7D686E',
      brass: '#C97B36',
      brassHi: '#EEB25A',
      reflA: '#FFBF55',
      reflB: '#C4451D',
      shipHull: '#3C2A33',
      shipHullHi: '#6B484B',
      shipHullDk: '#231720',
      shipConduit: '#EF6426',
      shipThrusterA: '#DE5422',
      shipThrusterB: '#FFBF55',
      shipThrusterSoot: '#1B0F18'
    },
    star: {
      id: 'star',
      ink: '#100C1C',          // cold black plum key line
      shadow: 'rgba(9,7,20,0.62)',
      shadowDeep: 'rgba(6,4,15,0.75)',
      soot: '#181428',
      stoneDeep: '#1A1830',
      stoneDark: '#2B284B',
      stoneMid: '#484570',
      stoneLit: '#706C99',
      stoneRim: '#9C97BD',
      mortar: '#17152B',
      roadBase: '#3A365C',
      roadHi: '#6F6A96',
      roadLo: '#22203B',
      slateBase: '#2A274A',
      slateHi: '#595580',
      slateLo: '#1B1833',
      timberDk: '#241F35',
      timberMid: '#484066',
      timberHi: '#736C96',
      plaster: '#8983AC',
      plasterLo: '#5D5980',
      roofs: ['#2C294E', '#3E3969', '#25394E', '#4F4670'],
      awnings: ['#489894', '#746DA6', '#9C8A6E'],
      jade: '#6EE4D2',
      jadeDk: '#255F68',
      slitOuter: '#2B7D7D',
      slitCore: '#6EE4D2',
      slitGlint: '#C4FAF0',
      ironDk: '#141226',
      ironMid: '#3C3A5C',
      ironHi: '#7B78A6',
      brass: '#8A84B0',
      brassHi: '#B8B2D6',
      reflA: '#6EE4D2',
      reflB: '#484578',
      shipHull: '#262342',
      shipHullHi: '#514C7A',
      shipHullDk: '#16142B',
      shipConduit: '#6EE4D2',
      shipThrusterA: '#3D8C96',
      shipThrusterB: '#7CECE0',
      shipThrusterSoot: '#100C1C'
    }
  };

  function getPal(realm) {
    return REALM_PALETTES[normalizeRealm(realm)] || REALM_PALETTES.tide;
  }

  // ---------------------------------------------------------------------------
  // Shared W5 Motif Primitives: Split Lozenge, Paired Offset Notches, Shadow
  // ---------------------------------------------------------------------------

  /** Two-pixel stepped offset shadow projecting SE from upper-left key light */
  function drawSteppedShadow(ctx, x, y, w, h, col, depth) {
    const rx = Math.round(x);
    const ry = Math.round(y);
    const rw = Math.round(w);
    const rh = Math.round(h);
    const d = Math.max(2, Math.round(depth || 2));
    ctx.fillStyle = col;
    ctx.fillRect(rx + d, ry + rh, rw, d);
    ctx.fillRect(rx + rw, ry + d, d, rh);
    // Stepped inner notch at SE corner (characteristic print-like pixel shadow)
    ctx.fillRect(rx + rw, ry + rh, d - 1, d - 1);
  }

  /** Split lozenge inlay: diamond divided by 1px plum seam, NW lit, SE shadowed */
  function drawSplitLozenge(ctx, cx, cy, r, pal, accentHex, darkHex) {
    const x = Math.round(cx);
    const y = Math.round(cy);
    const rr = Math.max(2, Math.round(r));
    const acc = accentHex || pal.jade;
    const dk = darkHex || pal.jadeDk;
    const lit = lerpRGB(parseRGB(acc), [235, 240, 232], 0.25);

    // Key line silhouette
    ctx.fillStyle = pal.ink;
    ctx.fillRect(x - rr, y - 1, rr * 2 + 1, 3);
    ctx.fillRect(x - rr + 1, y - 2, Math.max(1, rr * 2 - 1), 5);
    if (rr >= 3) {
      ctx.fillRect(x - 1, y - rr, 3, rr * 2 + 1);
    }

    // Left (NW-lit) half
    ctx.fillStyle = acc;
    ctx.fillRect(x - rr + 1, y, rr - 1, 1);
    if (rr >= 3) {
      ctx.fillRect(x - rr + 2, y - 1, Math.max(1, rr - 2), 3);
      ctx.fillStyle = rgbCss(lit);
      ctx.fillRect(x - 1, y - rr + 1, 1, Math.max(1, rr - 1));
    }
    // Right (SE-shadowed) half
    ctx.fillStyle = dk;
    ctx.fillRect(x + 1, y, Math.max(1, rr - 1), 1);
    if (rr >= 3) {
      ctx.fillRect(x + 1, y - 1, Math.max(1, rr - 2), 3);
      ctx.fillRect(x + 1, y + 1, 1, Math.max(1, rr - 1));
    }
    // Center 1px vertical plum split seam
    ctx.fillStyle = pal.ink;
    ctx.fillRect(x, y - rr + 1, 1, Math.max(1, rr * 2 - 1));
  }

  /** Paired offset notches — recurring architectural incision motif */
  function drawPairedNotches(ctx, x, y, horiz, pal, hiHex) {
    const rx = Math.round(x);
    const ry = Math.round(y);
    ctx.fillStyle = pal.ink;
    if (horiz) {
      ctx.fillRect(rx, ry, 2, 1);
      ctx.fillRect(rx + 3, ry + 1, 2, 1);
      if (hiHex) {
        ctx.fillStyle = hiHex;
        ctx.fillRect(rx, ry - 1, 2, 1);
        ctx.fillRect(rx + 3, ry + 2, 1, 1);
      }
    } else {
      ctx.fillRect(rx, ry, 1, 2);
      ctx.fillRect(rx + 1, ry + 3, 1, 2);
      if (hiHex) {
        ctx.fillStyle = hiHex;
        ctx.fillRect(rx - 1, ry, 1, 2);
        ctx.fillRect(rx + 2, ry + 3, 1, 1);
      }
    }
  }

  /** Soot-hugged glowing arrow slit / furnace window */
  function drawSootSlit(ctx, x, y, w, h, pal, pulse, isJade) {
    const rx = Math.round(x);
    const ry = Math.round(y);
    const rw = Math.max(2, Math.round(w));
    const rh = Math.max(2, Math.round(h));
    // Soot apron hugging glow (keeps glow grounded & dark-rimmed)
    ctx.fillStyle = pal.soot;
    ctx.fillRect(rx - 1, ry - 1, rw + 2, rh + 2);
    const outer = isJade ? pal.jadeDk : pal.slitOuter;
    const core = isJade ? pal.jade : pal.slitCore;
    const glint = isJade ? pal.jade : pal.slitGlint;
    ctx.fillStyle = outer;
    ctx.fillRect(rx, ry, rw, rh);
    if (pulse > 0.25) {
      ctx.fillStyle = core;
      ctx.fillRect(rx, ry, Math.max(1, rw - (rw > 2 ? 1 : 0)), Math.max(1, rh - 1));
    }
    if (pulse > 0.78 && rw >= 2 && rh >= 2) {
      ctx.fillStyle = glint;
      ctx.fillRect(rx, ry, 1, 1);
    }
  }

  /** Swallowtail notched pennant with live faction colors and split lozenge crest */
  function drawPennant(ctx, x, y, fac, t, dir, wPx, hPx, realm, isKeep) {
    const pal = getPal(realm);
    const d = dir < 0 ? -1 : 1;
    const w = Math.max(10, Math.round(wPx || 16));
    const h = Math.max(6, Math.round(hPx || 8));
    const px = Math.round(x);
    const py = Math.round(y);
    const waveA = Math.sin(t * 7.2 + x * 0.08 + y * 0.06);
    const waveB = Math.sin(t * 7.2 - 1.1 + x * 0.08 + y * 0.06);
    const dy1 = waveA > 0.35 ? 1 : (waveA < -0.45 ? -1 : 0);
    const dy2 = waveB > 0.30 ? 1 : (waveB < -0.40 ? -1 : 0);

    const fMid = (fac && fac.mid) || '#4E6B67';
    const fCore = (fac && fac.core) || '#6EE4D2';
    const fHi = (fac && fac.hi) || '#D8F2E8';
    const fDark = rgbCss(shadeRGB(parseRGB(fMid), 0.62));

    ctx.save();
    ctx.translate(px, py);
    ctx.scale(d, 1);

    // Pole & finial shadow
    ctx.fillStyle = pal.shadow;
    ctx.fillRect(2, 2, 2, h + 10);
    // Iron pole with black plum outline
    ctx.fillStyle = pal.ink;
    ctx.fillRect(-1, -2, 3, h + 13);
    ctx.fillStyle = pal.ironHi;
    ctx.fillRect(0, -1, 1, h + 10);
    // Brass / jade finial lozenge
    ctx.fillStyle = isKeep ? pal.brassHi : pal.brass;
    ctx.fillRect(-1, -3, 3, 2);
    ctx.fillStyle = isKeep ? pal.jade : pal.brassHi;
    ctx.fillRect(0, -2, 1, 1);

    // Three-segment animated swallowtail banner with plum key line
    const seg1 = Math.max(3, Math.round(w * 0.38));
    const seg2 = Math.max(3, Math.round(w * 0.34));
    const seg3 = Math.max(3, w - seg1 - seg2);

    // Key line silhouette
    ctx.fillStyle = pal.ink;
    ctx.fillRect(1, -1, seg1 + 1, h + 2);
    ctx.fillRect(1 + seg1, -1 + dy1, seg2 + 1, h + 1);
    ctx.fillRect(1 + seg1 + seg2, dy2, seg3 + 1, Math.max(3, h - 1));

    // Segment 1 (nearest pole, lit crest)
    ctx.fillStyle = fCore;
    ctx.fillRect(2, 0, seg1 - 1, h);
    ctx.fillStyle = fHi;
    ctx.fillRect(2, 0, seg1 - 1, 1);
    ctx.fillStyle = fDark;
    ctx.fillRect(2, h - 2, seg1 - 1, 2);
    // Tiny paired offset notch mark near hoist
    ctx.fillStyle = pal.ink;
    ctx.fillRect(3, 2, 1, 2);
    ctx.fillRect(4, 3, 1, 2);

    // Segment 2 (mid fold shadow/light)
    ctx.fillStyle = dy1 >= 0 ? fMid : fCore;
    ctx.fillRect(1 + seg1, dy1, seg2, Math.max(3, h - 1));
    ctx.fillStyle = fHi;
    ctx.fillRect(1 + seg1, dy1, seg2, 1);
    ctx.fillStyle = fDark;
    ctx.fillRect(1 + seg1, dy1 + Math.max(2, h - 3), seg2, 2);

    // Segment 3 (swallowtail split tips!)
    const tx = 1 + seg1 + seg2;
    const tipH = Math.max(2, Math.floor((h - 2) * 0.45));
    ctx.fillStyle = fMid;
    ctx.fillRect(tx, dy2 + 1, seg3, tipH);
    ctx.fillRect(tx, dy2 + h - 2 - tipH, seg3, tipH);
    ctx.fillStyle = pal.ink; // hollow V-cut between tails
    ctx.fillRect(tx + 1, dy2 + tipH + 1, seg3, Math.max(1, h - 3 - tipH * 2));
    // Tip highlights
    ctx.fillStyle = fHi;
    ctx.fillRect(tx, dy2 + 1, seg3 - 1, 1);

    // Gold/jade trim stripe on keeps
    if (isKeep) {
      ctx.fillStyle = pal.brassHi;
      ctx.fillRect(2, Math.floor(h * 0.5) - 1, seg1 + 1, 2);
    }

    ctx.restore();
  }

  /** Soot-hugged kiln brazier / jade lantern */
  function drawBrazier(ctx, cx, cy, size, t, phaseSeed, realm) {
    const pal = getPal(realm);
    const x = Math.round(cx);
    const y = Math.round(cy);
    const r = Math.max(3, Math.round(size * 0.34));
    const pulse = 0.5 + 0.5 * Math.sin(t * 7.8 + (phaseSeed || 0));
    const isStar = normalizeRealm(realm) === 'star';

    // Soot ring hugging firelight
    ctx.fillStyle = rgbCss(parseRGB(pal.soot), 0.72);
    ctx.fillRect(x - r - 2, y - r - 2, r * 2 + 4, r * 2 + 4);
    // Warm stepped glow halo (no circular blur)
    const haloRGB = parseRGB(isStar ? pal.jade : pal.slitCore);
    ctx.fillStyle = rgbCss(haloRGB, 0.16 + 0.10 * pulse);
    ctx.fillRect(x - r - 3, y - r - 3, r * 2 + 6, r * 2 + 6);
    ctx.fillStyle = rgbCss(haloRGB, 0.28 + 0.14 * pulse);
    ctx.fillRect(x - r - 1, y - r - 1, r * 2 + 2, r * 2 + 2);

    // Iron basket frame with paired offset corner lugs
    ctx.fillStyle = pal.ink;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.fillStyle = pal.ironMid;
    ctx.fillRect(x - r + 1, y - r + 1, r * 2 - 2, r * 2 - 2);
    ctx.fillStyle = pal.ironHi;
    ctx.fillRect(x - r, y - r, 2, 1);
    ctx.fillRect(x + r - 2, y - r, 2, 1);

    // Flame tongue / crystal wick
    const fH = Math.max(2, r + (pulse > 0.5 ? 1 : 0));
    ctx.fillStyle = isStar ? pal.jadeDk : pal.slitOuter;
    ctx.fillRect(x - r + 2, y - r + 2, Math.max(2, r * 2 - 4), Math.max(2, r * 2 - 4));
    ctx.fillStyle = isStar ? pal.jade : pal.slitCore;
    ctx.fillRect(x - 1, y - fH + 1, 3, Math.max(2, fH));
    if (pulse > 0.65) {
      ctx.fillStyle = pal.slitGlint;
      ctx.fillRect(x - (pulse > 0.85 ? 1 : 0), y - fH + 2, 1, 1);
    }
  }

  // ---------------------------------------------------------------------------
  // Neighbor-Aware Masonry Topology (connects adjacent walls, towers, gates)
  // ---------------------------------------------------------------------------

  const MASONRY_TYPES = {
    wall: true,
    wall_stone: true,
    wall_corner: true,
    wall_metal: true,
    wall_wood: true,
    wall_glass: true,
    gate: true,
    powered_gate: true,
    tower_ballista: true,
    tower_brazier: true,
    tower_bastion: true,
    tower_outpost: true,
    tower_spire: true,
    tower_ruin: true,
    keep: true,
    hull_bulkhead: true,
    view_window: true,
    airlock: true
  };

  function buildConnectivity(structs) {
    const map = new Map();
    if (!Array.isArray(structs)) return map;
    for (let i = 0; i < structs.length; i++) {
      const s = structs[i];
      if (!s || s.breached || !MASONRY_TYPES[s.type]) continue;
      const w = s.w || 1;
      const h = s.h || 1;
      const x0 = Math.floor(s.x);
      const y0 = Math.floor(s.y);
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
          map.set((x0 + dx) + ',' + (y0 + dy), s.type);
        }
      }
    }
    return map;
  }

  const connCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function getConn(structs) {
    if (!Array.isArray(structs)) return null;
    if (connCache && connCache.has(structs)) return connCache.get(structs);
    const m = buildConnectivity(structs);
    if (connCache) connCache.set(structs, m);
    return m;
  }

  function edgeMask(st, conn) {
    // Returns which sides connect to another masonry structure: { N, S, E, W }
    if (!conn) return { N: false, S: false, E: false, W: false };
    const x0 = Math.floor(st.x);
    const y0 = Math.floor(st.y);
    const x1 = x0 + (st.w || 1) - 1;
    const y1 = y0 + (st.h || 1) - 1;
    let N = false, S = false, E = false, W = false;
    for (let x = x0; x <= x1; x++) {
      if (conn.has(x + ',' + (y0 - 1)) || conn.has(x + ',' + (y0 - 2))) N = true;
      if (conn.has(x + ',' + (y1 + 1)) || conn.has(x + ',' + (y1 + 2))) S = true;
    }
    for (let y = y0; y <= y1; y++) {
      if (conn.has((x0 - 1) + ',' + y) || conn.has((x0 - 2) + ',' + y)) W = true;
      if (conn.has((x1 + 1) + ',' + y) || conn.has((x1 + 2) + ',' + y)) E = true;
    }
    return { N, S, E, W };
  }

  // ---------------------------------------------------------------------------
  // Bespoke Rubble / Breached Ruins
  // ---------------------------------------------------------------------------

  function drawBreachedRubble(ctx, px, py, pw, ph, t, seed, realm) {
    const pal = getPal(realm);
    const x = Math.round(px);
    const y = Math.round(py);
    const w = Math.max(4, Math.round(pw));
    const h = Math.max(4, Math.round(ph));

    // Scorched crater bed hugged by soot
    ctx.fillStyle = pal.soot;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = pal.stoneDeep;
    ctx.fillRect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2));

    // Chunky toppled ashlar clusters with upper-left highlight & 2px stepped shadows
    const count = Math.max(4, Math.min(18, Math.floor((w * h) / 38)));
    for (let i = 0; i < count; i++) {
      const rw = 2 + (hashInt(i, 3, seed) % 4);
      const rh = 2 + (hashInt(i, 5, seed) % 3);
      const rx = Math.round(x + 1 + hash2(i, 1, seed) * Math.max(1, w - rw - 2));
      const ry = Math.round(y + 1 + hash2(i, 2, seed) * Math.max(1, h - rh - 2));
      ctx.fillStyle = pal.shadowDeep;
      ctx.fillRect(rx + 2, ry + 2, rw, rh);
      ctx.fillStyle = pal.ink;
      ctx.fillRect(rx - 1, ry - 1, rw + 2, rh + 2);
      ctx.fillStyle = (i % 3 === 0) ? pal.stoneLit : ((i & 1) ? pal.stoneMid : pal.stoneDark);
      ctx.fillRect(rx, ry, rw, rh);
      if (rw >= 3) {
        ctx.fillStyle = pal.stoneRim;
        ctx.fillRect(rx, ry, rw - 1, 1);
      }
    }

    // Sparse smoldering / mineral glint ember inside soot
    if (hash2(seed, 9, 41) > 0.35) {
      const ex = x + Math.floor(w * 0.48);
      const ey = y + Math.floor(h * 0.50);
      const pulse = 0.5 + 0.5 * Math.sin(t * 4.2 + seed);
      drawSootSlit(ctx, ex, ey, 2, 2, pal, pulse, normalizeRealm(realm) === 'star');
    }

    // Rising slow soot-tinted smoke puffs
    for (let i = 0; i < 2; i++) {
      const p = posmod(t * 0.42 + i * 0.5 + hash2(i, 7, seed), 1.0);
      const sx = Math.round(x + w * (0.35 + i * 0.3) - p * 4);
      const sy = Math.round(y + h * 0.4 - p * 11);
      const sz = 2 + Math.round(p * 3);
      ctx.fillStyle = rgbCss(parseRGB(pal.soot), 0.55 * (1 - p));
      ctx.fillRect(sx, sy, sz, sz);
    }
  }

  // ---------------------------------------------------------------------------
  // Ground Structures: Staggered Paver Roads & Buttressed Bridges
  // ---------------------------------------------------------------------------

  function drawRoad(ctx, st, realm) {
    const pal = getPal(realm);
    const isSlate = st.type === 'road_slate';
    const px = Math.round(st.x * CELL_PX);
    const py = Math.round(st.y * CELL_PX);
    const pw = Math.round((st.w || 1) * CELL_PX);
    const ph = Math.round((st.h || 1) * CELL_PX);
    const horiz = pw >= ph;

    // Stepped plum curb border & 2px south-east bevel shadow
    ctx.fillStyle = pal.shadow;
    ctx.fillRect(px + 2, py + ph, pw, 2);
    ctx.fillStyle = pal.ink;
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);

    const base = isSlate ? pal.slateBase : pal.roadBase;
    const hi = isSlate ? pal.slateHi : pal.roadHi;
    const lo = isSlate ? pal.slateLo : pal.roadLo;
    ctx.fillStyle = lo;
    ctx.fillRect(px, py, pw, ph);

    // Non-repetitive staggered dressed pavers (deterministic by world pixel coords)
    const rowH = horiz ? Math.max(4, Math.floor(ph / 3)) : 6;
    const colW = horiz ? 7 : Math.max(4, Math.floor(pw / 3));
    let rowIdx = 0;
    for (let y = py + 1; y < py + ph - 1; y += rowH, rowIdx++) {
      const rh = Math.min(rowH - 1, py + ph - 1 - y);
      const shift = (rowIdx & 1) ? Math.floor(colW * 0.5) : 0;
      for (let x = px + 1 - shift; x < px + pw - 1; x += colW) {
        const sx = Math.max(px + 1, x);
        const ex = Math.min(px + pw - 1, x + colW - 1);
        const sw = ex - sx;
        if (sw <= 1 || rh <= 1) continue;
        const hv = hashInt(sx >> 1, y >> 1, isSlate ? 307 : 193) & 7;
        // Occasional worn negative-space gap or lighter paver
        if (hv === 0) {
          ctx.fillStyle = lo;
        } else if (hv >= 6) {
          ctx.fillStyle = hi;
        } else {
          ctx.fillStyle = base;
        }
        ctx.fillRect(sx, y, sw, rh);
        // Upper-left crisp edge highlight
        if (hv > 1 && sw >= 3) {
          ctx.fillStyle = hi;
          ctx.fillRect(sx, y, sw - 1, 1);
        }
        // Sparse paired offset notch / jade seam marker on slate causeways
        if (isSlate && hv === 7 && sw >= 4 && rh >= 3) {
          ctx.fillStyle = pal.jadeDk;
          ctx.fillRect(sx + 1, y + 1, 2, 1);
        }
      }
    }

    // Centerline split lozenge pavers along major road spans
    if (horiz && pw >= 48 && ph >= 16) {
      for (let cx = px + 20; cx < px + pw - 16; cx += 40) {
        drawSplitLozenge(ctx, cx, py + ph * 0.5, 3, pal, isSlate ? pal.jade : pal.roadHi, lo);
      }
    } else if (!horiz && ph >= 48 && pw >= 16) {
      for (let cy = py + 20; cy < py + ph - 16; cy += 40) {
        drawSplitLozenge(ctx, px + pw * 0.5, cy, 3, pal, isSlate ? pal.jade : pal.roadHi, lo);
      }
    }

    // Crisp sunlit NW curb rail + paired notches
    ctx.fillStyle = hi;
    ctx.fillRect(px, py, pw, 1);
    ctx.fillRect(px, py, 1, ph);
    if (horiz && pw >= 24) {
      for (let nx = px + 10; nx < px + pw - 10; nx += 24) {
        drawPairedNotches(ctx, nx, py + ph - 2, true, pal);
      }
    }
  }

  function drawBridge(ctx, st, t, realm, world) {
    const pal = getPal(realm);
    const isStone = st.type === 'bridge_stone';
    const px = Math.round(st.x * CELL_PX);
    const py = Math.round(st.y * CELL_PX);
    const pw = Math.round((st.w || 4) * CELL_PX);
    const ph = Math.round((st.h || 2) * CELL_PX);
    const horiz = pw >= ph;
    const rim = 3;
    const rx = horiz ? px : px - rim;
    const ry = horiz ? py - rim : py;
    const rw = horiz ? pw : pw + rim * 2;
    const rh = horiz ? ph + rim * 2 : ph;

    // Detect hazard beneath span for pier reflection bars
    let overLava = false;
    if (world && world.terrain) {
      const mx = clamp((st.x + ((st.w || 1) >> 1)) | 0, 0, world.w - 1);
      const my = clamp((st.y + ((st.h || 1) >> 1)) | 0, 0, world.h - 1);
      overLava = (world.terrain[my * world.w + mx] === 14);
    }

    const rA = overLava ? '#FFBF55' : pal.reflA;
    const rB = overLava ? '#EF6426' : pal.reflB;

    // Cutwater pointed masonry/timber piers dipping below bridge deck
    const spanLen = horiz ? rw : rh;
    const pierStep = Math.max(30, Math.min(48, Math.floor(spanLen / 3)));
    for (let d = Math.floor(pierStep * 0.55); d < spanLen - 16; d += pierStep) {
      if (horiz) {
        const bx = rx + d;
        // Cutwater prow facing upstream (-Y) & shadow tail downstream (+Y)
        ctx.fillStyle = pal.shadowDeep;
        ctx.fillRect(bx - 5, ry + rh + 2, 13, 8);
        ctx.fillStyle = pal.ink;
        ctx.fillRect(bx - 7, ry - 7, 14, rh + 15);
        ctx.fillRect(bx - 4, ry - 9, 8, 3);
        ctx.fillStyle = isStone ? pal.stoneDark : pal.timberDk;
        ctx.fillRect(bx - 6, ry - 6, 12, rh + 12);
        ctx.fillStyle = isStone ? pal.stoneLit : pal.timberMid;
        ctx.fillRect(bx - 5, ry - 6, 6, 5);
        ctx.fillStyle = isStone ? pal.stoneRim : pal.timberHi;
        ctx.fillRect(bx - 3, ry - 8, 4, 2);
        // Stepped reflection bars at waterline/molten lip
        const sh = Math.sin(t * 2.8 + d * 0.17) > 0 ? 1 : 0;
        ctx.fillStyle = rA;
        ctx.fillRect(bx - 6 + sh, ry + rh + 6, 9, 1);
        ctx.fillStyle = rB;
        ctx.fillRect(bx - 4 - sh, ry + rh + 8, 11, 1);
        ctx.fillRect(bx - 2 + sh, ry + rh + 10, 6, 1);
      } else {
        const by = ry + d;
        ctx.fillStyle = pal.shadowDeep;
        ctx.fillRect(rx + rw + 1, by - 4, 6, 11);
        ctx.fillStyle = pal.ink;
        ctx.fillRect(rx - 7, by - 6, rw + 14, 12);
        ctx.fillStyle = isStone ? pal.stoneDark : pal.timberDk;
        ctx.fillRect(rx - 6, by - 5, rw + 12, 10);
        const sh = Math.sin(t * 2.8 + d * 0.17) > 0 ? 1 : 0;
        ctx.fillStyle = rA;
        ctx.fillRect(rx + rw + 2, by - 4 + sh, 2, 7);
        ctx.fillStyle = rB;
        ctx.fillRect(rx + rw + 5, by - 2 - sh, 2, 6);
      }
    }

    // Two-pixel stepped bridge cast shadow onto water/lava below
    drawSteppedShadow(ctx, rx, ry, rw, rh, pal.shadowDeep, 3);

    // Key-lined outer deck
    ctx.fillStyle = pal.ink;
    ctx.fillRect(rx - 1, ry - 1, rw + 2, rh + 2);

    if (isStone) {
      // Staggered bridge flagstones
      ctx.fillStyle = pal.slateLo;
      ctx.fillRect(rx, ry, rw, rh);
      const stepX = horiz ? 8 : 6;
      const stepY = horiz ? 6 : 8;
      let rI = 0;
      for (let y = ry + 4; y < ry + rh - 4; y += stepY, rI++) {
        const sh = (rI & 1) ? 4 : 0;
        for (let x = rx + 2 - sh; x < rx + rw - 2; x += stepX) {
          const sx = Math.max(rx + 2, x);
          const sw = Math.min(rx + rw - 2, x + stepX - 1) - sx;
          if (sw <= 1) continue;
          const hv = hashInt(sx, y, 509) & 3;
          ctx.fillStyle = hv === 3 ? pal.stoneLit : (hv === 0 ? pal.slateBase : pal.roadBase);
          ctx.fillRect(sx, y, sw, Math.min(stepY - 1, ry + rh - 4 - y));
          if (hv >= 2) {
            ctx.fillStyle = pal.stoneRim;
            ctx.fillRect(sx, y, sw - 1, 1);
          }
        }
      }
      // Centerline split lozenge causeway stones
      if (horiz) {
        for (let cx = rx + 24; cx < rx + rw - 20; cx += 36) {
          drawSplitLozenge(ctx, cx, ry + rh * 0.5, 3, pal, overLava ? pal.slitCore : pal.jade, pal.slateLo);
        }
      }
      // Heavy crenellated stone parapets with crenel shadows!
      if (horiz) {
        ctx.fillStyle = pal.ink;
        ctx.fillRect(rx, ry, rw, 5);
        ctx.fillRect(rx, ry + rh - 5, rw, 5);
        // Crenel shadow band cast onto deck beneath upper parapet
        ctx.fillStyle = pal.shadow;
        ctx.fillRect(rx, ry + 5, rw, 2);
        // Continuous base coping
        ctx.fillStyle = pal.stoneDark;
        ctx.fillRect(rx + 1, ry + 1, rw - 2, 3);
        ctx.fillRect(rx + 1, ry + rh - 4, rw - 2, 3);
        // Stepped merlons + recessed crenel shadows + paired offset notches
        for (let sx = 4; sx < rw - 5; sx += 9) {
          ctx.fillStyle = pal.stoneLit;
          ctx.fillRect(rx + sx, ry, 5, 3);
          ctx.fillRect(rx + sx, ry + rh - 4, 5, 3);
          ctx.fillStyle = pal.stoneRim;
          ctx.fillRect(rx + sx, ry, 4, 1);
          ctx.fillRect(rx + sx, ry + rh - 4, 4, 1);
          // Embrasure crenel shadow
          ctx.fillStyle = pal.soot;
          ctx.fillRect(rx + sx + 5, ry + 1, 4, 2);
          ctx.fillRect(rx + sx + 5, ry + rh - 3, 4, 2);
          if (((sx / 9) | 0) % 3 === 1) {
            ctx.fillStyle = pal.jade;
            ctx.fillRect(rx + sx + 2, ry + 1, 1, 1);
            ctx.fillRect(rx + sx + 2, ry + rh - 3, 1, 1);
          }
        }
        // End stone abutment buttresses
        const abut = [rx - 2, rx + rw - 4];
        for (let a = 0; a < 2; a++) {
          ctx.fillStyle = pal.ink;
          ctx.fillRect(abut[a], ry - 3, 6, rh + 6);
          ctx.fillStyle = pal.stoneMid;
          ctx.fillRect(abut[a] + 1, ry - 2, 4, rh + 4);
          ctx.fillStyle = pal.stoneRim;
          ctx.fillRect(abut[a] + 1, ry - 2, 4, 2);
        }
      } else {
        ctx.fillStyle = pal.ink;
        ctx.fillRect(rx, ry, 5, rh);
        ctx.fillRect(rx + rw - 5, ry, 5, rh);
        ctx.fillStyle = pal.stoneDark;
        ctx.fillRect(rx + 1, ry + 1, 3, rh - 2);
        ctx.fillRect(rx + rw - 4, ry + 1, 3, rh - 2);
        for (let sy = 4; sy < rh - 5; sy += 9) {
          ctx.fillStyle = pal.stoneLit;
          ctx.fillRect(rx, ry + sy, 3, 5);
          ctx.fillRect(rx + rw - 4, ry + sy, 3, 5);
          ctx.fillStyle = pal.stoneRim;
          ctx.fillRect(rx, ry + sy, 1, 4);
        }
      }
    } else {
      // Chain Timber Bridge: plank grain, iron suspension chains, heavy bollards
      ctx.fillStyle = pal.timberDk;
      ctx.fillRect(rx, ry, rw, rh);
      if (horiz) {
        for (let sx = 1; sx < rw - 1; sx += 5) {
          const hv = hashInt(rx + sx, ry, 613) & 3;
          ctx.fillStyle = hv === 0 ? pal.timberDk : (hv === 3 ? pal.timberHi : pal.timberMid);
          ctx.fillRect(rx + sx, ry + 3, 4, rh - 6);
          if (hv >= 2) {
            ctx.fillStyle = pal.timberHi;
            ctx.fillRect(rx + sx, ry + 3, 3, 1);
          }
          // Paired iron nails
          ctx.fillStyle = pal.ironHi;
          ctx.fillRect(rx + sx + 1, ry + 5, 1, 1);
          ctx.fillRect(rx + sx + 1, ry + rh - 6, 1, 1);
        }
        // Soot-rimmed suspension iron chain rails
        ctx.fillStyle = pal.ink;
        ctx.fillRect(rx, ry, rw, 3);
        ctx.fillRect(rx, ry + rh - 3, rw, 3);
        for (let sx = 2; sx < rw - 2; sx += 6) {
          ctx.fillStyle = (sx % 12 === 2) ? pal.ironHi : pal.ironMid;
          ctx.fillRect(rx + sx, ry + 1, 4, 1);
          ctx.fillRect(rx + sx, ry + rh - 2, 4, 1);
        }
        // Anchor timber posts with brass caps
        for (let sx = 6; sx < rw - 4; sx += 18) {
          ctx.fillStyle = pal.ink;
          ctx.fillRect(rx + sx - 1, ry - 2, 5, 5);
          ctx.fillRect(rx + sx - 1, ry + rh - 3, 5, 5);
          ctx.fillStyle = pal.timberHi;
          ctx.fillRect(rx + sx, ry - 1, 3, 3);
          ctx.fillRect(rx + sx, ry + rh - 2, 3, 3);
          ctx.fillStyle = pal.brass;
          ctx.fillRect(rx + sx + 1, ry, 1, 1);
          ctx.fillRect(rx + sx + 1, ry + rh - 1, 1, 1);
        }
      } else {
        for (let sy = 1; sy < rh - 1; sy += 5) {
          ctx.fillStyle = ((sy / 5) & 1) ? pal.timberHi : pal.timberMid;
          ctx.fillRect(rx + 3, ry + sy, rw - 6, 4);
        }
        ctx.fillStyle = pal.ink;
        ctx.fillRect(rx, ry, 3, rh);
        ctx.fillRect(rx + rw - 3, ry, 3, rh);
      }
    }

    // Breached bridge gap exposing hazard below
    if (st.breached) {
      const mx = Math.round(rx + rw * 0.5);
      const my = Math.round(ry + rh * 0.5);
      const gw = Math.min(Math.round(rw * 0.4), 22);
      const gh = Math.min(Math.round(rh * 0.9), 20);
      ctx.fillStyle = pal.soot;
      ctx.fillRect(mx - gw / 2 - 2, my - gh / 2, gw + 4, gh);
      ctx.fillStyle = overLava ? pal.slitOuter : '#163544';
      ctx.fillRect(mx - gw / 2, my - gh / 2, gw, gh);
      ctx.fillStyle = rA;
      ctx.fillRect(mx - gw / 2 + 2, my - 2, gw - 4, 2);
    }

    // Corner soot-hugged braziers / lanterns
    const bSz = Math.max(8, Math.min(12, Math.min(rw, rh) * 0.52));
    drawBrazier(ctx, rx + 2, ry + 1, bSz, t, st.x * 0.3, realm);
    drawBrazier(ctx, rx + rw - 2, ry + 1, bSz, t, st.x * 0.3 + 1.5, realm);
    drawBrazier(ctx, rx + 2, ry + rh - 1, bSz, t, st.x * 0.3 + 3.0, realm);
    drawBrazier(ctx, rx + rw - 2, ry + rh - 1, bSz, t, st.x * 0.3 + 4.5, realm);
  }

  // ---------------------------------------------------------------------------
  // Modular Connected Curtain Walls & Battlements (with crenel shadows)
  // ---------------------------------------------------------------------------

  function drawWall(ctx, st, t, fac, realm, conn) {
    const pal = getPal(realm);
    const px = Math.round(st.x * CELL_PX);
    const py = Math.round(st.y * CELL_PX);
    const pw = Math.round((st.w || 1) * CELL_PX);
    const ph = Math.round((st.h || 1) * CELL_PX);

    if (st.breached) {
      drawBreachedRubble(ctx, px, py, pw, ph, t, st.x * 7 + st.y, realm);
      return;
    }

    const mask = edgeMask(st, conn);
    const horiz = pw >= ph;

    // 2px stepped offset cast shadow (only on un-connected outer S/E faces!)
    ctx.fillStyle = pal.shadow;
    if (!mask.S) ctx.fillRect(px + 2, py + ph, pw, 3);
    if (!mask.E) ctx.fillRect(px + pw, py + 2, 3, ph);
    if (!mask.S && !mask.E) ctx.fillRect(px + pw, py + ph, 2, 2);

    // Connected plum outline (suppress inner joints where walls join!)
    ctx.fillStyle = pal.ink;
    ctx.fillRect(
      px - (mask.W ? 0 : 1),
      py - (mask.N ? 0 : 1),
      pw + (mask.W ? 0 : 1) + (mask.E ? 0 : 1),
      ph + (mask.N ? 0 : 1) + (mask.S ? 0 : 1)
    );

    // Base dressed masonry face (vertical curtain face + upper walkway)
    ctx.fillStyle = pal.stoneDark;
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = pal.stoneMid;
    ctx.fillRect(px + (mask.W ? 0 : 1), py + 1, pw - (mask.W ? 0 : 1) - (mask.E ? 0 : 1), Math.max(2, ph - 3));

    if (horiz) {
      // Staggered ashlar blocks along visible south face
      const faceY = py + Math.max(3, Math.floor(ph * 0.5));
      for (let sx = 0; sx < pw; sx += 8) {
        const bw = Math.min(7, pw - sx);
        const hv = hashInt(st.x + (sx >> 3), st.y, 131) & 3;
        ctx.fillStyle = pal.mortar;
        ctx.fillRect(px + sx + bw, py + 1, 1, ph - 2);
        if (hv === 3 && bw >= 5) {
          ctx.fillStyle = pal.stoneLit;
          ctx.fillRect(px + sx + 1, faceY, bw - 2, Math.max(2, ph - (faceY - py) - 1));
        }
      }

      // Recessed walkway shadow trough
      ctx.fillStyle = pal.stoneDeep;
      ctx.fillRect(px, py + 4, pw, 2);

      // Battlement merlons along north edge with deep crenel shadows cast SE!
      const step = 8;
      for (let sx = 0; sx < pw; sx += step) {
        const mw = Math.min(5, pw - sx);
        if (mw < 2) continue;
        // Embrasure crenel shadow slot
        if (sx + mw < pw) {
          const cw = Math.min(3, pw - sx - mw);
          ctx.fillStyle = pal.soot;
          ctx.fillRect(px + sx + mw, py, cw, 3);
          ctx.fillStyle = pal.shadowDeep;
          ctx.fillRect(px + sx + mw + 1, py + 3, cw, 2);
        }
        // Sculpted merlon coping stone
        ctx.fillStyle = pal.ink;
        ctx.fillRect(px + sx - 1, py - 2, mw + 2, 1);
        ctx.fillStyle = pal.stoneLit;
        ctx.fillRect(px + sx, py - 1, mw, 4);
        ctx.fillStyle = pal.stoneRim;
        ctx.fillRect(px + sx, py - 1, Math.max(1, mw - 1), 1);
        // Paired offset notches & sparse jade inlay
        if (((px + sx) >> 3) % 5 === 0 && mw >= 4) {
          drawPairedNotches(ctx, px + sx, py + ph - 3, true, pal);
        } else if (((px + sx) >> 3) % 7 === 2 && mw >= 5) {
          ctx.fillStyle = pal.jadeDk;
          ctx.fillRect(px + sx + 1, py + 1, 2, 1);
          ctx.fillStyle = pal.jade;
          ctx.fillRect(px + sx + 1, py + 1, 1, 1);
        }
      }

      // Occasional masonry buttress pilaster projecting from south face on long spans
      if (pw >= 48) {
        for (let bx = 18; bx < pw - 16; bx += 36) {
          ctx.fillStyle = pal.shadow;
          ctx.fillRect(px + bx + 2, py + ph, 5, 4);
          ctx.fillStyle = pal.ink;
          ctx.fillRect(px + bx - 1, py + ph - 4, 7, 7);
          ctx.fillStyle = pal.stoneMid;
          ctx.fillRect(px + bx, py + ph - 3, 5, 5);
          ctx.fillStyle = pal.stoneRim;
          ctx.fillRect(px + bx, py + ph - 3, 5, 1);
        }
      }

      // Subtle faction heraldic trim stripe
      if (st.owner > 0 && fac && fac.mid) {
        ctx.fillStyle = fac.mid;
        ctx.fillRect(px + (mask.W ? 0 : 1), py + ph - 2, pw - (mask.W ? 0 : 1) - (mask.E ? 0 : 1), 1);
      }
    } else {
      // Vertical curtain wall
      for (let sy = 0; sy < ph; sy += 8) {
        const mh = Math.min(5, ph - sy);
        if (sy + mh < ph) {
          const ch = Math.min(3, ph - sy - mh);
          ctx.fillStyle = pal.soot;
          ctx.fillRect(px, py + sy + mh, 4, ch);
          ctx.fillStyle = pal.shadowDeep;
          ctx.fillRect(px + 4, py + sy + mh + 1, 3, ch);
        }
        ctx.fillStyle = pal.stoneLit;
        ctx.fillRect(px - 1, py + sy, 4, mh);
        ctx.fillStyle = pal.stoneRim;
        ctx.fillRect(px - 1, py + sy, 1, Math.max(1, mh - 1));
        ctx.fillStyle = pal.stoneMid;
        ctx.fillRect(px + pw - 4, py + sy, 3, mh);
        ctx.fillStyle = pal.mortar;
        ctx.fillRect(px + 1, py + sy + mh, pw - 2, 1);
      }
      if (ph >= 48) {
        for (let by = 18; by < ph - 16; by += 36) {
          ctx.fillStyle = pal.shadow;
          ctx.fillRect(px + pw, py + by + 2, 4, 6);
          ctx.fillStyle = pal.ink;
          ctx.fillRect(px + pw - 3, py + by - 1, 6, 7);
          ctx.fillStyle = pal.stoneMid;
          ctx.fillRect(px + pw - 2, py + by, 4, 5);
          ctx.fillStyle = pal.stoneRim;
          ctx.fillRect(px + pw - 2, py + by, 4, 1);
        }
      }
      if (st.owner > 0 && fac && fac.mid) {
        ctx.fillStyle = fac.mid;
        ctx.fillRect(px + Math.floor(pw * 0.5), py + 1, 1, ph - 2);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Buttressed Portcullis Gatehouse
  // ---------------------------------------------------------------------------

  function drawGate(ctx, st, t, fac, realm) {
    const pal = getPal(realm);
    const px = Math.round(st.x * CELL_PX);
    const py = Math.round(st.y * CELL_PX);
    const pw = Math.round((st.w || 3) * CELL_PX);
    const ph = Math.round((st.h || 5) * CELL_PX);
    const cx = Math.round(px + pw * 0.5);
    const cy = Math.round(py + ph * 0.5);
    const pulse = 0.5 + 0.5 * Math.sin(t * 4.4 + st.x * 0.3);
    const isStar = normalizeRealm(realm) === 'star';

    if (st.breached) {
      drawBreachedRubble(ctx, px - 3, py - 2, pw + 6, ph + 4, t, st.x * 3 + st.y, realm);
      // Standing shattered piers + bent portcullis teeth
      ctx.fillStyle = pal.ink;
      ctx.fillRect(px - 3, py - 3, pw + 6, 7);
      ctx.fillRect(px - 3, py + ph - 4, pw + 6, 7);
      ctx.fillStyle = pal.stoneMid;
      ctx.fillRect(px - 2, py - 2, pw + 4, 5);
      ctx.fillRect(px - 2, py + ph - 3, pw + 4, 5);
      ctx.fillStyle = pal.ironMid;
      ctx.fillRect(px + 3, py + 4, 2, 6);
      ctx.fillRect(px + pw - 7, py + ph - 10, 2, 6);
      return;
    }

    // 2px stepped offset shadow
    drawSteppedShadow(ctx, px - 2, py - 2, pw + 4, ph + 4, pal.shadowDeep, 3);

    // Flared flanking masonry buttresses
    ctx.fillStyle = pal.ink;
    ctx.fillRect(px - 4, py - 4, pw + 8, 9);
    ctx.fillRect(px - 4, py + ph - 5, pw + 8, 9);
    ctx.fillRect(px - 2, py - 2, pw + 4, ph + 4);

    // Gate throat (soot-hugged hearth / harmonic gate field)
    ctx.fillStyle = pal.soot;
    ctx.fillRect(px, py + 4, pw, ph - 8);
    const glowCol = isStar ? pal.jadeDk : pal.slitOuter;
    const coreCol = isStar ? pal.jade : pal.slitCore;
    ctx.fillStyle = rgbCss(parseRGB(glowCol), 0.50 + 0.20 * pulse);
    ctx.fillRect(px + 2, py + 6, pw - 4, ph - 12);
    ctx.fillStyle = rgbCss(parseRGB(coreCol), 0.55 + 0.25 * pulse);
    ctx.fillRect(cx - 3, cy - 4, 6, 8);

    // Recessed portcullis iron grille bars
    ctx.fillStyle = pal.ink;
    for (let sx = 3; sx < pw - 2; sx += 4) ctx.fillRect(px + sx, py + 4, 2, ph - 8);
    for (let sy = 6; sy < ph - 5; sy += 5) ctx.fillRect(px + 1, py + sy, pw - 2, 2);
    ctx.fillStyle = pal.ironHi;
    for (let sx = 3; sx < pw - 2; sx += 4) ctx.fillRect(px + sx, py + 4, 1, Math.min(3, ph - 8));

    // North & South sculpted buttress piers + machicolations casting crenel shadows
    const piers = [py - 3, py + ph - 4];
    for (let p = 0; p < 2; p++) {
      const py0 = piers[p];
      ctx.fillStyle = pal.stoneDark;
      ctx.fillRect(px - 3, py0, pw + 6, 7);
      ctx.fillStyle = pal.stoneMid;
      ctx.fillRect(px - 2, py0 + 1, pw + 4, 4);
      ctx.fillStyle = pal.stoneLit;
      ctx.fillRect(px - 2, py0 + 1, pw + 4, 2);
      ctx.fillStyle = pal.stoneRim;
      ctx.fillRect(px - 2, py0 + 1, pw + 2, 1);
      // Crenel notches along outer overhang
      ctx.fillStyle = pal.soot;
      for (let mx = px; mx < px + pw - 2; mx += 6) {
        ctx.fillRect(mx, py0 + 5, 3, 2);
      }
      // Corner turret cap studs
      ctx.fillStyle = pal.brass;
      ctx.fillRect(px - 2, py0 + 2, 2, 2);
      ctx.fillRect(px + pw, py0 + 2, 2, 2);
    }

    // Voussoir split-lozenge keystone crest & faction banner strip
    drawSplitLozenge(ctx, cx, py + 1, 3, pal, st.owner > 0 && fac ? fac.core : pal.jade, pal.stoneDeep);
    if (st.owner > 0 && fac && fac.mid) {
      ctx.fillStyle = fac.mid;
      ctx.fillRect(px + 2, py + ph - 3, pw - 4, 2);
    }

    // Flanking soot-hugged braziers
    drawBrazier(ctx, px - 2, py + 1, 8, t, st.x * 0.4, realm);
    drawBrazier(ctx, px - 2, py + ph - 1, 8, t, st.x * 0.4 + 2.2, realm);
  }

  // ---------------------------------------------------------------------------
  // Village Houses (roof ribs, ridge cap, dormer chimneys, staggered awnings,
  // warm slit windows, realm-specific details)
  // ---------------------------------------------------------------------------

  function drawHouse(ctx, st, t, fac, realm) {
    const pal = getPal(realm);
    const px = Math.round(st.x * CELL_PX);
    const py = Math.round(st.y * CELL_PX);
    const pw = Math.round((st.w || 3) * CELL_PX);
    const ph = Math.round((st.h || 3) * CELL_PX);

    if (st.breached) {
      drawBreachedRubble(ctx, px, py, pw, ph, t, st.x * 11 + st.y * 5, realm);
      return;
    }

    const variant = Math.abs(hashInt(st.x, st.y, 821) + st.x + st.y * 3) % 4;
    const isVert = (variant & 1) === 1;
    const hasAwning = (variant === 0 || variant === 2 || variant === 3);
    const hasDormer = pw >= 20 && ph >= 20 && (variant === 0 || variant === 2);
    const hasSideWing = pw >= 22 && variant === 3;

    const hx = px - 1;
    const hy = py - 1;
    const hw = pw + 2;
    const hh = ph + 2;
    const wallH = Math.max(6, Math.round(hh * 0.34));
    const roofH = hh - wallH;
    const wy = hy + roofH;

    // Optional projecting lean-to side porch / woodshed on variant 3
    if (hasSideWing) {
      ctx.fillStyle = pal.shadow;
      ctx.fillRect(hx + hw + 1, wy - 1, 5, wallH + 2);
      ctx.fillStyle = pal.ink;
      ctx.fillRect(hx + hw - 1, wy - 3, 6, wallH + 3);
      ctx.fillStyle = pal.timberMid;
      ctx.fillRect(hx + hw, wy - 2, 4, 3);
      ctx.fillStyle = pal.timberDk;
      ctx.fillRect(hx + hw, wy + 1, 4, Math.max(1, wallH - 2));
      ctx.fillStyle = pal.timberHi;
      ctx.fillRect(hx + hw, wy - 2, 3, 1);
    }

    // Stone foundation stoop + 2px stepped offset shadow
    drawSteppedShadow(ctx, hx, hy, hw, hh, pal.shadow, 2);

    // Key line house silhouette
    ctx.fillStyle = pal.ink;
    ctx.fillRect(hx - 1, hy, hw + 2, hh + 1);
    ctx.fillRect(hx, hy - 1, hw, 2);

    // Lower plaster / masonry wall with timber posts & dark recessed door
    ctx.fillStyle = pal.plasterLo;
    ctx.fillRect(hx + 1, wy, hw - 2, wallH - 1);
    ctx.fillStyle = pal.plaster;
    ctx.fillRect(hx + 1, wy, Math.max(1, Math.floor((hw - 2) * 0.65)), wallH - 2);
    // Timber corner posts & plinth
    ctx.fillStyle = pal.timberDk;
    ctx.fillRect(hx + 1, wy, 2, wallH - 1);
    ctx.fillRect(hx + hw - 3, wy, 2, wallH - 1);
    ctx.fillRect(hx + 1, wy + wallH - 2, hw - 2, 1);
    // Doorway centered or offset
    const doorX = hx + Math.round(hw * (variant === 2 ? 0.36 : 0.50)) - 1;
    ctx.fillStyle = pal.soot;
    ctx.fillRect(doorX, wy + 2, 3, wallH - 3);
    ctx.fillStyle = pal.timberMid;
    ctx.fillRect(doorX + 1, wy + 3, 1, Math.max(1, wallH - 4));

    // Soot-hugged warm slit windows (NEVER harsh white blobs!)
    const wp = 0.55 + 0.40 * Math.sin(t * 2.9 + st.x * 1.4 + st.y);
    const isStar = normalizeRealm(realm) === 'star';
    const winX1 = hx + 4;
    if (winX1 + 2 < doorX) {
      drawSootSlit(ctx, winX1, wy + 2, 2, 3, pal, wp, isStar && (variant === 3));
    }
    const winX2 = hx + hw - 6;
    if (winX2 > doorX + 3) {
      drawSootSlit(ctx, winX2, wy + 2, 2, 3, pal, 0.9 - wp * 0.4, false);
    }

    // Staggered cloth awning projecting from lower wall edge
    if (hasAwning) {
      const awCol = (st.owner > 0 && fac && fac.mid && variant === 1)
        ? fac.mid
        : pal.awnings[variant % pal.awnings.length];
      const awHi = rgbCss(shadeRGB(parseRGB(awCol), 1.24));
      const awDk = rgbCss(shadeRGB(parseRGB(awCol), 0.72));
      const awX = hx + 2;
      const awW = Math.min(hw - 6, 10 + (variant & 1) * 4);
      const awY = wy;
      ctx.fillStyle = pal.shadow;
      ctx.fillRect(awX + 1, awY + 3, awW, 2);
      ctx.fillStyle = pal.ink;
      ctx.fillRect(awX - 1, awY, awW + 2, 4);
      for (let sx = 0; sx < awW; sx += 2) {
        const stag = (sx & 2) ? 0 : 1;
        ctx.fillStyle = (sx & 2) ? awHi : awDk;
        ctx.fillRect(awX + sx, awY + stag, 2, 3 - stag);
      }
    }

    // Roof base color (realm palette subtly harmonized with faction!)
    let roofRGB = parseRGB(pal.roofs[variant % pal.roofs.length]);
    if (st.owner > 0 && fac && fac.midRGB) {
      roofRGB = lerpRGB(roofRGB, fac.midRGB, 0.20);
    }
    const rSun = rgbCss(shadeRGB(roofRGB, 1.26));
    const rMid = rgbCss(roofRGB);
    const rShd = rgbCss(shadeRGB(roofRGB, 0.70));
    const rRib = rgbCss(shadeRGB(roofRGB, 0.56));

    if (!isVert) {
      // Horizontal pitched gable roof with ridge cap & down-slope ribs
      const ridgeY = hy + Math.max(3, Math.round(roofH * 0.45));
      ctx.fillStyle = rSun;
      ctx.fillRect(hx + 1, hy + 1, hw - 2, ridgeY - hy);
      ctx.fillStyle = rMid;
      ctx.fillRect(hx + 1, ridgeY, hw - 2, wy - ridgeY);
      // Horizontal shingle steps
      ctx.fillStyle = rShd;
      for (let sy = hy + 3; sy < wy; sy += 3) {
        if (Math.abs(sy - ridgeY) <= 1) continue;
        ctx.fillRect(hx + 1, sy, hw - 2, 1);
      }
      // Roof ribs running perpendicular down slope
      ctx.fillStyle = rRib;
      for (let sx = hx + 5; sx < hx + hw - 4; sx += 6) {
        ctx.fillRect(sx, hy + 2, 1, ridgeY - hy - 2);
        ctx.fillRect(sx, ridgeY + 2, 1, wy - ridgeY - 2);
      }
      // Fascia gable boards
      ctx.fillStyle = pal.timberDk;
      ctx.fillRect(hx + 1, hy + 1, 1, roofH - 1);
      ctx.fillRect(hx + hw - 2, hy + 1, 1, roofH - 1);
      // Bold ridge cap + split lozenge finials!
      ctx.fillStyle = pal.ink;
      ctx.fillRect(hx, ridgeY - 1, hw, 3);
      ctx.fillStyle = pal.stoneRim;
      ctx.fillRect(hx + 2, ridgeY - 1, hw - 4, 1);
      ctx.fillStyle = pal.jadeDk;
      ctx.fillRect(hx + 1, ridgeY, hw - 2, 1);
      // Finial end caps
      ctx.fillStyle = normalizeRealm(realm) === 'star' ? pal.jade : pal.brassHi;
      ctx.fillRect(hx + 1, ridgeY - 1, 2, 2);
      ctx.fillRect(hx + hw - 3, ridgeY - 1, 2, 2);
      // Eaves cast shadow onto lower plaster wall
      ctx.fillStyle = pal.shadow;
      ctx.fillRect(hx + 1, wy, hw - 2, 2);
    } else {
      // Vertical gable / hipped variant for varied village silhouettes!
      const ridgeX = hx + Math.round(hw * 0.48);
      ctx.fillStyle = rSun;
      ctx.fillRect(hx + 1, hy + 1, ridgeX - hx, roofH);
      ctx.fillStyle = rMid;
      ctx.fillRect(ridgeX, hy + 1, hx + hw - 1 - ridgeX, roofH);
      // Vertical roof ribs
      ctx.fillStyle = rRib;
      for (let sy = hy + 4; sy < wy - 2; sy += 5) {
        ctx.fillRect(hx + 2, sy, ridgeX - hx - 3, 1);
        ctx.fillRect(ridgeX + 2, sy, hx + hw - 3 - ridgeX, 1);
      }
      // Vertical ridge cap + jade center stud
      ctx.fillStyle = pal.ink;
      ctx.fillRect(ridgeX - 1, hy, 3, roofH + 1);
      ctx.fillStyle = pal.stoneRim;
      ctx.fillRect(ridgeX - 1, hy + 1, 1, roofH - 1);
      ctx.fillStyle = pal.jade;
      ctx.fillRect(ridgeX, hy + Math.round(roofH * 0.45), 1, 2);
      // Eaves overhang shadow
      ctx.fillStyle = pal.shadow;
      ctx.fillRect(hx + 1, wy, hw - 2, 2);
    }

    // Dormer window housing on upper roof slope
    if (hasDormer) {
      const dx = hx + 4;
      const dy = hy + 3;
      ctx.fillStyle = pal.shadow;
      ctx.fillRect(dx + 2, dy + 2, 5, 5);
      ctx.fillStyle = pal.ink;
      ctx.fillRect(dx - 1, dy - 1, 7, 6);
      ctx.fillStyle = pal.stoneRim;
      ctx.fillRect(dx, dy, 5, 2);
      ctx.fillStyle = pal.plaster;
      ctx.fillRect(dx, dy + 2, 5, 2);
      drawSootSlit(ctx, dx + 1, dy + 2, 3, 2, pal, wp, isStar);
    }

    // Stone dormer chimney + subtle rising smoke wisp
    const chX = hx + hw - 6;
    const chY = hy - 1;
    ctx.fillStyle = pal.shadow;
    ctx.fillRect(chX + 3, chY + 2, 2, 4);
    ctx.fillStyle = pal.ink;
    ctx.fillRect(chX - 1, chY - 1, 6, 7);
    ctx.fillStyle = pal.stoneMid;
    ctx.fillRect(chX, chY, 4, 5);
    ctx.fillStyle = pal.stoneRim;
    ctx.fillRect(chX, chY, 3, 1);
    ctx.fillStyle = pal.soot;
    ctx.fillRect(chX + 1, chY, 2, 2);
    // Ember hearth flicker in Ember realm chimneys
    if (normalizeRealm(realm) === 'ember') {
      ctx.fillStyle = wp > 0.65 ? pal.slitCore : pal.slitOuter;
      ctx.fillRect(chX + 1, chY, 1, 1);
    }
    const smP = posmod(t * 0.55 + st.x * 0.31 + st.y * 0.17, 1.0);
    ctx.fillStyle = rgbCss(parseRGB(normalizeRealm(realm) === 'star' ? '#8983AC' : '#B9B5AE'), 0.42 * (1 - smP));
    ctx.fillRect(Math.round(chX + 1 - smP * 4), Math.round(chY - 1 - smP * 7), 2, 2);
  }

  // ---------------------------------------------------------------------------
  // Modular Towers, Corner Bastions, Crystal Spire & Grand Citadel Keep
  // ---------------------------------------------------------------------------

  function drawBallistaTurret(ctx, cx, cy, aimRad, recoil, pal) {
    ctx.save();
    ctx.translate(Math.round(cx), Math.round(cy));
    ctx.rotate(aimRad || 0);
    const shift = recoil ? -2 : 0;

    // Iron turntable base
    ctx.fillStyle = pal.ink;
    ctx.fillRect(-5, -5, 10, 10);
    ctx.fillStyle = pal.ironMid;
    ctx.fillRect(-4, -4, 8, 8);
    ctx.fillStyle = pal.brass;
    ctx.fillRect(-2, -2, 4, 4);

    // Torsion arms & bowstring
    ctx.fillStyle = pal.ink;
    ctx.fillRect(shift + 1, -8, 4, 16);
    ctx.fillRect(shift - 5, -2, 16, 4);
    ctx.fillStyle = pal.timberHi;
    ctx.fillRect(shift + 2, -7, 2, 14);
    // Stock rail
    ctx.fillStyle = pal.timberMid;
    ctx.fillRect(shift - 4, -1, 14, 2);
    // Drawn steel bolt tip (jade-glinted iron)
    ctx.fillStyle = pal.ironHi;
    ctx.fillRect(shift + 6, -1, 4, 2);
    ctx.fillStyle = recoil ? pal.slitGlint : pal.jade;
    ctx.fillRect(shift + 9, -1, 2, 2);

    ctx.restore();
  }

  function drawTower(ctx, st, t, fac, realm) {
    const pal = getPal(realm);
    const px = Math.round(st.x * CELL_PX);
    const py = Math.round(st.y * CELL_PX);
    const pw = Math.round((st.w || 2) * CELL_PX);
    const ph = Math.round((st.h || 2) * CELL_PX);
    const cx = Math.round(px + pw * 0.5);
    const cy = Math.round(py + ph * 0.5);

    if (st.breached) {
      drawBreachedRubble(ctx, px - 1, py - 1, pw + 2, ph + 2, t, st.x * 5 + st.y, realm);
      return;
    }

    const isCorner = st.type === 'wall_corner';
    const isRuin = st.type === 'tower_ruin';
    const isSpire = st.type === 'tower_spire';
    const isBrazier = st.type === 'tower_brazier';
    const isOutpost = st.type === 'tower_outpost';
    const isBallista = st.type === 'tower_ballista' || isOutpost;
    const pad = isCorner ? 1 : 2;
    const tx = px - pad;
    const ty = py - pad;
    const tw = pw + pad * 2;
    const th = ph + pad * 2;
    const aimRad = typeof st.aimRad === 'number'
      ? st.aimRad
      : ((typeof st.facing === 'number' ? st.facing : 180) * Math.PI / 180);

    // 2px stepped offset shadow
    drawSteppedShadow(ctx, tx, ty, tw, th, pal.shadowDeep, isOutpost ? 4 : 3);

    // Chamfered octagonal silhouette (chunky dark plum contour)
    ctx.fillStyle = pal.ink;
    ctx.fillRect(tx + 2, ty - 1, tw - 4, th + 2);
    ctx.fillRect(tx - 1, ty + 2, tw + 2, th - 4);
    ctx.fillRect(tx, ty, tw, th);

    // Flared base plinth + upper tier masonry
    ctx.fillStyle = pal.stoneDeep;
    ctx.fillRect(tx + 1, ty + 1, tw - 2, th - 2);
    ctx.fillStyle = pal.stoneDark;
    ctx.fillRect(tx + 1, ty + 1, tw - 2, th - 4);
    ctx.fillStyle = pal.stoneMid;
    ctx.fillRect(tx + 2, ty + 2, tw - 4, th - 6);
    // NW sunlit coping bevel
    ctx.fillStyle = pal.stoneLit;
    ctx.fillRect(tx + 2, ty + 1, tw - 5, 2);
    ctx.fillRect(tx + 1, ty + 2, 2, th - 6);
    ctx.fillStyle = pal.stoneRim;
    ctx.fillRect(tx + 2, ty + 1, Math.max(2, tw - 8), 1);

    // Corner merlons with crenel shadow slots
    const mSz = Math.max(4, Math.floor(Math.min(tw, th) * 0.24));
    const mPos = [
      [tx, ty], [tx + tw - mSz, ty],
      [tx, ty + th - mSz], [tx + tw - mSz, ty + th - mSz]
    ];
    for (let i = 0; i < 4; i++) {
      if (isRuin && i === 1) continue; // broken corner on ruin
      ctx.fillStyle = pal.ink;
      ctx.fillRect(mPos[i][0] - 1, mPos[i][1] - 1, mSz + 2, mSz + 2);
      ctx.fillStyle = (i === 0) ? pal.stoneRim : (i === 3 ? pal.stoneDark : pal.stoneLit);
      ctx.fillRect(mPos[i][0], mPos[i][1], mSz, mSz);
      ctx.fillStyle = pal.soot;
      if (i === 0 || i === 1) ctx.fillRect(mPos[i][0] + 1, mPos[i][1] + mSz, mSz - 2, 1);
    }

    // Paired offset notches & south arrow-slit lights hugged by soot
    if (!isRuin) {
      const pulse = 0.55 + 0.40 * Math.sin(t * 3.9 + st.x * 0.4);
      drawSootSlit(ctx, cx - 3, ty + th - 5, 2, 3, pal, pulse, isSpire);
      drawSootSlit(ctx, cx + 2, ty + th - 5, 2, 3, pal, pulse * 0.9, isSpire);
      drawPairedNotches(ctx, tx + 3, ty + th - 3, true, pal);
    } else {
      // Broken hollow interior & moss/mineral patch
      ctx.fillStyle = pal.soot;
      ctx.fillRect(tx + 4, ty + 4, tw - 8, th - 8);
      ctx.fillStyle = pal.jadeDk;
      ctx.fillRect(tx + 5, ty + 5, 3, 2);
    }

    // Faction collar inlay band
    if (st.owner > 0 && fac && fac.core && !isRuin) {
      ctx.fillStyle = fac.mid;
      ctx.fillRect(tx + mSz + 1, ty + 2, Math.max(2, tw - mSz * 2 - 2), 2);
      ctx.fillRect(tx + mSz + 1, ty + th - 4, Math.max(2, tw - mSz * 2 - 2), 2);
    }

    // Tower top signature feature
    if (isSpire) {
      const sp = 0.5 + 0.5 * Math.sin(t * 3.4 + st.x * 0.5);
      // Elongated split jade/lilac crystal spire rising from soot collar
      ctx.fillStyle = pal.soot;
      ctx.fillRect(cx - 5, cy - 6, 10, 12);
      drawSplitLozenge(ctx, cx, cy - 1, Math.max(4, Math.round(tw * 0.24)), pal, pal.jade, pal.jadeDk);
      ctx.fillStyle = rgbCss(parseRGB(pal.jade), 0.16 + 0.14 * sp);
      ctx.fillRect(cx - 7, cy - 7, 14, 14);
      if (sp > 0.72) {
        ctx.fillStyle = '#D6FAEF';
        ctx.fillRect(cx - 1, cy - 3, 1, 2);
      }
    } else if (isBrazier) {
      drawBrazier(ctx, cx, cy, Math.max(10, tw * 0.62), t, st.x * 0.2, realm);
    } else if (isBallista) {
      // Recessed timber/iron parapet deck
      ctx.fillStyle = pal.timberDk;
      ctx.fillRect(cx - 6, cy - 6, 12, 12);
      drawBallistaTurret(ctx, cx, cy, aimRad, !!st.recoil, pal);
    } else if (!isRuin && !isCorner) {
      // Bastion central split lozenge roof plaque
      drawSplitLozenge(ctx, cx, cy, Math.max(3, Math.round(tw * 0.22)), pal, pal.jade, pal.stoneDeep);
    }

    // Live fluttering swallowtail pennant
    if (st.owner > 0 && !isCorner && !isRuin) {
      const dir = (st.owner === 1 || st.owner === 4) ? 1 : -1;
      drawPennant(ctx, cx + dir * Math.round(tw * 0.22), ty - 7, fac, t, dir, 14, 7, realm, false);
    }
  }

  function drawCitadelKeep(ctx, st, t, fac, realm) {
    const pal = getPal(realm);
    const px = Math.round(st.x * CELL_PX);
    const py = Math.round(st.y * CELL_PX);
    const pw = Math.round((st.w || 6) * CELL_PX);
    const ph = Math.round((st.h || 6) * CELL_PX);
    const cx = Math.round(px + pw * 0.5);
    const cy = Math.round(py + ph * 0.5);
    const kx = px - 2;
    const ky = py - 2;
    const kw = pw + 4;
    const kh = ph + 4;
    const isBreached = !!st.breached;
    const aimRad = typeof st.aimRad === 'number'
      ? st.aimRad
      : ((typeof st.facing === 'number' ? st.facing : 180) * Math.PI / 180);

    // Heavy stepped fortress shadow
    drawSteppedShadow(ctx, kx, ky, kw, kh, pal.shadowDeep, 5);

    // Chunky plum outer foundation border + corner buttress flares
    ctx.fillStyle = pal.ink;
    ctx.fillRect(kx - 2, ky - 2, kw + 4, kh + 4);
    ctx.fillStyle = pal.stoneDeep;
    ctx.fillRect(kx, ky, kw, kh);

    // Tier 1: Courtyard staggered stone plinth
    const step = 10;
    for (let y = ky + 5; y < ky + kh - 5; y += 7) {
      const sh = (((y / 7) | 0) & 1) ? 5 : 0;
      for (let x = kx + 5 - sh; x < kx + kw - 5; x += step) {
        const sx = Math.max(kx + 5, x);
        const sw = Math.min(kx + kw - 5, x + step - 1) - sx;
        if (sw <= 1) continue;
        const hv = hashInt(sx, y, 733) & 3;
        ctx.fillStyle = hv === 3 ? pal.stoneMid : (hv === 0 ? pal.stoneDeep : pal.stoneDark);
        ctx.fillRect(sx, y, sw, 6);
      }
    }

    // Perimeter crenellated battlements with deep crenel shadows
    ctx.fillStyle = pal.stoneLit;
    ctx.fillRect(kx + 1, ky + 1, kw - 2, 4);
    ctx.fillRect(kx + 1, ky + 1, 4, kh - 2);
    ctx.fillStyle = pal.stoneDark;
    ctx.fillRect(kx + 1, ky + kh - 5, kw - 2, 4);
    ctx.fillRect(kx + kw - 5, ky + 1, 4, kh - 2);
    for (let sx = 7; sx < kw - 8; sx += 8) {
      ctx.fillStyle = pal.soot;
      ctx.fillRect(kx + sx, ky + 1, 3, 4);
      ctx.fillRect(kx + sx, ky + kh - 5, 3, 4);
      ctx.fillStyle = pal.shadowDeep;
      ctx.fillRect(kx + sx + 1, ky + 5, 3, 2);
    }
    for (let sy = 7; sy < kh - 8; sy += 8) {
      ctx.fillStyle = pal.soot;
      ctx.fillRect(kx + 1, ky + sy, 4, 3);
      ctx.fillRect(kx + kw - 5, ky + sy, 4, 3);
    }
    // Faction courtyard inlay ribbon
    const trim = (st.owner > 0 && fac) ? fac.mid : pal.jadeDk;
    ctx.strokeStyle = trim;
    ctx.lineWidth = 2;
    ctx.strokeRect(kx + 6, ky + 6, kw - 12, kh - 12);

    // Tier 2: Stepped masonry keep body with buttress ribs & roof ribs
    const m1 = Math.max(9, Math.floor(Math.min(kw, kh) * 0.16));
    drawSteppedShadow(ctx, kx + m1, ky + m1, kw - m1 * 2, kh - m1 * 2, pal.shadowDeep, 3);
    ctx.fillStyle = pal.ink;
    ctx.fillRect(kx + m1 - 1, ky + m1 - 1, kw - m1 * 2 + 2, kh - m1 * 2 + 2);
    ctx.fillStyle = isBreached ? pal.soot : pal.stoneMid;
    ctx.fillRect(kx + m1, ky + m1, kw - m1 * 2, kh - m1 * 2);
    // Sloped NW-lit vs SE-shadowed roof planes
    ctx.fillStyle = isBreached ? pal.stoneDark : pal.stoneLit;
    ctx.fillRect(kx + m1 + 1, ky + m1 + 1, kw - m1 * 2 - 2, Math.max(3, Math.floor((kh - m1 * 2) * 0.36)));
    ctx.fillStyle = pal.stoneDark;
    ctx.fillRect(kx + m1 + 1, ky + kh - m1 - 5, kw - m1 * 2 - 2, 4);
    ctx.fillRect(kx + kw - m1 - 5, ky + m1 + 1, 4, kh - m1 * 2 - 2);
    // Roof ribs
    ctx.fillStyle = pal.ink;
    for (let rx = kx + m1 + 8; rx < kx + kw - m1 - 6; rx += 10) {
      ctx.fillRect(rx, ky + m1 + 2, 1, kh - m1 * 2 - 4);
    }

    // Soot-hugged warm furnace/hearth slits along south & north faces
    const wp = 0.55 + 0.40 * Math.sin(t * 3.6 + st.x);
    const isStar = normalizeRealm(realm) === 'star';
    for (let wx = kx + m1 + 6; wx < kx + kw - m1 - 7; wx += 9) {
      drawSootSlit(ctx, wx, ky + kh - m1 - 3, 3, 4, pal, wp, isStar);
      drawSootSlit(ctx, wx, ky + m1 - 1, 3, 3, pal, wp * 0.85, isStar);
    }

    // Tier 3: Crown platform + inlaid jade split lozenge
    const m2 = Math.max(15, Math.floor(Math.min(kw, kh) * 0.28));
    if (kw - m2 * 2 >= 16) {
      ctx.fillStyle = pal.ink;
      ctx.fillRect(kx + m2 - 1, ky + m2 - 1, kw - m2 * 2 + 2, kh - m2 * 2 + 2);
      ctx.fillStyle = pal.stoneDark;
      ctx.fillRect(kx + m2, ky + m2, kw - m2 * 2, kh - m2 * 2);
      ctx.fillStyle = pal.stoneRim;
      ctx.fillRect(kx + m2 + 1, ky + m2 + 1, kw - m2 * 2 - 2, 2);
      ctx.fillStyle = (st.owner > 0 && fac) ? fac.core : pal.jade;
      ctx.fillRect(kx + m2 + 2, ky + m2 + 3, kw - m2 * 2 - 4, 1);
      ctx.fillRect(kx + m2 + 2, ky + kh - m2 - 4, kw - m2 * 2 - 4, 1);
    }

    // 4 sculpted corner bastion turrets with braziers
    const cSz = 10;
    const corners = [
      [kx, ky], [kx + kw - cSz, ky],
      [kx, ky + kh - cSz], [kx + kw - cSz, ky + kh - cSz]
    ];
    for (let i = 0; i < 4; i++) {
      const bx = corners[i][0];
      const by = corners[i][1];
      ctx.fillStyle = pal.ink;
      ctx.fillRect(bx - 1, by - 1, cSz + 2, cSz + 2);
      ctx.fillStyle = pal.stoneMid;
      ctx.fillRect(bx, by, cSz, cSz);
      ctx.fillStyle = pal.stoneRim;
      ctx.fillRect(bx, by, cSz, 2);
      ctx.fillRect(bx, by, 2, cSz - 2);
      drawBrazier(ctx, bx + cSz * 0.5, by + cSz * 0.5, 9, t, i * 1.4, realm);
    }

    if (isBreached) {
      const cr = Math.min(kw, kh) * 0.44;
      drawBreachedRubble(ctx, cx - cr * 0.5, cy - cr * 0.5, cr, cr, t, st.x + st.y, realm);
    } else {
      // Split lozenge keep seal + mounted siege ballista turret
      drawSplitLozenge(ctx, cx, cy, Math.max(6, Math.round(Math.min(kw, kh) * 0.14)), pal, pal.jade, pal.jadeDk);
      drawBallistaTurret(ctx, cx, cy, aimRad, !!st.recoil, pal);
    }

    // Prominent heraldic swallowtail pennants
    if (st.owner > 0 && fac) {
      drawPennant(ctx, kx + 5, ky - 10, fac, t, 1, 20, 9, realm, true);
      drawPennant(ctx, kx + kw - 5, ky - 10, fac, t, -1, 20, 9, realm, true);
      if (kw >= 64) {
        drawPennant(ctx, kx + m1 + 3, ky + m1 - 10, fac, t, 1, 17, 8, realm, true);
        drawPennant(ctx, kx + kw - m1 - 3, ky + m1 - 10, fac, t, -1, 17, 8, realm, true);
      }
    }
  }

  function drawFlag(ctx, st, t, fac, realm) {
    const pal = getPal(realm);
    const px = Math.round(st.x * CELL_PX);
    const py = Math.round(st.y * CELL_PX);
    const cx = px + 4;
    const cy = py + 4;
    // Stone plinth with split lozenge bevel
    ctx.fillStyle = pal.shadow;
    ctx.fillRect(cx - 2, cy + 2, 7, 4);
    ctx.fillStyle = pal.ink;
    ctx.fillRect(cx - 4, cy - 1, 8, 6);
    ctx.fillStyle = pal.stoneMid;
    ctx.fillRect(cx - 3, cy, 6, 4);
    ctx.fillStyle = pal.stoneRim;
    ctx.fillRect(cx - 3, cy, 5, 1);
    drawPennant(ctx, cx, cy - 11, fac, t, 1, 18, 9, realm, false);
  }

  // ---------------------------------------------------------------------------
  // Ship Exterior Plating Seams, Conduits, Deck Floor & Sculpted Thruster FX
  // ---------------------------------------------------------------------------

  function drawShipHullPanels(ctx, x0, y0, w, h, step, seed, realm) {
    const pal = getPal(realm);
    const rx0 = Math.round(x0);
    const ry0 = Math.round(y0);
    const rw = Math.round(w);
    const rh = Math.round(h);
    const stp = Math.max(16, Math.round(step || 24));
    let idx = 0;
    for (let x = rx0; x < rx0 + rw - 4; x += stp, idx++) {
      const hv = hashInt(idx, seed, 907);
      const pw = Math.min(stp + ((hv & 1) ? 4 : -2), rx0 + rw - x);
      if (pw <= 4) break;
      // Asymmetric layered plate tone shift
      if ((hv & 3) === 0 && pw > 8 && rh > 8) {
        ctx.fillStyle = 'rgba(184,210,206,0.09)';
        ctx.fillRect(x + 2, ry0 + 2, pw - 4, rh - 4);
      } else if ((hv & 3) === 1 && pw > 8 && rh > 8) {
        ctx.fillStyle = 'rgba(16,10,24,0.24)';
        ctx.fillRect(x + 2, ry0 + 2, pw - 4, rh - 4);
      }
      // Stepped plum seam + NW highlight lip
      if (x > rx0) {
        ctx.fillStyle = pal.ink;
        ctx.fillRect(x, ry0 + 1, 2, Math.max(1, rh - 2));
        ctx.fillStyle = rgbCss(parseRGB(pal.shipHullHi), 0.36);
        ctx.fillRect(x + 2, ry0 + 1, 1, Math.max(1, rh - 2));
      }
      // Paired offset rivets & sparse split lozenge hatch plaque
      if (pw >= 16 && rh >= 12) {
        ctx.fillStyle = pal.jadeDk;
        ctx.fillRect(x + 4, ry0 + 4, 2, 1);
        ctx.fillRect(x + pw - 5, ry0 + rh - 5, 2, 1);
        if ((hv & 7) === 3 && pw >= 20 && rh >= 16) {
          drawSplitLozenge(ctx, x + pw * 0.5, ry0 + rh * 0.5, 3, pal, pal.shipConduit, pal.shipHullDk);
        } else {
          drawPairedNotches(ctx, x + 5, ry0 + rh - 4, true, pal);
        }
      }
    }
    ctx.fillStyle = rgbCss(parseRGB(pal.shipHullHi), 0.30);
    ctx.fillRect(rx0 + 2, ry0 + 1, Math.max(1, rw - 4), 2);
    ctx.fillStyle = pal.ink;
    ctx.fillRect(rx0 + 2, ry0 + rh - 2, Math.max(1, rw - 4), 2);
  }

  function drawShipDeckOverlay(ctx, px, py, pw, ph, t, realm, overlayOnly) {
    const pal = getPal(realm);
    const x0 = Math.round(px);
    const y0 = Math.round(py);
    const w = Math.round(pw);
    const h = Math.round(ph);

    if (!overlayOnly) {
      ctx.fillStyle = pal.ink;
      ctx.fillRect(x0 - 1, y0 - 1, w + 2, h + 2);
      ctx.fillStyle = pal.shipHullDk;
      ctx.fillRect(x0, y0, w, h);
    }

    // Staggered ribbed deck plates with paired offset notches
    const tile = CELL_PX * 2;
    ctx.fillStyle = overlayOnly ? 'rgba(14,10,24,0.22)' : pal.ink;
    for (let x = x0; x < x0 + w; x += tile) {
      ctx.fillRect(x, y0, 1, h);
    }
    for (let y = y0; y < y0 + h; y += tile) {
      ctx.fillRect(x0, y, w, 1);
    }

    // Distinct recessed twin-rail conduit channels with slow packet pulse
    const pulseShift = posmod(t * 16, 24);
    for (let y = y0; y < y0 + h - 8; y += tile * 2) {
      for (let x = x0; x < x0 + w - 8; x += tile * 2) {
        const hv = hashInt(x >> 4, y >> 4, 439) & 7;
        ctx.fillStyle = overlayOnly ? 'rgba(110,228,210,0.14)' : pal.shipHullHi;
        ctx.fillRect(x + 2, y + 2, 2, 1);
        ctx.fillRect(x + tile - 4, y + tile - 3, 2, 1);
        if (hv === 0 && x + tile <= x0 + w && y + tile <= y0 + h) {
          // Recessed floor cable conduit plate
          ctx.fillStyle = pal.soot;
          ctx.fillRect(x + 3, y + 5, tile - 6, 5);
          ctx.fillStyle = pal.jadeDk;
          ctx.fillRect(x + 4, y + 6, tile - 8, 1);
          ctx.fillStyle = pal.shipConduit;
          const pOff = Math.floor(pulseShift) % Math.max(2, tile - 8);
          ctx.fillRect(x + 4 + pOff, y + 6, 2, 1);
        }
      }
    }
  }

  /** Sculpted stepped-chevron thruster plume hugged by nozzle soot */
  function drawShipThrusterPlume(ctx, x, y, nozzleH, power, t, seed, style, realm) {
    const pal = getPal(realm);
    const p = clamp(power === undefined ? 1.0 : power, 0, 1.3);
    const nx = Math.round(x);
    const ny = Math.round(y);
    const nh = Math.max(6, Math.round(nozzleH));

    // Soot shroud hugging engine bell lip
    ctx.fillStyle = pal.shipThrusterSoot;
    ctx.fillRect(nx - 6, ny - Math.round(nh * 0.62), 10, Math.round(nh * 1.24));

    if (p <= 0.04) {
      ctx.fillStyle = pal.ironDk;
      ctx.fillRect(nx - 4, ny - Math.round(nh * 0.35), 4, Math.round(nh * 0.7));
      return;
    }

    const flick = 0.86 + 0.16 * Math.sin(t * 14.0 + seed * 3.1) + 0.08 * Math.cos(t * 23.0 + seed);
    const len = Math.round(nh * (2.5 + 1.8 * p) * flick);
    const halfH = Math.max(3, Math.round(nh * 0.44));

    const outer = style === 'amber' ? pal.slitOuter : pal.jadeDk;
    const mid = style === 'amber' ? '#EF6426' : pal.shipThrusterA;
    const hi = style === 'amber' ? '#FFBF55' : pal.shipThrusterB;
    const glint = style === 'amber' ? '#FCE0A2' : '#CEF7F0';

    // Asymmetric stepped pixel wedge (upper-left shifted shear)
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const f0 = s / steps;
      const f1 = (s + 1) / steps;
      const segX = Math.round(nx - len * f1);
      const segW = Math.max(2, Math.round(len * (f1 - f0)) + 1);
      const shear = (s & 1) ? -1 : 0;
      const hOuter = Math.max(2, Math.round(halfH * 1.38 * (1 - f0 * 0.80)));
      ctx.fillStyle = rgbCss(parseRGB(outer), 0.44 * (1 - f0 * 0.45));
      ctx.fillRect(segX, ny - hOuter + shear, segW, hOuter * 2);

      if (s < steps - 1) {
        const hMid = Math.max(2, Math.round(halfH * 0.90 * (1 - f0 * 0.82)));
        ctx.fillStyle = mid;
        ctx.fillRect(segX, ny - hMid + shear, segW, hMid * 2);
      }
      if (s < 3) {
        const hHi = Math.max(1, Math.round(halfH * 0.46 * (1 - f0 * 0.65)));
        ctx.fillStyle = hi;
        ctx.fillRect(segX, ny - hHi, segW, hHi * 2);
      }
    }

    // Split shock-lozenge travelling aft along plume axis (replaces solid white block!)
    const dOff = Math.round(posmod(t * 78 + seed * 19, Math.max(14, len * 0.72)));
    const lx = nx - dOff - 3;
    ctx.fillStyle = glint;
    ctx.fillRect(lx - 2, ny - 1, 5, 2);
    ctx.fillRect(lx - 1, ny - 2, 3, 4);
    ctx.fillStyle = mid;
    ctx.fillRect(lx, ny - 2, 1, 4);

    // Sparse trailing exhaust cinders (bounded 3 rects)
    for (let k = 0; k < 3; k++) {
      const sp = posmod(t * 2.1 + k * 0.34 + seed * 0.17, 1.0);
      const ex = Math.round(nx - len * (0.45 + sp * 0.88));
      const ey = Math.round(ny + Math.sin(seed + k * 3.9 + sp * 7.2) * halfH * 0.62);
      ctx.fillStyle = rgbCss(parseRGB(hi), (1 - sp) * 0.85);
      ctx.fillRect(ex, ey, k === 0 ? 3 : 2, 1);
    }
  }

  // ---------------------------------------------------------------------------
  // Dispatcher for renderer.js
  // ---------------------------------------------------------------------------

  function drawGround(ctx, st, t, realm, world) {
    if (!st) return false;
    if (st.type === 'road' || st.type === 'road_slate') {
      drawRoad(ctx, st, realm);
      return true;
    }
    if (st.type === 'bridge_stone' || st.type === 'bridge_wood') {
      drawBridge(ctx, st, t, realm, world);
      return true;
    }
    return false;
  }

  function drawElevated(ctx, st, t, fac, realm, allStructs) {
    if (!st) return false;
    const conn = getConn(allStructs);
    if (st.type === 'wall') {
      drawWall(ctx, st, t, fac, realm, conn);
      return true;
    }
    if (st.type === 'gate') {
      drawGate(ctx, st, t, fac, realm);
      return true;
    }
    if (st.type === 'house') {
      drawHouse(ctx, st, t, fac, realm);
      return true;
    }
    if (st.type === 'flag') {
      drawFlag(ctx, st, t, fac, realm);
      return true;
    }
    if (st.type === 'keep') {
      drawCitadelKeep(ctx, st, t, fac, realm);
      return true;
    }
    if (
      st.type === 'wall_corner' ||
      st.type === 'tower_ballista' ||
      st.type === 'tower_brazier' ||
      st.type === 'tower_bastion' ||
      st.type === 'tower_outpost' ||
      st.type === 'tower_ruin' ||
      st.type === 'tower_spire'
    ) {
      drawTower(ctx, st, t, fac, realm);
      return true;
    }
    return false;
  }

  return {
    CELL_PX: CELL_PX,
    REALM_PALETTES: REALM_PALETTES,
    normalizeRealm: normalizeRealm,
    getPal: getPal,
    drawSteppedShadow: drawSteppedShadow,
    drawSplitLozenge: drawSplitLozenge,
    drawPairedNotches: drawPairedNotches,
    drawSootSlit: drawSootSlit,
    drawPennant: drawPennant,
    drawBrazier: drawBrazier,
    drawBreachedRubble: drawBreachedRubble,
    drawRoad: drawRoad,
    drawBridge: drawBridge,
    drawWall: drawWall,
    drawGate: drawGate,
    drawHouse: drawHouse,
    drawTower: drawTower,
    drawCitadelKeep: drawCitadelKeep,
    drawFlag: drawFlag,
    drawShipHullPanels: drawShipHullPanels,
    drawShipDeckOverlay: drawShipDeckOverlay,
    drawShipThrusterPlume: drawShipThrusterPlume,
    drawGround: drawGround,
    drawElevated: drawElevated
  };
});
