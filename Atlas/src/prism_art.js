/**
 * src/prism_art.js — Original Procedural Top-Down Pixel Art Library for Atlas Forge W5 ("Kiln & Tide").
 *
 * Dual-environment UMD module:
 *   - Browser / Skia: root.Atlas.PrismArt
 *   - Node.js:        module.exports
 *
 * Portability guarantees:
 *   - Pure Canvas 2D API + Uint8ClampedArray only (no ctx.filter, no shadowBlur,
 *     no DOM/document requirement at draw time, no network/fetch, no eval).
 *   - 100% deterministic from world coordinates, seed, and simulation time t
 *     (zero Math.random(), zero wall-clock calls).
 *
 * Three original art families sharing a unified visual grammar:
 *   - Shared upper-left (NW) key lighting
 *   - Two-pixel stepped offset cast shadows (+2, +2 world px)
 *   - Recurring split lozenge inlays & paired offset notches
 *   - Jade highlights (#6EE4D2) against black-plum key lines (#120C18)
 *   - Quiet broad fields at macro/mid scale; crafted non-uniform clusters up close
 *
 * Realms:
 *   1. 'tide'  (Tide March): muted celadon terraces (#254846, #50775D, #96AE70),
 *      ochre reed fans, staggered pavers, deep ink-teal water with interrupted
 *      scalloped foam and little stepped reflection bars.
 *   2. 'ember' (Ember Rift): iron-red terraces vs fractured near-black basalt
 *      (#241B29, #482431, #88382B) with angular crust tongues, glowing orange
 *      seams (#EF6426, #FFBF55), slow crossing molten flows with quiet hot
 *      interior and embers at lips.
 *   3. 'star'  (Star Salt): cold deep midnight (#111427, #302955), silver-lilac
 *      mineral plates (#8983AC), split elongated crystal shards, floating broken
 *      shelf edges, jade (#6EE4D2) inlays, thin slow stellar wisps in dark void.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.PrismArt = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CELL_PX = 8;
  const TAU = Math.PI * 2;
  const REALMS = ['tide', 'ember', 'star'];

  // ---------------------------------------------------------------------------
  // Deterministic Integer Hash, Spatial Noise & Color Utilities
  // ---------------------------------------------------------------------------

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function hashInt(x, y, seed) {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul((seed || 0) | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function hash2(x, y, seed) {
    return hashInt(x, y, seed) / 4294967296;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(t) {
    return t * t * (3 - 2 * t);
  }

  // Smooth deterministic 2D value noise for broad quiet geological domains (zero grid repeat)
  function valueNoise2(x, y, scale, seed) {
    const fx = x / scale;
    const fy = y / scale;
    const xi = Math.floor(fx);
    const yi = Math.floor(fy);
    const tx = smoothstep(fx - xi);
    const ty = smoothstep(fy - yi);
    const a = hash2(xi, yi, seed);
    const b = hash2(xi + 1, yi, seed);
    const c = hash2(xi, yi + 1, seed);
    const d = hash2(xi + 1, yi + 1, seed);
    return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
  }

  // Non-uniform cluster domain selector: returns deterministic variant 0..(count-1)
  // coherent across organic multi-cell geological patches so terrain never looks like noise.
  function clusterVariant(wx, wy, count, seed) {
    const warpX = Math.floor(valueNoise2(wx, wy, 7.5, seed + 13) * 3.0);
    const warpY = Math.floor(valueNoise2(wx, wy, 7.5, seed + 47) * 3.0);
    const gx = Math.floor((wx + warpX) / 3);
    const gy = Math.floor((wy + warpY) / 3);
    return hashInt(gx, gy, seed + 101) % count;
  }

  // Deterministic Voronoi-like angular plate metric for fractured basalt & mineral plates
  function plateMetric(px, py, cellSize, seed) {
    const cx = Math.floor(px / cellSize);
    const cy = Math.floor(py / cellSize);
    let d1 = 1e9;
    let d2 = 1e9;
    let id1 = 0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const nx = cx + ox;
        const ny = cy + oy;
        const jx = (nx + 0.18 + hash2(nx, ny, seed + 7) * 0.64) * cellSize;
        const jy = (ny + 0.18 + hash2(nx, ny, seed + 29) * 0.64) * cellSize;
        // Octagonal (Chebyshev + Manhattan blend) metric creates sharp angular basalt/salt facets
        const dx = Math.abs(px - jx);
        const dy = Math.abs(py - jy);
        const d = Math.max(dx, dy) * 0.72 + (dx + dy) * 0.28;
        if (d < d1) {
          d2 = d1;
          d1 = d;
          id1 = hashInt(nx, ny, seed + 61);
        } else if (d < d2) {
          d2 = d;
        }
      }
    }
    return { edge: d2 - d1, id: id1 };
  }

  function hexToRGB(hex) {
    let s = String(hex).trim();
    if (s[0] === '#') s = s.slice(1);
    return [
      parseInt(s.slice(0, 2), 16) || 0,
      parseInt(s.slice(2, 4), 16) || 0,
      parseInt(s.slice(4, 6), 16) || 0
    ];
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
      (a[0] * it + b[0] * t) | 0,
      (a[1] * it + b[1] * t) | 0,
      (a[2] * it + b[2] * t) | 0
    ];
  }

  function shadeRGB(rgb, f) {
    return [
      clamp((rgb[0] * f) | 0, 0, 255),
      clamp((rgb[1] * f) | 0, 0, 255),
      clamp((rgb[2] * f) | 0, 0, 255)
    ];
  }

  // ---------------------------------------------------------------------------
  // Canonical Realm Definitions (3 Distinct Visual Families, NOT Hue Swaps)
  // ---------------------------------------------------------------------------
  // Each terrain ID (0..15) defines 4 value tiers: [shadow, baseQuiet, midSculpt, sunlitRim]
  // calibrated so broad fields hold calm mid-dark film luma (~48-78) while NW rims,
  // jade inlays, and lip embers supply crisp restrained focal pops.

  const KEYLINE_PLUM = [18, 12, 24];     // #120C18 shared black-plum key line
  const SHADOW_PLUM = [16, 11, 22];      // #100B16 shared stepped shadow tint
  const JADE_HI = [110, 228, 210];       // #6EE4D2 shared jade highlight
  const JADE_MID = [58, 152, 146];       // #3A9892
  const JADE_DARK = [26, 74, 78];        // #1A4A4E

  function buildPaletteTable(defs) {
    const out = [];
    for (let i = 0; i < 16; i++) {
      const d = defs[i];
      const palRGB = d.tiers.map(hexToRGB);
      out[i] = {
        overviewRGB: hexToRGB(d.overview),
        palHex: d.tiers.slice(),
        palRGB: palRGB,
        accentRGB: d.accent ? hexToRGB(d.accent) : JADE_HI
      };
    }
    return out;
  }

  // --- FAMILY 1: TIDE MARCH ---
  // Muted celadon terraces (#254846, #50775D, #96AE70), ochre reed fans,
  // staggered pavers, deep ink-teal water with interrupted scalloped foam & stepped reflection bars.
  const TIDE_TERRAINS = buildPaletteTable([
    /* 0  deep_water    */ { overview: '#0D222B', tiers: ['#08161D', '#0D222B', '#132F3B', '#1C414E'], accent: '#5A949A' },
    /* 1  shallow_water */ { overview: '#1B434E', tiers: ['#13323C', '#1B434E', '#255662', '#3B727A'], accent: '#A8CFCB' },
    /* 2  sand / shore  */ { overview: '#6D6247', tiers: ['#494232', '#645A41', '#7E7151', '#A19169'], accent: '#BA9352' },
    /* 3  grass         */ { overview: '#3D6151', tiers: ['#254846', '#3B6050', '#50775D', '#96AE70'], accent: '#B0894A' },
    /* 4  woodland      */ { overview: '#22413E', tiers: ['#162E2E', '#254846', '#375E50', '#6B8B62'], accent: '#96AE70' },
    /* 5  marsh         */ { overview: '#2A4A44', tiers: ['#193335', '#254846', '#3B5C4E', '#846B3C'], accent: '#C49D58' },
    /* 6  ash           */ { overview: '#3A4A4B', tiers: ['#243135', '#344446', '#465858', '#687A72'], accent: '#6EE4D2' },
    /* 7  basalt        */ { overview: '#232F35', tiers: ['#151C23', '#202B32', '#2E3C42', '#47595C'], accent: '#6EE4D2' },
    /* 8  rust          */ { overview: '#584438', tiers: ['#362825', '#4D3930', '#694D3B', '#96714B'], accent: '#C49D58' },
    /* 9  jade          */ { overview: '#245250', tiers: ['#153335', '#254846', '#356D68', '#6EE4D2'], accent: '#6EE4D2' },
    /* 10 scorch        */ { overview: '#2E2328', tiers: ['#1A131A', '#291E24', '#3E2B2B', '#6E3A2A'], accent: '#E0702D' },
    /* 11 rock          */ { overview: '#435356', tiers: ['#273338', '#3B4A4F', '#526466', '#7A8C88'], accent: '#96AE70' },
    /* 12 mountain      */ { overview: '#313E44', tiers: ['#1C242B', '#2D3A41', '#46575C', '#6F8280'], accent: '#96AE70' },
    /* 13 snow          */ { overview: '#7E9490', tiers: ['#4E6463', '#6A827E', '#89A19B', '#B5C9C1'], accent: '#6EE4D2' },
    /* 14 lava          */ { overview: '#B84622', tiers: ['#1F151D', '#5E201C', '#A83B1F', '#E67A2E'], accent: '#FFBF55' },
    /* 15 ruins_floor   */ { overview: '#4D5C5C', tiers: ['#2A3438', '#414F51', '#5A6B69', '#83948B'], accent: '#6EE4D2' }
  ]);

  // --- FAMILY 2: EMBER RIFT ---
  // Iron-red terraces vs fractured near-black basalt (#241B29, #482431, #88382B),
  // angular crust tongues, glowing orange seams (#EF6426, #FFBF55), slow crossing molten flows.
  const EMBER_TERRAINS = buildPaletteTable([
    /* 0  deep_water    */ { overview: '#101820', tiers: ['#0A1016', '#101820', '#18242E', '#243440'], accent: '#546E7D' },
    /* 1  shallow_water */ { overview: '#1F2E38', tiers: ['#16212A', '#1F2E38', '#2C3F4B', '#425966'], accent: '#75919E' },
    /* 2  sand / shore  */ { overview: '#5E3834', tiers: ['#382126', '#522E30', '#703D36', '#945543'], accent: '#B86A48' },
    /* 3  grass         */ { overview: '#572B33', tiers: ['#241B29', '#482431', '#6E302E', '#88382B'], accent: '#A84E38' },
    /* 4  woodland      */ { overview: '#391F2C', tiers: ['#1C1422', '#311D2B', '#4D2633', '#75342E'], accent: '#EF6426' },
    /* 5  marsh         */ { overview: '#372630', tiers: ['#1D1724', '#2F212E', '#482B36', '#693936'], accent: '#6EE4D2' },
    /* 6  ash           */ { overview: '#2E2434', tiers: ['#18121E', '#241B29', '#392B3D', '#544054'], accent: '#88382B' },
    /* 7  basalt        */ { overview: '#241B29', tiers: ['#150F1B', '#211928', '#312538', '#4A384F'], accent: '#EF6426' },
    /* 8  rust          */ { overview: '#73322B', tiers: ['#3E1E26', '#5E292D', '#88382B', '#AD5037'], accent: '#EF6426' },
    /* 9  jade          */ { overview: '#24474B', tiers: ['#14282E', '#213F44', '#336264', '#6EE4D2'], accent: '#6EE4D2' },
    /* 10 scorch        */ { overview: '#2A1822', tiers: ['#150E16', '#24151F', '#401F23', '#7A2E1F'], accent: '#EF6426' },
    /* 11 rock          */ { overview: '#442E3B', tiers: ['#241926', '#3A2735', '#573944', '#805252'], accent: '#A65C4B' },
    /* 12 mountain      */ { overview: '#302030', tiers: ['#18111F', '#291E2E', '#472B3A', '#753D3C'], accent: '#88382B' },
    /* 13 snow          */ { overview: '#756875', tiers: ['#423847', '#5D5161', '#7E707E', '#A396A0'], accent: '#6EE4D2' },
    /* 14 lava          */ { overview: '#C9471E', tiers: ['#241B29', '#6E1E19', '#C8441D', '#EF6426'], accent: '#FFBF55' },
    /* 15 ruins_floor   */ { overview: '#42303F', tiers: ['#201727', '#362637', '#523A4A', '#78545C'], accent: '#EF6426' }
  ]);

  // --- FAMILY 3: STAR SALT ---
  // Cold deep midnight (#111427, #302955), silver-lilac mineral plates (#8983AC),
  // split elongated crystal shards, floating broken shelf edges, jade (#6EE4D2) inlays,
  // thin slow stellar wisps in dark void.
  const STAR_TERRAINS = buildPaletteTable([
    /* 0  deep_water    */ { overview: '#0B0D1C', tiers: ['#070812', '#0B0D1C', '#111427', '#1B1D38'], accent: '#6EE4D2' },
    /* 1  shallow_water */ { overview: '#1B1B3B', tiers: ['#111427', '#1A1A38', '#27244D', '#3B366B'], accent: '#8983AC' },
    /* 2  sand / shore  */ { overview: '#645E8C', tiers: ['#302955', '#524B7A', '#756E9C', '#9892BA'], accent: '#6EE4D2' },
    /* 3  grass         */ { overview: '#4D4678', tiers: ['#26214A', '#3B3466', '#615B8C', '#8983AC'], accent: '#6EE4D2' },
    /* 4  woodland      */ { overview: '#312B57', tiers: ['#191636', '#2B254F', '#463F73', '#7A74A1'], accent: '#6EE4D2' },
    /* 5  marsh         */ { overview: '#2B2B52', tiers: ['#161836', '#24254C', '#3B3A69', '#5E5D8C'], accent: '#6EE4D2' },
    /* 6  ash           */ { overview: '#433E6B', tiers: ['#211E40', '#36315C', '#565080', '#8983AC'], accent: '#8983AC' },
    /* 7  basalt        */ { overview: '#232040', tiers: ['#111427', '#1E1C3B', '#332F59', '#544F7D'], accent: '#6EE4D2' },
    /* 8  rust          */ { overview: '#57406E', tiers: ['#2A1F40', '#45325E', '#694D80', '#9676A8'], accent: '#B88BC2' },
    /* 9  jade          */ { overview: '#255461', tiers: ['#132B38', '#1F4854', '#34757D', '#6EE4D2'], accent: '#6EE4D2' },
    /* 10 scorch        */ { overview: '#2D2140', tiers: ['#141024', '#261B3B', '#422B52', '#733B54'], accent: '#F07D42' },
    /* 11 rock          */ { overview: '#585282', tiers: ['#2D2852', '#474170', '#6B6596', '#9892BA'], accent: '#B5B0D4' },
    /* 12 mountain      */ { overview: '#3A3466', tiers: ['#1B183B', '#302955', '#544E80', '#8983AC'], accent: '#6EE4D2' },
    /* 13 snow          */ { overview: '#8983AC', tiers: ['#56507D', '#736D99', '#8983AC', '#B5B0D4'], accent: '#6EE4D2' },
    /* 14 lava          */ { overview: '#C44D36', tiers: ['#181026', '#692030', '#BA4332', '#F08843'], accent: '#FFD27A' },
    /* 15 ruins_floor   */ { overview: '#635D8C', tiers: ['#2C274D', '#4A4473', '#6E6896', '#9B95BD'], accent: '#6EE4D2' }
  ]);

  const REALM_CONFIG = {
    tide: {
      id: 'tide',
      name: 'Tide March',
      subtitle: 'Celadon Terraces & Ink-Teal Shoals',
      backdropHex: '#0A1A22',
      minimapBgHex: '#09171E',
      keylineHex: '#120C18',
      highlightHex: '#6EE4D2',
      terrains: TIDE_TERRAINS,
      waterFoamRGB: [164, 204, 198],
      waterFoamBrightRGB: [204, 232, 224],
      waterBarRGB: [62, 126, 132],
      waterBarHiRGB: [108, 174, 174],
      reedDarkRGB: [88, 66, 36],
      reedMidRGB: [144, 110, 56],
      reedHiRGB: [194, 155, 84],
      magmaStops: [
        [24, 17, 27],   // soot crust
        [62, 24, 26],   // dark kiln brick
        [124, 38, 28],  // deep kiln glow
        [184, 68, 30],  // molten copper
        [226, 112, 42], // warm amber vein
        [245, 168, 72], // lip spark
        [255, 222, 148] // rare focal pinpoint
      ]
    },
    ember: {
      id: 'ember',
      name: 'Ember Rift',
      subtitle: 'Iron-Red Terraces & Fractured Basalt',
      backdropHex: '#0D131A',
      minimapBgHex: '#0B1017',
      keylineHex: '#120C18',
      highlightHex: '#6EE4D2',
      terrains: EMBER_TERRAINS,
      waterFoamRGB: [82, 108, 120],
      waterFoamBrightRGB: [122, 150, 162],
      waterBarRGB: [44, 64, 78],
      waterBarHiRGB: [76, 102, 116],
      seamHotRGB: [239, 100, 38],   // #EF6426
      seamGoldRGB: [255, 191, 85],  // #FFBF55
      magmaStops: [
        [24, 17, 29],   // #18111D soot collar
        [36, 27, 41],   // #241B29 fractured basalt tongue
        [98, 26, 26],   // quiet deep crimson interior
        [168, 48, 26],  // slow ember interior
        [239, 100, 38], // #EF6426 orange seam
        [255, 191, 85], // #FFBF55 molten lip ember
        [255, 232, 168] // rare pinpoint
      ]
    },
    star: {
      id: 'star',
      name: 'Star Salt',
      subtitle: 'Midnight Void & Silver-Lilac Plates',
      backdropHex: '#070812',
      minimapBgHex: '#060710',
      keylineHex: '#100B1B',
      highlightHex: '#6EE4D2',
      terrains: STAR_TERRAINS,
      wispDimRGB: [82, 76, 126],
      wispMidRGB: [137, 131, 172],  // #8983AC
      wispJadeRGB: [110, 228, 210], // #6EE4D2
      shelfLipRGB: [158, 152, 194],
      shelfUnderRGB: [48, 41, 85],  // #302955
      magmaStops: [
        [22, 15, 36],   // astral soot
        [52, 22, 46],   // dark rift crust
        [120, 34, 48],  // quiet plasma crimson
        [188, 66, 46],  // astral coral flow
        [235, 118, 56], // hot amber seam
        [252, 186, 92], // lip spark
        [110, 228, 210] // rare jade phase-interference node
      ]
    }
  };

  const REALM_META = {
    tide: {
      id: 'tide',
      name: REALM_CONFIG.tide.name,
      subtitle: REALM_CONFIG.tide.subtitle,
      backdropHex: REALM_CONFIG.tide.backdropHex,
      minimapBgHex: REALM_CONFIG.tide.minimapBgHex,
      keylineHex: REALM_CONFIG.tide.keylineHex,
      highlightHex: REALM_CONFIG.tide.highlightHex,
      swatches: ['#254846', '#50775D', '#96AE70', '#B0894A', '#0D222B', '#6EE4D2']
    },
    ember: {
      id: 'ember',
      name: REALM_CONFIG.ember.name,
      subtitle: REALM_CONFIG.ember.subtitle,
      backdropHex: REALM_CONFIG.ember.backdropHex,
      minimapBgHex: REALM_CONFIG.ember.minimapBgHex,
      keylineHex: REALM_CONFIG.ember.keylineHex,
      highlightHex: REALM_CONFIG.ember.highlightHex,
      swatches: ['#241B29', '#482431', '#88382B', '#EF6426', '#FFBF55', '#6EE4D2']
    },
    star: {
      id: 'star',
      name: REALM_CONFIG.star.name,
      subtitle: REALM_CONFIG.star.subtitle,
      backdropHex: REALM_CONFIG.star.backdropHex,
      minimapBgHex: REALM_CONFIG.star.minimapBgHex,
      keylineHex: REALM_CONFIG.star.keylineHex,
      highlightHex: REALM_CONFIG.star.highlightHex,
      swatches: ['#111427', '#302955', '#8983AC', '#6EE4D2', '#C44D36', '#100B1B']
    }
  };

  function resolveRealm(name) {
    if (!name || typeof name !== 'string') return 'tide';
    const s = name.toLowerCase().trim();
    if (s === 'ember' || s === 'ember_rift' || s === 'ember-rift' || s === 'kiln') return 'ember';
    if (s === 'star' || s === 'star_salt' || s === 'star-salt' || s === 'salt' || s === 'void') return 'star';
    if (s === 'tide' || s === 'tide_march' || s === 'tide-march') return 'tide';
    return 'tide';
  }

  function getRealmConfig(realm) {
    return REALM_CONFIG[resolveRealm(realm)];
  }

  function getBackdropColor(realm) {
    return getRealmConfig(realm).backdropHex;
  }

  function getTerrainPalette(realm, tid) {
    const cfg = getRealmConfig(realm);
    const t = cfg.terrains[tid | 0] || cfg.terrains[0];
    return {
      overviewRGB: t.overviewRGB.slice(),
      palHex: t.palHex.slice(),
      palRGB: t.palRGB.map(function (c) { return c.slice(); }),
      keylineRGB: KEYLINE_PLUM.slice(),
      accentRGB: t.accentRGB.slice()
    };
  }

  function resolveTerrainPal(cfg, tid, opts) {
    const base = cfg.terrains[tid | 0] || cfg.terrains[0];
    if (!opts || !opts.hasModOverrides || !opts.terrainPalettes) return base;
    if (opts.overriddenTids && !opts.overriddenTids[tid | 0]) return base;
    const ov = opts.terrainPalettes[tid | 0];
    if (!ov || !Array.isArray(ov.palRGB) || ov.palRGB.length === 0) return base;
    const p = ov.palRGB;
    const palRGB = [
      p[0],
      p[Math.min(1, p.length - 1)],
      p[Math.min(2, p.length - 1)],
      p[Math.min(3, p.length - 1)]
    ];
    return {
      overviewRGB: ov.overviewRGB || palRGB[1],
      palHex: ov.palHex || base.palHex,
      palRGB: palRGB,
      accentRGB: base.accentRGB
    };
  }

  function resolveMagmaStops(cfg, opts) {
    if (opts && Array.isArray(opts.magmaStops) && opts.magmaStops.length >= 7) {
      if (opts.hasModOverrides !== false) return opts.magmaStops;
    }
    return cfg.magmaStops;
  }

  function sampleStop(stops, h) {
    if (h < 0.14) return stops[0];
    if (h < 0.28) return stops[1];
    if (h < 0.48) return stops[2];
    if (h < 0.68) return stops[3];
    if (h < 0.84) return stops[4];
    if (h < 0.95) return stops[5];
    return stops[6];
  }

  // ---------------------------------------------------------------------------
  // 1. Macro Overview Pixel Hook (1024x512 — 1 px/cell)
  // ---------------------------------------------------------------------------
  // Broad QUIET terraced fields, chunky contour shapes for mountains/forests,
  // glow hugged by dark soot, clear water/land/hazard legibility at map scale.

  function computeOverviewPixel(world, x, y, realm, opts) {
    const cfg = getRealmConfig(realm);
    const rid = cfg.id;
    const W = world.w, H = world.h;
    const idx = y * W + x;
    const tid = world.terrain[idx];
    const el = world.elevation ? world.elevation[idx] : 96;
    const pal = resolveTerrainPal(cfg, tid, opts);
    const stops = resolveMagmaStops(cfg, opts);
    const seed = (world.seed || 20261201) + (rid === 'tide' ? 11 : rid === 'ember' ? 23 : 37);

    const xm = x > 0 ? x - 1 : 0;
    const xp = x < W - 1 ? x + 1 : W - 1;
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < H - 1 ? y + 1 : H - 1;

    const tL = world.terrain[y * W + xm];
    const tR = world.terrain[y * W + xp];
    const tU = world.terrain[ym * W + x];
    const tD = world.terrain[yp * W + x];
    const eL = world.elevation ? world.elevation[y * W + xm] : el;
    const eR = world.elevation ? world.elevation[y * W + xp] : el;
    const eU = world.elevation ? world.elevation[ym * W + x] : el;
    const eD = world.elevation ? world.elevation[yp * W + x] : el;

    // --- WATER / VOID (tid 0, 1) ---
    if (tid === 0 || tid === 1) {
      const edgeDist = Math.min(x, y, W - 1 - x, H - 1 - y);
      const bgRGB = hexToRGB(cfg.backdropHex);
      let rgb = pal.overviewRGB.slice();

      if (tid === 0) {
        // Quiet bathymetric bands (no noisy pixel static)
        const band = Math.floor(el / 16);
        const f = 0.84 + clamp(band * 0.08, 0, 0.24);
        rgb = shadeRGB(rgb, f);
        // Subtle realm-specific macro water texture
        if (rid === 'tide' && ((y & 7) === 0) && ((hashInt(x >> 3, y >> 3, seed) & 7) === 0)) {
          rgb = lerpRGB(rgb, cfg.waterBarRGB, 0.35);
        } else if (rid === 'star') {
          const wisp = valueNoise2(x, y, 22, seed + 501);
          if (wisp > 0.78 && ((x + y * 2) & 7) === 0) {
            rgb = lerpRGB(rgb, cfg.wispDimRGB, 0.42);
          }
        }
        if (edgeDist < 18) {
          rgb = lerpRGB(bgRGB, rgb, edgeDist / 18);
        }
      } else {
        // Shallow shelf: distinct shoreline accent without neon wash
        const touchesLand = (tL > 1 || tR > 1 || tU > 1 || tD > 1);
        if (touchesLand) {
          if (rid === 'tide') {
            rgb = lerpRGB(rgb, cfg.waterFoamRGB, ((x + y) & 1) ? 0.32 : 0.14);
          } else if (rid === 'star') {
            // Undercut dark void gap immediately beside floating shelf
            rgb = lerpRGB(rgb, KEYLINE_PLUM, 0.58);
          } else {
            rgb = lerpRGB(rgb, cfg.waterFoamRGB, 0.20);
          }
        }
      }
      return rgb;
    }

    // --- LAVA / HAZARD RIFT (tid 14): Glow tightly hugged by soot! ---
    if (tid === 14) {
      const flow = world.lavaFlow ? world.lavaFlow[idx] / 255 : 0.5;
      const touchesBank = (tL !== 14 || tR !== 14 || tU !== 14 || tD !== 14);
      if (touchesBank) {
        // Crisp dark soot lip + sparse orange lip spark
        const lipH = hashInt(x, y, seed + 911) & 15;
        if (lipH === 0) return stops[5].slice();
        return stops[0].slice();
      }
      const vein = valueNoise2(x, y, 6.5, seed + 313);
      // Quiet hot interior: mainly deep crimson/burnt orange, restrained bright core
      const heat = clamp(0.28 + flow * 0.46 + (vein - 0.5) * 0.22, 0.18, 0.88);
      return sampleStop(stops, heat).slice();
    }

    // --- LAND: Broad Quiet Terraced Fields & Chunky Contour Shapes ---
    // Quantize elevation into clean terrace steps so distant view reads like carved print contours
    const stepSize = rid === 'star' ? 24 : rid === 'ember' ? 22 : 20;
    const tier = Math.floor(el / stepSize);
    const tierL = Math.floor(eL / stepSize);
    const tierU = Math.floor(eU / stepSize);
    const tierR = Math.floor(eR / stepSize);
    const tierD = Math.floor(eD / stepSize);

    // Broad quiet domain tint (smooth low-frequency blend, zero boxy step jumps or speckle!)
    const macroN = valueNoise2(x, y, 22, seed + 71);
    const lowCol = lerpRGB(pal.palRGB[1], pal.palRGB[0], 0.36);
    const hiCol = lerpRGB(pal.palRGB[1], pal.palRGB[2], 0.44);
    let baseRGB = lerpRGB(lowCol, hiCol, smoothstep(clamp((macroN - 0.18) / 0.64, 0, 1)));

    // NW directional slope + chunky contour rim lighting
    const slope = ((eL - eR) + (eU - eD)) * 0.0085;
    let shade = clamp(0.98 + slope, 0.72, 1.22);

    // Mountain / woodland chunky silhouettes
    if (tid === 12) {
      shade = clamp(0.96 + slope * 1.65, 0.54, 1.32);
    }

    let rgb = shadeRGB(baseRGB, shade);

    // Terrace contour step lines: lit NW lip, shaded SE step
    const dropSE = (tier > tierD) || (tier > tierR);
    const riseNW = (tier > tierU) || (tier > tierL);
    if (dropSE) {
      rgb = lerpRGB(rgb, KEYLINE_PLUM, 0.52);
    } else if (riseNW && tid !== 4) {
      rgb = lerpRGB(rgb, pal.palRGB[3], rid === 'star' ? 0.46 : 0.34);
    }

    // Coastline keyline (1px black-plum contour)
    const touchesWater = (tL <= 1 || tR <= 1 || tU <= 1 || tD <= 1);
    const touchesLava = (tL === 14 || tR === 14 || tU === 14 || tD === 14);
    if (touchesWater) {
      if (rid === 'star' && (tU <= 1 || tL <= 1)) {
        // Star Salt sunlit floating mineral lip on NW facing void
        rgb = lerpRGB(rgb, cfg.shelfLipRGB, 0.55);
      } else {
        rgb = lerpRGB(rgb, KEYLINE_PLUM, 0.72);
      }
    } else if (touchesLava) {
      // Soot-hugged basalt collar with restrained ember rim
      rgb = lerpRGB(KEYLINE_PLUM, stops[4], rid === 'ember' ? 0.34 : 0.24);
    } else if (el - eD >= 18 || el - eR >= 20) {
      rgb = lerpRGB(rgb, KEYLINE_PLUM, 0.62);
    }

    // Subtle resource / jade landmark glint at map scale (realm-cohesive, very sparse)
    if (world.resource) {
      const res = world.resource[idx];
      if (res === 5) rgb = lerpRGB(rgb, JADE_HI, 0.76);
      else if (res === 7) rgb = lerpRGB(rgb, rid === 'star' ? [182, 176, 224] : [214, 176, 86], 0.58);
    }

    return rgb;
  }

  // ---------------------------------------------------------------------------
  // 2. Shared Architectural / Geological Motifs (Split Lozenge & Paired Notches)
  // ---------------------------------------------------------------------------

  function writePx1(data, w, h, px, py, rgb) {
    if (px < 0 || py < 0 || px >= w || py >= h) return;
    const p = (py * w + px) * 4;
    data[p] = rgb[0];
    data[p + 1] = rgb[1];
    data[p + 2] = rgb[2];
    data[p + 3] = 255;
  }

  function blendPx1(data, w, h, px, py, rgb, alpha) {
    if (px < 0 || py < 0 || px >= w || py >= h) return;
    const p = (py * w + px) * 4;
    const ia = 1 - alpha;
    data[p] = (data[p] * ia + rgb[0] * alpha) | 0;
    data[p + 1] = (data[p + 1] * ia + rgb[1] * alpha) | 0;
    data[p + 2] = (data[p + 2] * ia + rgb[2] * alpha) | 0;
    data[p + 3] = 255;
  }

  function fillRectData(data, w, h, x, y, rw, rh, rgb) {
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(w, (x + rw) | 0);
    const y1 = Math.min(h, (y + rh) | 0);
    for (let py = y0; py < y1; py++) {
      let p = (py * w + x0) * 4;
      for (let px = x0; px < x1; px++) {
        data[p] = rgb[0];
        data[p + 1] = rgb[1];
        data[p + 2] = rgb[2];
        data[p + 3] = 255;
        p += 4;
      }
    }
  }

  // Recurring signature motif: Split Lozenge Inlay (5x5 or 7x7 diamond split by a 1px black-plum axis)
  function stampSplitLozengeData(data, w, h, cx, cy, hiRGB, midRGB, verticalSplit) {
    // Outer black-plum keyline frame
    const ptsKey = [
      [0, -3], [-1, -2], [1, -2], [-2, -1], [2, -1],
      [-3, 0], [3, 0], [-2, 1], [2, 1], [-1, 2], [1, 2], [0, 3]
    ];
    for (let i = 0; i < ptsKey.length; i++) {
      writePx1(data, w, h, cx + ptsKey[i][0], cy + ptsKey[i][1], KEYLINE_PLUM);
    }
    // Interior facets split cleanly by 1px keyline
    for (let dy = -2; dy <= 2; dy++) {
      const span = 2 - Math.abs(dy);
      for (let dx = -span; dx <= span; dx++) {
        if (verticalSplit ? dx === 0 : dy === 0) {
          writePx1(data, w, h, cx + dx, cy + dy, KEYLINE_PLUM);
        } else {
          const isLit = verticalSplit ? (dx < 0) : (dy < 0);
          writePx1(data, w, h, cx + dx, cy + dy, isLit ? hiRGB : midRGB);
        }
      }
    }
  }

  // Recurring signature motif: Paired Offset Notches along a horizontal or vertical terrace/slab rim
  function stampPairedNotchesData(data, w, h, x, y, horizontal, darkRGB, rimRGB) {
    if (horizontal) {
      writePx1(data, w, h, x, y, darkRGB);
      writePx1(data, w, h, x + 1, y, darkRGB);
      writePx1(data, w, h, x, y - 1, rimRGB);
      // Paired offset notch shifted +3x, +1y
      writePx1(data, w, h, x + 3, y + 1, darkRGB);
      writePx1(data, w, h, x + 4, y + 1, darkRGB);
      writePx1(data, w, h, x + 4, y, rimRGB);
    } else {
      writePx1(data, w, h, x, y, darkRGB);
      writePx1(data, w, h, x, y + 1, darkRGB);
      writePx1(data, w, h, x - 1, y, rimRGB);
      writePx1(data, w, h, x + 1, y + 3, darkRGB);
      writePx1(data, w, h, x + 1, y + 4, darkRGB);
      writePx1(data, w, h, x, y + 4, rimRGB);
    }
  }

  // Canvas2D helper for split lozenge (used on landmarks, shrines, obelisks)
  function drawSplitLozengeCtx(ctx, cx, cy, hiHex, midHex, verticalSplit) {
    ctx.fillStyle = '#120C18';
    ctx.fillRect(cx - 2, cy - 3, 5, 7);
    ctx.fillRect(cx - 3, cy - 2, 7, 5);
    if (verticalSplit) {
      ctx.fillStyle = hiHex;
      ctx.fillRect(cx - 2, cy - 1, 2, 3);
      ctx.fillRect(cx - 1, cy - 2, 1, 5);
      ctx.fillStyle = midHex;
      ctx.fillRect(cx + 1, cy - 1, 2, 3);
      ctx.fillRect(cx + 1, cy - 2, 1, 5);
      ctx.fillStyle = '#120C18';
      ctx.fillRect(cx, cy - 2, 1, 5);
    } else {
      ctx.fillStyle = hiHex;
      ctx.fillRect(cx - 1, cy - 2, 3, 2);
      ctx.fillRect(cx - 2, cy - 1, 5, 1);
      ctx.fillStyle = midHex;
      ctx.fillRect(cx - 1, cy + 1, 3, 2);
      ctx.fillRect(cx - 2, cy + 1, 5, 1);
      ctx.fillStyle = '#120C18';
      ctx.fillRect(cx - 2, cy, 5, 1);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Natural Landmarks & Trees (Distinct Silhouettes Per Realm + 2px Shadows)
  // ---------------------------------------------------------------------------

  function drawTree(ctx, xPx, yPx, realm, variant, scale, zoom) {
    const rid = resolveRealm(realm);
    const v = (variant | 0) & 3;
    const big = scale > 1.05;
    const tx = Math.round(xPx);
    const ty = Math.round(yPx);
    const near = zoom === undefined || zoom >= 0.72;

    if (rid === 'tide') {
      // TIDE MARCH: Layered wind-bent celadon cypress & coastal pine canopies
      // 2-pixel stepped offset cast shadow (+2, +2)
      ctx.fillStyle = 'rgba(14, 10, 20, 0.52)';
      ctx.fillRect(tx - (big ? 2 : 1) + 2, ty + 2, big ? 8 : 6, 3);
      ctx.fillRect(tx - (big ? 1 : 0) + 2, ty + 4, big ? 5 : 4, 1);

      // Black-plum silhouette keyline
      ctx.fillStyle = '#120C18';
      if (v === 0 || v === 2) {
        // Tiered coastal pine
        if (big) {
          ctx.fillRect(tx - 4, ty - 1, 9, 5);
          ctx.fillRect(tx - 3, ty - 4, 7, 3);
          ctx.fillRect(tx - 2, ty - 6, 5, 2);
          ctx.fillRect(tx - 1, ty - 7, 3, 1);
        } else {
          ctx.fillRect(tx - 3, ty - 1, 7, 4);
          ctx.fillRect(tx - 2, ty - 4, 5, 3);
          ctx.fillRect(tx - 1, ty - 5, 3, 1);
        }
      } else {
        // Wind-sheared broad celadon cypress (asymmetric lean east)
        ctx.fillRect(tx - 4, ty - 2, 9, 4);
        ctx.fillRect(tx - 3, ty - 5, 8, 3);
        ctx.fillRect(tx - 1, ty - 6, 5, 1);
      }

      // Trunk notch
      ctx.fillStyle = '#4A3625';
      ctx.fillRect(tx, ty + 2, 1, 2);

      // Tier 1 deep celadon shadow (#254846)
      ctx.fillStyle = '#254846';
      ctx.fillRect(tx - (big ? 3 : 2), ty - 1, big ? 7 : 5, 3);
      // Tier 2 mid celadon (#50775D)
      ctx.fillStyle = '#50775D';
      ctx.fillRect(tx - (big ? 3 : 2), ty - (big ? 3 : 3), big ? 6 : 4, big ? 3 : 2);
      ctx.fillRect(tx - 1, ty - (big ? 5 : 4), big ? 4 : 3, 2);
      // Tier 3 sunlit NW crown (#96AE70)
      ctx.fillStyle = '#96AE70';
      ctx.fillRect(tx - (big ? 2 : 2), ty - (big ? 5 : 4), big ? 3 : 2, 2);
      if (near && big) {
        // Paired offset shadow notch inside canopy for sculpted print feel
        ctx.fillStyle = '#193233';
        ctx.fillRect(tx + 1, ty - 2, 2, 1);
        ctx.fillRect(tx - 1, ty, 2, 1);
      }
      return;
    }

    if (rid === 'ember') {
      // EMBER RIFT: Gnarled charred ironbark snags & tiered volcanic thorn-crowns
      // 2-pixel stepped cast shadow (+2, +2)
      ctx.fillStyle = 'rgba(14, 9, 18, 0.58)';
      ctx.fillRect(tx - 2 + 2, ty + 2, big ? 8 : 6, 3);
      ctx.fillRect(tx - 1 + 2, ty + 4, big ? 5 : 4, 1);

      // Crisp black-plum silhouette keyline (taller gnarled forked branches!)
      ctx.fillStyle = '#120C18';
      if (v === 0 || v === 3) {
        // Tall forked ironbark snag with twin angular bough plates
        ctx.fillRect(tx - 1, ty - 2, 3, 6);
        ctx.fillRect(tx - 4, ty - 5, 5, 4);
        ctx.fillRect(tx, ty - 7, 5, 4);
        ctx.fillRect(tx - 3, ty - 6, 3, 2);
      } else {
        // Swept angular ember-cedar plateau crown
        ctx.fillRect(tx - 1, ty, 3, 4);
        ctx.fillRect(tx - 4, ty - 3, 9, 4);
        ctx.fillRect(tx - 3, ty - 6, 7, 3);
        ctx.fillRect(tx - 1, ty - 7, 4, 1);
      }

      // Dark basalt trunk
      ctx.fillStyle = '#241B29';
      ctx.fillRect(tx, ty - 1, 1, 4);

      // Deep plum-iron shade (#482431)
      ctx.fillStyle = '#482431';
      if (v === 0 || v === 3) {
        ctx.fillRect(tx - 3, ty - 4, 4, 2);
        ctx.fillRect(tx + 1, ty - 6, 3, 3);
      } else {
        ctx.fillRect(tx - 3, ty - 2, 7, 2);
        ctx.fillRect(tx - 2, ty - 5, 5, 3);
      }
      // Iron-red mid facet (#88382B)
      ctx.fillStyle = '#88382B';
      if (v === 0 || v === 3) {
        ctx.fillRect(tx - 3, ty - 5, 3, 2);
        ctx.fillRect(tx + 1, ty - 6, 2, 2);
      } else {
        ctx.fillRect(tx - 3, ty - 4, 4, 2);
        ctx.fillRect(tx - 2, ty - 5, 3, 2);
      }
      // NW sunlit rust-ochre rim
      ctx.fillStyle = '#B85D3E';
      ctx.fillRect(tx - 3, ty - 5, 2, 1);
      if (v === 0 || v === 3) ctx.fillRect(tx + 1, ty - 6, 2, 1);
      // Rare smoldering ember knot hugged by soot
      if (near && v === 2) {
        ctx.fillStyle = '#140C16';
        ctx.fillRect(tx, ty - 2, 2, 2);
        ctx.fillStyle = '#EF6426';
        ctx.fillRect(tx, ty - 2, 1, 1);
      }
      return;
    }

    // STAR SALT: Split elongated crystalline salt-frond spires (completely distinct silhouette!)
    // 2px stepped void shadow
    ctx.fillStyle = 'rgba(7, 8, 18, 0.62)';
    ctx.fillRect(tx - 1 + 2, ty + 2, big ? 7 : 5, 2);
    ctx.fillRect(tx + 1 + 2, ty + 3, big ? 4 : 3, 1);

    // Black-plum keyline for twin asymmetric elongated shards
    ctx.fillStyle = '#100B1B';
    if (v === 0 || v === 2) {
      // Tall primary needle + offset secondary spire
      ctx.fillRect(tx - 2, ty - (big ? 7 : 6), 4, big ? 10 : 9);
      ctx.fillRect(tx - 1, ty - (big ? 9 : 7), 2, 2);
      ctx.fillRect(tx + 2, ty - 4, 3, 7);
      ctx.fillRect(tx - 4, ty - 3, 3, 5);
    } else {
      // Diagonal splayed crystal fan
      ctx.fillRect(tx - 3, ty - 6, 4, 8);
      ctx.fillRect(tx + 1, ty - 5, 4, 7);
      ctx.fillRect(tx - 1, ty - 7, 3, 3);
    }

    // Shaded SE violet facet (#302955)
    ctx.fillStyle = '#302955';
    ctx.fillRect(tx, ty - (big ? 6 : 5), 2, big ? 8 : 7);
    ctx.fillRect(tx + 2, ty - 3, 2, 5);

    // Lit NW silver-lilac facet (#8983AC)
    ctx.fillStyle = '#8983AC';
    ctx.fillRect(tx - 1, ty - (big ? 6 : 5), 1, big ? 7 : 6);
    ctx.fillRect(tx - 3, ty - 2, 1, 3);

    // 1px dark split down spine (split-crystal signature)
    ctx.fillStyle = '#100B1B';
    ctx.fillRect(tx, ty - (big ? 5 : 4), 1, big ? 5 : 4);

    // Crisp jade tip / inlay (#6EE4D2)
    ctx.fillStyle = '#6EE4D2';
    ctx.fillRect(tx - 1, ty - (big ? 7 : 6), 1, 2);
    if (near && (v & 1) === 1) {
      ctx.fillStyle = '#C7C3E0';
      ctx.fillRect(tx + 2, ty - 4, 1, 1);
    }
  }

  // Ochre reed fan motif for Tide March shorelines & marsh clusters
  function drawReedFan(ctx, xPx, yPx, variant, swayDx) {
    const tx = Math.round(xPx);
    const ty = Math.round(yPx);
    const sx = swayDx | 0;
    // Grounded 2px offset shadow
    ctx.fillStyle = 'rgba(14, 10, 20, 0.44)';
    ctx.fillRect(tx - 1 + 2, ty + 2, 5, 1);
    // Dark base root tuft
    ctx.fillStyle = '#18141E';
    ctx.fillRect(tx - 1, ty + 1, 4, 2);
    // Three radiating ochre blades
    ctx.fillStyle = '#7D5C2E';
    ctx.fillRect(tx - 2, ty - 1, 1, 2);
    ctx.fillRect(tx, ty - 2, 1, 3);
    ctx.fillRect(tx + 2, ty - 1, 1, 2);
    // Lit sunlit ochre tips (sway subtly in live pass)
    ctx.fillStyle = (variant & 1) ? '#C49D58' : '#A88242';
    ctx.fillRect(tx - 3 + sx, ty - 3, 1, 2);
    ctx.fillRect(tx + sx, ty - 4, 1, 2);
    ctx.fillRect(tx + 3 + sx, ty - 3, 1, 2);
    if ((variant & 3) === 0) {
      ctx.fillStyle = '#D9BC7E';
      ctx.fillRect(tx + sx, ty - 4, 1, 1);
    }
  }

  // Split elongated crystal shard cluster (Star Salt & crystal landmarks)
  function drawCrystalShard(ctx, xPx, yPx, realm, variant, pulse) {
    const tx = Math.round(xPx);
    const ty = Math.round(yPx);
    const rid = resolveRealm(realm);
    const bright = pulse !== undefined ? pulse > 0.55 : ((variant & 1) === 0);

    // 2px stepped shadow
    ctx.fillStyle = 'rgba(10, 8, 18, 0.56)';
    ctx.fillRect(tx - 2 + 2, ty + 2, 7, 2);

    // Asymmetric split needle silhouette
    ctx.fillStyle = '#100B1B';
    ctx.fillRect(tx - 2, ty - 6, 5, 9);
    ctx.fillRect(tx - 1, ty - 8, 3, 2);
    ctx.fillRect(tx + 2, ty - 3, 3, 5);
    ctx.fillRect(tx - 4, ty - 2, 2, 4);

    // Left (NW) lit face
    ctx.fillStyle = rid === 'star' ? (bright ? '#6EE4D2' : '#9E99C2') : '#6EE4D2';
    ctx.fillRect(tx - 1, ty - 6, 1, 7);
    ctx.fillRect(tx - 3, ty - 1, 1, 2);
    // Center 1px split seam
    ctx.fillStyle = '#100B1B';
    ctx.fillRect(tx, ty - 6, 1, 7);
    // Right (SE) shaded face
    ctx.fillStyle = rid === 'star' ? '#463F73' : '#2C8280';
    ctx.fillRect(tx + 1, ty - 5, 1, 6);
    ctx.fillRect(tx + 3, ty - 2, 1, 3);
    // Specular tip
    ctx.fillStyle = bright ? '#CFFAF3' : '#8983AC';
    ctx.fillRect(tx - 1, ty - 7, 1, 1);
  }

  // Natural landmarks: mountain contours, terraced monoliths, basalt obelisks, floating salt arches
  function drawLandmark(ctx, xPx, yPx, kind, realm, seed, zoom) {
    const rid = resolveRealm(realm);
    const tx = Math.round(xPx);
    const ty = Math.round(yPx);
    const h = hashInt(tx, ty, seed || 1337);
    const v = h & 3;

    if (kind === 'mountain') {
      // Sculpted chunky contour mountain peak (distinct per realm, zero flat cones)
      ctx.fillStyle = 'rgba(14, 10, 20, 0.48)';
      ctx.fillRect(tx - 3 + 2, ty + 3, 10, 2);

      ctx.fillStyle = '#120C18';
      ctx.fillRect(tx - 5, ty - 1, 11, 5);
      ctx.fillRect(tx - 4, ty - 4, 9, 3);
      ctx.fillRect(tx - 2, ty - 6, 5, 2);
      ctx.fillRect(tx - 1, ty - 7, 3, 1);

      if (rid === 'tide') {
        // Stepped coastal limestone-slate terraces
        ctx.fillStyle = '#5F7372'; // NW lit slope
        ctx.fillRect(tx - 4, ty - 1, 4, 4);
        ctx.fillRect(tx - 3, ty - 4, 3, 3);
        ctx.fillRect(tx - 1, ty - 6, 2, 2);
        ctx.fillStyle = '#8AA096'; // NW crisp ridge rim
        ctx.fillRect(tx - 3, ty - 4, 2, 1);
        ctx.fillRect(tx - 1, ty - 6, 1, 2);
        ctx.fillStyle = '#2B383F'; // SE deep contour shadow
        ctx.fillRect(tx, ty - 1, 5, 4);
        ctx.fillRect(tx, ty - 4, 4, 3);
        // Paired offset notches along terrace ledge
        ctx.fillStyle = '#120C18';
        ctx.fillRect(tx - 2, ty, 2, 1);
        ctx.fillRect(tx + 1, ty + 1, 2, 1);
      } else if (rid === 'ember') {
        // Jagged fractured volcanic basalt fang with iron-red terrace flank
        ctx.fillStyle = '#783632'; // NW iron-red lit cliff
        ctx.fillRect(tx - 4, ty - 1, 4, 4);
        ctx.fillRect(tx - 3, ty - 4, 3, 3);
        ctx.fillStyle = '#A34F3A'; // NW edge highlight
        ctx.fillRect(tx - 2, ty - 5, 2, 2);
        ctx.fillStyle = '#241B29'; // SE fractured near-black basalt
        ctx.fillRect(tx, ty - 1, 5, 4);
        ctx.fillRect(tx, ty - 4, 4, 3);
        // Glowing seam notch hugged by soot on select caldera peaks
        if (v === 0) {
          ctx.fillStyle = '#120C18';
          ctx.fillRect(tx - 1, ty + 1, 3, 2);
          ctx.fillStyle = '#EF6426';
          ctx.fillRect(tx, ty + 1, 1, 1);
        }
      } else {
        // Star Salt: terraced silver-lilac mineral spire with floating shoulder shard
        ctx.fillStyle = '#7D77A3';
        ctx.fillRect(tx - 4, ty - 1, 4, 4);
        ctx.fillRect(tx - 3, ty - 4, 3, 3);
        ctx.fillStyle = '#B2ACD1';
        ctx.fillRect(tx - 2, ty - 6, 2, 2);
        ctx.fillStyle = '#2D2752';
        ctx.fillRect(tx, ty - 1, 5, 4);
        ctx.fillRect(tx, ty - 4, 4, 3);
        // Jade split seam near summit
        ctx.fillStyle = '#6EE4D2';
        ctx.fillRect(tx - 1, ty - 4, 1, 2);
      }
      return;
    }

    if (kind === 'monolith' || kind === 'cairn') {
      // Crafted realm-specific landmark plinth carrying the shared split-lozenge & paired-notch grammar
      // 2px stepped cast shadow
      ctx.fillStyle = 'rgba(12, 8, 20, 0.58)';
      ctx.fillRect(tx - 4 + 2, ty + 2, 10, 4);

      // Stepped plinth base
      ctx.fillStyle = '#120C18';
      ctx.fillRect(tx - 5, ty - 1, 11, 6);
      ctx.fillRect(tx - 4, ty - 7, 9, 7);
      ctx.fillRect(tx - 3, ty - 9, 7, 2);

      if (rid === 'tide') {
        ctx.fillStyle = '#4B5E5E';
        ctx.fillRect(tx - 4, ty, 9, 4);
        ctx.fillStyle = '#6B827B';
        ctx.fillRect(tx - 3, ty - 6, 7, 6);
        ctx.fillStyle = '#96AE70';
        ctx.fillRect(tx - 3, ty - 8, 4, 2);
        // Paired offset notches on flank
        ctx.fillStyle = '#120C18';
        ctx.fillRect(tx - 3, ty - 2, 2, 1);
        ctx.fillRect(tx + 1, ty - 1, 2, 1);
        drawSplitLozengeCtx(ctx, tx, ty - 4, '#6EE4D2', '#357D78', true);
      } else if (rid === 'ember') {
        ctx.fillStyle = '#241B29';
        ctx.fillRect(tx - 4, ty, 9, 4);
        ctx.fillStyle = '#482431';
        ctx.fillRect(tx - 3, ty - 6, 7, 6);
        ctx.fillStyle = '#88382B';
        ctx.fillRect(tx - 3, ty - 8, 3, 5);
        // Paired notches
        ctx.fillStyle = '#120C18';
        ctx.fillRect(tx - 3, ty + 1, 2, 1);
        ctx.fillRect(tx + 1, ty + 2, 2, 1);
        drawSplitLozengeCtx(ctx, tx, ty - 4, '#FFBF55', '#EF6426', true);
        // Jade survey pin at crown
        ctx.fillStyle = '#6EE4D2';
        ctx.fillRect(tx - 2, ty - 8, 1, 1);
      } else {
        // Star Salt floating split monolith with void gap above plinth
        ctx.fillStyle = '#302955';
        ctx.fillRect(tx - 4, ty + 1, 9, 3);
        ctx.fillStyle = '#100B1B';
        ctx.fillRect(tx - 4, ty - 1, 9, 2); // void gap
        ctx.fillStyle = '#564F7D';
        ctx.fillRect(tx - 3, ty - 7, 7, 6);
        ctx.fillStyle = '#8983AC';
        ctx.fillRect(tx - 3, ty - 8, 3, 6);
        drawSplitLozengeCtx(ctx, tx, ty - 4, '#6EE4D2', '#494270', true);
      }
      return;
    }

    if (kind === 'reed_cluster') {
      drawReedFan(ctx, tx - 2, ty + 1, v, 0);
      drawReedFan(ctx, tx + 3, ty, v + 1, 0);
      return;
    }

    if (kind === 'crystal_cluster') {
      drawCrystalShard(ctx, tx, ty, rid, v, 0.7);
      return;
    }

    // Resource deposit marker (wood=1, stone=2, earth=3, ore=4, coal=6, gold=7)
    drawResourceDeposit(ctx, tx, ty, kind, rid);
  }

  function drawResourceDeposit(ctx, cx, cy, ridNum, realm) {
    // Grounded 2px stepped offset shadow (subtle so broad fields stay quiet & print-like)
    ctx.fillStyle = 'rgba(12, 8, 20, 0.40)';
    ctx.fillRect(cx - 2 + 2, cy + 2, 5, 2);

    switch (ridNum) {
      case 1: // wood: subtle tapered timber stack (less boxy on green celadon fields)
        ctx.fillStyle = '#120C18';
        ctx.fillRect(cx - 3, cy - 1, 6, 4);
        ctx.fillStyle = realm === 'ember' ? '#4F2826' : realm === 'star' ? '#46416B' : '#4E4432';
        ctx.fillRect(cx - 2, cy, 4, 2);
        ctx.fillStyle = realm === 'ember' ? '#824334' : realm === 'star' ? '#8983AC' : '#7D6A47';
        ctx.fillRect(cx - 2, cy, 3, 1);
        break;
      case 2: // stone: stepped ashlar outcrop
        ctx.fillStyle = '#120C18';
        ctx.fillRect(cx - 3, cy - 1, 6, 4);
        ctx.fillRect(cx - 2, cy - 2, 4, 1);
        ctx.fillStyle = realm === 'star' ? '#524C7A' : realm === 'ember' ? '#3B2C3B' : '#4B5E60';
        ctx.fillRect(cx - 2, cy, 4, 2);
        ctx.fillStyle = realm === 'star' ? '#8983AC' : realm === 'ember' ? '#6B4F5B' : '#7C8E88';
        ctx.fillRect(cx - 2, cy - 1, 3, 1);
        break;
      case 3: // earth / clay terrace bank
        ctx.fillStyle = '#120C18';
        ctx.fillRect(cx - 3, cy, 6, 3);
        ctx.fillStyle = realm === 'star' ? '#403B66' : realm === 'ember' ? '#5A322C' : '#5E533B';
        ctx.fillRect(cx - 2, cy + 1, 4, 1);
        ctx.fillStyle = realm === 'star' ? '#7B75A1' : realm === 'ember' ? '#82493A' : '#857452';
        ctx.fillRect(cx - 1, cy, 3, 1);
        break;
      case 4: // ore: fractured mineral vein (cool silver-jade in Star Salt, warm iron in Tide/Ember)
        ctx.fillStyle = '#120C18';
        ctx.fillRect(cx - 3, cy - 2, 6, 5);
        ctx.fillStyle = realm === 'star' ? '#2A2547' : '#362D3B';
        ctx.fillRect(cx - 2, cy - 1, 4, 3);
        ctx.fillStyle = realm === 'star' ? '#8983AC' : '#B86A3E';
        ctx.fillRect(cx - 2, cy - 1, 2, 2);
        ctx.fillRect(cx + 1, cy, 1, 1);
        ctx.fillStyle = realm === 'star' ? '#6EE4D2' : '#E3A96B';
        ctx.fillRect(cx - 2, cy - 1, 1, 1);
        break;
      case 6: // coal: faceted dark anthracite
        ctx.fillStyle = '#120C18';
        ctx.fillRect(cx - 3, cy - 1, 6, 4);
        ctx.fillStyle = '#242230';
        ctx.fillRect(cx - 2, cy, 4, 2);
        ctx.fillStyle = '#535169';
        ctx.fillRect(cx - 2, cy, 2, 1);
        break;
      case 7: // gold / astral relic cache: split-lozenge glint
        ctx.fillStyle = '#120C18';
        ctx.fillRect(cx - 3, cy - 2, 7, 5);
        ctx.fillStyle = realm === 'star' ? '#6B6596' : '#AD7B24';
        ctx.fillRect(cx - 2, cy - 1, 5, 3);
        ctx.fillStyle = realm === 'star' ? '#6EE4D2' : '#E0B54E';
        ctx.fillRect(cx - 2, cy - 1, 2, 2);
        ctx.fillStyle = '#120C18';
        ctx.fillRect(cx, cy - 1, 1, 3);
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Chunked Terrain Baking Hook (64x64 cells = 512x512 world px)
  // ---------------------------------------------------------------------------
  // Pass 1 writes crisp, non-noisy sculpted pixels directly into imgData.data:
  //   - >= 4 deterministic world-coord cluster variations per major terrain
  //   - >= 3 value tiers with shared NW light & 2px stepped offset cast shadows
  //   - Neighbor-aware transitions, broken rims, terrace steps, angular crust
  //     tongues (Ember), floating broken shelves (Star), scalloped banks (Tide),
  //     staggered pavers, split-lozenge inlays, and paired offset notches.
  // Pass 2 draws grounded trees, ochre reed fans, crystal shards, mountain peaks,
  //   monoliths, and resource deposits onto ctx.

  function bakeTerrainChunk(ctx, imgData, world, cx, cy, chunkCells, realm, opts) {
    if (!ctx || !imgData || !world) return false;
    const cfg = getRealmConfig(realm);
    const rid = cfg.id;
    const cCells = chunkCells || 64;
    const chunkPx = cCells * CELL_PX;
    const data = imgData.data;

    const W = world.w, H = world.h;
    const ter = world.terrain;
    const elv = world.elevation;
    const res = world.resource;
    const xStart = cx * cCells;
    const yStart = cy * cCells;
    const seed = (world.seed || 20261201) + (rid === 'tide' ? 101 : rid === 'ember' ? 211 : 307);

    // Terrace contour step size per realm
    const terraceStep = rid === 'star' ? 24 : rid === 'ember' ? 22 : 20;
    const stops = resolveMagmaStops(cfg, opts);

    // ---- PASS 1: Sculpted Pixel Surfaces, Transitions, Rims & Cast Shadows ----
    for (let ly = 0; ly < cCells; ly++) {
      const wy = yStart + ly;
      if (wy >= H) break;
      const rowOff = wy * W;
      const py0 = ly * CELL_PX;

      for (let lx = 0; lx < cCells; lx++) {
        const wx = xStart + lx;
        if (wx >= W) break;
        const idx = rowOff + wx;
        const tid = ter[idx];
        const el = elv ? elv[idx] : 96;
        const pal = resolveTerrainPal(cfg, tid, opts);
        const pRGB = pal.palRGB;
        const px0 = lx * CELL_PX;

        // 4-neighbor lookups
        const tL = wx > 0 ? ter[idx - 1] : tid;
        const tR = wx < W - 1 ? ter[idx + 1] : tid;
        const tU = wy > 0 ? ter[idx - W] : tid;
        const tD = wy < H - 1 ? ter[idx + W] : tid;

        const eL = (elv && wx > 0) ? elv[idx - 1] : el;
        const eR = (elv && wx < W - 1) ? elv[idx + 1] : el;
        const eU = (elv && wy > 0) ? elv[idx - W] : el;
        const eD = (elv && wy < H - 1) ? elv[idx + W] : el;

        // Lava/hazard underlayer: interior cells use quiet hot interior tone (stops[2])
        // so subpixel transforms NEVER expose a dark 1px grid seam inside molten rivers;
        // bank-adjacent lava cells keep soot collar underlayer.
        if (tid === 14) {
          const innerLava = (tL === 14 && tR === 14 && tU === 14 && tD === 14);
          fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, CELL_PX, innerLava ? stops[2] : stops[0]);
          continue;
        }

        // Broad quiet field variation (cluster variant 0..5 + smooth macro geological wave)
        const variant = clusterVariant(wx, wy, 6, seed + tid * 19);
        const cellH = hashInt(wx, wy, seed + tid * 43);
        const macroN = valueNoise2(wx, wy, 18.0, seed + 53);

        // NW lighting slope (gentle so broad fields stay calm)
        const slope = ((eL - eR) + (eU - eD)) * 0.0055;
        const baseShade = clamp(0.99 + slope, 0.80, 1.18);

        // Quantized elevation terrace checks for clean stepped contours
        const tier = Math.floor(el / terraceStep);
        const tierL = Math.floor(eL / terraceStep);
        const tierR = Math.floor(eR / terraceStep);
        const tierU = Math.floor(eU / terraceStep);
        const tierD = Math.floor(eD / terraceStep);

        const adjLavaL = (tL === 14);
        const adjLavaR = (tR === 14);
        const adjLavaU = (tU === 14);
        const adjLavaD = (tD === 14);
        const adjLava = adjLavaL || adjLavaR || adjLavaU || adjLavaD;

        // Determine quiet base color for this cell from 3+ value tiers (smooth macro blend, zero boxy jumps!)
        let baseCol = pRGB[1];
        if (tid === 0 || tid === 1) {
          const depthT = clamp(el / 48, 0, 1);
          baseCol = depthT < 0.35 ? pRGB[0] : (depthT > 0.72 ? pRGB[2] : pRGB[1]);
        } else {
          const tBand = smoothstep(clamp((macroN - 0.16) / 0.68, 0, 1));
          const lowT = lerpRGB(pRGB[1], pRGB[0], 0.36);
          const hiT = lerpRGB(pRGB[1], pRGB[2], 0.44);
          baseCol = lerpRGB(lowT, hiT, tBand);
        }
        baseCol = shadeRGB(baseCol, baseShade);

        // Fill cell cleanly with quiet sculpted base first
        fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, CELL_PX, baseCol);

        // --- REALM-SPECIFIC SURFACE TOPOLOGY & CRAFTED CLUSTERS ---

        if (tid === 0 || tid === 1) {
          // WATER / VOID BASE TOPOLOGY
          if (rid === 'tide') {
            // Subtle stepped bathymetric bands in ink-teal water (quiet, never noisy)
            if (tid === 1) {
              const bCol = shadeRGB(pRGB[2], 0.96);
              if ((wy & 1) === 0 && (variant === 1 || variant === 4)) {
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 2, 5, 1, bCol);
                fillRectData(data, chunkPx, chunkPx, px0 + 3, py0 + 3, 3, 1, bCol);
              }
            } else if ((cellH & 31) === 0) {
              // Subtle calm current shelf line
              fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 4, 6, 1, pRGB[2]);
            }
          } else if (rid === 'ember') {
            // Quenched dark obsidian-slate brine with subtle angular thermal slicks
            if (tid === 1 && (variant === 2 || variant === 5)) {
              fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 3, 4, 1, pRGB[2]);
              fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 4, 4, 1, pRGB[0]);
            }
          } else {
            // STAR SALT: Dark cosmic void + submerged crystalline shelf ribs in shallow water
            if (tid === 1) {
              const pm = plateMetric(wx * CELL_PX + 4, wy * CELL_PX + 4, 14, seed + 601);
              if (pm.edge < 2.2) {
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 3, CELL_PX, 1, pRGB[2]);
              }
              if ((cellH & 15) === 0) {
                // Submerged detached mineral shard
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 2, 3, 2, pRGB[3]);
                writePx1(data, chunkPx, chunkPx, px0 + 2, py0 + 2, cfg.wispMidRGB);
              }
            } else if ((cellH & 63) === 0) {
              // Faint distant star mote in deep void (never bright white confetti)
              writePx1(data, chunkPx, chunkPx, px0 + (cellH & 7), py0 + ((cellH >> 3) & 7), cfg.wispDimRGB);
            }
          }
        } else if (tid === 15) {
          // STAGGERED PAVERS / MINERAL PLAZA (distinct slab scale & rhythm per realm!)
          const mortar = KEYLINE_PLUM;
          const slabMid = shadeRGB(pRGB[2], baseShade);
          const slabHi = shadeRGB(pRGB[3], baseShade);
          const slabDark = shadeRGB(pRGB[0], baseShade);

          if (rid === 'tide') {
            // Tide March: wide staggered celadon-slate flagstones (16x8 staggered ashlar slabs)
            const topCourse = (wy & 1) === 0;
            const seamX = topCourse ? 0 : 4;
            fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, 1, mortar);
            fillRectData(data, chunkPx, chunkPx, px0 + seamX, py0, 1, CELL_PX, mortar);
            fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, CELL_PX - 1, 1, (variant & 1) ? slabHi : slabMid);
            fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 7, CELL_PX - 1, 1, slabDark);
          } else if (rid === 'ember') {
            // Ember Rift: heavy beveled iron-basalt flagstones with recessed forge joints
            const shift = (wy & 1) ? 3 : 7;
            fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, 1, mortar);
            fillRectData(data, chunkPx, chunkPx, px0, py0 + 4, CELL_PX, 1, mortar);
            fillRectData(data, chunkPx, chunkPx, px0 + shift, py0, 1, 4, mortar);
            fillRectData(data, chunkPx, chunkPx, px0 + ((shift + 4) & 7), py0 + 4, 1, 4, mortar);
            fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, CELL_PX - 2, 1, slabHi);
            fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 5, CELL_PX - 2, 1, slabMid);
          } else {
            // Star Salt: broad beveled silver-lilac mineral slabs (16x16 grand plates)
            if ((wy & 1) === 0) {
              fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, 1, mortar);
              fillRectData(data, chunkPx, chunkPx, px0, py0 + 1, CELL_PX, 1, slabHi);
            }
            if ((wx & 1) === ((wy >> 1) & 1)) {
              fillRectData(data, chunkPx, chunkPx, px0, py0, 1, CELL_PX, mortar);
              fillRectData(data, chunkPx, chunkPx, px0 + 1, py0, 1, CELL_PX, slabHi);
            }
          }

          // Sparse inlaid split-lozenge medallion in plaza intersections
          if (((wx & 3) === 1) && ((wy & 3) === 1)) {
            const inlayHi = rid === 'ember' ? cfg.seamHotRGB : JADE_HI;
            const inlayMid = rid === 'ember' ? [120, 42, 34] : JADE_MID;
            stampSplitLozengeData(data, chunkPx, chunkPx, px0 + 4, py0 + 4, inlayHi, inlayMid, true);
          } else if ((cellH & 7) === 0) {
            stampPairedNotchesData(data, chunkPx, chunkPx, px0 + 1, py0 + 3, true, mortar, slabHi);
          }
        } else {
          // MAJOR LAND TERRAINS (grass, ash, basalt, rust, woodland, marsh, rock, sand, jade, scorch, mountain, snow)
          if (rid === 'tide') {
            // TIDE MARCH: Quiet celadon terraced bands, sparse stepped turf/slate clusters & paired notches
            // Subtle stepped terrace stripe when crossing soft sub-elevation contour
            const subTier = Math.floor(el / 10);
            const subTierD = Math.floor(eD / 10);
            if (subTier > subTierD) {
              fillRectData(data, chunkPx, chunkPx, px0, py0 + 6, CELL_PX, 1, pRGB[0]);
              fillRectData(data, chunkPx, chunkPx, px0, py0 + 7, CELL_PX, 1, lerpRGB(pRGB[0], KEYLINE_PLUM, 0.45));
              fillRectData(data, chunkPx, chunkPx, px0, py0 + 5, CELL_PX, 1, lerpRGB(baseCol, pRGB[3], 0.45));
            }
            // Crafted non-uniform cluster accents (>=4 distinct motifs, localized & very quiet on open grass!)
            const sparseMask = (tid === 3) ? 31 : 15;
            if ((cellH & sparseMask) === 0) {
              if (variant === 0) {
                // Sunlit celadon stepped terrace pad (2 tiers + subtle shadow)
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 2, 5, 2, pRGB[2]);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, 3, 1, pRGB[3]);
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 4, 4, 1, pRGB[0]);
              } else if (variant === 1) {
                // Paired offset turf/stone notches
                stampPairedNotchesData(data, chunkPx, chunkPx, px0 + 1, py0 + 3, true, pRGB[0], pRGB[3]);
              } else if (variant === 2) {
                // Weathered sunken paver stone with split-lozenge glint
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 2, 5, 4, pRGB[0]);
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 2, 3, 2, pRGB[2]);
                writePx1(data, chunkPx, chunkPx, px0 + 3, py0 + 3, tid === 9 ? JADE_HI : pRGB[3]);
              } else if (variant === 3) {
                // Subtle celadon blade cluster on inland grass; ochre tuft near marsh/shore
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 5, 4, 1, pRGB[0]);
                const tuftA = (tid === 5 || tid === 2) ? cfg.reedMidRGB : pRGB[2];
                const tuftB = (tid === 5 || tid === 2) ? cfg.reedHiRGB : pRGB[3];
                writePx1(data, chunkPx, chunkPx, px0 + 2, py0 + 3, tuftA);
                writePx1(data, chunkPx, chunkPx, px0 + 4, py0 + 2, tuftB);
              } else if (variant === 4) {
                // Stepped moss shelf corner
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, 4, 1, pRGB[3]);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 2, 2, 3, pRGB[2]);
                fillRectData(data, chunkPx, chunkPx, px0 + 3, py0 + 4, 3, 1, pRGB[0]);
              } else {
                // Jade terrace marker on jade/rock/ruin borders
                if (tid === 9 || tid === 11) {
                  stampSplitLozengeData(data, chunkPx, chunkPx, px0 + 4, py0 + 4, JADE_HI, JADE_MID, false);
                } else {
                  fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 3, 4, 2, pRGB[2]);
                  fillRectData(data, chunkPx, chunkPx, px0 + 3, py0 + 5, 4, 1, pRGB[0]);
                }
              }
            }
            // Marsh ink-teal puddles
            if (tid === 5 && (variant === 1 || variant === 4) && (cellH & 3) === 0) {
              fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 2, 6, 4, cfg.terrains[0].palRGB[2]);
              fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 3, 4, 2, cfg.terrains[0].palRGB[1]);
              fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 2, 3, 1, cfg.waterBarRGB);
            }
          } else if (rid === 'ember') {
            // EMBER RIFT: Continuous interlocking angular basalt slabs vs iron-red terraces
            // Evaluate plate ID at 2x2 world-px resolution ONLY where a cell straddles a plate seam!
            const pmC = plateMetric(wx * CELL_PX + 4, wy * CELL_PX + 4, 24, seed + 401);
            const plateTone = (pmC.id & 3);
            if (plateTone === 0) {
              fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, CELL_PX, lerpRGB(baseCol, pRGB[0], 0.36));
            } else if (plateTone === 3 && tid !== 7) {
              fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, CELL_PX, lerpRGB(baseCol, pRGB[2], 0.36));
            }

            // Continuous seam tracing across cell boundaries (zero disconnected hatch marks!)
            if (pmC.edge < 5.4) {
              for (let sy = 0; sy < CELL_PX; sy += 2) {
                for (let sx = 0; sx < CELL_PX; sx += 2) {
                  const pm = plateMetric(wx * CELL_PX + sx + 1, wy * CELL_PX + sy + 1, 24, seed + 401);
                  if (pm.edge < 1.35) {
                    // Continuous soot fracture line
                    fillRectData(data, chunkPx, chunkPx, px0 + sx, py0 + sy, 2, 2, KEYLINE_PLUM);
                    // Glowing orange seam ONLY in deep volcanic scorch/basalt junctions, hugged by soot
                    if ((tid === 10 || (tid === 7 && (pm.id & 7) === 0)) && pm.edge < 0.62) {
                      writePx1(data, chunkPx, chunkPx, px0 + sx, py0 + sy, stops[4]);
                    }
                  } else if (pm.edge < 2.25 && ((pm.id & 1) === 0)) {
                    // Subtle NW sunlit bevel along basalt slab edge
                    writePx1(data, chunkPx, chunkPx, px0 + sx, py0 + sy, pRGB[3]);
                  }
                }
              }
            } else if ((cellH & 15) === 0) {
              // Crafted sparse basalt / iron-red cluster variants (6 variants)
              if (variant === 0) {
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 3, 5, 3, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 2, 5, 3, pRGB[2]);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 2, 4, 1, pRGB[3]);
              } else if (variant === 1) {
                stampPairedNotchesData(data, chunkPx, chunkPx, px0 + 1, py0 + 3, true, KEYLINE_PLUM, pRGB[3]);
              } else if (variant === 2) {
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 2, 4, 2, pRGB[0]);
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 4, 4, 2, pRGB[0]);
                writePx1(data, chunkPx, chunkPx, px0 + 1, py0 + 2, pRGB[3]);
              } else if (variant === 3) {
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 3, 4, 3, KEYLINE_PLUM);
                if (tid === 10 || tid === 7 || tid === 8) {
                  writePx1(data, chunkPx, chunkPx, px0 + 3, py0 + 4, stops[4]);
                } else {
                  writePx1(data, chunkPx, chunkPx, px0 + 3, py0 + 4, pRGB[2]);
                }
              } else if (variant === 4) {
                if (tid === 9 || tid === 7 || tid === 11) {
                  stampSplitLozengeData(data, chunkPx, chunkPx, px0 + 4, py0 + 4, JADE_HI, JADE_MID, true);
                } else {
                  fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, 5, 1, pRGB[3]);
                  fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 2, 5, 1, KEYLINE_PLUM);
                }
              } else {
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 4, 6, 1, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 3, 5, 1, pRGB[3]);
              }
            }
          } else {
            // STAR SALT: Interlocking beveled silver-lilac mineral plates, jade inlays, paired notches
            const pmC = plateMetric(wx * CELL_PX + 4, wy * CELL_PX + 4, 26, seed + 709);
            const plateTone = (pmC.id & 3);
            if (plateTone === 0) {
              fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, CELL_PX, lerpRGB(baseCol, pRGB[0], 0.34));
            } else if (plateTone === 3) {
              fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, CELL_PX, lerpRGB(baseCol, pRGB[2], 0.42));
            }

            // Continuous polygonal mineral plate seams with crisp silver-lilac bevels
            if (pmC.edge < 5.4) {
              for (let sy = 0; sy < CELL_PX; sy += 2) {
                for (let sx = 0; sx < CELL_PX; sx += 2) {
                  const pm = plateMetric(wx * CELL_PX + sx + 1, wy * CELL_PX + sy + 1, 26, seed + 709);
                  if (pm.edge < 1.25) {
                    fillRectData(data, chunkPx, chunkPx, px0 + sx, py0 + sy, 2, 1, KEYLINE_PLUM);
                  } else if (pm.edge < 2.25) {
                    writePx1(data, chunkPx, chunkPx, px0 + sx, py0 + sy, pRGB[3]);
                  }
                }
              }
            } else if ((cellH & 15) === 0) {
              // Crafted mineral plate cluster accents (6 variants)
              if (variant === 0) {
                stampSplitLozengeData(data, chunkPx, chunkPx, px0 + 4, py0 + 4, JADE_HI, JADE_MID, (cellH & 32) === 0);
              } else if (variant === 1) {
                stampPairedNotchesData(data, chunkPx, chunkPx, px0 + 1, py0 + 3, true, KEYLINE_PLUM, pRGB[3]);
              } else if (variant === 2) {
                fillRectData(data, chunkPx, chunkPx, px0 + 3, py0 + 3, 4, 4, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, 4, 4, pRGB[2]);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, 4, 1, pRGB[3]);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, 1, 4, pRGB[3]);
              } else if (variant === 3) {
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 3, 5, 2, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 3, 3, 1, JADE_MID);
                writePx1(data, chunkPx, chunkPx, px0 + 2, py0 + 3, JADE_HI);
              } else if (variant === 4) {
                fillRectData(data, chunkPx, chunkPx, px0 + 3, py0 + 2, 3, 4, KEYLINE_PLUM);
                writePx1(data, chunkPx, chunkPx, px0 + 3, py0 + 2, pRGB[3]);
                writePx1(data, chunkPx, chunkPx, px0 + 3, py0 + 3, JADE_HI);
                writePx1(data, chunkPx, chunkPx, px0 + 5, py0 + 3, pRGB[0]);
              } else {
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 5, 6, 1, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 4, 5, 1, pRGB[3]);
              }
            }
          }

          // --- NEIGHBOR-AWARE BIOME TRANSITIONS (Stepped Interlocking Tongues, NOT Pixel Static!) ---
          if (tid > 1 && tid !== 12 && tid !== 15) {
            const drawEdgeTongue = function (neighborTid, side) {
              if (neighborTid === tid || neighborTid <= 1 || neighborTid === 14 || neighborTid === 12) return;
              // Deterministic priority so borders interlock cleanly once
              if (neighborTid < tid) return;
              const nPal = resolveTerrainPal(cfg, neighborTid, opts);
              if (!nPal) return;
              const nCol = shadeRGB(nPal.palRGB[1], baseShade);
              const nRim = shadeRGB(nPal.palRGB[3], baseShade);
              const nEdge = shadeRGB(nPal.palRGB[0], baseShade);
              const pat = hashInt(wx + (side === 'R' ? 1 : 0), wy + (side === 'D' ? 1 : 0), seed + 881) & 3;
              const len = pat === 0 ? 3 : pat === 1 ? 2 : 1;
              if (side === 'L') {
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 1, len, 5, nCol);
                fillRectData(data, chunkPx, chunkPx, px0 + len, py0 + 2, 1, 4, nEdge);
              } else if (side === 'R') {
                fillRectData(data, chunkPx, chunkPx, px0 + CELL_PX - len, py0 + 2, len, 5, nCol);
                fillRectData(data, chunkPx, chunkPx, px0 + CELL_PX - len, py0 + 2, 1, 4, nRim);
              } else if (side === 'U') {
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0, 5, len, nCol);
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + len, 4, 1, nEdge);
              } else if (side === 'D') {
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + CELL_PX - len, 5, len, nCol);
                fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + CELL_PX - len, 4, 1, nRim);
              }
            };
            drawEdgeTongue(tL, 'L');
            drawEdgeTongue(tR, 'R');
            drawEdgeTongue(tU, 'U');
            drawEdgeTongue(tD, 'D');
          }
        }

        // --- COASTLINE & BROKEN SHELF EDGES (Distinct Silhouette Per Realm!) ---
        if (tid > 1) {
          const wL = (tL <= 1), wR = (tR <= 1), wU = (tU <= 1), wD = (tD <= 1);
          if (wL || wR || wU || wD) {
            if (rid === 'tide') {
              // TIDE MARCH: Stepped coastal embankment + dark plum keyline + paired curb notches
              if (wD) {
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 7, CELL_PX, 1, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 6, CELL_PX, 1, pRGB[0]);
                if ((cellH & 3) === 0) stampPairedNotchesData(data, chunkPx, chunkPx, px0 + 1, py0 + 5, true, KEYLINE_PLUM, pRGB[3]);
              }
              if (wU) {
                fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, 1, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 1, CELL_PX, 1, pRGB[3]);
              }
              if (wL) {
                fillRectData(data, chunkPx, chunkPx, px0, py0, 1, CELL_PX, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0, 1, CELL_PX, pRGB[3]);
              }
              if (wR) {
                fillRectData(data, chunkPx, chunkPx, px0 + 7, py0, 1, CELL_PX, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 6, py0, 1, CELL_PX, pRGB[0]);
              }
            } else if (rid === 'ember') {
              // EMBER RIFT: Jagged angular basalt shoreline ledges with stepped overhang shadow
              if (wD) {
                const notch = (cellH & 3) + 1;
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 6, CELL_PX, 2, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + notch, py0 + 5, 3, 1, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 5, notch, 1, pRGB[0]);
              }
              if (wU) {
                fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, 1, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, 6, 1, pRGB[3]);
              }
              if (wL) {
                fillRectData(data, chunkPx, chunkPx, px0, py0, 1, CELL_PX, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 1, 1, 6, pRGB[3]);
              }
              if (wR) {
                fillRectData(data, chunkPx, chunkPx, px0 + 6, py0, 2, CELL_PX, KEYLINE_PLUM);
              }
            } else {
              // STAR SALT: FLOATING BROKEN SHELF EDGES!
              // Bright silver-lilac mineral rim, undercut midnight-violet thickness, black void drop
              if (wD) {
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 7, CELL_PX, 1, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 5, CELL_PX, 2, cfg.shelfUnderRGB);
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 4, CELL_PX, 1, cfg.shelfLipRGB);
                // Broken notch gaps in floating shelf edge
                const gap = (cellH % 5) + 1;
                fillRectData(data, chunkPx, chunkPx, px0 + gap, py0 + 5, 2, 3, KEYLINE_PLUM);
                if ((cellH & 7) === 0) writePx1(data, chunkPx, chunkPx, px0 + gap, py0 + 4, JADE_HI);
              }
              if (wU) {
                fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, 1, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0, py0 + 1, CELL_PX, 1, cfg.shelfLipRGB);
                if ((cellH & 3) === 0) writePx1(data, chunkPx, chunkPx, px0 + 2, py0 + 1, KEYLINE_PLUM);
              }
              if (wL) {
                fillRectData(data, chunkPx, chunkPx, px0, py0, 1, CELL_PX, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 1, py0, 1, CELL_PX, cfg.shelfLipRGB);
              }
              if (wR) {
                fillRectData(data, chunkPx, chunkPx, px0 + 7, py0, 1, CELL_PX, KEYLINE_PLUM);
                fillRectData(data, chunkPx, chunkPx, px0 + 5, py0, 2, CELL_PX, cfg.shelfUnderRGB);
                fillRectData(data, chunkPx, chunkPx, px0 + 4, py0, 1, CELL_PX, cfg.shelfLipRGB);
                const gapY = (cellH % 5) + 1;
                fillRectData(data, chunkPx, chunkPx, px0 + 5, py0 + gapY, 3, 2, KEYLINE_PLUM);
              }
            }
          }
        }

        // --- LAVA / HAZARD RIM: SOOT-HUGGED ANGULAR CRUST TONGUES & LIP GLOW ---
        if (tid !== 14 && adjLava) {
          const soot = stops[0];
          const rimGlow = stops[4];
          const rimDeep = stops[2];
          if (adjLavaD) {
            fillRectData(data, chunkPx, chunkPx, px0, py0 + 7, CELL_PX, 1, soot);
            fillRectData(data, chunkPx, chunkPx, px0, py0 + 6, CELL_PX, 1, rimDeep);
            // Soot-hugged glowing seam notch
            fillRectData(data, chunkPx, chunkPx, px0 + 1, py0 + 5, 6, 1, soot);
            if ((cellH & 1) === 0) fillRectData(data, chunkPx, chunkPx, px0 + 2, py0 + 6, 3, 1, rimGlow);
          }
          if (adjLavaU) {
            fillRectData(data, chunkPx, chunkPx, px0, py0, CELL_PX, 1, soot);
            fillRectData(data, chunkPx, chunkPx, px0, py0 + 1, CELL_PX, 1, rimDeep);
            if ((cellH & 1) === 0) fillRectData(data, chunkPx, chunkPx, px0 + 3, py0 + 1, 2, 1, rimGlow);
          }
          if (adjLavaL) {
            fillRectData(data, chunkPx, chunkPx, px0, py0, 1, CELL_PX, soot);
            fillRectData(data, chunkPx, chunkPx, px0 + 1, py0, 1, CELL_PX, rimDeep);
          }
          if (adjLavaR) {
            fillRectData(data, chunkPx, chunkPx, px0 + 7, py0, 1, CELL_PX, soot);
            fillRectData(data, chunkPx, chunkPx, px0 + 6, py0, 1, CELL_PX, rimDeep);
            if ((cellH & 1) === 0) fillRectData(data, chunkPx, chunkPx, px0 + 6, py0 + 2, 1, 3, rimGlow);
          }
        }

        // --- ELEVATION TERRACE CLIFFS & 2-PIXEL STEPPED OFFSET SHADOWS ---
        if (tid > 1) {
          const cliffD = (el - eD >= 13 || tier > tierD) && tD !== 14 && tD > 1;
          const cliffR = (el - eR >= 15 || tier > tierR) && tR !== 14 && tR > 1;
          const cliffU = (eU - el >= 13 || tierU > tier) && tU > 1;
          const cliffL = (eL - el >= 15 || tierL > tier) && tL > 1;

          if (cliffD) {
            fillRectData(data, chunkPx, chunkPx, px0, py0 + 7, CELL_PX, 1, KEYLINE_PLUM);
            fillRectData(data, chunkPx, chunkPx, px0, py0 + 5, CELL_PX, 2, pRGB[0]);
            fillRectData(data, chunkPx, chunkPx, px0, py0 + 4, CELL_PX, 1, pRGB[3]);
            // Paired offset notches along sculpted terrace rim
            if ((cellH & 3) === 0) {
              stampPairedNotchesData(data, chunkPx, chunkPx, px0 + 1, py0 + 5, true, KEYLINE_PLUM, pRGB[3]);
            }
          }
          if (cliffR) {
            fillRectData(data, chunkPx, chunkPx, px0 + 7, py0, 1, CELL_PX, KEYLINE_PLUM);
            fillRectData(data, chunkPx, chunkPx, px0 + 6, py0, 1, CELL_PX, pRGB[0]);
          }
          // 2-pixel stepped cast shadow falling onto lower ground south & east of a terrace cliff
          if (cliffU) {
            for (let sx = 0; sx < CELL_PX; sx++) {
              blendPx1(data, chunkPx, chunkPx, px0 + sx, py0, SHADOW_PLUM, 0.56);
              blendPx1(data, chunkPx, chunkPx, px0 + sx, py0 + 1, SHADOW_PLUM, 0.34);
            }
          }
          if (cliffL) {
            for (let sy = 0; sy < CELL_PX; sy++) {
              blendPx1(data, chunkPx, chunkPx, px0, py0 + sy, SHADOW_PLUM, 0.46);
              blendPx1(data, chunkPx, chunkPx, px0 + 1, py0 + sy, SHADOW_PLUM, 0.24);
            }
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);

    // ---- PASS 2: Crafted Trees, Reed Fans, Crystal Shards, Mountains, Monoliths & Resources ----
    for (let ly = 0; ly < cCells; ly++) {
      const wy = yStart + ly;
      if (wy >= H) break;
      const rowOff = wy * W;
      const py = ly * CELL_PX;

      for (let lx = 0; lx < cCells; lx++) {
        const wx = xStart + lx;
        if (wx >= W) break;
        const idx = rowOff + wx;
        const tid = ter[idx];
        const ridNum = res ? res[idx] : 0;
        const px = lx * CELL_PX;
        const h = hash2(wx, wy, seed + 521);
        const hi = hashInt(wx, wy, seed + 613);

        // 1. Woodland trees (organic clustered groves with negative space clearings, distinct per realm)
        if (tid === 4) {
          const grove = valueNoise2(wx, wy, 5.5, seed + 353);
          const treeThresh = (rid === 'star' ? 0.64 : 0.58) - grove * 0.22;
          if (grove > 0.26 && h > treeThresh) {
            const ox = (hi % 5) - 2;
            const oy = ((hi >> 3) % 5) - 2;
            const variant = (hi >> 6) & 3;
            const scale = (h > 0.78 || grove > 0.74) ? 1.2 : 1.0;
            drawTree(ctx, px + 4 + ox, py + 4 + oy, rid, variant, scale, 1.0);
          }
        }

        // 2. Tide March ochre reed fans along marsh, shoreline sand, and grass water edges
        if (rid === 'tide' && (tid === 5 || tid === 2 || tid === 3)) {
          const nearWater = (wx > 0 && ter[idx - 1] <= 1) || (wx < W - 1 && ter[idx + 1] <= 1)
            || (wy > 0 && ter[idx - W] <= 1) || (wy < H - 1 && ter[idx + W] <= 1);
          if ((tid === 5 && h > 0.66) || (nearWater && h > 0.72)) {
            const ox = (hi % 5) - 2;
            const oy = ((hi >> 3) % 3) - 1;
            drawReedFan(ctx, px + 4 + ox, py + 4 + oy, (hi >> 5) & 3, 0);
          }
        }

        // 3. Star Salt split elongated crystal shards on rocky shelves, jade & plate corners
        if (rid === 'star' && (tid === 9 || tid === 11 || tid === 3)) {
          const thresh = tid === 9 ? 0.78 : tid === 11 ? 0.90 : 0.968;
          if (h > thresh) {
            drawCrystalShard(ctx, px + 4, py + 4, rid, (hi >> 4) & 3, 0.5);
          }
        }

        // 4. Sculpted mountain contours
        if (tid === 12 && h > 0.64) {
          drawLandmark(ctx, px + 4, py + 5, 'mountain', rid, seed + idx, 1.0);
        }

        // 5. Sparse handcrafted realm monoliths on high passes / ruins corners (never cluttered)
        if ((tid === 11 || tid === 9 || tid === 7) && h > 0.992) {
          drawLandmark(ctx, px + 4, py + 4, 'monolith', rid, seed + idx, 1.0);
        }

        // 6. Static resource deposits (crystal=5 renders live in renderShorelinesAndWater)
        if (ridNum > 0 && ridNum !== 5) {
          drawResourceDeposit(ctx, px + 4, py + 4, ridNum, rid);
        }
      }
    }

    return true;
  }

  // ---------------------------------------------------------------------------
  // 5. Slow Crossing Molten / Hazard Flows (tid === 14)
  // ---------------------------------------------------------------------------
  // Ember Rift: angular crust tongues projecting from basalt banks, slow crossing
  // molten flows with quiet hot interior (#7E221D/#C8441D), glowing orange seams
  // (#EF6426) and golden-amber embers (#FFBF55) clustered at the lips.
  // Tide March & Star Salt: each has its own hazard topology & stop table.
  // Pure Canvas 2D: uses optional opts.scratch ImageData buffer when available,
  // or falls back cleanly to crisp 2x2 world-px ctx.fillRect (zero DOM required).

  function renderHazardFlows(ctx, world, t, cMinX, cMinY, cMaxX, cMaxY, zoom, realm, opts) {
    if (!ctx || !world) return;
    const cfg = getRealmConfig(realm);
    const rid = cfg.id;
    const stops = resolveMagmaStops(cfg, opts);
    const W = world.w, H = world.h;
    const ter = world.terrain;
    const flowArr = world.lavaFlow;
    const seed = world.seed || 20261201;

    // Locate tight visible lava bounding box
    let lx0 = cMaxX + 1, ly0 = cMaxY + 1, lx1 = -1, ly1 = -1;
    for (let y = cMinY; y <= cMaxY; y++) {
      const row = y * W;
      for (let x = cMinX; x <= cMaxX; x++) {
        if (ter[row + x] === 14) {
          if (x < lx0) lx0 = x;
          if (x > lx1) lx1 = x;
          if (y < ly0) ly0 = y;
          if (y > ly1) ly1 = y;
        }
      }
    }
    if (lx1 < lx0) return;

    // LOD step: 4x4 texels (2 world px) near/mid, 2x2 texels (4 world px) if far
    const sub = (zoom !== undefined && zoom < 0.45) ? 2 : 4;
    const stepPx = CELL_PX / sub;
    const bw = (lx1 - lx0 + 1) * sub;
    const bh = (ly1 - ly0 + 1) * sub;

    // Optional scratch ImageData buffer provided by renderer for zero-overhead blitting
    const scratch = opts && opts.scratch;
    let useImgData = false;
    let imgData = null;
    let sData = null;
    let bufW = 0;

    if (scratch && typeof scratch.ensure === 'function') {
      const buf = scratch.ensure(bw, bh);
      if (buf && buf.imgData && buf.ctx && buf.canvas) {
        useImgData = true;
        imgData = buf.imgData;
        sData = imgData.data;
        bufW = buf.w;
        // Clear active window alpha
        for (let py = 0; py < bh; py++) {
          let off = (py * bufW) * 4;
          for (let px = 0; px < bw; px++) {
            sData[off + 3] = 0;
            off += 4;
          }
        }
      }
    }

    // Precompute CSS strings for the 7 stops once (fast & seam-free run-length batching!)
    const stopCss = stops.map(function (c) { return rgbCss(c); });

    // Coherent slow crossing wave kinematics (deterministic from sim time t)
    const slowT = (t || 0) * (rid === 'ember' ? 0.58 : rid === 'star' ? 0.42 : 0.48);
    const crossT = (t || 0) * (rid === 'ember' ? 0.34 : 0.26);

    // Helper: evaluate quantized stop index 0..6 at continuous texel (wxTex, wyTex)
    function evalFlowStop(cx, cy, sx, sy, fC, fL, fR, fU, fD) {
      const fx = (sx + 0.5) / sub;
      const fy = (sy + 0.5) / sub;
      const wxTex = cx * 4 + sx * (4 / sub);
      const wyTex = cy * 4 + sy * (4 / sub);

      const hLerp = fx < 0.5 ? fL + (fC - fL) * (fx + 0.5) : fC + (fR - fC) * (fx - 0.5);
      const vLerp = fy < 0.5 ? fU + (fC - fU) * (fy + 0.5) : fC + (fD - fC) * (fy - 0.5);
      const distIn = (hLerp + vLerp) * 0.5;

      const flowA = Math.sin(wyTex * 0.12 - wxTex * 0.07 - slowT * 1.6);
      const flowB = Math.sin(wyTex * 0.09 + wxTex * 0.13 - crossT * 1.4 + 1.7);
      const crossing = (flowA * 0.55 + flowB * 0.45) * 0.5 + 0.5;

      const tongueMask = valueNoise2(wxTex + crossT * 1.2, wyTex - slowT * 1.8, rid === 'ember' ? 6.2 : 8.0, seed + 907);
      const isAngularTongue = distIn < 0.34 && tongueMask > (rid === 'ember' ? 0.54 : 0.62);

      let heat;
      if (isAngularTongue) {
        heat = tongueMask > 0.70 ? 0.08 : 0.20;
      } else if (distIn < 0.12) {
        const lipPhase = Math.sin((t || 0) * 2.2 + wxTex * 0.65 + wyTex * 0.45);
        const lipNode = hash2(wxTex | 0, wyTex | 0, seed + 1201);
        if (lipNode > 0.80 && lipPhase > 0.25) {
          heat = lipPhase > 0.78 ? 0.90 : 0.76;
        } else {
          heat = 0.09;
        }
      } else {
        const seamBand = Math.abs(flowA + flowB * 0.6);
        const seamPulse = seamBand < 0.22 ? (0.22 - seamBand) * 1.85 : 0.0;
        heat = 0.34 + distIn * 0.24 + crossing * 0.14 + seamPulse * 0.36;
        if (tongueMask > 0.78 && distIn > 0.26) {
          heat = Math.min(heat, 0.21);
        }
        if (seamBand < 0.06 && crossing > 0.86 && distIn > 0.48) {
          heat = 0.96;
        }
      }
      const h = clamp(heat, 0, 1);
      if (h < 0.14) return 0;
      if (h < 0.28) return 1;
      if (h < 0.48) return 2;
      if (h < 0.68) return 3;
      if (h < 0.84) return 4;
      if (h < 0.95) return 5;
      return 6;
    }

    if (useImgData) {
      for (let cy = ly0; cy <= ly1; cy++) {
        const row = cy * W;
        const rowU = cy > 0 ? (cy - 1) * W : row;
        const rowD = cy < H - 1 ? (cy + 1) * W : row;
        for (let cx = lx0; cx <= lx1; cx++) {
          const idx = row + cx;
          if (ter[idx] !== 14) continue;
          const fC = flowArr ? flowArr[idx] / 255.0 : 0.62;
          const fL = (cx > 0 && ter[idx - 1] === 14) ? (flowArr ? flowArr[idx - 1] / 255.0 : 0.62) : 0.0;
          const fR = (cx < W - 1 && ter[idx + 1] === 14) ? (flowArr ? flowArr[idx + 1] / 255.0 : 0.62) : 0.0;
          const fU = (ter[rowU + cx] === 14) ? (flowArr ? flowArr[rowU + cx] / 255.0 : 0.62) : 0.0;
          const fD = (ter[rowD + cx] === 14) ? (flowArr ? flowArr[rowD + cx] / 255.0 : 0.62) : 0.0;
          const basePx = (cx - lx0) * sub;
          const basePy = (cy - ly0) * sub;
          for (let sy = 0; sy < sub; sy++) {
            const outRow = (basePy + sy) * bufW;
            for (let sx = 0; sx < sub; sx++) {
              const col = stops[evalFlowStop(cx, cy, sx, sy, fC, fL, fR, fU, fD)];
              const outOff = (outRow + basePx + sx) * 4;
              sData[outOff] = col[0];
              sData[outOff + 1] = col[1];
              sData[outOff + 2] = col[2];
              sData[outOff + 3] = 255;
            }
          }
        }
      }
      const buf = scratch.ensure(bw, bh);
      buf.ctx.putImageData(imgData, 0, 0, 0, 0, bw, bh);
      ctx.drawImage(
        buf.canvas,
        0, 0, bw, bh,
        lx0 * CELL_PX, ly0 * CELL_PX,
        (lx1 - lx0 + 1) * CELL_PX, (ly1 - ly0 + 1) * CELL_PX
      );
      return;
    }

    // Pure Canvas2D seam-free horizontal span batcher (zero 1px cell grid seams at any zoom in Browser or Skia!)
    const pad = 0.4; // slight subpixel overlap eliminates hairline cracks under fractional zoom
    for (let cy = ly0; cy <= ly1; cy++) {
      const row = cy * W;
      const rowU = cy > 0 ? (cy - 1) * W : row;
      const rowD = cy < H - 1 ? (cy + 1) * W : row;
      const wy0 = cy * CELL_PX;

      for (let sy = 0; sy < sub; sy++) {
        const yDraw = wy0 + sy * stepPx;
        let runStart = -1;
        let runStop = -1;
        let runLen = 0;

        for (let cx = lx0; cx <= lx1; cx++) {
          const idx = row + cx;
          if (ter[idx] !== 14) {
            if (runLen > 0) {
              ctx.fillStyle = stopCss[runStop];
              ctx.fillRect(runStart, yDraw, runLen + pad, stepPx + pad);
              runLen = 0;
              runStop = -1;
            }
            continue;
          }
          const fC = flowArr ? flowArr[idx] / 255.0 : 0.62;
          const fL = (cx > 0 && ter[idx - 1] === 14) ? (flowArr ? flowArr[idx - 1] / 255.0 : 0.62) : 0.0;
          const fR = (cx < W - 1 && ter[idx + 1] === 14) ? (flowArr ? flowArr[idx + 1] / 255.0 : 0.62) : 0.0;
          const fU = (ter[rowU + cx] === 14) ? (flowArr ? flowArr[rowU + cx] / 255.0 : 0.62) : 0.0;
          const fD = (ter[rowD + cx] === 14) ? (flowArr ? flowArr[rowD + cx] / 255.0 : 0.62) : 0.0;
          const wx0 = cx * CELL_PX;

          for (let sx = 0; sx < sub; sx++) {
            const stIdx = evalFlowStop(cx, cy, sx, sy, fC, fL, fR, fU, fD);
            const xDraw = wx0 + sx * stepPx;
            if (stIdx === runStop && runLen > 0) {
              runLen += stepPx;
            } else {
              if (runLen > 0) {
                ctx.fillStyle = stopCss[runStop];
                ctx.fillRect(runStart, yDraw, runLen + pad, stepPx + pad);
              }
              runStart = xDraw;
              runStop = stIdx;
              runLen = stepPx;
            }
          }
        }
        if (runLen > 0) {
          ctx.fillStyle = stopCss[runStop];
          ctx.fillRect(runStart, yDraw, runLen + pad, stepPx + pad);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Live Shorelines, Water Reflections, Stellar Wisps & Lip Embers
  // ---------------------------------------------------------------------------
  // Coherent sim-time animation loops (zero Math.random(), zero flicker static).
  // Respects zoom LOD (mid vs near) to preserve tactical readability.

  function renderShorelinesAndWater(ctx, world, t, cMinX, cMinY, cMaxX, cMaxY, zoom, realm, opts) {
    if (!ctx || !world) return;
    const cfg = getRealmConfig(realm);
    const rid = cfg.id;
    const W = world.w, H = world.h;
    const ter = world.terrain;
    const res = world.resource;
    const seed = world.seed || 20261201;
    const time = t || 0;
    const nearLOD = zoom === undefined || zoom >= 0.72;
    const drawCrystals = !(opts && opts.drawCrystals === false);

    // Precompute CSS strings once per call
    const tideFoamCss = rgbCss(cfg.waterFoamRGB || [164, 204, 198], 0.72);
    const tideFoamHiCss = rgbCss(cfg.waterFoamBrightRGB || [204, 232, 224], 0.85);
    const tideBarCss = rgbCss(cfg.waterBarRGB || [62, 126, 132], 0.56);
    const tideBarHiCss = rgbCss(cfg.waterBarHiRGB || [108, 174, 174], 0.68);
    const emberRippleCss = rgbCss(cfg.waterBarHiRGB || [76, 102, 116], 0.44);
    const wispDimCss = rgbCss(cfg.wispDimRGB || [82, 76, 126], 0.55);
    const wispMidCss = rgbCss(cfg.wispMidRGB || [137, 131, 172], 0.72);
    const wispJadeCss = rgbCss(cfg.wispJadeRGB || [110, 228, 210], 0.78);

    for (let y = cMinY; y <= cMaxY; y++) {
      const row = y * W;
      const py = y * CELL_PX;
      for (let x = cMinX; x <= cMaxX; x++) {
        const idx = row + x;
        const tid = ter[idx];
        const px = x * CELL_PX;
        const h = hashInt(x, y, seed + 1409);

        if (tid === 0 || tid === 1) {
          const landU = y > 0 && ter[idx - W] > 1;
          const landD = y < H - 1 && ter[idx + W] > 1;
          const landL = x > 0 && ter[idx - 1] > 1;
          const landR = x < W - 1 && ter[idx + 1] > 1;
          const isShore = landU || landD || landL || landR;

          if (rid === 'tide') {
            // TIDE MARCH: Interrupted scalloped foam along shorelines
            if (isShore) {
              // Interrupt scallops deterministically so foam reads as hand-crafted arcs, never solid lines
              const arcWave = Math.sin(time * 1.45 + x * 0.75 + y * 0.55);
              const shift = arcWave > 0.15 ? 1 : 0;
              const gapBit = (h & 3);
              if (gapBit !== 0) {
                ctx.fillStyle = arcWave > 0.55 ? tideFoamHiCss : tideFoamCss;
                if (landU) {
                  ctx.fillRect(px + 1, py + shift, 3, 1);
                  ctx.fillRect(px + 5, py + shift + 1, 2, 1);
                }
                if (landD) {
                  ctx.fillRect(px + 1, py + 7 - shift, 2, 1);
                  ctx.fillRect(px + 4, py + 6 - shift, 3, 1);
                }
                if (landL) {
                  ctx.fillRect(px + shift, py + 1, 1, 3);
                  ctx.fillRect(px + shift + 1, py + 5, 1, 2);
                }
                if (landR) {
                  ctx.fillRect(px + 7 - shift, py + 1, 1, 2);
                  ctx.fillRect(px + 6 - shift, py + 4, 1, 3);
                }
              }
            }

            // Little stepped reflection bars drifting smoothly across ink-teal water
            if ((h & 23) === 0) {
              const phase = ((time * 0.35 + (h & 255) / 256.0) % 1.0 + 1.0) % 1.0;
              const alpha = Math.sin(phase * Math.PI);
              if (alpha > 0.20) {
                const dx = Math.floor(Math.sin(time * 0.9 + y * 0.6) * 2);
                ctx.fillStyle = alpha > 0.68 ? tideBarHiCss : tideBarCss;
                ctx.fillRect(px + 1 + dx, py + 2, 5, 1);
                ctx.fillRect(px + 3 + dx, py + 3, 3, 1);
                if (nearLOD && alpha > 0.70) {
                  ctx.fillRect(px + 2 + dx, py + 5, 2, 1);
                }
              }
            }
          } else if (rid === 'ember') {
            // EMBER RIFT: Restrained dark quenched-brine ripples & thermal coastal scum dashes
            if (isShore && (h & 3) === 1) {
              const s = Math.sin(time * 1.1 + x * 0.5 + y * 0.4) > 0 ? 1 : 0;
              ctx.fillStyle = emberRippleCss;
              if (landU) ctx.fillRect(px + 1, py + s, 4, 1);
              if (landD) ctx.fillRect(px + 3, py + 7 - s, 4, 1);
              if (landL) ctx.fillRect(px + s, py + 2, 1, 4);
              if (landR) ctx.fillRect(px + 7 - s, py + 2, 1, 4);
            } else if ((h & 47) === 0) {
              const pulse = Math.sin(time * 0.8 + x * 0.3 + y * 0.5);
              if (pulse > 0.35) {
                ctx.fillStyle = emberRippleCss;
                ctx.fillRect(px + 1, py + 4, 4, 1);
              }
            }
          } else {
            // STAR SALT: Floating broken detached shelf fragments along shores + thin slow stellar wisps in dark void
            if (isShore && (h & 3) !== 0) {
              // Detached 2x1 / 3x1 mineral shelf chip hovering subtly over void
              const bob = Math.sin(time * 0.9 + x * 0.7 + y * 0.5) > 0.25 ? 1 : 0;
              ctx.fillStyle = '#100B1B';
              if (landU) {
                ctx.fillRect(px + 2, py + 2 + bob, 3, 2);
                ctx.fillStyle = wispMidCss;
                ctx.fillRect(px + 2, py + 2 + bob, 3, 1);
                if ((h & 7) === 1) { ctx.fillStyle = wispJadeCss; ctx.fillRect(px + 3, py + 2 + bob, 1, 1); }
              } else if (landD) {
                ctx.fillRect(px + 3, py + 4 - bob, 3, 2);
                ctx.fillStyle = wispMidCss;
                ctx.fillRect(px + 3, py + 4 - bob, 3, 1);
              } else if (landL) {
                ctx.fillRect(px + 2 + bob, py + 3, 2, 3);
                ctx.fillStyle = wispMidCss;
                ctx.fillRect(px + 2 + bob, py + 3, 1, 3);
              } else if (landR) {
                ctx.fillRect(px + 4 - bob, py + 2, 2, 3);
                ctx.fillStyle = wispMidCss;
                ctx.fillRect(px + 4 - bob, py + 2, 1, 3);
              }
            }

            // Thin slow stellar wisps drifting gracefully in deep void (tid === 0)
            if (tid === 0 && (h & 63) === 0) {
              const cycle = ((time * 0.16 + (h & 255) / 256.0) % 1.0 + 1.0) % 1.0;
              const vis = Math.sin(cycle * Math.PI);
              if (vis > 0.22) {
                const driftX = Math.floor((cycle - 0.5) * 6);
                const driftY = Math.floor(Math.sin(cycle * TAU + y * 0.2) * 1.5);
                const wx = px + driftX;
                const wy = py + 3 + driftY;
                // Stepped 1px thin wisp thread (never thick clouds)
                ctx.fillStyle = wispDimCss;
                ctx.fillRect(wx - 2, wy + 1, 3, 1);
                ctx.fillRect(wx + 4, wy - 1, 3, 1);
                ctx.fillStyle = ((h >> 6) & 3) === 0 ? wispJadeCss : wispMidCss;
                ctx.fillRect(wx + 1, wy, 3, 1);
              }
            }
          }
        } else if (tid === 10 || (rid === 'ember' && tid === 7)) {
          // Sparse soot-hugged fissure vents (cool jade/lilac in Star Salt; warm ember in Ember/Tide)
          const mask = tid === 10 ? 31 : 95;
          if ((h & mask) === 0) {
            const p = 0.5 + 0.5 * Math.sin(time * 2.1 + x * 0.8 + y * 1.1);
            ctx.fillStyle = '#120C18';
            ctx.fillRect(px + 1, py + 3, 6, 2);
            if (rid === 'star' && !(opts && opts.hasModOverrides)) {
              ctx.fillStyle = rgbCss(lerpRGB([76, 70, 118], JADE_MID, p), 0.88);
              ctx.fillRect(px + 2, py + 3, 4, 1);
              if (nearLOD && p > 0.65) {
                ctx.fillStyle = rgbCss(JADE_HI, 0.92);
                ctx.fillRect(px + 3, py + 3, 2, 1);
              }
            } else {
              const stops = resolveMagmaStops(cfg, opts);
              ctx.fillStyle = rgbCss(lerpRGB(stops[2], stops[4], p), 0.92);
              ctx.fillRect(px + 2, py + 3, 4, 1);
              if (nearLOD && p > 0.65) {
                ctx.fillStyle = rgbCss(stops[5], 0.95);
                ctx.fillRect(px + 3, py + 3, 2, 1);
              }
            }
          }
        } else if (rid === 'tide' && tid === 5 && nearLOD && (h & 15) === 0) {
          // Gentle coherent reed-tip sway on marsh clusters
          const sway = Math.sin(time * 1.6 + x * 0.4 + y * 0.3) > 0.35 ? 1 : 0;
          if (sway !== 0) {
            ctx.fillStyle = '#C49D58';
            ctx.fillRect(px + 4 + sway, py + 1, 1, 1);
          }
        } else if (rid === 'star' && (tid === 15 || tid === 9) && nearLOD && (h & 31) === 0) {
          // Subtle jade inlay resonance glint in mineral plates
          const p = 0.5 + 0.5 * Math.sin(time * 1.5 + x * 0.5 + y * 0.7);
          if (p > 0.6) {
            ctx.fillStyle = rgbCss(JADE_HI, 0.75);
            ctx.fillRect(px + 3, py + 3, 1, 1);
          }
        }

        // Live crystal resource shimmer (tid-agnostic, matches realm aesthetic)
        if (drawCrystals && res && res[idx] === 5) {
          const p = 0.5 + 0.5 * Math.sin(time * 2.4 + x * 0.9 + y * 0.6);
          drawCrystalShard(ctx, px + 4, py + 4, rid, (h >> 4) & 3, p);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Quiet Macro Overview Animated Pass (zoom < 0.30)
  // ---------------------------------------------------------------------------

  function renderMacroAnimated(ctx, world, t, zoom, realm, lavaCells, opts) {
    if (!ctx || !world) return;
    const cfg = getRealmConfig(realm);
    const rid = cfg.id;
    const stops = resolveMagmaStops(cfg, opts);
    const W = world.w;
    const time = t || 0;

    // 1. Restrained soot-hugged molten core pulse along hazard rifts
    if (lavaCells && lavaCells.length > 0) {
      const flowArr = world.lavaFlow;
      const stride = 4;
      for (let i = 0; i < lavaCells.length; i += stride) {
        const packed = lavaCells[i];
        const lx = packed & 4095;
        const ly = packed >>> 12;
        const fl = flowArr ? flowArr[ly * W + lx] : 128;
        if (fl < 110) continue;
        const pulse = Math.sin(ly * 0.14 - time * 1.8 + lx * 0.07);
        if (pulse > 0.42) {
          ctx.fillStyle = pulse > 0.82 ? rgbCss(stops[5], 0.78) : rgbCss(stops[4], 0.65);
          ctx.fillRect(lx * CELL_PX, ly * CELL_PX, CELL_PX * 1.8, CELL_PX * 1.8);
        }
      }
    }

    // 2. Sparse macro water/void movement (quiet enough for troop readability)
    const count = rid === 'star' ? 32 : 28;
    for (let i = 0; i < count; i++) {
      const h = hashInt(i, 73, (world.seed || 20261201) + (rid === 'star' ? 99 : 41));
      const baseCellX = 456 + (h % 98);
      const baseCellY = 40 + ((h >> 8) % 432);
      const phase = ((time * (rid === 'star' ? 0.12 : 0.24) + ((h >> 16) & 255) / 256.0) % 1.0 + 1.0) % 1.0;
      const vis = Math.sin(phase * Math.PI);
      if (vis < 0.25) continue;

      const wx = (baseCellX + (phase - 0.5) * 4) * CELL_PX;
      const wy = baseCellY * CELL_PX;
      if (rid === 'tide') {
        ctx.fillStyle = rgbCss(cfg.waterBarHiRGB, 0.34 * vis);
        ctx.fillRect(wx, wy, 20, 4);
        ctx.fillRect(wx + 8, wy + 4, 14, 4);
      } else if (rid === 'ember') {
        ctx.fillStyle = rgbCss(cfg.waterBarHiRGB, 0.26 * vis);
        ctx.fillRect(wx, wy, 18, 4);
      } else {
        ctx.fillStyle = rgbCss((i & 3) === 0 ? cfg.wispJadeRGB : cfg.wispMidRGB, 0.40 * vis);
        ctx.fillRect(wx, wy, 24, 3);
        ctx.fillRect(wx + 16, wy - 3, 14, 3);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 8. Built-In Swatch Atlas & LOD Showcase Renderer (Uses REAL Runtime Hooks!)
  // ---------------------------------------------------------------------------
  // Renders a self-contained visual proof atlas showing all 3 realms side-by-side
  // with real terrain baking, shorelines, hazard flows, trees, landmarks, pavers,
  // and near/mid/map LOD strips — directly through bakeTerrainChunk,
  // renderHazardFlows, renderShorelinesAndWater, and computeOverviewPixel.

  function buildMiniShowcaseWorld(w, h, seed) {
    const terrain = new Uint8Array(w * h);
    const elevation = new Uint8Array(w * h);
    const resource = new Uint8Array(w * h);
    const lavaFlow = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        // Left: deep water -> shallow -> shoreline -> terraced land -> woodland -> plaza -> volcanic gorge -> mountain
        const waveCoast = Math.sin(y * 0.24) * 2.2 + Math.cos(y * 0.11) * 1.4;
        const coastX = 11 + waveCoast;
        const riverX = 44 + Math.sin(y * 0.22 + 0.7) * 3.2;
        const distRiver = Math.abs(x - riverX);

        let tid = 3; // grass / primary terrace field
        let el = 96;

        if (x < coastX - 3.5) {
          tid = 0; el = 16;
        } else if (x < coastX) {
          tid = 1; el = 38;
        } else if (x < coastX + 2.2) {
          tid = (y > h * 0.55) ? 5 : 2; // marsh delta lower, sand shore upper
          el = 64;
        } else if (distRiver < 3.4) {
          tid = 14; // molten / hazard rift crossing!
          el = 52;
          lavaFlow[idx] = clamp(Math.round((1 - distRiver / 3.4) * 255), 35, 255);
        } else if (distRiver < 5.4) {
          tid = 10; // scorch bank hugging rift
          el = 82;
        } else if (x > riverX + 5.4) {
          if (x > 55 && y < 22) {
            tid = 12; el = 198 + ((x - 55) * 6);
          } else if (y > 26 && x > 52) {
            tid = 7; el = 124; // basalt / mineral flat
          } else {
            tid = 8; el = 136; // iron-red / rust terrace
          }
        } else {
          // Broad central terraced field with woodland, staggered plaza, and jade shelf
          el = 86 + Math.floor((x - coastX) * 2.6) + Math.floor(Math.sin(y * 0.18) * 14);
          if (x >= 22 && x <= 31 && y >= 14 && y <= 23) {
            tid = 15; el = 122; // staggered pavers plaza
          } else if (x >= 16 && x <= 25 && y >= 4 && y <= 13) {
            tid = 4; el = 114; // woodland grove
          } else if (x >= 32 && x <= 38 && y >= 25 && y <= 33) {
            tid = 9; el = 130; // jade shelf
          } else if (x >= 15 && x <= 21 && y >= 27 && y <= 35) {
            tid = 5; el = 74;  // marsh reed bed
          } else if (x >= 32 && x <= 38 && y >= 5 && y <= 12) {
            tid = 6; el = 118; // ash / slate plain
          }
        }

        terrain[idx] = tid;
        elevation[idx] = clamp(el | 0, 0, 255);

        // Scatter a few resources deterministically
        if (tid === 9 && x === 35 && y === 29) resource[idx] = 5;
        if (tid === 15 && x === 27 && y === 19) resource[idx] = 7;
        if (tid === 8 && x === 53 && y === 24) resource[idx] = 4;
      }
    }

    return { w: w, h: h, seed: seed || 5150, terrain: terrain, elevation: elevation, resource: resource, lavaFlow: lavaFlow };
  }

  function renderSwatchAtlas(ctx, width, height, opts) {
    if (!ctx) return;
    const W = width || 1280;
    const H = height || 720;
    const time = (opts && opts.t !== undefined) ? opts.t : 2.4;
    const realmList = (opts && opts.realms) || REALMS;
    const createCanvas = (opts && opts.createCanvas) || function (cw, ch) {
      if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(cw, ch);
      return null;
    };

    // Dark print-like slate board
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0D0B14';
    ctx.fillRect(0, 0, W, H);

    const miniW = 64, miniH = 40;
    const miniWorld = buildMiniShowcaseWorld(miniW, miniH, 5150);

    const pad = 16;
    const cols = realmList.length;
    const colW = Math.floor((W - pad * (cols + 1)) / cols);
    const headerH = 38;
    const mapStripH = 92;
    const swatchStripH = 46;
    const heroH = H - headerH - mapStripH - swatchStripH - pad * 4;

    for (let r = 0; r < cols; r++) {
      const realmId = resolveRealm(realmList[r]);
      const cfg = getRealmConfig(realmId);
      const rx = pad + r * (colW + pad);

      // Column panel frame (black-plum border + subtle realm backdrop)
      ctx.fillStyle = '#161120';
      ctx.fillRect(rx - 2, pad - 2, colW + 4, H - pad * 2 + 4);
      ctx.fillStyle = cfg.backdropHex;
      ctx.fillRect(rx, pad, colW, H - pad * 2);

      // Header bar with swatch chips
      ctx.fillStyle = '#120C18';
      ctx.fillRect(rx, pad, colW, headerH);
      const sw = REALM_META[realmId].swatches;
      for (let s = 0; s < sw.length; s++) {
        ctx.fillStyle = '#120C18';
        ctx.fillRect(rx + colW - (sw.length - s) * 18 - 8, pad + 10, 14, 16);
        ctx.fillStyle = sw[s];
        ctx.fillRect(rx + colW - (sw.length - s) * 18 - 7, pad + 11, 12, 14);
      }
      // Split lozenge emblem in header
      drawSplitLozengeCtx(ctx, rx + 16, pad + 19, '#6EE4D2', sw[1], true);
      if (typeof ctx.fillText === 'function') {
        ctx.fillStyle = '#D8D4E4';
        ctx.font = 'bold 14px monospace';
        ctx.fillText(cfg.name.toUpperCase(), rx + 30, pad + 18);
        ctx.fillStyle = '#8A849E';
        ctx.font = '10px monospace';
        ctx.fillText(cfg.subtitle, rx + 30, pad + 31);
      }

      // 1. REAL CHUNK + FLOW + SHORELINE HERO VIEW (Near/Mid zoom split)
      const heroY = pad + headerH + 8;
      const chunkCanvas = createCanvas(miniW * CELL_PX, miniH * CELL_PX);
      if (chunkCanvas) {
        const cg = chunkCanvas.getContext('2d');
        cg.imageSmoothingEnabled = false;
        const cImg = cg.createImageData(miniW * CELL_PX, miniH * CELL_PX);
        bakeTerrainChunk(cg, cImg, miniWorld, 0, 0, miniW, realmId, {});
        renderHazardFlows(cg, miniWorld, time, 0, 0, miniW - 1, miniH - 1, 1.5, realmId, {});
        renderShorelinesAndWater(cg, miniWorld, time, 0, 0, miniW - 1, miniH - 1, 1.5, realmId, {});
        // Add showcase landmarks & trees cleanly on chunk
        drawLandmark(cg, 27 * CELL_PX, 18 * CELL_PX, 'monolith', realmId, 901, 1.5);

        // Top half of hero: Near LOD 2x crisp zoom (shoreline + plaza + hazard seam)
        const nearH = Math.floor(heroH * 0.56);
        ctx.save();
        ctx.beginPath();
        ctx.rect(rx + 4, heroY, colW - 8, nearH);
        ctx.clip();
        ctx.drawImage(chunkCanvas, 48, 36, Math.floor((colW - 8) / 2), Math.floor(nearH / 2), rx + 4, heroY, colW - 8, nearH);
        ctx.restore();

        // Divider keyline
        ctx.fillStyle = '#120C18';
        ctx.fillRect(rx + 4, heroY + nearH, colW - 8, 3);

        // Bottom half of hero: Mid LOD 1:1 full biome transition (water -> terrace -> plaza -> molten -> mountain)
        const midY = heroY + nearH + 4;
        const midH = heroH - nearH - 4;
        ctx.save();
        ctx.beginPath();
        ctx.rect(rx + 4, midY, colW - 8, midH);
        ctx.clip();
        ctx.drawImage(chunkCanvas, 0, 16, miniW * CELL_PX, miniH * CELL_PX - 32, rx + 4, midY, colW - 8, midH);
        ctx.restore();
      }

      // 2. MACRO MAP LOD STRIP (computeOverviewPixel)
      const mapY = heroY + heroH + 8;
      const ovCanvas = createCanvas(miniW, miniH);
      if (ovCanvas) {
        const og = ovCanvas.getContext('2d');
        const oImg = og.createImageData(miniW, miniH);
        const od = oImg.data;
        for (let oy = 0; oy < miniH; oy++) {
          for (let ox = 0; ox < miniW; ox++) {
            const rgb = computeOverviewPixel(miniWorld, ox, oy, realmId);
            const p = (oy * miniW + ox) * 4;
            od[p] = rgb[0]; od[p + 1] = rgb[1]; od[p + 2] = rgb[2]; od[p + 3] = 255;
          }
        }
        og.putImageData(oImg, 0, 0);
        ctx.fillStyle = '#120C18';
        ctx.fillRect(rx + 3, mapY - 1, colW - 6, mapStripH + 2);
        ctx.drawImage(ovCanvas, 0, 0, miniW, miniH, rx + 4, mapY, colW - 8, mapStripH);
      }

      // 3. SILHOUETTE & MOTIF SPECIMEN BAR (Trees, Monolith, Mountain, Crystal/Reeds, Split Lozenge)
      const barY = mapY + mapStripH + 8;
      ctx.fillStyle = rgbCss(cfg.terrains[3].palRGB[1]);
      ctx.fillRect(rx + 4, barY, colW - 8, swatchStripH);
      ctx.fillStyle = '#120C18';
      ctx.fillRect(rx + 4, barY, colW - 8, 2);

      // Draw crisp 2x specimen silhouettes
      ctx.save();
      ctx.translate(rx + 28, barY + 28);
      ctx.scale(2, 2);
      drawTree(ctx, 0, 0, realmId, 0, 1.2, 2.0);
      drawTree(ctx, 18, 0, realmId, 1, 1.0, 2.0);
      drawLandmark(ctx, 38, 1, 'monolith', realmId, 77, 2.0);
      drawLandmark(ctx, 60, 1, 'mountain', realmId, 88, 2.0);
      if (realmId === 'tide') {
        drawReedFan(ctx, 82, 2, 0, 0);
        drawReedFan(ctx, 90, 1, 1, 0);
      } else {
        drawCrystalShard(ctx, 84, 2, realmId, 0, 0.8);
      }
      drawSplitLozengeCtx(ctx, 108, -2, '#6EE4D2', cfg.terrains[3].palHex[2], true);
      ctx.restore();
    }

    ctx.restore();
  }

  return {
    CELL_PX: CELL_PX,
    REALMS: REALMS,
    REALM_META: REALM_META,
    resolveRealm: resolveRealm,
    getBackdropColor: getBackdropColor,
    getTerrainPalette: getTerrainPalette,
    computeOverviewPixel: computeOverviewPixel,
    bakeTerrainChunk: bakeTerrainChunk,
    renderHazardFlows: renderHazardFlows,
    renderShorelinesAndWater: renderShorelinesAndWater,
    renderMacroAnimated: renderMacroAnimated,
    drawTree: drawTree,
    drawReedFan: drawReedFan,
    drawCrystalShard: drawCrystalShard,
    drawLandmark: drawLandmark,
    renderSwatchAtlas: renderSwatchAtlas
  };
});
