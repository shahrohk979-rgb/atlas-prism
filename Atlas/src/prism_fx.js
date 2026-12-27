/**
 * src/prism_fx.js — Deterministic Pixel War-Film VFX Library for Atlas Forge W5 ("Kiln & Tide").
 *
 * Dual-environment UMD module:
 *   - Browser: window.Atlas.PrismFX
 *   - Node.js: module.exports
 *
 * Portability & Hard Rules:
 *   - Pure Canvas 2D API only (fillRect, save/restore, globalAlpha, optional fillText in showcase).
 *   - ZERO DOM/window/document dependencies, ZERO ctx.filter, ZERO shadowBlur, ZERO gradients.
 *   - ZERO ctx.arc() circular outlines or universal radial bursts — every silhouette is pixel-stepped,
 *     asymmetric, grounded, and crafted with upper-left shared light, 2px stepped offset shadows,
 *     split lozenge inlays, paired offset notches, black-plum key lines, and jade highlights.
 *   - ZERO Math.random, Date.now, performance.now, or wall-clock calls. 100% deterministic from seed.
 *   - Strictly bounded draw calls per sample() invocation.
 *   - Focal white is extremely rare (tiny 1-2px glint accents at peak strike only).
 *
 * Also exposes drawShowcase(ctx, opts), which calls the exact same sample() pipeline across
 * contact ages (anticipation -> strike -> spread -> decay -> late -> residue) on a shared grid.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.PrismFX = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* -------------------------------------------------------------------------- */
  /* Constants & Vocabulary                                                     */
  /* -------------------------------------------------------------------------- */

  const CELL_PX = 8;
  const TAU = Math.PI * 2;
  const MAX_DRAWS_STD = 144;
  const MAX_DRAWS_LARGE = 240;
  const OVERVIEW_LOD_ZOOM = 0.32;
  const MID_LOD_ZOOM = 0.75;

  const EVENTS = Object.freeze([
    'blade',
    'spark',
    'melee',
    'bolt',
    'bolt_impact',
    'breach',
    'heavy',
    'hit_surface',
    'splash_water',
    'splash_wake',
    'splash_lava',
    'death_single',
    'death_mass',
    'casualty_cluster',
    'commander_down',
    'knockoff',
    'vapor_molten',
    'steam',
    'electrical',
    'power_change',
    'vacuum',
    'impact_pulse',
    'capture',
    'thruster',
    'debris_shard',
    'death_trace',
    'death_particle',
    'fire',
    'lava_sink'
  ]);

  const SURFACES = Object.freeze([
    'stone',
    'wet',
    'water',
    'wood',
    'steel',
    'metal',
    'hull',
    'glass',
    'molten',
    'lava',
    'soil',
    'vacuum',
    'salt'
  ]);

  const REALMS = Object.freeze(['tide', 'ember', 'star', 'neutral']);

  // Core print-like pixel war palette anchors (shared light upper-left, focal white rare)
  const C = Object.freeze({
    key:       '#170F1C', // Black plum key line (locked)
    keyDeep:   '#0F0914', // Deepest soot / shadow anchor
    shadow:    '#140C18', // Two-pixel stepped offset shadow tint
    soot:      '#231826', // Hugged soot border around hot sources
    jade:      '#6EE4D2', // Signature jade rim highlight
    jadeMid:   '#36A69B',
    jadeDark:  '#1E4C4F',
    glint:     '#F4F7ED', // Rare 1px focal specular (peak strike only, never broad wash)
    // Tide March
    tideDeep:  '#182E30',
    tideMid:   '#254846',
    tideSage:  '#50775D',
    tideLit:   '#96AE70',
    tideFoam:  '#BFE5DC',
    reed:      '#B8934A',
    reedDark:  '#6C5024',
    // Ember Rift
    basalt:    '#241B29',
    ironDark:  '#482431',
    ironMid:   '#88382B',
    ember:     '#EF6426',
    amber:     '#FFBF55',
    goldHot:   '#F2DA82',
    slag:      '#3B2028',
    // Star Salt
    voidDeep:  '#111427',
    indigo:    '#302955',
    lilac:     '#8983AC',
    lilacLit:  '#B8B3D2',
    frost:     '#9ECFE0',
    // Materials
    stoneDark: '#3A3240',
    stoneMid:  '#6A6370',
    stoneLit:  '#A39A9E',
    woodDark:  '#45291E',
    woodMid:   '#7F4F2F',
    woodLit:   '#BA8650',
    woodDust:  '#9E7B56',
    steelDark: '#343647',
    steelMid:  '#697387',
    steelLit:  '#ABB8C7',
    soilDark:  '#2D201D',
    soilMid:   '#593E2F',
    soilLit:   '#886446',
    glassDark: '#233F59',
    glassMid:  '#4FA5B8',
    glassLit:  '#A5E2DE',
    crimsonDk: '#471522',
    crimson:   '#B83243',
    crimsonLt: '#E07268'
  });

  const REALM_TINTS = Object.freeze({
    tide: {
      accent: C.jade,
      accentMid: C.tideSage,
      accentDark: C.tideDeep,
      dustDark: '#304340',
      dustMid: '#566E64',
      dustLit: '#93AB8D',
      ember: C.reed,
      emberLit: '#E0C478'
    },
    ember: {
      accent: C.amber,
      accentMid: C.ember,
      accentDark: C.ironDark,
      dustDark: '#2E1E26',
      dustMid: '#5B3432',
      dustLit: '#986352',
      ember: C.ember,
      emberLit: C.amber
    },
    star: {
      accent: C.jade,
      accentMid: C.lilac,
      accentDark: C.indigo,
      dustDark: '#1E1B38',
      dustMid: '#4A4370',
      dustLit: '#8983AC',
      ember: C.jade,
      emberLit: C.lilacLit
    },
    neutral: {
      accent: C.jade,
      accentMid: C.steelMid,
      accentDark: C.stoneDark,
      dustDark: '#2E2630',
      dustMid: '#5C545E',
      dustLit: '#948B8E',
      ember: C.ember,
      emberLit: C.amber
    }
  });

  const CAUSE_PALETTES = Object.freeze({
    melee:  { dark: C.crimsonDk, main: C.crimson,  lit: C.crimsonLt, accent: C.jade },
    bolt:   { dark: C.ironDark,  main: C.ember,    lit: C.amber,     accent: C.goldHot },
    lava:   { dark: C.basalt,    main: C.ember,    lit: C.amber,     accent: C.ironMid },
    pulse:  { dark: C.jadeDark,  main: C.jadeMid,  lit: C.jade,      accent: C.amber },
    vacuum: { dark: C.indigo,    main: C.lilac,    lit: C.frost,     accent: C.jade },
    fire:   { dark: C.ironDark,  main: C.ember,    lit: C.amber,     accent: C.goldHot },
    heat:   { dark: C.ironDark,  main: C.ironMid,  lit: C.ember,     accent: C.amber },
    steel:  { dark: C.steelDark, main: C.steelMid, lit: C.steelLit,  accent: C.amber }
  });

  const DEFAULT_MAX_AGE = Object.freeze({
    blade: 0.34,
    spark: 0.30,
    melee: 0.34,
    bolt: 1.0,
    bolt_impact: 0.42,
    breach: 1.05,
    heavy: 1.05,
    hit_surface: 0.50,
    splash_water: 0.65,
    splash_wake: 0.58,
    splash_lava: 0.80,
    death_single: 0.95,
    death_mass: 1.35,
    casualty_cluster: 1.35,
    commander_down: 1.40,
    knockoff: 0.65,
    vapor_molten: 1.45,
    steam: 1.35,
    electrical: 0.48,
    power_change: 0.55,
    vacuum: 0.72,
    impact_pulse: 0.90,
    capture: 1.25,
    thruster: 1.0,
    debris_shard: 4.5,
    death_trace: 18.0,
    death_particle: 0.9,
    fire: 0.85,
    lava_sink: 0.85
  });

  /* -------------------------------------------------------------------------- */
  /* Deterministic Math & Hash Helpers (zero Math.random, zero wall clock)      */
  /* -------------------------------------------------------------------------- */

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function posmod(n, m) {
    return ((n % m) + m) % m;
  }

  function mix32(h) {
    h |= 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function hashSeed(seed) {
    if (typeof seed === 'number' && Number.isFinite(seed)) {
      return mix32((Math.floor(seed * 1024) | 0) ^ 0x9e3779b9);
    }
    const s = String(seed === undefined || seed === null ? 1 : seed);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return mix32(h);
  }

  function hInt(seedU, a, b) {
    let h = seedU ^ Math.imul((a | 0) + 17, 0x27d4eb2d);
    h ^= Math.imul((b | 0) + 53, 0x165667b1);
    return mix32(h);
  }

  function rand01(seedU, a, b) {
    return (hInt(seedU, a, b) >>> 0) / 4294967296;
  }

  function randRange(seedU, a, b, lo, hi) {
    return lo + rand01(seedU, a, b) * (hi - lo);
  }

  function easeOutCubic(t) {
    const k = 1 - clamp(t, 0, 1);
    return 1 - k * k * k;
  }

  function easeOutQuad(t) {
    const k = 1 - clamp(t, 0, 1);
    return 1 - k * k;
  }

  function easeInQuad(t) {
    const k = clamp(t, 0, 1);
    return k * k;
  }

  function normalizeSurface(surf, realm) {
    const s = String(surf || '').toLowerCase();
    if (s === 'water' || s === 'wet' || s === 'shallow' || s === 'deep_water') return 'wet';
    if (s === 'metal' || s === 'steel' || s === 'iron' || s === 'hull' || s === 'armor') return 'steel';
    if (s === 'lava' || s === 'molten' || s === 'magma') return 'molten';
    if (s === 'wood' || s === 'timber' || s === 'bridge' || s === 'dock') return 'wood';
    if (s === 'glass' || s === 'window') return 'glass';
    if (s === 'salt' || s === 'crystal' || s === 'star') return 'salt';
    if (s === 'soil' || s === 'mud' || s === 'dirt' || s === 'sand') return 'soil';
    if (s === 'vacuum' || s === 'void') return 'vacuum';
    if (s === 'stone' || s === 'rock' || s === 'masonry' || s === 'wall' || s === 'basalt') return 'stone';
    if (realm === 'star') return 'salt';
    if (realm === 'tide') return 'stone';
    return 'stone';
  }

  function resolveDir(req, seedU) {
    let dx = req.dirX;
    let dy = req.dirY;
    if (typeof dx === 'number' && typeof dy === 'number' && (Math.abs(dx) + Math.abs(dy)) > 1e-4) {
      const len = Math.hypot(dx, dy) || 1;
      return { x: dx / len, y: dy / len, ang: Math.atan2(dy, dx) };
    }
    if (typeof req.angle === 'number' && Number.isFinite(req.angle)) {
      return { x: Math.cos(req.angle), y: Math.sin(req.angle), ang: req.angle };
    }
    // Deterministic slightly-asymmetric angle biased right/down-right for upper-left lighting drama
    const ang = randRange(seedU, 91, 7, -0.85, 0.72);
    return { x: Math.cos(ang), y: Math.sin(ang), ang };
  }

  function getRealmTint(realm) {
    return REALM_TINTS[realm] || REALM_TINTS.neutral;
  }

  function resolveCause(req) {
    const c = String(req.cause || '').toLowerCase();
    if (CAUSE_PALETTES[c]) return CAUSE_PALETTES[c];
    if (req.type === 'vacuum') return CAUSE_PALETTES.vacuum;
    if (req.type === 'impact_pulse') return CAUSE_PALETTES.pulse;
    if (req.type === 'lava_sink' || req.type === 'splash_lava') return CAUSE_PALETTES.lava;
    if (req.type === 'bolt' || req.type === 'bolt_impact') return CAUSE_PALETTES.bolt;
    if (req.type === 'fire') return CAUSE_PALETTES.fire;
    return CAUSE_PALETTES.melee;
  }

  /* -------------------------------------------------------------------------- */
  /* Bounded Pixel-Stepped Drawing Context                                      */
  /* -------------------------------------------------------------------------- */

  function makeDC(ctx, ox, oy, s, budget, baseAlpha) {
    return {
      ctx,
      ox: Math.round(ox),
      oy: Math.round(oy),
      s: Math.max(1, s),
      draws: 0,
      maxDraws: budget,
      baseAlpha: baseAlpha === undefined ? 1 : clamp(baseAlpha, 0, 1)
    };
  }

  function snap(dc, v) {
    return Math.round(v / dc.s) * dc.s;
  }

  // Built-in portable 3x5 bitmap pixel font (zero ctx.fillText / font mismatches across Skia & Chrome!)
  const FONT_3X5 = Object.freeze({
    'A': [0b010,0b101,0b111,0b101,0b101],
    'B': [0b110,0b101,0b110,0b101,0b110],
    'C': [0b011,0b100,0b100,0b100,0b011],
    'D': [0b110,0b101,0b101,0b101,0b110],
    'E': [0b111,0b100,0b110,0b100,0b111],
    'F': [0b111,0b100,0b110,0b100,0b100],
    'G': [0b011,0b100,0b101,0b101,0b011],
    'H': [0b101,0b101,0b111,0b101,0b101],
    'I': [0b111,0b010,0b010,0b010,0b111],
    'J': [0b001,0b001,0b001,0b101,0b010],
    'K': [0b101,0b101,0b110,0b101,0b101],
    'L': [0b100,0b100,0b100,0b100,0b111],
    'M': [0b101,0b111,0b111,0b101,0b101],
    'N': [0b110,0b101,0b101,0b101,0b101],
    'O': [0b010,0b101,0b101,0b101,0b010],
    'P': [0b110,0b101,0b110,0b100,0b100],
    'Q': [0b010,0b101,0b101,0b111,0b011],
    'R': [0b110,0b101,0b110,0b101,0b101],
    'S': [0b011,0b100,0b010,0b001,0b110],
    'T': [0b111,0b010,0b010,0b010,0b010],
    'U': [0b101,0b101,0b101,0b101,0b111],
    'V': [0b101,0b101,0b101,0b101,0b010],
    'W': [0b101,0b101,0b111,0b111,0b101],
    'X': [0b101,0b101,0b010,0b101,0b101],
    'Y': [0b101,0b101,0b010,0b010,0b010],
    'Z': [0b111,0b001,0b010,0b100,0b111],
    '0': [0b111,0b101,0b101,0b101,0b111],
    '1': [0b010,0b110,0b010,0b010,0b111],
    '2': [0b110,0b001,0b010,0b100,0b111],
    '3': [0b110,0b001,0b010,0b001,0b110],
    '4': [0b101,0b101,0b111,0b001,0b001],
    '5': [0b111,0b100,0b110,0b001,0b110],
    '6': [0b011,0b100,0b111,0b101,0b111],
    '7': [0b111,0b001,0b010,0b010,0b010],
    '8': [0b111,0b101,0b111,0b101,0b111],
    '9': [0b111,0b101,0b111,0b001,0b110],
    '.': [0b000,0b000,0b000,0b000,0b010],
    ':': [0b000,0b010,0b000,0b010,0b000],
    '-': [0b000,0b000,0b111,0b000,0b000],
    '+': [0b000,0b010,0b111,0b010,0b000],
    '=': [0b000,0b111,0b000,0b111,0b000],
    '/': [0b001,0b001,0b010,0b100,0b100],
    '(': [0b001,0b010,0b010,0b010,0b001],
    ')': [0b100,0b010,0b010,0b010,0b100],
    '_': [0b000,0b000,0b000,0b000,0b111],
    '·': [0b000,0b000,0b010,0b000,0b000],
    '×': [0b000,0b101,0b010,0b101,0b000],
    'x': [0b000,0b101,0b010,0b101,0b000],
    ' ': [0b000,0b000,0b000,0b000,0b000]
  });

  function bitmapWidth(text, scale) {
    const sc = Math.max(1, Math.round(scale || 1));
    const str = String(text || '');
    return str.length > 0 ? (str.length * 4 - 1) * sc : 0;
  }

  function drawBitmapText(ctx, text, x, y, col, scale, align, alpha) {
    const sc = Math.max(1, Math.round(scale || 1));
    const str = String(text || '').toUpperCase();
    const totalW = bitmapWidth(str, sc);
    let ox = Math.round(x);
    if (align === 'center') ox = Math.round(x - totalW * 0.5);
    else if (align === 'right') ox = Math.round(x - totalW);
    const oy = Math.round(y);
    ctx.fillStyle = col;
    if (alpha !== undefined) ctx.globalAlpha = alpha;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      const glyph = FONT_3X5[ch] || FONT_3X5[' '];
      const gx = ox + i * 4 * sc;
      for (let row = 0; row < 5; row++) {
        const bits = glyph[row];
        if (!bits) continue;
        // Coalesce horizontal runs for fewer fillRect calls
        if (bits === 0b111) {
          ctx.fillRect(gx, oy + row * sc, 3 * sc, sc);
        } else if (bits === 0b110) {
          ctx.fillRect(gx, oy + row * sc, 2 * sc, sc);
        } else if (bits === 0b011) {
          ctx.fillRect(gx + sc, oy + row * sc, 2 * sc, sc);
        } else {
          if (bits & 4) ctx.fillRect(gx, oy + row * sc, sc, sc);
          if (bits & 2) ctx.fillRect(gx + sc, oy + row * sc, sc, sc);
          if (bits & 1) ctx.fillRect(gx + 2 * sc, oy + row * sc, sc, sc);
        }
      }
    }
  }

  function rect(dc, rx, ry, rw, rh, col, alpha) {
    if (dc.draws >= dc.maxDraws) return false;
    const a = (alpha === undefined ? 1 : clamp(alpha, 0, 1)) * dc.baseAlpha;
    if (a <= 0.03) return false;
    let ix = Math.round(rx);
    let iy = Math.round(ry);
    let iw = Math.round(rw);
    let ih = Math.round(rh);
    if (iw < 0) { ix += iw; iw = -iw; }
    if (ih < 0) { iy += ih; ih = -ih; }
    const w = Math.max(dc.s, iw * dc.s);
    const h = Math.max(dc.s, ih * dc.s);
    const x = dc.ox + ix * dc.s;
    const y = dc.oy + iy * dc.s;
    dc.ctx.globalAlpha = a;
    dc.ctx.fillStyle = col;
    dc.ctx.fillRect(x, y, w, h);
    dc.draws++;
    return true;
  }

  // Shared two-pixel stepped offset shadow (+2, +2 grid units)
  function shadowOffsetRect(dc, rx, ry, rw, rh, alpha) {
    return rect(dc, rx + 2, ry + 2, rw, rh, C.shadow, (alpha === undefined ? 0.48 : alpha));
  }

  // Pixel-stepped Bresenham/DDA segment (grid units relative to dc origin)
  function steppedLine(dc, x0, y0, x1, y1, thick, col, alpha, maxSegs) {
    const ix0 = Math.round(x0);
    const iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = ix1 - ix0;
    const dy = iy1 - iy0;
    const steps = Math.max(1, Math.min(maxSegs || 10, Math.max(Math.abs(dx), Math.abs(dy))));
    const th = Math.max(1, Math.round(thick || 1));
    let lastX = 1e9;
    let lastY = 1e9;
    // Coalesce horizontal/vertical spans for crisp silhouette AND fewer draw calls
    const stride = Math.max(1, Math.ceil(steps / (maxSegs || 8)));
    for (let i = 0; i <= steps; i += stride) {
      if (dc.draws >= dc.maxDraws) break;
      const t0 = i / steps;
      const t1 = Math.min(1, (i + stride) / steps);
      const ax = Math.round(ix0 + dx * t0);
      const ay = Math.round(iy0 + dy * t0);
      const bx = Math.round(ix0 + dx * t1);
      const by = Math.round(iy0 + dy * t1);
      if (ax === lastX && ay === lastY && bx === ax && by === ay) continue;
      const rx = Math.min(ax, bx);
      const ry = Math.min(ay, by);
      const rw = Math.max(th, Math.abs(bx - ax) + (th > 1 ? Math.round(th * 0.5) : 1));
      const rh = Math.max(th, Math.abs(by - ay) + (th > 1 ? Math.round(th * 0.5) : 1));
      if (Math.abs(dx) >= Math.abs(dy)) {
        rect(dc, rx, Math.round((ay + by) * 0.5 - th * 0.5), rw, th, col, alpha);
      } else {
        rect(dc, Math.round((ax + bx) * 0.5 - th * 0.5), ry, th, rh, col, alpha);
      }
      lastX = ax;
      lastY = ay;
    }
  }

  // Sculpted chip with upper-left highlight, black-plum key underside, and optional 2px shadow
  function keyedChip(dc, rx, ry, rw, rh, litCol, midCol, alpha, withShadow) {
    const w = Math.max(2, Math.round(rw));
    const h = Math.max(2, Math.round(rh));
    if (withShadow) shadowOffsetRect(dc, rx, ry, w, h, (alpha === undefined ? 1 : alpha) * 0.44);
    rect(dc, rx - 1, ry, w + 2, h + 1, C.key, (alpha === undefined ? 1 : alpha) * 0.90);
    rect(dc, rx, ry, w, h, midCol, alpha);
    // Upper-left light lip
    rect(dc, rx, ry, Math.max(1, w - 1), 1, litCol, alpha);
    if (h >= 3) rect(dc, rx, ry, 1, h - 1, litCol, alpha);
  }

  // Signature recurring motif: Split Lozenge inlay (upper-left lit half / lower-right shaded half)
  function splitLozenge(dc, cx, cy, rx, ry, litCol, darkCol, alpha, split) {
    const a = alpha === undefined ? 1 : alpha;
    const gap = split ? 1 : 0;
    const rxi = Math.max(2, Math.round(rx));
    const ryi = Math.max(2, Math.round(ry));
    // Black plum key diamond backing (3 stepped bands)
    rect(dc, cx - rxi, cy - 1, rxi * 2 + 1, 3, C.key, a * 0.85);
    rect(dc, cx - rxi + 1, cy - Math.max(1, ryi - 1), (rxi - 1) * 2 + 1, Math.max(3, ryi * 2 - 1), C.key, a * 0.85);
    rect(dc, cx - 1, cy - ryi, 3, ryi * 2 + 1, C.key, a * 0.85);
    // Left/top lit half
    rect(dc, cx - rxi + 1 - gap, cy - 1, Math.max(1, rxi - 1), 2, litCol, a);
    rect(dc, cx - Math.max(1, rxi - 2) - gap, cy - Math.max(1, ryi - 1), Math.max(1, rxi - 2), ryi, litCol, a);
    // Right/bottom shaded half (shifted slightly down-right if split!)
    rect(dc, cx + 1 + gap, cy, Math.max(1, rxi - 1), 2, darkCol, a);
    rect(dc, cx + 1 + gap, cy - Math.max(0, ryi - 2), Math.max(1, rxi - 2), Math.max(2, ryi - 1), darkCol, a);
  }

  // Signature recurring motif: Paired Offset Notches aligned to (dx, dy)
  function pairedNotch(dc, cx, cy, dx, dy, len, col, alpha, gap) {
    const nx = -dy;
    const ny = dx;
    const g = gap === undefined ? 2.5 : gap;
    const L = Math.max(2, Math.round(len));
    // Upper/left notch shifted slightly forward; lower/right notch offset trailing
    const x1a = cx + nx * g + dx * 1;
    const y1a = cy + ny * g + dy * 1;
    const x1b = x1a + dx * L;
    const y1b = y1a + dy * L;
    const x2a = cx - nx * g - dx * (L * 0.35);
    const y2a = cy - ny * g - dy * (L * 0.35);
    const x2b = x2a + dx * (L * 0.82);
    const y2b = y2a + dy * (L * 0.82);
    steppedLine(dc, x1a, y1a + 1, x1b, y1b + 1, 1, C.key, (alpha === undefined ? 1 : alpha) * 0.72, 4);
    steppedLine(dc, x1a, y1a, x1b, y1b, 1, col, alpha, 4);
    steppedLine(dc, x2a, y2a + 1, x2b, y2b + 1, 1, C.key, (alpha === undefined ? 1 : alpha) * 0.72, 4);
    steppedLine(dc, x2a, y2a, x2b, y2b, 1, col, alpha, 4);
  }

  // Asymmetric stepped dust/vapor terrace cluster (never circular!)
  function terracePuff(dc, cx, cy, rw, rh, darkCol, midCol, litCol, alpha) {
    const w = Math.max(3, Math.round(rw));
    const h = Math.max(2, Math.round(rh));
    // Stepped grounded underside
    rect(dc, cx - Math.floor(w * 0.45), cy + 1, w, Math.max(2, Math.round(h * 0.55)), C.key, alpha * 0.52);
    rect(dc, cx - Math.floor(w * 0.5), cy, w, Math.max(2, Math.round(h * 0.6)), darkCol, alpha * 0.90);
    // Offset mid body shifted up-left
    rect(dc, cx - Math.floor(w * 0.6), cy - Math.round(h * 0.4), Math.max(2, Math.round(w * 0.85)), Math.max(2, Math.round(h * 0.7)), midCol, alpha);
    // Crisp top-left crown lip
    rect(dc, cx - Math.floor(w * 0.52), cy - Math.round(h * 0.62), Math.max(2, Math.round(w * 0.52)), Math.max(1, Math.round(h * 0.35)), litCol, alpha * 0.96);
  }

  /* -------------------------------------------------------------------------- */
  /* Surface-Specific Asymmetric Impact Scatter                                 */
  /* -------------------------------------------------------------------------- */

  function drawSurfaceScatter(dc, surf, phase, p, seedU, dir, intensity, realm, isMacro) {
    const rt = getRealmTint(realm);
    const dx = dir.x;
    const dy = dir.y;
    const nx = -dy;
    const ny = dx;
    const cntScale = isMacro ? 0.55 : clamp(intensity, 0.4, 1.8);

    if (phase === 'anticipation') {
      // Subtle surface telegraph ticks (no burst yet)
      if (surf === 'wet') {
        rect(dc, -3, 1, 6, 1, C.tideFoam, 0.35 + p * 0.3);
        rect(dc, -1, 0, 2, 1, C.jade, 0.4 + p * 0.3);
      } else if (surf === 'steel') {
        rect(dc, dx * 2, dy * 2, 1, 1, C.glint, 0.45 + p * 0.4);
        pairedNotch(dc, 0, 0, dx, dy, 3, C.steelLit, 0.35 + p * 0.3, 2);
      } else if (surf === 'wood') {
        rect(dc, -2, -1, 4, 1, C.woodDark, 0.55 + p * 0.3);
        rect(dc, 0, 0, 2, 1, C.woodLit, 0.35 + p * 0.25);
      } else if (surf === 'molten') {
        rect(dc, -3, 0, 6, 2, C.soot, 0.6 + p * 0.25);
        rect(dc, -1, 0, 2, 1, C.ember, 0.45 + p * 0.35);
      } else {
        rect(dc, -2, 0, 3, 1, C.key, 0.5 + p * 0.35);
        rect(dc, -1, -1, 1, 1, rt.dustLit, 0.4 + p * 0.3);
      }
      return;
    }

    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const fade = phase === 'residue' ? (1 - p * 0.65) * 0.78 : (phase === 'decay' ? 1 - p * 0.38 : 1.0);
    const spread = easeOutCubic(u);

    if (surf === 'wet') {
      // Asymmetric directional splash fan + broken scalloped foam crescents (NO circular outlines)
      const nDrops = Math.max(3, Math.round(6 * cntScale));
      if (phase === 'strike' || phase === 'decay') {
        // Skewed whip crown leaning toward dir
        const cw = Math.round(4 + spread * 10 * intensity);
        const ch = Math.round(3 + (1 - Math.abs(u - 0.35)) * 7);
        rect(dc, dx * 2 - Math.round(cw * 0.35), dy * 1 + 1, cw, 2, C.tideDeep, fade * 0.85);
        rect(dc, dx * 4 - Math.round(cw * 0.2), -ch * 0.5 + 1, Math.round(cw * 0.65), Math.max(2, ch * 0.5), C.tideMid, fade);
        rect(dc, dx * 5 - 1, -ch * 0.75, 4, 2, C.tideFoam, fade * 0.96);
        if (phase === 'strike' && p < 0.45) rect(dc, dx * 4, -ch * 0.75, 2, 1, C.glint, 0.85);
        // Interrupted scalloped foam arcs (two broken horizontal-curved strips, never rings!)
        const rx = 5 + spread * 11;
        rect(dc, dx * 3 - rx, 3, Math.round(rx * 0.7), 1, C.tideFoam, fade * 0.82);
        rect(dc, dx * 3 + 2, 2, Math.round(rx * 0.65), 1, C.jade, fade * 0.72);
        rect(dc, -rx * 0.75, -2, Math.round(rx * 0.45), 1, C.tideFoam, fade * 0.65);
      }
      for (let i = 0; i < nDrops; i++) {
        const ang = dir.ang + randRange(seedU, i, 21, -1.25, 1.35);
        const spd = randRange(seedU, i, 22, 8, 22) * intensity;
        const px = Math.cos(ang) * spd * spread;
        const py = Math.sin(ang) * spd * spread * 0.54 - Math.sin(clamp(u * 1.3, 0, 1) * Math.PI) * (4 + (i % 3) * 1.5);
        const sz = (i === 0 || i === 2) && u < 0.65 ? 2 : 1;
        if (phase === 'residue') {
          rect(dc, px * 0.75, Math.abs(py) * 0.35 + 1, sz + 1, 1, C.tideDeep, fade * 0.75);
        } else {
          rect(dc, px, py + 1, sz, sz, C.key, fade * 0.6);
          rect(dc, px, py, sz, sz, i % 2 === 0 ? C.tideFoam : C.jade, fade);
        }
      }
      // Damp residue blotch
      if (phase === 'decay' || phase === 'residue') {
        rect(dc, -5 + dx * 2, 1, 9, 3, C.tideDeep, fade * 0.55);
        rect(dc, -3 + dx * 2, 2, 5, 1, C.tideMid, fade * 0.45);
      }
      return;
    }

    if (surf === 'wood') {
      // Long tapered grain splinters (3:1 to 5:1 aspect) shearing across direction + sawdust tufts
      const nSplint = Math.max(3, Math.round(5 * cntScale));
      for (let i = 0; i < nSplint; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        const ang = dir.ang + side * randRange(seedU, i, 31, 0.25, 1.45);
        const dist = randRange(seedU, i, 32, 6, 20) * (phase === 'residue' ? 0.85 : spread) * intensity;
        const grav = Math.pow(u, 1.55) * (4 + (i % 3) * 2);
        const px = Math.cos(ang) * dist;
        const py = Math.sin(ang) * dist * 0.52 + grav;
        const len = Math.round(randRange(seedU, i, 33, 3.5, 6.5));
        const sx = Math.cos(ang) * len;
        const sy = Math.sin(ang) * len * 0.6;
        if (phase === 'residue') {
          steppedLine(dc, px, py + 1, px + sx, py + sy + 1, 1, C.key, fade * 0.6, 4);
          steppedLine(dc, px, py, px + sx, py + sy, 1, i % 2 === 0 ? C.woodMid : C.woodDark, fade, 4);
        } else {
          steppedLine(dc, px + 1, py + 1, px + sx + 1, py + sy + 1, 1, C.shadow, fade * 0.55, 5);
          steppedLine(dc, px, py, px + sx, py + sy, 1, i % 2 === 0 ? '#D4A160' : C.woodMid, fade, 5);
          if (i % 2 === 0) rect(dc, px, py, 1, 1, C.woodLit, fade);
        }
      }
      if (phase === 'strike' || phase === 'decay') {
        terracePuff(dc, dx * 4 + nx * 2, dy * 2, 6 + spread * 4, 4, C.woodDark, C.woodDust, C.woodLit, fade * 0.68);
      }
      // Diagonal grain notch scar
      pairedNotch(dc, 0, 0, dx, dy, 4, C.woodDark, fade * 0.75, 2);
      return;
    }

    if (surf === 'steel') {
      // Kinked hot ricochet spark needles + cooling amber slag beads + rare tight peak glint
      const nSparks = Math.max(4, Math.round(7 * cntScale));
      if (phase === 'strike' && p < 0.55) {
        rect(dc, -1, -1, 3, 3, C.amber, 0.92);
        rect(dc, 0, 0, 1, 1, C.glint, 0.95);
      }
      for (let i = 0; i < nSparks; i++) {
        // Skewed asymmetric forward-upper ricochet spray (not symmetrical bowtie)
        const ang = dir.ang + randRange(seedU, i, 41, -1.25, 0.72) + (i % 3 === 0 ? 0.55 : 0);
        const reach = randRange(seedU, i, 42, 7, 21) * intensity;
        const d0 = reach * Math.max(0, spread - 0.34);
        const d1 = reach * spread;
        const bx = Math.cos(ang) * d0;
        const by = Math.sin(ang) * d0 * 0.72;
        const mx = Math.cos(ang) * ((d0 + d1) * 0.5);
        const my = Math.sin(ang) * ((d0 + d1) * 0.5) * 0.72;
        // Kinked bounce on longer sparks
        const kink = (i % 2 === 0 ? 1 : -1) * (u > 0.3 ? 0.55 : 0.15);
        const ex = mx + Math.cos(ang + kink) * (d1 - d0) * 0.6;
        const ey = my + Math.sin(ang + kink) * (d1 - d0) * 0.48 + u * u * 3;
        if (phase === 'residue') {
          rect(dc, ex, ey, 2, 1, i % 2 === 0 ? '#6E4852' : C.steelMid, fade * 0.85);
        } else {
          const hotCol = u < 0.32 ? C.goldHot : (u < 0.6 ? C.amber : C.ember);
          steppedLine(dc, bx, by + 1, mx, my + 1, 1, C.key, fade * 0.55, 4);
          steppedLine(dc, bx, by, mx, my, 1, hotCol, fade, 4);
          steppedLine(dc, mx, my, ex, ey, 1, u < 0.4 ? C.amber : C.ironMid, fade * 0.9, 4);
        }
      }
      // Bluish-plum heat welt residue
      if (phase === 'decay' || phase === 'residue') {
        rect(dc, -2, -1, 5, 2, C.key, fade * 0.7);
        rect(dc, -1, 0, 3, 1, C.steelDark, fade * 0.8);
      }
      return;
    }

    if (surf === 'glass' || surf === 'salt') {
      const lit = surf === 'glass' ? C.glassLit : C.lilacLit;
      const mid = surf === 'glass' ? C.glassMid : C.lilac;
      const dk  = surf === 'glass' ? C.glassDark : C.indigo;
      const nShards = Math.max(3, Math.round(6 * cntScale));
      if (phase === 'strike' && p < 0.4) {
        splitLozenge(dc, dx * 2, dy * 1, 3, 4, C.jade, mid, 0.95, true);
      }
      for (let i = 0; i < nShards; i++) {
        const ang = dir.ang + randRange(seedU, i, 51, -1.8, 1.8);
        const dist = randRange(seedU, i, 52, 5, 19) * (phase === 'residue' ? 0.88 : spread) * intensity;
        const px = Math.cos(ang) * dist;
        const py = Math.sin(ang) * dist * 0.72 + Math.pow(u, 1.4) * 3.5;
        if (i < 2 && !isMacro) {
          splitLozenge(dc, Math.round(px), Math.round(py), 2, 3, lit, dk, fade, phase !== 'strike');
        } else {
          keyedChip(dc, px, py, i % 2 === 0 ? 3 : 2, 2, lit, mid, fade, phase === 'residue');
        }
      }
      return;
    }

    if (surf === 'molten') {
      const nGlobs = Math.max(3, Math.round(5 * cntScale));
      rect(dc, -4, 0, 8, 3, C.soot, fade * 0.85);
      for (let i = 0; i < nGlobs; i++) {
        const ang = dir.ang + randRange(seedU, i, 61, -1.5, 1.5);
        const dist = randRange(seedU, i, 62, 4, 15) * spread * intensity;
        const arc = Math.sin(clamp(u * 1.15, 0, 1) * Math.PI) * (4 + (i % 3) * 2.5);
        const px = Math.cos(ang) * dist;
        const py = Math.sin(ang) * dist * 0.55 - arc;
        if (phase === 'residue') {
          keyedChip(dc, px * 0.75, Math.abs(py) * 0.3, 3, 2, C.ironMid, C.basalt, fade, true);
        } else {
          keyedChip(dc, px, py, i % 2 === 0 ? 3 : 2, 2, u < 0.45 ? C.amber : C.ember, C.ironDark, fade, false);
        }
      }
      return;
    }

    // Default: stone / soil — chunky angled mineral chips + dry dust fan
    const isSoil = surf === 'soil';
    const lit = isSoil ? C.soilLit : C.stoneLit;
    const mid = isSoil ? C.soilMid : C.stoneMid;
    const dk  = isSoil ? C.soilDark : C.stoneDark;
    const nChips = Math.max(3, Math.round(5 * cntScale));
    if (phase === 'strike' || phase === 'decay') {
      terracePuff(dc, dx * 5 + nx * 2, dy * 2 - 1, 7 + spread * 5, 4 + spread * 2, dk, mid, lit, fade * 0.62);
    }
    for (let i = 0; i < nChips; i++) {
      const ang = dir.ang + randRange(seedU, i, 71, -1.35, 1.35);
      const dist = randRange(seedU, i, 72, 4, 17) * (phase === 'residue' ? 0.85 : spread) * intensity;
      const bounce = phase === 'residue' ? 0 : Math.pow(u, 1.6) * (3 + (i % 2) * 2.5);
      const px = Math.cos(ang) * dist;
      const py = Math.sin(ang) * dist * 0.68 + bounce;
      const cw = (i === 0) ? 4 : (i % 2 === 0 ? 3 : 2);
      const ch = (i === 0) ? 3 : 2;
      keyedChip(dc, px, py, cw, ch, lit, mid, fade, phase !== 'strike');
    }
    // Spall pit residue
    if (phase === 'decay' || phase === 'residue') {
      rect(dc, -2, 0, 5, 2, C.key, fade * 0.72);
      rect(dc, -1, 0, 3, 1, dk, fade * 0.85);
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Primary Asymmetric VFX Samplers                                            */
  /* -------------------------------------------------------------------------- */

  // 1. Blade / Melee / Spark — Paired angled crescent/wedge chips + surface scatter
  function fxBlade(dc, phase, p, seedU, dir, req, isMacro) {
    const rt = getRealmTint(req.realm);
    const dx = dir.x;
    const dy = dir.y;
    const nx = -dy;
    const ny = dx;
    const colA = req.color || C.jade;
    const colHi = req.hi || C.glint;
    const surf = req.surface ? normalizeSurface(req.surface, req.realm) : null;

    if (phase === 'anticipation') {
      // Drawn-back telegraph wedge + twin faint jade notches pointing down the cut
      const pull = (1 - p) * 6;
      const ax = -dx * (5 + pull);
      const ay = -dy * (5 + pull);
      pairedNotch(dc, ax, ay, dx, dy, 4 + p * 3, C.jade, 0.35 + p * 0.45, 3);
      rect(dc, ax + nx * 2, ay + ny * 2, 2, 2, colA, 0.4 + p * 0.4);
      if (surf) drawSurfaceScatter(dc, surf, 'anticipation', p, seedU, dir, req.intensity, req.realm, isMacro);
      return;
    }

    if (phase === 'strike') {
      const sweep = easeOutQuad(p);
      // Primary longer sweeping angled wedge (upper flank, pushed cleanly apart from counter-chip)
      const x1a = -dx * 5 + nx * (5 + sweep * 2);
      const y1a = -dy * 5 + ny * (5 + sweep * 2);
      const x1b = dx * (10 + sweep * 4) + nx * (1 + sweep * 1);
      const y1b = dy * (10 + sweep * 4) + ny * (1 + sweep * 1);
      steppedLine(dc, x1a + 2, y1a + 2, x1b + 2, y1b + 2, 2, C.shadow, 0.55, 7);
      steppedLine(dc, x1a, y1a + 1, x1b, y1b + 1, 2, C.key, 0.92, 7);
      steppedLine(dc, x1a, y1a, x1b, y1b, 2, colA, 0.98, 7);
      // Crisp upper-left focal apex glint ONLY in peak early strike
      if (p < 0.45) {
        rect(dc, (x1a + x1b) * 0.5 - 1, (y1a + y1b) * 0.5 - 1, 2, 1, colHi, 0.95);
      }
      // Secondary shorter paired angled counter-chip (offset opposite flank & trailing!)
      const x2a = -dx * 3 - nx * 6;
      const y2a = -dy * 3 - ny * 6;
      const x2b = dx * (4 + sweep * 3) - nx * (3 + sweep);
      const y2b = dy * (4 + sweep * 3) - ny * (3 + sweep);
      steppedLine(dc, x2a + 1, y2a + 1, x2b + 1, y2b + 1, 1, C.key, 0.85, 5);
      steppedLine(dc, x2a, y2a, x2b, y2b, 1, rt.emberLit, 0.95, 5);
      // Asymmetric paired offset blade chips punched forward
      keyedChip(dc, dx * (6 + sweep * 5) + nx * 5, dy * (6 + sweep * 5) + ny * 5, 3, 2, colHi, colA, 0.96, true);
      keyedChip(dc, dx * (2 + sweep * 4) - nx * 5, dy * (2 + sweep * 4) - ny * 5, 2, 2, rt.emberLit, rt.ember, 0.92, true);
      if (surf) drawSurfaceScatter(dc, surf, 'strike', p, seedU, dir, req.intensity, req.realm, isMacro);
      return;
    }

    if (phase === 'decay') {
      const fade = 1 - p * 0.65;
      const d = easeOutCubic(p) * 12;
      // Ghost tail notches retracting
      pairedNotch(dc, dx * 3, dy * 3, dx, dy, Math.max(2, 5 * (1 - p)), C.jadeMid, fade * 0.65, 3.5);
      // Separating angled wedge chips spinning outward unevenly
      keyedChip(dc, dx * (6 + d) + nx * (4 + d * 0.35), dy * (6 + d) + ny * (4 + d * 0.35) + p * 3, 3, 2, colA, C.jadeDark, fade, true);
      keyedChip(dc, dx * (3 + d * 0.7) - nx * (5 + d * 0.3), dy * (3 + d * 0.7) - ny * (5 + d * 0.3) + p * 2, 2, 2, rt.emberLit, rt.ember, fade * 0.9, true);
      // Crisp trailing ember ticks
      rect(dc, dx * (9 + d * 0.8) + nx * 1, dy * (9 + d * 0.8) + ny * 1, 1, 1, rt.ember, fade * 0.85);
      rect(dc, -dx * (2 + d * 0.3) - nx * 6, -dy * (2 + d * 0.3) - ny * 6, 1, 1, C.jade, fade * 0.65);
      if (surf) drawSurfaceScatter(dc, surf, 'decay', p, seedU, dir, req.intensity, req.realm, isMacro);
      return;
    }

    // Residue: crisp twin diagonal slash notch scar with offset plum shadow
    const rFade = (1 - p * 0.55) * 0.75;
    pairedNotch(dc, -dx * 2, -dy * 1, dx, dy, 5, C.key, rFade, 2.5);
    rect(dc, dx * 1 + nx * 2, dy * 1 + ny * 2, 2, 1, C.jadeDark, rFade * 0.8);
    if (surf) drawSurfaceScatter(dc, surf, 'residue', p, seedU, dir, req.intensity, req.realm, isMacro);
  }

  // 2. Bolt — Directional stepped tracer wedge (in-flight projectile, or showcase sweep)
  function fxBolt(dc, phase, p, seedU, dir, req, isMacro) {
    const rt = getRealmTint(req.realm);
    const dx = dir.x;
    const dy = dir.y;
    const nx = -dy;
    const ny = dx;
    const bodyCol = req.color || rt.ember;
    const hiCol = req.hi || rt.emberLit;

    if (phase === 'anticipation') {
      // Drawn bowstring notch & coiled arrowhead glint
      const bx = -dx * 8;
      const by = -dy * 8;
      pairedNotch(dc, bx, by, nx, ny, 4, C.steelMid, 0.55 + p * 0.35, 0);
      rect(dc, bx + dx * 2, by + dy * 2, 2, 2, hiCol, 0.45 + p * 0.45);
      rect(dc, bx + dx * 4, by + dy * 4, 1, 1, C.glint, 0.35 + p * 0.4);
      return;
    }

    if (phase === 'residue') {
      // Spent scorched skid + lodged snapped shaft stub
      const rFade = (1 - p * 0.6) * 0.82;
      steppedLine(dc, -dx * 8, -dy * 8, dx * 2, dy * 2, 1, C.soot, rFade * 0.75, 6);
      steppedLine(dc, 0, 1, -dx * 5, -dy * 5 + 1, 1, C.key, rFade, 4);
      steppedLine(dc, 0, 0, -dx * 5, -dy * 5, 1, C.woodMid, rFade, 4);
      rect(dc, -dx * 5, -dy * 5, 2, 1, C.steelMid, rFade);
      return;
    }

    // Smooth left-to-right flight progress for showcase / progressive age sampling (stays centered when req.inPlace)
    const prog = clamp((req.age || 0) / Math.max(0.01, req.maxAge || 1.0), 0, 1);
    const shift = req.inPlace ? 0 : (-10 + prog * 24);
    const hx = dx * shift;
    const hy = dy * shift;
    const tailLen = (isMacro ? 20 : 14) * (phase === 'decay' ? Math.max(0.55, 1 - p * 0.35) : 1);
    const fade = phase === 'decay' ? (1 - p * 0.35) : 1.0;

    const tx = hx - dx * tailLen;
    const ty = hy - dy * tailLen;
    const mx = hx - dx * (tailLen * 0.42);
    const my = hy - dy * (tailLen * 0.42);

    // 2px offset shadow strip beneath shaft
    steppedLine(dc, tx + 2, ty + 2, hx + 2, hy + 2, 2, C.shadow, fade * 0.42, 7);
    // Soot/key outer trail
    steppedLine(dc, tx, ty, hx, hy, 2, C.soot, fade * 0.88, 7);
    // Cooling ember rear wedge
    steppedLine(dc, tx, ty, mx, my, 1, bodyCol, fade * 0.90, 5);
    // Hot amber mid spine
    steppedLine(dc, mx, my, hx - dx * 2, hy - dy * 2, 2, hiCol, fade, 5);
    // Paired asymmetric chevron fletching notches trailing off rear
    const flx = tx + dx * 3;
    const fly = ty + dy * 3;
    steppedLine(dc, flx + nx * 3 - dx * 2, fly + ny * 3 - dy * 2, flx + dx * 1, fly + dy * 1, 1, C.key, fade * 0.78, 3);
    steppedLine(dc, flx + nx * 2 - dx * 2, fly + ny * 2 - dy * 2, flx, fly, 1, bodyCol, fade * 0.92, 3);
    steppedLine(dc, flx - nx * 3 - dx * 3, fly - ny * 3 - dy * 3, flx - dx * 1, fly - dy * 1, 1, C.ironMid, fade * 0.85, 3);
    // Barbed heavy iron arrowhead with rare 1px apex glint
    keyedChip(dc, hx - 1, hy - 1, 3, 3, hiCol, C.steelDark, fade, false);
    if (phase === 'strike' || req.inPlace) {
      rect(dc, hx + dx * 1, hy + dy * 1, 1, 1, C.glint, fade * 0.95);
    }
    // Staggered trailing ember/soot ticks
    const flutter = ((Math.floor(req.age * 16) + (seedU & 3)) % 3) - 1;
    rect(dc, tx - dx * 2 + nx * flutter, ty - dy * 2 + ny * flutter, 1, 1, bodyCol, fade * 0.65);
    rect(dc, tx - dx * 5 - nx * (flutter || 1), ty - dy * 5 - ny * (flutter || 1), 1, 1, C.soot, fade * 0.52);
  }

  // 3. Bolt Impact — Anvil T-flare + kicked shaft + directional spall cone
  function fxBoltImpact(dc, phase, p, seedU, dir, req, isMacro) {
    const rt = getRealmTint(req.realm);
    const dx = dir.x;
    const dy = dir.y;
    const nx = -dy;
    const ny = dx;
    const surf = normalizeSurface(req.surface, req.realm);

    if (phase === 'anticipation') {
      // Incoming tracer nose converging on target
      const ax = -dx * (12 * (1 - p) + 3);
      const ay = -dy * (12 * (1 - p) + 3);
      steppedLine(dc, ax, ay, ax + dx * 4, ay + dy * 4, 1, rt.emberLit, 0.78, 4);
      rect(dc, 0, 0, 2, 1, C.key, 0.4 + p * 0.35);
      return;
    }

    if (phase === 'strike') {
      // Sharp perpendicular anvil T-flare (distinctly non-circular!)
      const span = 5 + easeOutQuad(p) * 7;
      steppedLine(dc, nx * span, ny * span + 1, -nx * (span * 0.75), -ny * (span * 0.75) + 1, 2, C.key, 0.85, 6);
      steppedLine(dc, nx * span, ny * span, -nx * (span * 0.75), -ny * (span * 0.75), 1, rt.emberLit, 0.96, 6);
      // Forward punch wedge
      keyedChip(dc, dx * 2, dy * 2, 4, 3, C.amber, C.ember, 0.95, true);
      if (p < 0.42) rect(dc, dx * 2, dy * 1, 1, 1, C.glint, 0.96);
      drawSurfaceScatter(dc, surf, 'strike', p, seedU, dir, req.intensity * 1.1, req.realm, isMacro);
      return;
    }

    drawSurfaceScatter(dc, surf, phase, p, seedU, dir, req.intensity, req.realm, isMacro);
    // Lodged angled stub / scorch chevron
    const fade = phase === 'residue' ? (1 - p * 0.5) * 0.8 : 1 - p * 0.4;
    steppedLine(dc, -dx * 5, -dy * 5 + 1, 0, 1, 1, C.key, fade * 0.82, 4);
    steppedLine(dc, -dx * 5, -dy * 5, 0, 0, 1, C.woodMid, fade, 4);
    if (phase === 'decay') {
      rect(dc, dx * (4 + p * 8), dy * (4 + p * 8), 1, 1, C.ember, fade * 0.85);
    }
  }

  // 4. Heavy / Breach — Anticipation tremble -> heavy staggered debris + asymmetric dust fan
  function fxBreach(dc, phase, p, seedU, dir, req, isMacro) {
    const rt = getRealmTint(req.realm);
    const dx = dir.x;
    const dy = dir.y;
    const nx = -dy;
    const ny = dx;
    const surf = normalizeSurface(req.surface || 'stone', req.realm);
    const isWood = surf === 'wood';
    const isGlass = surf === 'glass';
    const blkLit = isWood ? C.woodLit : (isGlass ? C.glassLit : C.stoneLit);
    const blkMid = isWood ? C.woodMid : (isGlass ? C.glassMid : C.stoneMid);
    const blkDk  = isWood ? C.woodDark : (isGlass ? C.glassDark : C.stoneDark);

    if (phase === 'anticipation') {
      // Hairline fracture slit + trembling mortar pebbles dropping off rim
      const vib = ((Math.floor(p * 12) % 2) === 0 ? -1 : 1);
      steppedLine(dc, -1, -5, 1 + vib * 0.5, 4, 1, C.key, 0.72 + p * 0.25, 5);
      steppedLine(dc, 0, -4, 1, 3, 1, rt.ember, 0.3 + p * 0.45, 4);
      rect(dc, -4, 2 + p * 2, 2, 1, blkDk, 0.65);
      rect(dc, 3, 1 + p * 3, 1, 2, blkMid, 0.55);
      rect(dc, -6, 3, 12, 2, C.shadow, 0.35 + p * 0.25);
      return;
    }

    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const spread = easeOutCubic(u);
    const fade = phase === 'residue' ? (1 - p * 0.45) * 0.88 : (phase === 'decay' ? 1 - p * 0.3 : 1.0);

    // Asymmetric terraced dust fan (wider on the +normal downwind side!)
    if (phase === 'strike' || phase === 'decay') {
      const fAlpha = (phase === 'strike' ? 0.72 : 0.58 * (1 - p * 0.55));
      terracePuff(dc, dx * (4 + spread * 9) + nx * (4 + spread * 6), dy * (2 + spread * 4) - 2, 9 + spread * 8, 5 + spread * 3, rt.dustDark, rt.dustMid, rt.dustLit, fAlpha);
      terracePuff(dc, dx * (2 + spread * 6) - nx * (3 + spread * 4), dy * (2 + spread * 3) + 1, 7 + spread * 5, 4 + spread * 2, blkDk, rt.dustDark, rt.dustMid, fAlpha * 0.9);
      if (!isMacro) {
        terracePuff(dc, dx * (7 + spread * 12) + nx * 1, dy * (4 + spread * 5) - 4, 6 + spread * 5, 3 + spread * 2, rt.dustMid, rt.dustLit, blkLit, fAlpha * 0.72);
      }
    }

    // Brief jagged breach fracture core slit at peak strike
    if (phase === 'strike') {
      steppedLine(dc, -nx * 5 - 1, -ny * 5 - 1, nx * 4 + dx * 3, ny * 4 + dy * 3, 2, C.soot, 0.92, 5);
      steppedLine(dc, -nx * 3, -ny * 3, nx * 3 + dx * 2, ny * 3 + dy * 2, 1, rt.emberLit, 0.95, 4);
      if (p < 0.35) rect(dc, 0, -1, 2, 2, C.glint, 0.9);
    }

    // Heavy staggered masonry / timber / glass slabs (unequal weights & trajectories!)
    const blocks = isMacro
      ? [
          { a: -0.45, dist: 15, w: 6, h: 4, lift: 5 },
          { a:  0.62, dist: 12, w: 5, h: 3, lift: 4 },
          { a:  1.45, dist:  9, w: 4, h: 3, lift: 3 }
        ]
      : [
          { a: -0.52, dist: 18, w: 6, h: 4, lift: 6 },
          { a:  0.22, dist: 21, w: 4, h: 3, lift: 8 },
          { a:  0.78, dist: 13, w: 5, h: 4, lift: 4 },
          { a: -1.18, dist: 11, w: 3, h: 3, lift: 5 },
          { a:  1.65, dist:  9, w: 4, h: 2, lift: 3 },
          { a:  0.04, dist: 10, w: 3, h: 2, lift: 2 }
        ];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const ang = dir.ang + b.a + randRange(seedU, i, 81, -0.18, 0.18);
      const tDrag = easeOutCubic(clamp(u * (0.9 + (i % 3) * 0.18), 0, 1));
      const d = (phase === 'residue' ? 0.92 : tDrag) * b.dist * clamp(req.intensity, 0.6, 1.5);
      const bounce = phase === 'residue' ? 0 : Math.sin(clamp(u * 1.45 - i * 0.06, 0, 1) * Math.PI) * b.lift;
      const bx = Math.cos(ang) * d;
      const by = Math.sin(ang) * d * 0.65 - bounce;
      if (isGlass) {
        splitLozenge(dc, Math.round(bx), Math.round(by), Math.ceil(b.w * 0.5), Math.ceil(b.h * 0.5), blkLit, blkDk, fade, true);
      } else {
        keyedChip(dc, bx - b.w * 0.5, by - b.h * 0.5, b.w, b.h, blkLit, i % 2 === 0 ? blkMid : blkDk, fade, true);
      }
    }

    // Jagged fissure scar + paired offset breach notches in residue
    if (phase === 'decay' || phase === 'residue') {
      steppedLine(dc, -6, 1, 1, 3, 2, C.key, fade * 0.85, 4);
      steppedLine(dc, 1, 3, 6, 0, 1, blkDk, fade * 0.8, 4);
      pairedNotch(dc, -1, 0, dx, dy, 4, rt.ember, phase === 'decay' ? fade * 0.7 : fade * 0.25, 3);
    }
  }

  // 5. Water / Wake / Lava Splashes (NO concentric rings!)
  function fxSplashWater(dc, phase, p, seedU, dir, req, isMacro) {
    drawSurfaceScatter(dc, 'wet', phase, p, seedU, dir, req.intensity * 1.15, req.realm, isMacro);
  }

  function fxSplashWake(dc, phase, p, seedU, dir, req, isMacro) {
    const dx = dir.x;
    const dy = dir.y;
    const nx = -dy;
    const ny = dx;
    if (phase === 'anticipation') {
      rect(dc, dx * 2, dy * 2, 2, 1, C.tideFoam, 0.45);
      return;
    }
    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const fade = phase === 'residue' ? (1 - p * 0.7) * 0.55 : (1 - u * 0.65);
    const spread = 3 + easeOutQuad(u) * 9;
    // Paired asymmetric V-chevron scalloped foam ribbons behind boat
    const wings = isMacro ? 2 : 3;
    for (let k = 0; k < wings; k++) {
      const back = 2 + k * 4.5 + u * 5;
      const off = spread * (0.45 + k * 0.35);
      const len = Math.max(2, 5 - k);
      const lx = -dx * back + nx * off;
      const ly = -dy * back + ny * off;
      const rx = -dx * (back + 1.2) - nx * (off * 0.92);
      const ry = -dy * (back + 1.2) - ny * (off * 0.92);
      steppedLine(dc, lx, ly + 1, lx - dx * len + nx * 1, ly - dy * len + ny * 1, 1, C.tideDeep, fade * 0.7, 4);
      steppedLine(dc, lx, ly, lx - dx * len + nx * 1, ly - dy * len + ny * 1, 1, k === 0 ? C.tideFoam : C.jade, fade, 4);
      steppedLine(dc, rx, ry, rx - dx * len - nx * 1, ry - dy * len - ny * 1, 1, k === 0 ? C.jade : C.tideMid, fade * 0.92, 4);
    }
    if (phase === 'strike' && p < 0.5) {
      rect(dc, dx * 2, dy * 1, 2, 1, C.tideFoam, 0.88);
    }
  }

  function fxSplashLava(dc, phase, p, seedU, dir, req, isMacro) {
    const dx = dir.x;
    const dy = dir.y;
    if (phase === 'anticipation') {
      // Sinking dark crust depression + hot hairline crack
      rect(dc, -4, 0, 8, 3, C.soot, 0.82);
      rect(dc, -2, 1, 4, 1, C.ember, 0.5 + p * 0.4);
      return;
    }
    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const fade = phase === 'residue' ? (1 - p * 0.45) * 0.88 : 1.0;
    const spread = easeOutCubic(u);
    // Hugging black soot obsidian crust rim (NO bright neon circle!)
    const rimW = Math.round(8 + spread * 10);
    rect(dc, -rimW * 0.55 + dx * 2, 0, rimW, 4, C.soot, fade * 0.92);
    rect(dc, -rimW * 0.4 + dx * 2, 1, Math.round(rimW * 0.72), 2, u < 0.55 ? C.ironMid : C.basalt, fade);
    if (phase === 'residue') {
      rect(dc, -2 + dx * 2, 1, 3, 1, C.ironMid, fade * 0.9);
      rect(dc, 0 + dx * 2, 1, 1, 1, C.ember, fade * 0.72);
    }
    // Asymmetric magma tongues curling higher on one side
    if (phase === 'strike' || phase === 'decay') {
      const h1 = Math.round((phase === 'strike' ? 5 + p * 5 : 9 * (1 - p * 0.65)));
      const h2 = Math.max(2, Math.round(h1 * 0.62));
      rect(dc, -3 + dx * 2, -h1 + 1, 3, h1, C.soot, fade * 0.85);
      rect(dc, -2 + dx * 2, -h1 + 1, 2, Math.max(2, h1 - 1), C.ember, fade);
      rect(dc, -2 + dx * 2, -h1 + 1, 1, Math.max(1, h1 - 3), C.amber, fade);
      rect(dc, 3, -h2 + 1, 3, h2, C.ironDark, fade * 0.9);
      rect(dc, 4, -h2 + 1, 1, Math.max(1, h2 - 1), C.amber, fade * 0.92);
      if (phase === 'strike' && p < 0.38) rect(dc, -2 + dx * 2, -h1 + 1, 1, 1, C.glint, 0.85);
    }
    // Viscous heavy molten droplets
    const nDrops = isMacro ? 3 : 5;
    for (let i = 0; i < nDrops; i++) {
      const ang = dir.ang + randRange(seedU, i, 91, -1.7, 1.7);
      const dist = randRange(seedU, i, 92, 5, 16) * (phase === 'residue' ? 0.85 : spread);
      const lift = phase === 'residue' ? 0 : Math.sin(clamp(u * 1.25 - i * 0.05, 0, 1) * Math.PI) * (5 + (i % 3) * 2);
      const px = Math.cos(ang) * dist;
      const py = Math.sin(ang) * dist * 0.48 - lift;
      if (phase === 'residue') {
        keyedChip(dc, px, py + 1, 3, 2, i === 0 ? C.ironMid : C.slag, C.basalt, fade, true);
      } else {
        keyedChip(dc, px, py, i % 2 === 0 ? 3 : 2, 2, u < 0.45 ? C.amber : C.ember, C.soot, fade, false);
      }
    }
  }

  // 6. Death Single vs Death Mass — Clearly distinct silhouettes!
  function fxDeathSingle(dc, phase, p, seedU, dir, req, isMacro) {
    const pal = resolveCause(req);
    const dx = dir.x;
    const dy = dir.y;

    if (phase === 'anticipation') {
      // Staggering recoil shadow + faint downward notch
      rect(dc, -3, 2, 7, 2, C.shadow, 0.55 + p * 0.25);
      rect(dc, -1, -3 + p * 2, 2, 4, pal.dark, 0.55 + p * 0.35);
      return;
    }

    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const fade = phase === 'residue' ? (1 - p * 0.42) * 0.82 : (phase === 'decay' ? 1 - p * 0.28 : 1.0);
    const spread = easeOutCubic(u);

    if (phase === 'strike') {
      // Asymmetric directional knockback slash + splitting badge
      steppedLine(dc, -dx * 3, -dy * 2, dx * 8, dy * 5, 2, C.key, 0.9, 5);
      steppedLine(dc, -dx * 2, -dy * 1, dx * 7, dy * 4, 1, pal.lit, 0.96, 5);
      if (p < 0.36) rect(dc, dx * 2, dy * 1, 2, 1, C.glint, 0.9);
      splitLozenge(dc, -1, -2, 3, 3, pal.lit, pal.dark, 0.95, p > 0.45);
    }

    // 3-4 distinct flying gear/cause chips (single unit scale — contained!)
    const nChips = isMacro ? 2 : 4;
    for (let i = 0; i < nChips; i++) {
      const ang = dir.ang + randRange(seedU, i, 101, -1.1, 1.1);
      const dist = randRange(seedU, i, 102, 4, 13) * (phase === 'residue' ? 0.82 : spread);
      const px = Math.cos(ang) * dist;
      const py = Math.sin(ang) * dist * 0.62 + (phase === 'residue' ? 1 : Math.pow(u, 1.5) * 3);
      keyedChip(dc, px, py, i === 0 ? 3 : 2, 2, i === 0 ? pal.lit : pal.main, pal.dark, fade, phase === 'residue');
    }

    // Grounded paired-notch fallen marker residue
    if (phase === 'decay' || phase === 'residue') {
      shadowOffsetRect(dc, -3, 0, 6, 3, fade * 0.48);
      rect(dc, -3, 0, 6, 3, pal.dark, fade * 0.92);
      pairedNotch(dc, -1, 1, dx, dy, 3, pal.main, fade, 1.2);
    }
  }

  function fxDeathMass(dc, phase, p, seedU, dir, req, isMacro) {
    const pal = resolveCause(req);
    const rt = getRealmTint(req.realm);
    const dx = dir.x;
    const dy = dir.y;
    const nx = -dy;
    const ny = dx;
    const count = Math.max(2, Math.round(req.count || 5));

    if (phase === 'anticipation') {
      // Wide encroaching ground shadow wedge + trembling flank markers
      rect(dc, -12, 1, 24, 4, C.shadow, 0.5 + p * 0.3);
      for (let i = 0; i < 3; i++) {
        rect(dc, -8 + i * 7, -3 + (i % 2), 2, 3, pal.dark, 0.55 + p * 0.35);
      }
      return;
    }

    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const spread = easeOutCubic(u);
    const fade = phase === 'residue' ? (1 - p * 0.38) * 0.88 : (phase === 'decay' ? 1 - p * 0.22 : 1.0);

    // Sweeping wide asymmetric ash/smoke bank curling downwind
    if (phase === 'strike' || phase === 'decay') {
      const pAlpha = phase === 'strike' ? 0.78 : 0.65 * (1 - p * 0.45);
      terracePuff(dc, -5 + dx * 4, -2 - u * 4, 14 + spread * 6, 6 + spread * 2, C.soot, pal.dark, rt.dustMid, pAlpha);
      terracePuff(dc, 6 + dx * 6, 1 - u * 3, 12 + spread * 5, 5 + spread * 2, C.key, rt.dustDark, pal.main, pAlpha * 0.88);
    }

    // Staggered sweeping clash arcs on strike
    if (phase === 'strike') {
      steppedLine(dc, -11, -3, 11 + dx * 4, 2 + dy * 2, 2, C.key, 0.92, 8);
      steppedLine(dc, -10, -4, 10 + dx * 3, 1 + dy * 2, 1, pal.lit, 0.96, 8);
      steppedLine(dc, -6, 3, 8, -2, 1, pal.accent, 0.9, 6);
      if (p < 0.32) {
        rect(dc, -4, -3, 2, 1, C.glint, 0.92);
        rect(dc, 5, 0, 1, 1, C.glint, 0.9);
      }
    }

    // Multi-casualty staggered cluster of fallen markers & shattered notches
    const nMarks = isMacro ? 4 : clamp(Math.min(count + 2, 8), 4, 8);
    for (let i = 0; i < nMarks; i++) {
      const ox = randRange(seedU, i, 111, -14, 14) * (0.65 + spread * 0.45);
      const oy = randRange(seedU, i, 112, -5, 6);
      const lift = phase === 'residue' ? 0 : Math.sin(clamp(u * 1.4 - i * 0.05, 0, 1) * Math.PI) * (3 + (i % 3));
      if (i % 3 === 0) {
        splitLozenge(dc, Math.round(ox), Math.round(oy - lift), 2, 3, i === 0 ? pal.lit : pal.main, pal.dark, fade, true);
      } else {
        keyedChip(dc, ox, oy - lift, 3 + (i % 2), 2, pal.main, pal.dark, fade, true);
      }
    }

    // Carved mass-tally chevron pips (no text needed inside sample! Clean readable pixel bar)
    if (phase === 'decay' || phase === 'residue') {
      const pips = Math.min(5, count);
      const bw = pips * 3 + 2;
      rect(dc, 6 - 1, -8 - 1, bw + 2, 5, C.key, fade * 0.92);
      rect(dc, 6, -8, bw, 3, pal.dark, fade * 0.95);
      for (let k = 0; k < pips; k++) {
        rect(dc, 7 + k * 3, -7, 2, 1, k === 0 ? pal.accent : pal.lit, fade);
      }
      // Diagonal offset banner pole
      steppedLine(dc, -9, 3, -5 + nx * 1, -4 + ny * 1, 1, C.key, fade * 0.9, 4);
      steppedLine(dc, -9, 2, -5, -5, 1, C.steelMid, fade, 4);
      rect(dc, -5, -5, 4, 2, pal.main, fade);
    }
  }

  // 7. Commander Down — Shattered split-lozenge standard + tall soot notch pillar
  function fxCommanderDown(dc, phase, p, seedU, dir, req, isMacro) {
    const pal = resolveCause(req);
    if (phase === 'anticipation') {
      rect(dc, -1, 0, 2, 6, C.steelMid, 0.85);
      splitLozenge(dc, 0, -4, 4, 5, pal.lit, pal.dark, 0.92, false);
      rect(dc, -5, 4, 10, 1, C.shadow, 0.55);
      return;
    }
    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const fade = phase === 'residue' ? (1 - p * 0.4) * 0.9 : 1.0;
    const split = easeOutCubic(u) * 8;
    // Tall offset soot spire rising behind broken standard
    if (phase === 'strike' || phase === 'decay') {
      const h = Math.round(10 + u * 10);
      terracePuff(dc, 2, -h * 0.55, 8, h * 0.6, C.soot, pal.dark, pal.main, (1 - u * 0.5) * 0.78);
    }
    // Split standard halves drifting apart dramatically
    rect(dc, -4 - split, -5 + u * 4, 4, 6, C.key, fade * 0.88);
    rect(dc, -3 - split, -4 + u * 4, 3, 4, pal.lit, fade);
    rect(dc, 1 + split, -3 + u * 5, 4, 6, C.key, fade * 0.88);
    rect(dc, 2 + split, -2 + u * 5, 3, 4, C.amber, fade);
    if (phase === 'strike' && p < 0.35) rect(dc, 0, -4, 2, 2, C.glint, 0.95);
    // Snapped standard mast & pennant ribbon
    steppedLine(dc, -7, 4, 4, 1, 1, C.key, fade, 5);
    steppedLine(dc, -7, 3, 4, 0, 1, C.steelLit, fade, 5);
    pairedNotch(dc, 1, -1, dir.x, dir.y, isMacro ? 4 : 6, C.amber, fade * 0.88, 3);
  }

  // 8. Vapor in Molten / Steam — Asymmetric S-curved rising plume + soot-hugged quench crust
  function fxVaporMolten(dc, phase, p, seedU, dir, req, isMacro) {
    const isMolten = req.type === 'vapor_molten' || req.surface === 'molten' || req.surface === 'lava' || req.realm === 'ember';
    const wind = (dir.x >= 0 ? 1 : -1);

    if (phase === 'anticipation') {
      // Quench seam crackling at water/molten boundary
      rect(dc, -5, 1, 10, 3, C.soot, 0.82);
      rect(dc, -3, 2, 6, 1, isMolten ? C.ember : C.jadeDark, 0.55 + p * 0.35);
      rect(dc, -1, 0, 2, 1, C.tideFoam, 0.4 + p * 0.4);
      return;
    }

    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const fade = phase === 'residue' ? (1 - p * 0.6) * 0.75 : (phase === 'decay' ? 1 - p * 0.25 : 1.0);
    const rise = u * 18;
    const sway = Math.sin(u * Math.PI * 1.6 + rand01(seedU, 1, 121) * 3) * 3.5 * wind;

    // Base molten quench teeth hugging black soot + persistent cooling seam in residue
    if (isMolten) {
      rect(dc, -6, 1, 12, 3, C.soot, fade * 0.92);
      rect(dc, -4, 2, 4, 1, C.ironMid, fade * (1 - u * 0.45));
      rect(dc, 1, 2, 3, 1, u < 0.65 ? C.ember : C.ironMid, fade * (1 - u * 0.3));
      if (phase === 'strike' || phase === 'decay') {
        rect(dc, -4 + wind * 2, 0 - u * 5, 1, 1, C.amber, fade * 0.9);
        rect(dc, 4 - wind * 1, -1 - u * 4, 1, 1, C.ember, fade * 0.82);
      }
    }

    // S-curved rising overlapping terraced vapor puffs (connected body, cool slate shadow, warm molten bounce!)
    const lobes = isMacro ? 2 : 3;
    for (let i = 0; i < lobes; i++) {
      const lt = clamp(u - i * 0.11, 0, 1);
      if (lt <= 0.02 && i > 0) continue;
      const ly = 0 - lt * (7 + i * 2.2) - i * 2.8;
      const lx = sway * (0.28 + i * 0.25) + wind * (lt * 3.0 - 1.2 + i * 0.8);
      const w = Math.round((5 + lt * 5) * (1 - i * 0.10));
      const h = Math.round((4 + lt * 2.2) * (1 - i * 0.06));
      const la = fade * (0.92 - i * 0.11);
      terracePuff(
        dc,
        lx,
        ly,
        w,
        h,
        isMolten && i === 0 ? C.ironDark : C.tideDeep,
        i === 0 && isMolten ? '#6B5E68' : '#739094',
        phase === 'strike' && i === 0 ? C.tideFoam : '#B5CBC7',
        la
      );
      // Warm under-glow pixel kiss from molten bed on lowest lobe ONLY
      if (isMolten && i === 0 && u < 0.78) {
        rect(dc, lx - 2, ly + 1, 4, 1, C.ember, fade * (0.78 - u * 0.65));
      }
    }
    // High trailing wisp notch
    if (phase === 'decay' || phase === 'residue') {
      rect(dc, sway * 0.7 + wind * 4, -Math.min(13, rise * 0.55) - 5, 3, 1, C.tideFoam, fade * 0.55);
      rect(dc, sway * 0.7 + wind * 6, -Math.min(14, rise * 0.55) - 7, 2, 1, '#739094', fade * 0.42);
    }
  }

  // 9. Electrical / Power Change — Jagged ORTHOGONAL-stepped pixel arc with paired fork notches
  function fxElectrical(dc, phase, p, seedU, dir, req, isMacro) {
    const dx = dir.x;
    const dy = dir.y;
    const nx = -dy;
    const ny = dx;
    const coreCol = req.color || C.jade;
    const hotCol = req.hi || C.amber;

    if (phase === 'anticipation') {
      // Split lozenge charge node pulsing with inward paired notch prongs
      splitLozenge(dc, 0, 0, 2, 3, coreCol, C.jadeDark, 0.7 + p * 0.28, false);
      pairedNotch(dc, -dx * (7 * (1 - p) + 2), -dy * (7 * (1 - p) + 2), dx, dy, 3, hotCol, 0.55 + p * 0.35, 3.5);
      return;
    }

    if (phase === 'residue') {
      // Scorched twin terminal prongs + fading ozone pinprick
      const rFade = (1 - p * 0.55) * 0.82;
      rect(dc, -5, -1, 3, 3, C.key, rFade);
      rect(dc, -4, 0, 1, 1, C.jadeDark, rFade);
      rect(dc, 4, 0, 3, 3, C.key, rFade);
      rect(dc, 5, 1, 1, 1, p < 0.5 ? C.jade : C.steelDark, rFade * (1 - p * 0.4));
      return;
    }

    // Build deterministic orthogonal staircase polyline along (dx, dy)
    const segCount = isMacro ? 3 : 5;
    const span = phase === 'strike' ? (16 + p * 8) : 22;
    const jitterStep = phase === 'strike' ? Math.floor(p * 3) : (3 + Math.floor(p * 2));
    const fade = phase === 'decay' ? (1 - p * 0.48) : 1.0;

    let px = -dx * (span * 0.5);
    let py = -dy * (span * 0.5);
    for (let i = 0; i < segCount; i++) {
      const f = (i + 1) / segCount;
      const lat = (i === segCount - 1) ? 0 : randRange(seedU, i + jitterStep * 7, 131, -5.5, 5.5);
      const tx = -dx * (span * 0.5) + dx * (span * f) + nx * lat;
      const ty = -dy * (span * 0.5) + dy * (span * f) + ny * lat;
      // Strict Manhattan / orthogonal L-bend (horizontal then vertical!)
      const mx = tx;
      const my = py;
      // Black plum key halo -> jade outer -> amber inner split core
      steppedLine(dc, px, py + 1, mx, my + 1, 2, C.key, fade * 0.82, 6);
      steppedLine(dc, mx, my + 1, tx, ty + 1, 2, C.key, fade * 0.82, 6);
      if (phase === 'strike' || i % 2 === 0 || (i === 1 && p < 0.6)) {
        steppedLine(dc, px, py, mx, my, 1, coreCol, fade, 6);
        steppedLine(dc, mx, my, tx, ty, 1, i === 1 ? hotCol : coreCol, fade, 6);
      }
      // Paired fork notch off bend 1 & 3 (keep 1 faint residual fork on decay!)
      if (!isMacro && ((i === 1 || i === 3) && phase === 'strike' || (i === 1 && phase === 'decay' && p < 0.65))) {
        const sgn = i === 1 ? 1 : -1;
        steppedLine(dc, mx, my, mx + nx * sgn * 5, my + ny * sgn * 5, 1, hotCol, fade * 0.9, 4);
        steppedLine(dc, mx + nx * sgn * 5, my + ny * sgn * 5, mx + nx * sgn * 5 + dx * 3, my + ny * sgn * 5 + dy * 3, 1, coreCol, fade * 0.85, 3);
      }
      if (phase === 'strike' && i === 1 && p < 0.48) {
        rect(dc, mx, my, 1, 1, C.glint, 0.95);
      }
      px = tx;
      py = ty;
    }
    // Terminal split lozenge spark cap
    splitLozenge(dc, Math.round(px), Math.round(py), 2, 2, phase === 'strike' ? hotCol : coreCol, C.jadeDark, fade * 0.92, phase === 'decay');
  }

  // 10. Vacuum — IMPLOSIVE sheared notched chevrons + frost-salt void slit (NO circular outline!)
  function fxVacuum(dc, phase, p, seedU, dir, req, isMacro) {
    const dx = dir.x;
    const dy = dir.y;
    const nx = -dy;
    const ny = dx;

    if (phase === 'anticipation') {
      // Wide outer pressure brackets beginning to pull INWARD
      const r = 13 - p * 4;
      const col = C.frost;
      rect(dc, -r, -r * 0.6, 4, 1, col, 0.4 + p * 0.35);
      rect(dc, -r, -r * 0.6, 1, 3, col, 0.4 + p * 0.35);
      rect(dc, r - 3, r * 0.6, 4, 1, C.lilac, 0.4 + p * 0.35);
      rect(dc, r, r * 0.6 - 2, 1, 3, C.lilac, 0.4 + p * 0.35);
      return;
    }

    if (phase === 'strike') {
      // Imploding inward-sheared notched chevron frame collapsing onto an ink-black slit!
      const r = Math.max(2, 11 * (1 - easeInQuad(p)));
      const fade = 0.88 + p * 0.12;
      // 4 asymmetric corner L-brackets (broken diamond/octagon silhouette)
      const cols = [C.frost, C.lilacLit, C.jade, C.lilac];
      const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let i = 0; i < 4; i++) {
        const sx = signs[i][0];
        const sy = signs[i][1];
        const ox = sx * (r + (i % 2 === 0 ? 1 : 0));
        const oy = sy * (r * 0.72);
        rect(dc, ox, oy, sx * -3, 1, C.key, 0.8);
        rect(dc, ox, oy - 1, sx * -3, 1, cols[i], fade);
        rect(dc, ox, oy, 1, sy * -3, cols[i], fade);
      }
      // Central crushed void slit sheared along dir
      steppedLine(dc, -dx * 5, -dy * 5, dx * 5, dy * 5, 2, C.keyDeep, 0.96, 5);
      rect(dc, -1, -2, 2, 4, C.voidDeep, 0.98);
      if (p > 0.55) rect(dc, 0, 0, 1, 1, C.jade, 0.92);
      return;
    }

    if (phase === 'decay') {
      // Cold brittle crystal snap-rebound & sheared frost wisps
      const r = 3 + easeOutCubic(p) * 11;
      const fade = 1 - p * 0.55;
      rect(dc, -2, -2, 4, 4, C.voidDeep, fade * 0.85);
      splitLozenge(dc, 0, 0, 3, 2, C.frost, C.indigo, fade * 0.9, true);
      const nNeedles = isMacro ? 3 : 5;
      for (let i = 0; i < nNeedles; i++) {
        const ang = dir.ang + (i * TAU / nNeedles) + randRange(seedU, i, 141, -0.35, 0.35);
        const px = Math.cos(ang) * r;
        const py = Math.sin(ang) * r * 0.68;
        steppedLine(dc, px * 0.65, py * 0.65, px, py, 1, i % 2 === 0 ? C.frost : C.lilac, fade, 3);
      }
      pairedNotch(dc, nx * 2, ny * 2, dx, dy, 4, C.jade, fade * 0.65, 3);
      return;
    }

    // Residue: dark cold-pit scar framed by faint split frost notches
    const rFade = (1 - p * 0.5) * 0.78;
    rect(dc, -3, -1, 6, 3, C.voidDeep, rFade * 0.9);
    rect(dc, -5, 0, 2, 1, C.frost, rFade * 0.7);
    rect(dc, 4, -1, 2, 1, C.lilac, rFade * 0.7);
    rect(dc, 0, -3, 1, 2, C.indigo, rFade * 0.8);
    rect(dc, 0, 2, 1, 2, C.indigo, rFade * 0.8);
  }

  // 11. Impact Pulse — Wall-shielded polygonal notched shockfront (NO circular outlines!)
  function fxImpactPulse(dc, phase, p, seedU, dir, req, isMacro) {
    const maxR = Math.max(12, Math.min(260, req.radius || 22));
    const rays = Array.isArray(req.rays) && req.rays.length >= 6 ? req.rays : null;
    const accent = req.color || C.jade;

    if (phase === 'anticipation') {
      // Locked geometric core lozenge pulsing with inward ticks
      splitLozenge(dc, 0, 0, 3 + p * 2, 4 + p * 2, accent, C.jadeDark, 0.85, false);
      pairedNotch(dc, 0, 0, 1, 0, 5, C.amber, 0.45 + p * 0.4, 4);
      return;
    }

    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const curR = (phase === 'residue' ? maxR : (4 + easeOutQuad(u) * (maxR - 4)));
    const fade = phase === 'residue' ? (1 - p * 0.65) * 0.55 : clamp(1 - u * 0.72, 0.16, 1.0);
    const nPts = rays ? rays.length : (isMacro ? 8 : 12);

    // Build polygonal vertices (with clipped octagonal-lozenge asymmetry if no rays supplied!)
    const pts = [];
    for (let i = 0; i < nPts; i++) {
      let ang, dist, blocked = false;
      if (rays) {
        const r = rays[i];
        ang = typeof r.angle === 'number' ? r.angle : (i * TAU / nPts);
        const rMax = r.dist !== undefined ? r.dist : maxR;
        blocked = !!r.blocked && curR >= rMax - 2;
        dist = Math.min(curR, rMax);
      } else {
        ang = i * TAU / nPts;
        // Clipped architectural lozenge-octagon silhouette (distinctly non-circular!)
        const facet = 0.88 + 0.14 * ((i % 2 === 0) ? 1 : -0.6);
        const asym = 1 + 0.08 * Math.cos(ang - dir.ang);
        dist = curR * facet * asym;
      }
      pts.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        ang,
        dist,
        blocked
      });
    }

    // Soft interior polygon wash using raw fill (crisp clipped poly, zero circles)
    if (phase !== 'residue' && dc.draws < dc.maxDraws) {
      dc.ctx.save();
      dc.ctx.globalAlpha = fade * 0.13 * dc.baseAlpha;
      dc.ctx.fillStyle = accent;
      dc.ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const wx = dc.ox + snap(dc, pts[i].x);
        const wy = dc.oy + snap(dc, pts[i].y);
        if (i === 0) dc.ctx.moveTo(wx, wy);
        else dc.ctx.lineTo(wx, wy);
      }
      dc.ctx.closePath();
      dc.ctx.fill();
      dc.ctx.restore();
      dc.draws++;
    }

    // Draw stepped polygonal perimeter segments (broken notched corner bevels on free arcs; solid amber deflection wedges on blocked!)
    const segStep = Math.max(1, Math.ceil(nPts / 12));
    for (let i = 0; i < nPts; i += segStep) {
      const a = pts[i];
      const b = pts[(i + segStep) % nPts];
      const ax = a.x / dc.s;
      const ay = a.y / dc.s;
      const bx = b.x / dc.s;
      const by = b.y / dc.s;
      if (a.blocked || b.blocked) {
        steppedLine(dc, ax, ay + 1, bx, by + 1, isMacro ? 3 : 2, C.key, fade * 0.85, 8);
        steppedLine(dc, ax, ay, bx, by, isMacro ? 3 : 2, C.amber, fade * 0.96, 8);
        // Deflection notch tick at wall contact
        if (phase !== 'residue') {
          rect(dc, ax, ay, 2, 2, C.goldHot, fade);
        }
      } else {
        // Deliberately interrupted architectural chord segment (leave notch gap every 3rd segment so it never reads as a circle!)
        const mx = (ax + bx) * 0.5;
        const my = (ay + by) * 0.5;
        const ex = (phase === 'strike' || (i / segStep) % 3 !== 1) ? bx : mx;
        const ey = (phase === 'strike' || (i / segStep) % 3 !== 1) ? by : my;
        steppedLine(dc, ax, ay + 1, ex, ey + 1, isMacro ? 3 : 2, C.key, fade * 0.72, 8);
        steppedLine(dc, ax, ay, ex, ey, isMacro ? 2 : 1, phase === 'strike' ? accent : C.jadeMid, fade, 8);
        if ((i / segStep) % 3 === 0 && phase !== 'residue') {
          rect(dc, ax, ay, 2, 2, accent, fade * 0.9);
        }
      }
    }

    // Inner amber harmonic corner notches (4 clipped cardinal ticks — NOT a dashed circle!)
    if (curR > 10 * dc.s && phase !== 'residue') {
      const ir = (curR * 0.6) / dc.s;
      rect(dc, -ir, -1, 3, 2, C.amber, fade * 0.82);
      rect(dc, ir - 2, -1, 3, 2, C.amber, fade * 0.82);
      rect(dc, -1, -ir, 2, 3, C.amber, fade * 0.82);
      rect(dc, -1, ir - 2, 2, 3, C.amber, fade * 0.82);
    }

    // Split lozenge origin core
    if (phase === 'strike' || (phase === 'decay' && p < 0.5)) {
      splitLozenge(dc, 0, 0, phase === 'strike' ? 4 : 3, phase === 'strike' ? 4 : 3, C.jade, C.jadeDark, fade, phase === 'decay');
      if (phase === 'strike' && p < 0.35) rect(dc, 0, 0, 1, 1, C.glint, 0.95);
    }
  }

  // 12. Capture — Expanding corner-bracketed lozenge stamp (NO circular capture rings!)
  function fxCapture(dc, phase, p, seedU, dir, req, isMacro) {
    const maxR = Math.max(14, Math.min(220, req.radius || 20));
    const col = req.color || C.jade;
    const dk = req.dark || C.jadeDark;
    const hi = req.hi || C.amber;

    if (phase === 'anticipation') {
      // Unclaimed corner anchors drawing inward around the objective
      const r = 8;
      rect(dc, -r, -r, 3, 1, col, 0.65);
      rect(dc, -r, -r, 1, 3, col, 0.65);
      rect(dc, r - 2, r, 3, 1, col, 0.65);
      rect(dc, r, r - 2, 1, 3, col, 0.65);
      return;
    }

    const u = phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28);
    const fade = phase === 'residue' ? (1 - p * 0.55) * 0.72 : clamp(1 - u * 0.62, 0.22, 1.0);
    const r = (4 + easeOutQuad(u) * (maxR - 4)) / dc.s;
    const bl = Math.max(isMacro ? 6 : 3, Math.round(r * (isMacro ? 0.46 : 0.34)));
    const bt = isMacro ? 3 : 2;

    // 4 heavy architectural corner brackets with black-plum key underside (bold at macro zoom!)
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const sx = corners[i][0];
      const sy = corners[i][1];
      const cx = sx * r;
      const cy = sy * r;
      const hw = sx < 0 ? bl : -bl;
      const hh = sy < 0 ? bl : -bl;
      // Offset plum shadow
      rect(dc, Math.min(cx, cx + hw) + 1, cy + 1, Math.abs(hw), bt, C.key, fade * 0.80);
      rect(dc, cx + 1, Math.min(cy, cy + hh) + 1, bt, Math.abs(hh), C.key, fade * 0.80);
      // Faction primary bracket
      rect(dc, Math.min(cx, cx + hw), cy, Math.abs(hw), bt, col, fade);
      rect(dc, cx, Math.min(cy, cy + hh), bt, Math.abs(hh), col, fade);
      // Inner highlight notch
      if (!isMacro && phase !== 'residue') {
        rect(dc, cx + sx * -2, cy + sy * -2, 1, 1, hi, fade * 0.9);
      }
    }

    // Expanding mid diamond echo (4 angled stepped edges, NO circle)
    if (u > 0.10 && phase !== 'residue') {
      const dr = r * 0.74;
      steppedLine(dc, 0, -dr, dr, 0, isMacro ? 2 : 1, hi, fade * 0.78, 8);
      steppedLine(dc, dr, 0, 0, dr, isMacro ? 2 : 1, dk, fade * 0.68, 8);
      steppedLine(dc, 0, dr, -dr, 0, isMacro ? 2 : 1, dk, fade * 0.68, 8);
      steppedLine(dc, -dr, 0, 0, -dr, isMacro ? 2 : 1, hi, fade * 0.86, 8);
    }

    // Central split lozenge banner stamp on strike
    if (phase === 'strike' || (phase === 'decay' && p < 0.45)) {
      splitLozenge(dc, 0, 0, 3, 4, hi, col, fade, phase === 'decay');
    }
  }

  // 13. Thruster — Asymmetric stepped chevron plume + pulsing shock lozenge
  function fxThruster(dc, phase, p, seedU, dir, req, isMacro) {
    const rt = getRealmTint(req.realm);
    const len = Math.max(8, Math.round((req.length || req.radius || 22) / dc.s));
    const halfH = Math.max(2, Math.round((req.halfH || 5) / dc.s));
    const style = req.style || (req.realm === 'ember' ? 'amber' : 'jade');
    const outerCol = style === 'amber' ? C.ironMid : C.jadeDark;
    const midCol = style === 'amber' ? C.ember : C.jadeMid;
    const coreCol = style === 'amber' ? C.amber : C.jade;

    // Cyclic shimmer driven deterministically by age & seed
    const cyc = posmod((req.age || 0) * 6 + rand01(seedU, 3, 151), 1.0);
    const steps = isMacro ? 3 : 5;
    for (let s = 0; s < steps; s++) {
      const f0 = s / steps;
      const f1 = (s + 1) / steps;
      const wob = ((s + Math.floor(cyc * 4)) % 2 === 0 ? 0 : -1);
      const x0 = Math.round(-len * f1);
      const w = Math.max(2, Math.round(len * (f1 - f0)) + 1);
      const hh = Math.max(1, Math.round(halfH * (1.28 - f0 * 0.92)));
      rect(dc, x0, -hh + wob + 1, w, hh * 2 + 1, C.soot, 0.72);
      rect(dc, x0, -hh + wob, w, hh * 2, outerCol, 0.88);
      if (s < steps - 1) {
        const mh = Math.max(1, Math.round(halfH * (0.85 - f0 * 0.88)));
        rect(dc, x0, -mh + wob, w, mh * 2, midCol, 0.95);
      }
      if (s < 2) {
        const ch = Math.max(1, Math.round(halfH * (0.48 - f0 * 0.6)));
        rect(dc, x0, -ch, w, ch * 2, coreCol, 0.98);
      }
    }
    // Shock lozenge pulsing down the core
    const dOff = Math.round(cyc * len * 0.65);
    splitLozenge(dc, -dOff - 2, 0, 2, 2, coreCol, midCol, 0.92, false);
    if (cyc < 0.35) rect(dc, -2, 0, 1, 1, C.glint, 0.85);
    // Trailing slag ticks
    for (let k = 0; k < 2; k++) {
      const sp = posmod(cyc + k * 0.5, 1);
      rect(dc, -len * (0.45 + sp * 0.75), (k === 0 ? -1 : 1) * (halfH * 0.55), 2, 1, rt.ember, 1 - sp);
    }
  }

  // 14. Knockoff trajectory arc ticks
  function fxKnockoff(dc, phase, p, seedU, dir, req) {
    const dx = dir.x;
    const dy = dir.y;
    const u = phase === 'anticipation' ? 0 : (phase === 'strike' ? p * 0.28 : (phase === 'decay' ? 0.28 + p * 0.44 : 0.72 + p * 0.28));
    const fade = phase === 'residue' ? (1 - p * 0.7) * 0.6 : (1 - u * 0.45);
    for (let i = 0; i < 4; i++) {
      const k = clamp(u - i * 0.12, 0, 1);
      const px = dx * (k * 16 - 4);
      const py = dy * (k * 10 - 2) - Math.sin(k * Math.PI) * 7;
      rect(dc, px, py + 1, 2, 1, C.key, fade * 0.7);
      rect(dc, px, py, 2, 1, i === 0 ? C.amber : C.ember, fade * (1 - i * 0.18));
    }
    if (phase === 'strike') pairedNotch(dc, -2, 0, dx, dy, 4, C.ember, 0.9, 2.5);
  }

  // 15. Fire flare (for burning wood/structures)
  function fxFire(dc, phase, p, seedU, dir, req) {
    const cyc = posmod((req.age || 0) * 5 + rand01(seedU, 5, 161), 1);
    const fade = phase === 'residue' ? (1 - p * 0.6) * 0.7 : 1.0;
    const sway = (cyc < 0.5 ? -1 : 1);
    rect(dc, -4, 1, 8, 3, C.soot, fade * 0.85);
    if (phase !== 'residue') {
      const h = 6 + Math.round(Math.sin(cyc * TAU) * 2);
      rect(dc, -3 + sway, -h + 2, 6, h, C.ironDark, fade * 0.9);
      rect(dc, -2, -h + 3, 4, Math.max(2, h - 2), C.ember, fade);
      rect(dc, -1, -h + 4, 2, Math.max(1, h - 4), C.amber, fade);
      rect(dc, sway * 2, -h - 1, 1, 2, C.ember, fade * 0.8);
    } else {
      rect(dc, -2, 1, 4, 1, C.ironMid, fade);
    }
  }

  // 16. Single Debris Shard (adapter for frame.materials.debris)
  function fxDebrisShard(dc, phase, p, seedU, dir, req) {
    const surf = normalizeSurface(req.surface || req.mat || 'stone', req.realm);
    const fade = clamp(1 - (req.age || 0) / Math.max(0.1, req.maxAge || 4.5), 0.22, 0.96);
    if (surf === 'wood') {
      steppedLine(dc, -2, 1, 3, 0, 1, C.key, fade * 0.72, 3);
      steppedLine(dc, -2, 0, 3, -1, 1, C.woodMid, fade, 3);
      rect(dc, -2, 0, 2, 1, C.woodLit, fade);
    } else if (surf === 'glass' || surf === 'salt') {
      splitLozenge(dc, 0, 0, 2, 2, surf === 'glass' ? C.glassLit : C.lilacLit, surf === 'glass' ? C.glassDark : C.indigo, fade, false);
    } else if (surf === 'steel') {
      keyedChip(dc, -1, -1, 3, 2, C.steelLit, C.steelDark, fade, true);
    } else {
      keyedChip(dc, -1, -1, 3, 3, C.stoneLit, C.stoneMid, fade, true);
    }
  }

  // 17. Death Trace Residue (adapter for frame.deathTraces — grounded scar + optional count badge)
  function fxDeathTrace(dc, phase, p, seedU, dir, req, isMacro) {
    const pal = resolveCause(req);
    const cause = String(req.cause || 'melee').toLowerCase();
    const fade = clamp(1 - ((req.age || 0) / Math.max(0.1, req.maxAge || 18)) * 0.85, 0.16, 0.92);

    if (cause === 'pulse') {
      splitLozenge(dc, 0, 0, 3, 3, pal.lit, pal.dark, fade, true);
    } else if (cause === 'lava') {
      rect(dc, -4, -1, 8, 4, C.soot, fade * 0.92);
      rect(dc, -2, 0, 4, 2, C.ironMid, fade * 0.85);
      rect(dc, -1, 0, 2, 1, C.ember, fade * 0.75);
    } else if (cause === 'vacuum') {
      rect(dc, -3, -1, 6, 3, C.voidDeep, fade * 0.9);
      rect(dc, -4, 0, 2, 1, C.frost, fade * 0.8);
      rect(dc, 3, 0, 2, 1, C.lilac, fade * 0.8);
    } else if (cause === 'bolt') {
      steppedLine(dc, -4, 1, 2, -1, 1, C.key, fade * 0.85, 4);
      steppedLine(dc, -4, 0, 2, -2, 1, pal.main, fade, 4);
      rect(dc, 2, -1, 2, 2, pal.dark, fade);
    } else if (cause === 'fire' || cause === 'heat') {
      rect(dc, -3, -2, 6, 4, C.soot, fade * 0.88);
      rect(dc, -1, 0, 2, 1, pal.main, fade * 0.8);
    } else {
      shadowOffsetRect(dc, -3, -1, 6, 3, fade * 0.45);
      pairedNotch(dc, -1, 0, 1, 0.25, 3, pal.main, fade, 1.4);
    }

    const count = req.count || 1;
    if (count > 1 && !isMacro && (req.zoom === undefined || req.zoom >= 0.42)) {
      const label = 'X' + count;
      const tw = bitmapWidth(label, 1) + 4;
      const bx = dc.ox + 4 * dc.s;
      const by = dc.oy - 8 * dc.s;
      const ba = clamp(fade + 0.14, 0.45, 1.0) * dc.baseAlpha;
      dc.ctx.globalAlpha = ba;
      dc.ctx.fillStyle = C.key;
      dc.ctx.fillRect(bx - 1, by - 1, tw + 3, 9);
      dc.ctx.fillStyle = pal.dark;
      dc.ctx.fillRect(bx, by, tw + 1, 7);
      dc.ctx.fillStyle = pal.main;
      dc.ctx.fillRect(bx, by, 2, 7);
      drawBitmapText(dc.ctx, label, bx + 3, by + 1, C.glint, 1, 'left', ba);
      dc.draws += 5;
    }
  }

  // 18. Single Death Particle (adapter for frame.deathParticles)
  function fxDeathParticle(dc, phase, p, seedU, dir, req, isMacro) {
    const pal = resolveCause(req);
    const fade = clamp(1 - (req.age || 0) / Math.max(0.05, req.maxAge || 0.9), 0.08, 1);
    const sz = isMacro ? 3 : (p < 0.45 ? 2 : 1);
    keyedChip(dc, -1, -1, sz + 1, sz, p < 0.25 ? pal.lit : pal.main, pal.dark, fade, false);
  }

  /* -------------------------------------------------------------------------- */
  /* Public Core Sampler                                                        */
  /* -------------------------------------------------------------------------- */

  function computePhase(req, maxAge) {
    const age = typeof req.age === 'number' && Number.isFinite(req.age) ? req.age : 0;
    if (req.phase === 'anticipation' || age < 0) {
      // Map negative age [-0.25, 0) -> anticipation [0, 1)
      const antDur = Math.max(0.05, req.anticipationAge || 0.22);
      const p = req.phase === 'anticipation' && age >= 0
        ? clamp(age, 0, 1)
        : clamp(1 + age / antDur, 0, 1);
      return { phase: 'anticipation', p };
    }
    if (req.type === 'thruster' || req.type === 'bolt' || req.type === 'death_trace' || req.type === 'debris_shard' || req.type === 'death_particle' || req.type === 'fire') {
      const u = clamp(age / Math.max(0.01, maxAge), 0, 1);
      return { phase: u < 0.72 ? 'strike' : 'decay', p: u };
    }
    if (age > maxAge) {
      if (req.persistResidue) return { phase: 'residue', p: 0.75 };
      return { phase: 'done', p: 1 };
    }
    const u = clamp(age / Math.max(0.01, maxAge), 0, 1);
    if (u < 0.28) return { phase: 'strike', p: u / 0.28 };
    if (u < 0.72) return { phase: 'decay', p: (u - 0.28) / 0.44 };
    return { phase: 'residue', p: (u - 0.72) / 0.28 };
  }

  function resolveCanonicalType(req) {
    let t = String(req.type || 'blade').toLowerCase();
    if (t === 'spark' || t === 'melee') return 'blade';
    if (t === 'heavy') return 'breach';
    if (t === 'steam') return 'vapor_molten';
    if (t === 'power_change') return 'electrical';
    if (t === 'casualty_cluster') return 'death_mass';
    if (t === 'lava_sink') return 'splash_lava';
    if (t === 'death' || t === 'death_single' || t === 'death_mass') {
      return (req.count || 1) >= 2 ? 'death_mass' : 'death_single';
    }
    return t;
  }

  /**
   * Sample and draw a single deterministic pixel war-film VFX instance.
   *
   * @param {CanvasRenderingContext2D} ctx
   * @param {object} req
   * @returns {{ draws: number, phase: string }}
   */
  function sample(ctx, req) {
    if (!ctx || !req) return { draws: 0, phase: 'done' };
    const rawType = String(req.type || 'blade').toLowerCase();
    const canon = resolveCanonicalType(req);
    const maxAge = req.maxAge || DEFAULT_MAX_AGE[rawType] || DEFAULT_MAX_AGE[canon] || 0.5;
    const ph = computePhase(Object.assign({}, req, { type: canon }), maxAge);
    if (ph.phase === 'done') return { draws: 0, phase: 'done' };

    const zoom = typeof req.zoom === 'number' && Number.isFinite(req.zoom) ? req.zoom : 1.0;
    const isMacro = zoom < OVERVIEW_LOD_ZOOM;
    const autoStep = isMacro ? 2 : (zoom >= MID_LOD_ZOOM ? 1 : 1);
    const s = Math.max(1, Math.round(req.pxScale || autoStep));
    const seedU = hashSeed(req.seed !== undefined ? req.seed : ((Math.round((req.x || 0) * 10) * 73856093) ^ (Math.round((req.y || 0) * 10) * 19349663)));
    const dir = resolveDir(req, seedU);
    const intensity = clamp(typeof req.intensity === 'number' ? req.intensity : 1.0, 0.25, 2.5);
    const realm = REALM_TINTS[req.realm] ? req.realm : 'neutral';
    const budget = (canon === 'breach' || canon === 'impact_pulse' || canon === 'capture' || canon === 'death_mass')
      ? MAX_DRAWS_LARGE
      : MAX_DRAWS_STD;

    const normReq = Object.assign({}, req, {
      type: canon,
      intensity,
      realm,
      surface: req.surface,
      age: typeof req.age === 'number' ? req.age : 0,
      maxAge
    });

    const cp = req.cellPx || CELL_PX;
    const pxSpace = req.pxSpace !== false;
    const wx = pxSpace ? (req.x || 0) : (req.x || 0) * cp;
    const wy = pxSpace ? (req.y || 0) : (req.y || 0) * cp;
    const dc = makeDC(ctx, wx, wy, s, budget, req.alpha);

    ctx.save();
    switch (canon) {
      case 'blade':
        fxBlade(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'bolt':
        fxBolt(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'bolt_impact':
        fxBoltImpact(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'breach':
        fxBreach(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'hit_surface':
        drawSurfaceScatter(dc, normalizeSurface(normReq.surface, realm), ph.phase, ph.p, seedU, dir, intensity, realm, isMacro);
        break;
      case 'splash_water':
        fxSplashWater(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'splash_wake':
        fxSplashWake(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'splash_lava':
        fxSplashLava(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'death_single':
        fxDeathSingle(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'death_mass':
        fxDeathMass(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'commander_down':
        fxCommanderDown(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'vapor_molten':
        fxVaporMolten(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'electrical':
        fxElectrical(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'vacuum':
        fxVacuum(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'impact_pulse':
        fxImpactPulse(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'capture':
        fxCapture(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'thruster':
        fxThruster(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'knockoff':
        fxKnockoff(dc, ph.phase, ph.p, seedU, dir, normReq);
        break;
      case 'fire':
        fxFire(dc, ph.phase, ph.p, seedU, dir, normReq);
        break;
      case 'debris_shard':
        fxDebrisShard(dc, ph.phase, ph.p, seedU, dir, normReq);
        break;
      case 'death_trace':
        fxDeathTrace(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      case 'death_particle':
        fxDeathParticle(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
      default:
        fxBlade(dc, ph.phase, ph.p, seedU, dir, normReq, isMacro);
        break;
    }
    ctx.restore();

    return { draws: dc.draws, phase: ph.phase };
  }

  /* -------------------------------------------------------------------------- */
  /* Convenience Adapters for Real Atlas Sim / Renderer Objects                 */
  /* -------------------------------------------------------------------------- */

  function cpx(opts) {
    return (opts && opts.cellPx) || CELL_PX;
  }

  function coordPx(x, opts) {
    return (opts && opts.pxSpace === true) ? (x || 0) : (x || 0) * cpx(opts);
  }

  function drawImpact(ctx, imp, opts) {
    if (!imp) return { draws: 0, phase: 'done' };
    const kind = imp.kind === 'bolt' ? 'bolt_impact' : (imp.kind === 'breach' ? 'breach' : 'blade');
    return sample(ctx, Object.assign({}, opts, {
      type: kind,
      pxSpace: true,
      x: coordPx(imp.x, opts),
      y: coordPx(imp.y, opts),
      age: imp.age || 0,
      maxAge: imp.maxAge || DEFAULT_MAX_AGE[kind],
      dirX: imp.dirX,
      dirY: imp.dirY,
      surface: imp.surface || (opts && opts.surface),
      color: imp.color || (opts && opts.color),
      seed: imp.seed !== undefined ? imp.seed : ((Math.round(imp.x * 16) * 31) ^ Math.round(imp.y * 16) ^ kind.charCodeAt(0))
    }));
  }

  function drawSplash(ctx, sp, opts) {
    if (!sp) return { draws: 0, phase: 'done' };
    const type = sp.kind === 'wake' ? 'splash_wake' : (sp.kind === 'lava' ? 'splash_lava' : 'splash_water');
    return sample(ctx, Object.assign({}, opts, {
      type,
      pxSpace: true,
      x: coordPx(sp.x, opts),
      y: coordPx(sp.y, opts),
      age: sp.age || 0,
      maxAge: sp.maxAge || DEFAULT_MAX_AGE[type],
      dirX: sp.dirX,
      dirY: sp.dirY,
      intensity: sp.scale || (opts && opts.intensity) || 1.0,
      seed: sp.seed !== undefined ? sp.seed : ((Math.round(sp.x * 16) * 53) ^ Math.round(sp.y * 16))
    }));
  }

  function drawBolt(ctx, b, opts) {
    if (!b) return { draws: 0, phase: 'done' };
    const dirX = b.dirX !== undefined ? b.dirX : (b.vx !== undefined ? b.vx : 1);
    const dirY = b.dirY !== undefined ? b.dirY : (b.vy !== undefined ? b.vy : 0);
    return sample(ctx, Object.assign({}, opts, {
      type: 'bolt',
      inPlace: true,
      pxSpace: true,
      x: coordPx(b.x, opts),
      y: coordPx(b.y, opts),
      dirX,
      dirY,
      age: b.age || 0,
      maxAge: b.maxAge || 1.0,
      seed: b.id !== undefined ? b.id : ((Math.round(b.x * 8) * 19) ^ Math.round(b.y * 8))
    }));
  }

  function drawCapture(ctx, cap, opts) {
    if (!cap) return { draws: 0, phase: 'done' };
    const cp = cpx(opts);
    const zoom = (opts && opts.zoom) || 1.0;
    const isMacro = zoom < OVERVIEW_LOD_ZOOM;
    const radPx = (opts && opts.pxSpace === true)
      ? Math.max(isMacro ? 120 : 42, cap.radius || 48)
      : Math.max(isMacro ? 120 : 42, (cap.radius || 10) * cp);
    return sample(ctx, Object.assign({}, opts, {
      type: 'capture',
      pxSpace: true,
      x: coordPx(cap.x, opts),
      y: coordPx(cap.y, opts),
      radius: radPx,
      age: cap.age || 0,
      maxAge: cap.maxAge || 1.25,
      color: (opts && opts.color) || cap.color,
      dark: (opts && opts.dark),
      hi: (opts && opts.hi),
      seed: cap.seed !== undefined ? cap.seed : ((Math.round(cap.x * 4) * 71) ^ Math.round(cap.y * 4))
    }));
  }

  function drawPulse(ctx, pulse, opts) {
    if (!pulse) return { draws: 0, phase: 'done' };
    const scaleR = (opts && opts.pxSpace === true) ? 1 : cpx(opts);
    const rawRays = (Array.isArray(pulse.blockedRays) && pulse.blockedRays.length >= 6) ? pulse.blockedRays : pulse.rays;
    const rays = Array.isArray(rawRays) ? rawRays.map(r => ({
      angle: r.angle,
      dist: r.dist !== undefined ? r.dist * scaleR : undefined,
      blocked: !!r.blocked
    })) : null;
    const age = pulse.maxAge
      ? (pulse.age || 0)
      : (pulse.progress !== undefined ? pulse.progress * 0.9 : 0.45);
    return sample(ctx, Object.assign({}, opts, {
      type: 'impact_pulse',
      pxSpace: true,
      x: coordPx(pulse.x, opts),
      y: coordPx(pulse.y, opts),
      radius: (pulse.maxRadius || pulse.radius || 10) * scaleR,
      age,
      maxAge: pulse.maxAge || 0.9,
      rays,
      seed: pulse.id || ((Math.round(pulse.x * 4) * 97) ^ Math.round(pulse.y * 4))
    }));
  }

  function drawSteam(ctx, stItem, opts) {
    if (!stItem) return { draws: 0, phase: 'done' };
    return sample(ctx, Object.assign({}, opts, {
      type: 'vapor_molten',
      pxSpace: true,
      x: coordPx(stItem.x, opts),
      y: coordPx(stItem.y, opts),
      age: stItem.age || 0,
      maxAge: stItem.maxAge || 1.45,
      intensity: stItem.intensity || stItem.scale || stItem.r || 1.0,
      seed: (Math.round(stItem.x * 8) * 101) ^ Math.round(stItem.y * 8)
    }));
  }

  function drawDebris(ctx, d, opts) {
    if (!d) return { draws: 0, phase: 'done' };
    return sample(ctx, Object.assign({}, opts, {
      type: 'debris_shard',
      pxSpace: true,
      x: coordPx(d.x, opts),
      y: coordPx(d.y, opts),
      surface: d.mat || d.kind || 'stone',
      age: d.age || 0,
      maxAge: d.maxAge || 4.5,
      seed: (Math.round(d.x * 16) * 43) ^ Math.round(d.y * 16)
    }));
  }

  function drawDeathTrace(ctx, tr, opts) {
    if (!tr) return { draws: 0, phase: 'done' };
    return sample(ctx, Object.assign({}, opts, {
      type: 'death_trace',
      pxSpace: true,
      x: coordPx(tr.x, opts),
      y: coordPx(tr.y, opts),
      cause: tr.cause || 'melee',
      count: tr.count || 1,
      age: tr.age || 0,
      maxAge: tr.maxAge || 18.0,
      seed: (Math.round(tr.x * 8) * 61) ^ Math.round(tr.y * 8)
    }));
  }

  function drawDeathParticle(ctx, pt, opts) {
    if (!pt) return { draws: 0, phase: 'done' };
    return sample(ctx, Object.assign({}, opts, {
      type: 'death_particle',
      pxSpace: true,
      x: coordPx(pt.x, opts),
      y: coordPx(pt.y, opts),
      cause: pt.cause || 'melee',
      age: pt.age || 0,
      maxAge: pt.maxAge || 0.9,
      seed: (Math.round(pt.x * 16) * 73) ^ Math.round(pt.y * 16)
    }));
  }

  function drawThruster(ctx, x, y, len, halfH, opts) {
    return sample(ctx, Object.assign({}, opts, {
      type: 'thruster',
      pxSpace: true,
      x,
      y,
      length: len,
      halfH,
      age: (opts && opts.t) || (opts && opts.age) || 0,
      maxAge: 1000
    }));
  }

  function drawEvent(ctx, ev, simTime, opts) {
    if (!ev) return { draws: 0, phase: 'done' };
    const age = Math.max(0, (typeof simTime === 'number' ? simTime : 0) - (ev.t || 0));
    const map = {
      breach: 'breach',
      capture: 'capture',
      casualty_cluster: (ev.count || 1) >= 2 ? 'death_mass' : 'death_single',
      commander_down: 'commander_down',
      knockoff: 'knockoff',
      lava_sink: 'splash_lava',
      impact_pulse: 'impact_pulse',
      power_change: 'electrical',
      fire: 'fire',
      state_transition: ev.steam ? 'vapor_molten' : 'hit_surface'
    };
    const type = map[ev.type];
    if (!type) return { draws: 0, phase: 'done' };
    return sample(ctx, Object.assign({}, opts, {
      type,
      pxSpace: true,
      x: coordPx(ev.x || 0, opts),
      y: coordPx(ev.y || 0, opts),
      age,
      cause: ev.cause,
      count: ev.count,
      surface: ev.steam ? 'molten' : (opts && opts.surface),
      seed: ev.structId || ev.unitId || ev.groupId || ((Math.round((ev.x || 0) * 10) * 37) ^ Math.round((ev.y || 0) * 10))
    }));
  }

  /* -------------------------------------------------------------------------- */
  /* Independent Showcase Contact Sheet (uses real sample() on shared grid!)    */
  /* -------------------------------------------------------------------------- */

  const SHOWCASE_ROWS = Object.freeze([
    { label: 'BLADE · PAIRED CHIPS',  type: 'blade',        realm: 'tide',    dirX: 1,    dirY: -0.22, seed: 101, maxAge: 0.34 },
    { label: 'BOLT · TRACER',         type: 'bolt',         realm: 'ember',   dirX: 1,    dirY: 0.08,  seed: 202, maxAge: 1.0  },
    { label: 'BREACH · DEBRIS FAN',   type: 'breach',       realm: 'ember',   dirX: 1,    dirY: 0.14,  seed: 303, maxAge: 1.05, surface: 'stone' },
    { label: 'HIT · STONE',           type: 'hit_surface',  realm: 'ember',   dirX: 0.92, dirY: -0.28, seed: 404, maxAge: 0.50, surface: 'stone' },
    { label: 'HIT · WET SPLASH',      type: 'hit_surface',  realm: 'tide',    dirX: 0.95, dirY: -0.18, seed: 505, maxAge: 0.65, surface: 'wet' },
    { label: 'HIT · WOOD SPLINTER',   type: 'hit_surface',  realm: 'tide',    dirX: 0.88, dirY: 0.25,  seed: 606, maxAge: 0.50, surface: 'wood' },
    { label: 'HIT · STEEL SPARKS',    type: 'hit_surface',  realm: 'star',    dirX: 0.90, dirY: -0.32, seed: 707, maxAge: 0.45, surface: 'steel' },
    { label: 'DEATH · SINGLE',        type: 'death_single', realm: 'tide',    dirX: 0.95, dirY: 0.12,  seed: 808, maxAge: 0.95, cause: 'melee', count: 1 },
    { label: 'DEATH · MASS (X6)',     type: 'death_mass',   realm: 'ember',   dirX: 0.94, dirY: -0.1,  seed: 909, maxAge: 1.35, cause: 'bolt',  count: 6 },
    { label: 'VAPOR · MOLTEN',        type: 'vapor_molten', realm: 'ember',   dirX: 0.8,  dirY: -0.2,  seed: 111, maxAge: 1.45, surface: 'molten' },
    { label: 'ELECTRICAL · ARC',      type: 'electrical',   realm: 'star',    dirX: 1,    dirY: 0.05,  seed: 222, maxAge: 0.48 },
    { label: 'VACUUM · IMPLOSION',    type: 'vacuum',       realm: 'star',    dirX: 0.9,  dirY: -0.25, seed: 333, maxAge: 0.72 }
  ]);

  const SHOWCASE_AGES = Object.freeze([
    { name: 'ANTICIPATE', frac: -0.55 },
    { name: 'STRIKE',     frac:  0.10 },
    { name: 'SPREAD',     frac:  0.34 },
    { name: 'DECAY',      frac:  0.56 },
    { name: 'LATE',       frac:  0.76 },
    { name: 'RESIDUE',    frac:  0.94 }
  ]);

  const SHOWCASE_ROWS_EXTRA = Object.freeze([
    { label: 'PULSE · SHIELDED',      type: 'impact_pulse', realm: 'star',    dirX: 1,    dirY: 0,     seed: 444, maxAge: 0.90, radius: 34,
      rays: [
        { angle: 0.0, dist: 20, blocked: true }, { angle: 0.52, dist: 20, blocked: true },
        { angle: 1.05, dist: 34, blocked: false }, { angle: 1.57, dist: 36, blocked: false },
        { angle: 2.09, dist: 34, blocked: false }, { angle: 2.62, dist: 32, blocked: false },
        { angle: 3.14, dist: 29, blocked: false }, { angle: 3.66, dist: 33, blocked: false },
        { angle: 4.19, dist: 35, blocked: false }, { angle: 4.71, dist: 32, blocked: false },
        { angle: 5.24, dist: 30, blocked: false }, { angle: 5.76, dist: 21, blocked: true }
      ]
    },
    { label: 'CAPTURE · BRACKETS',    type: 'capture',      realm: 'tide',    dirX: 1,    dirY: 0,     seed: 555, maxAge: 1.25, radius: 26, color: C.jade, dark: C.jadeDark, hi: C.amber },
    { label: 'SPLASH · LAVA',         type: 'splash_lava',  realm: 'ember',   dirX: 0.9,  dirY: -0.2,  seed: 666, maxAge: 0.80 },
    { label: 'SPLASH · WAKE',         type: 'splash_wake',  realm: 'tide',    dirX: 1,    dirY: 0,     seed: 777, maxAge: 0.58 },
    { label: 'HIT · GLASS SHARDS',    type: 'hit_surface',  realm: 'star',    dirX: 0.92, dirY: -0.18, seed: 888, maxAge: 0.50, surface: 'glass' },
    { label: 'COMMANDER · DOWN',      type: 'commander_down', realm: 'ember', dirX: 0.95, dirY: 0.12,  seed: 999, maxAge: 1.40, cause: 'melee' }
  ]);

  function rowBg(realm) {
    if (realm === 'tide')  return '#17292B';
    if (realm === 'ember') return '#1C141E';
    if (realm === 'star')  return '#111427';
    return '#18141E';
  }

  /**
   * Draw an independent pixel-grid VFX timeline contact sheet using the real sample() API.
   *
   * @param {CanvasRenderingContext2D} ctx
   * @param {object} [opts] — { width, height, sheet: 'primary'|'extra'|'surfaces'|'all', realm, labels, pxScale }
   * @returns {{ totalDraws: number, rows: number, cols: number }}
   */
  function drawShowcase(ctx, opts) {
    if (!ctx) return { totalDraws: 0, rows: 0, cols: 0 };
    opts = opts || {};
    const W = opts.width || 1280;
    const H = opts.height || 720;
    const showLabels = opts.labels !== false;
    const sheet = opts.sheet || 'primary';

    let rows;
    if (Array.isArray(opts.rows) && opts.rows.length > 0) rows = opts.rows;
    else if (sheet === 'extra') rows = SHOWCASE_ROWS_EXTRA;
    else if (sheet === 'surfaces') rows = SHOWCASE_ROWS.slice(3, 7).concat([SHOWCASE_ROWS_EXTRA[4], SHOWCASE_ROWS_EXTRA[2]]);
    else if (sheet === 'all') rows = SHOWCASE_ROWS.concat(SHOWCASE_ROWS_EXTRA);
    else rows = SHOWCASE_ROWS;

    const cols = Array.isArray(opts.ages) && opts.ages.length > 0 ? opts.ages : SHOWCASE_AGES;
    const padL = showLabels ? 196 : 16;
    const padR = 16;
    const padT = showLabels ? 62 : 16;
    const padB = 18;
    const cellW = (W - padL - padR) / cols.length;
    const cellH = (H - padT - padB) / rows.length;
    const pxScale = opts.pxScale || (rows.length <= 12 ? 2 : 1);

    let totalDraws = 0;

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    // Quiet film-stock charcoal-plum sheet base
    ctx.fillStyle = '#0F0D16';
    ctx.fillRect(0, 0, W, H);

    // Header band (built-in bitmap font — identical across Skia & Chrome!)
    if (showLabels) {
      ctx.fillStyle = '#181320';
      ctx.fillRect(0, 0, W, 38);
      ctx.fillStyle = C.jade;
      ctx.fillRect(16, 12, 6, 14);
      ctx.fillStyle = C.amber;
      ctx.fillRect(24, 15, 3, 11);
      drawBitmapText(ctx, 'ATLAS PRISM FX · CONTACT SHEET (' + sheet + ')', 36, 14, '#E6E4DC', 2, 'left', 1);
      drawBitmapText(ctx, 'DETERMINISTIC · NO CIRCULAR OUTLINES · S=' + pxScale, W - 16, 16, C.lilac, 1, 'right', 0.92);

      // Column headers
      for (let c = 0; c < cols.length; c++) {
        const cx = padL + c * cellW + cellW * 0.5;
        drawBitmapText(ctx, cols[c].name, cx, 47, C.jade, 1, 'center', 0.96);
      }
    }

    for (let r = 0; r < rows.length; r++) {
      const spec = rows[r];
      const ry = Math.round(padT + r * cellH);
      const rh = Math.round(cellH) - 2;
      const useRealm = (opts.realm && REALM_TINTS[opts.realm]) ? opts.realm : spec.realm;

      // Quiet realm background strip
      ctx.fillStyle = rowBg(useRealm);
      ctx.fillRect(padL, ry, W - padL - padR, rh);

      if (showLabels) {
        ctx.fillStyle = '#16121E';
        ctx.fillRect(12, ry, padL - 16, rh);
        ctx.fillStyle = getRealmTint(useRealm).accent;
        ctx.fillRect(12, ry + 4, 3, rh - 8);
        drawBitmapText(ctx, spec.label, 22, ry + Math.round(rh * 0.5) - 7, '#DDD9D0', 1, 'left', 0.98);
        drawBitmapText(ctx, useRealm + ' · ' + spec.maxAge.toFixed(2) + 'S', 22, ry + Math.round(rh * 0.5) + 3, getRealmTint(useRealm).dustLit, 1, 'left', 0.92);
      }

      for (let c = 0; c < cols.length; c++) {
        const rx = Math.round(padL + c * cellW);
        const rw = Math.round(cellW) - 2;
        const cx = Math.round(rx + rw * 0.5);
        const cy = Math.round(ry + rh * (spec.type === 'vapor_molten' ? 0.78 : 0.56));

        // Subtle ruled cell divider + shared-origin crosshair ticks
        ctx.strokeStyle = 'rgba(137, 131, 172, 0.14)';
        ctx.lineWidth = 1;
        ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);

        ctx.fillStyle = 'rgba(110, 228, 210, 0.18)';
        ctx.fillRect(cx - 12, cy, 4, 1);
        ctx.fillRect(cx + 9, cy, 4, 1);
        ctx.fillRect(cx, cy - 8, 1, 3);
        ctx.fillRect(cx, cy + 6, 1, 3);

        // Sample actual FX directly!
        const colSpec = cols[c];
        const age = colSpec.frac < 0 ? colSpec.frac * 0.25 : colSpec.frac * spec.maxAge;
        ctx.save();
        ctx.beginPath();
        ctx.rect(rx + 1, ry + 1, rw - 2, rh - 2);
        ctx.clip();
        const res = sample(ctx, {
          type: spec.type,
          x: cx,
          y: cy,
          age,
          maxAge: spec.maxAge,
          seed: spec.seed,
          dirX: spec.dirX,
          dirY: spec.dirY,
          surface: spec.surface,
          cause: spec.cause,
          count: spec.count,
          radius: spec.radius ? spec.radius * (pxScale > 1 ? 1.15 : 0.72) : undefined,
          rays: spec.rays,
          color: spec.color,
          dark: spec.dark,
          hi: spec.hi,
          realm: useRealm,
          intensity: 1.0,
          zoom: pxScale >= 2 ? 1.2 : 0.9,
          pxScale
        });
        ctx.restore();
        totalDraws += res.draws;
      }
    }

    ctx.restore();
    return { totalDraws, rows: rows.length, cols: cols.length };
  }

  return {
    CELL_PX,
    EVENTS,
    SURFACES,
    REALMS,
    PALETTE: C,
    sample,
    drawImpact,
    drawSplash,
    drawBolt,
    drawCapture,
    drawPulse,
    drawSteam,
    drawDebris,
    drawDeathTrace,
    drawDeathParticle,
    drawThruster,
    drawEvent,
    drawShowcase,
    // Pure deterministic helper exposed for tests / callers
    hashSeed
  };
});
