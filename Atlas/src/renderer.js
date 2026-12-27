/**
 * src/renderer.js — Portable Vanilla Canvas 2D Pixel-Art Renderer for Ashen Gorge Atlas.
 *
 * Dual-environment UMD module:
 *   - Browser: window.Atlas.Renderer
 *   - Node.js: module.exports
 * Zero ES modules, zero network calls, zero bundler, zero eval().
 *
 * ============================================================================
 * ARCHITECTURE & COORDINATE EQUATIONS
 * ============================================================================
 * World grid:        1024 x 512 cells (world.w x world.h).
 * Virtual cell size: CELL_PX = 8 world pixels => 8192 x 4096 virtual world px.
 * Camera state:      cam = { x, y, zoom } where (x, y) is viewport center in
 *                    world CELL units and zoom is screen px per world px.
 *                    (At 1280x720, zoom = 1280 / 8192 = 0.15625 fits full map.)
 * Screen transform:
 *   sx = (wx - cam.x * CELL_PX) * zoom + viewW * 0.5
 *   sy = (wy - cam.y * CELL_PX) * zoom + viewH * 0.5
 *   where wx = cellX * CELL_PX, wy = cellY * CELL_PX.
 *
 * ============================================================================
 * CACHING & LOD STRATEGY
 * ============================================================================
 * 1. Macro Overview LOD (zoom < 0.30):
 *    - Pre-baked 1024x512 overviewCanvas (1 px/cell) with NW-SE elevation
 *      hillshading, dark coastlines, stepped cliff ridges, and pixel dither.
 *    - Pre-baked 512x256 territoryCanvas for base faction tint & border rims,
 *      composited with live frame.ownerChanges circles so ownership turnover
 *      reads cleanly without zoom.
 *    - Compact lavaCells index list drives <0.3ms animated magma core pulse.
 * 2. Mid & Close Detail LOD (zoom >= 0.30):
 *    - Lazy LRU chunk cache: CHUNK_CELLS = 64 (512x512 world px per chunk),
 *      MAX_CACHED_CHUNKS = 40 (~40 MB worst-case RGBA, typically 6-16 active).
 *    - Each chunk samples 1-cell world neighbors for seam-free cliff rims,
 *      coastlines, shore glow, and elevation shadows across chunk boundaries.
 *    - Living Magma: reusable offscreen buffer at 2x2 world-px texels (4x4
 *      texels/cell), evaluating Neon's 7-stop quantized volcanic palette and
 *      dual-phase crust advection from lava_crust.png (or procedural fallback).
 *    - Actual W1 sprite sheets reused crisp (imageSmoothingEnabled = false):
 *      towers_sheet, ballista_sheet, anim_braziers, anim_crystals, anim_gears,
 *      anim_pennants (with palette-remapped copies for amber/cobalt/mod teams),
 *      anim_splash, tiles_roads, tiles_terrain, lava_crust.
 *
 * ============================================================================
 * PITFALLS & FUTURE PORT NOTES (Android / Mobile / WebGL)
 * ============================================================================
 * - Always set ctx.imageSmoothingEnabled = false after ANY canvas resize or
 *   transform reset (some browsers reset smoothing flag on canvas.width set).
 * - Structure blueprint spacing in catalog.js places adjacent 2x2 towers 2
 *   cells (16 world px) apart; 80x80 W1 tower sprites have ~32% transparent
 *   padding, so scaling drawSize = max(sw, sh) * 1.48 seats the opaque masonry
 *   footprint flush without overlapping adjacent gates or keeps.
 * - Android / future Kotlin or WebGL2 port: the chunked terrain baking, 7-stop
 *   magma pixel kernel, and draw-layer order map 1:1 to a GL_NEAREST tile
 *   atlas + fragment shader (see ../neon/project/scripts/LavaShader.gdshader).
 *   Keep MAX_CACHED_CHUNKS <= 24 on low-RAM mobile GPUs.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.Renderer = factory(root.Atlas.Catalog);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DefaultCatalog) {
  'use strict';

  const CELL_PX = 8;
  const CHUNK_CELLS = 64;
  const CHUNK_PX = CHUNK_CELLS * CELL_PX; // 512
  const MAX_CACHED_CHUNKS = 40;
  const OVERVIEW_LOD_ZOOM = 0.30;
  const TAU = Math.PI * 2;
  const REALMS = ['tide', 'ember', 'star'];

  function normalizeRealm(name) {
    const s = String(name || 'tide').trim().toLowerCase();
    if (s === 'ember' || s === 'ember_rift' || s === 'emberrift' || s === 'kiln') return 'ember';
    if (s === 'star' || s === 'star_salt' || s === 'starsalt' || s === 'salt') return 'star';
    return 'tide';
  }

  // Neon's approved 7-stop quantized volcanic magma palette (R, G, B)
  const DEFAULT_MAGMA_STOPS = [
    [28, 15, 18],     // 0: cooled obsidian crust       (h < 0.16)
    [69, 18, 15],     // 1: cracked scorched iron       (h < 0.27)
    [153, 31, 10],    // 2: deep crimson magma          (h < 0.42)
    [222, 71, 13],    // 3: vivid lava orange           (h < 0.59)
    [250, 122, 20],   // 4: bright molten amber         (h < 0.75)
    [255, 189, 41],   // 5: hot golden surge            (h < 0.89)
    [255, 240, 148]   // 6: white-yellow core eddy      (h >= 0.89)
  ];

  const TOWER_TYPE_IDX = {
    tower_ballista: 0,
    tower_brazier: 1,
    tower_bastion: 2,
    wall_corner: 2,
    tower_outpost: 3,
    keep: 4,
    tower_ruin: 5,
    tower_spire: 6
  };

  // ---------------------------------------------------------------------------
  // Utility & Color Helpers (pure, deterministic, zero DOM dependency)
  // ---------------------------------------------------------------------------

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function hash2(x, y, seed) {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul((seed || 0) | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function hashInt(x, y, seed) {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul((seed || 0) | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function parseHexRGB(hex, fallback) {
    if (Array.isArray(hex) && hex.length >= 3) return [hex[0] | 0, hex[1] | 0, hex[2] | 0];
    if (typeof hex !== 'string') return fallback || [128, 128, 128];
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
    return fallback || [128, 128, 128];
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

  function shadeRGB(rgb, factor) {
    return [
      clamp((rgb[0] * factor) | 0, 0, 255),
      clamp((rgb[1] * factor) | 0, 0, 255),
      clamp((rgb[2] * factor) | 0, 0, 255)
    ];
  }

  function posmod(n, m) {
    return ((n % m) + m) % m;
  }

  function createOffscreenCanvas(w, h, templateCanvas) {
    if (typeof document !== 'undefined' && document.createElement) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    }
    if (typeof OffscreenCanvas !== 'undefined') {
      return new OffscreenCanvas(w, h);
    }
    if (templateCanvas && typeof templateCanvas.constructor === 'function') {
      try {
        const c = new templateCanvas.constructor(w, h);
        c.width = w;
        c.height = h;
        return c;
      } catch (_e) {
        return null;
      }
    }
    return null;
  }

  function isDrawable(img) {
    if (!img) return false;
    if (typeof img.getContext === 'function') return img.width > 0 && img.height > 0;
    if (img.complete === false) return false;
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    return w > 0 && h > 0;
  }

  function resolveAsset(assets, key) {
    if (!assets) return null;
    const img = assets[key] || assets[key + '.png'] || assets[key.replace(/^anim_|^tiles_|_sheet$/g, '')];
    return isDrawable(img) ? img : null;
  }

  /**
   * Procedural fallback 128x128 Voronoi crack + cooled plate + turbulence buffer
   * matching lava_crust.png channel semantics (R=crack glow, G=plate, B=noise).
   */
  function buildFallbackCrustBuffer() {
    const size = 128;
    const buf = new Uint8ClampedArray(size * size * 4);
    const pts = [];
    for (let i = 0; i < 26; i++) {
      pts.push([
        hash2(i, 17, 901) * size,
        hash2(i, 53, 901) * size,
        hash2(i, 89, 901)
      ]);
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let d1 = 1e9, d2 = 1e9, cellVal = 0.5;
        for (let i = 0; i < pts.length; i++) {
          let dx = Math.abs(x - pts[i][0]);
          let dy = Math.abs(y - pts[i][1]);
          if (dx > size * 0.5) dx = size - dx;
          if (dy > size * 0.5) dy = size - dy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < d1) {
            d2 = d1;
            d1 = d;
            cellVal = pts[i][2];
          } else if (d < d2) {
            d2 = d;
          }
        }
        const edge = d2 - d1;
        const r = clamp(Math.round((1 - clamp(edge / 4.2, 0, 1)) * 255), 0, 255);
        const g = clamp(Math.round((edge > 2.6 ? 0.55 + cellVal * 0.45 : 0.12) * 255), 0, 255);
        const n = 0.5 + 0.32 * Math.sin(x * 0.24 + y * 0.19) + 0.18 * Math.cos(x * 0.13 - y * 0.29);
        const b = clamp(Math.round(n * 255), 0, 255);
        const off = (y * size + x) * 4;
        buf[off] = r;
        buf[off + 1] = g;
        buf[off + 2] = b;
        buf[off + 3] = 255;
      }
    }
    return buf;
  }

  /**
   * Build a palette-remapped copy of anim_pennants.png row 1 (emerald) into any
   * target faction's mid/core/hi colors while preserving crisp black outlines
   * and golden flagpole pixels.
   */
  function buildRecoloredPennantRow(pennantImg, faction, templateCanvas) {
    const w = 288, h = 18;
    const c = createOffscreenCanvas(w, h, templateCanvas);
    if (!c || !isDrawable(pennantImg)) return null;
    const g = c.getContext('2d');
    if (!g) return null;
    g.imageSmoothingEnabled = false;
    // Source row 1 (emerald) has clean green chroma easy to identify & remap
    g.drawImage(pennantImg, 0, 18, w, h, 0, 0, w, h);
    let imgData;
    try {
      imgData = g.getImageData(0, 0, w, h);
    } catch (_e) {
      return c;
    }
    const d = imgData.data;
    const mid = parseHexRGB(faction.mid, [140, 140, 140]);
    const core = parseHexRGB(faction.core, [200, 200, 200]);
    const hi = parseHexRGB(faction.hi, [245, 245, 245]);
    const dark = shadeRGB(mid, 0.58);
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 20) continue;
      const r = d[i], gr = d[i + 1], b = d[i + 2];
      // Cloth pixels in emerald row have green clearly above red
      if (gr > r + 14 && gr > 40) {
        const lum = gr / 255;
        let col;
        if (lum > 0.72) col = hi;
        else if (lum > 0.48) col = core;
        else if (lum > 0.28) col = mid;
        else col = dark;
        d[i] = col[0];
        d[i + 1] = col[1];
        d[i + 2] = col[2];
      }
    }
    g.putImageData(imgData, 0, 0);
    return c;
  }

  /**
   * Bake a data-only mod sprite matrix onto a crisp offscreen canvas.
   * Supports formats:
   *   1. { w, h, palette: ['#hex',...], pixels: [idx,...] | string[] }
   *   2. 2D array of hex strings / null
   */
  function bakeSpriteMatrix(spec, templateCanvas) {
    if (!spec) return null;
    let w = 0, h = 0;
    let grid = null;
    if (Array.isArray(spec) && spec.length > 0 && Array.isArray(spec[0])) {
      h = spec.length;
      w = spec[0].length;
      grid = spec;
    } else if (typeof spec === 'object') {
      if (Array.isArray(spec.pixels) && Array.isArray(spec.pixels[0])) {
        h = spec.pixels.length;
        w = spec.pixels[0].length;
        grid = spec.pixels;
      } else if (Array.isArray(spec.rows)) {
        h = spec.rows.length;
        w = spec.rows[0] ? spec.rows[0].length : 0;
        grid = spec.rows;
      } else if (Array.isArray(spec.pixels) && spec.w > 0 && spec.h > 0) {
        w = spec.w | 0;
        h = spec.h | 0;
      }
    }
    if (w <= 0 || h <= 0 || w > 64 || h > 64) return null;
    const c = createOffscreenCanvas(w, h, templateCanvas);
    if (!c) return null;
    const g = c.getContext('2d');
    if (!g) return null;
    g.imageSmoothingEnabled = false;
    const pal = spec.palette || {};
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let cell;
        if (grid) {
          cell = typeof grid[y] === 'string' ? grid[y][x] : grid[y][x];
        } else {
          cell = spec.pixels[y * w + x];
        }
        if (cell === null || cell === undefined || cell === 0 || cell === '.' || cell === ' ' || cell === '') continue;
        let color = null;
        if (typeof cell === 'string' && cell[0] === '#') {
          color = cell;
        } else if (Array.isArray(pal) && typeof cell === 'number') {
          color = pal[cell];
        } else if (pal && typeof pal === 'object' && pal[cell]) {
          color = pal[cell];
        }
        if (color) {
          g.fillStyle = color;
          g.fillRect(x, y, 1, 1);
        }
      }
    }
    return c;
  }

  // ---------------------------------------------------------------------------
  // Main Renderer Factory
  // ---------------------------------------------------------------------------

  function createRenderer(canvas, assets, catalog, initialModState) {
    const Cat = catalog || DefaultCatalog;
    const mainCtx = canvas ? canvas.getContext('2d') : null;

    let world = null;
    let modState = initialModState || null;
    let currentRealm = 'tide';
    let hasModOverrides = false;
    let activeFrame = null;
    let activeScene = null;
    let activeStructs = null;
    let activeZoom = 1.0;

    function getForge() {
      return (typeof globalThis !== 'undefined' && globalThis.Atlas && globalThis.Atlas.RendererForge) || null;
    }
    function getPrismArt() {
      return (typeof globalThis !== 'undefined' && globalThis.Atlas && globalThis.Atlas.PrismArt) || null;
    }
    function getPrismArch() {
      return (typeof globalThis !== 'undefined' && globalThis.Atlas && globalThis.Atlas.PrismArch) || null;
    }
    function getPrismFX() {
      return (typeof globalThis !== 'undefined' && globalThis.Atlas && globalThis.Atlas.PrismFX) || null;
    }
    function getBackdropHex() {
      const PA = getPrismArt();
      if (PA && PA.getBackdropColor) return PA.getBackdropColor(currentRealm);
      if (currentRealm === 'ember') return '#1A111C';
      if (currentRealm === 'star') return '#0B0C1B';
      return '#112529';
    }

    // Resolved runtime tables (rebuilt on setModState)
    let terrainPalettes = [];   // [tid] => { overviewRGB, palRGB[4], palHex[4] }
    let magmaStops = DEFAULT_MAGMA_STOPS;
    let factionTable = [];      // [fid] => resolved faction object with RGB arrays
    let factionByKey = {};
    let particleCfg = {
      enabled: true,
      ashDensity: 1.0,
      emberDensity: 1.0,
      speed: 1.0,
      ashRGB: [194, 189, 184],
      emberHotRGB: [255, 232, 110],
      emberCoolRGB: [255, 108, 30]
    };

    // Caches
    let overviewCanvas = null;
    let overviewCtx = null;
    let overviewImgData = null;

    let territoryCanvas = null;
    let territoryCtx = null;
    let territoryScale = 2; // 512x256 for 1024x512 world

    // Lazy LRU chunk map: key = "cx,cy" -> { canvas, lastUsed }
    const chunkCache = new Map();
    let frameCounter = 0;

    // Reusable living lava buffer (2x2 world-px texels)
    let lavaCanvas = null;
    let lavaCtx = null;
    let lavaImgData = null;
    let lavaBufW = 0;
    let lavaBufH = 0;

    // Extracted lava_crust 128x128 RGBA data
    let crustData = null;
    let crustFromAsset = false;

    // Recolored pennant cache: fid -> offscreen 288x18 canvas
    const pennantCache = new Map();

    // Baked mod sprite matrices: key -> offscreen canvas
    const spriteMatrixCache = new Map();

    // Pre-indexed lava cell coordinates for fast macro glow & volcanic ember spawning
    let lavaCells = [];        // Int32Array or Array of packed (y << 12) | x
    let emberAnchors = [];     // deterministic subset of lava cells for rising embers
    let ashSeeds = [];         // deterministic drifting ash motes
    let emberSeeds = [];       // deterministic rising embers

    // Telemetry stats
    const stats = {
      cachedChunks: 0,
      draws: 0,
      mode: 'idle',
      overviewUpdates: 0
    };

    // -------------------------------------------------------------------------
    // Palette, Faction & Mod Resolution
    // -------------------------------------------------------------------------

    function rebuildResolvedTables() {
      const palOv = (modState && modState.paletteOverrides) || {};
      hasModOverrides = Object.keys(palOv).length > 0;
      terrainPalettes = [];
      for (let i = 0; i < Cat.TERRAINS.length; i++) {
        const t = Cat.TERRAINS[i];
        const ov = palOv[t.key] || palOv[String(t.id)] || palOv[t.id];
        let palHex = t.palette.slice();
        let overviewHex = t.overview;
        if (ov) {
          if (typeof ov === 'string') {
            overviewHex = ov;
            const base = parseHexRGB(ov);
            palHex = [
              rgbCss(shadeRGB(base, 0.72)),
              rgbCss(shadeRGB(base, 0.90)),
              rgbCss(base),
              rgbCss(shadeRGB(base, 1.22))
            ];
          } else if (Array.isArray(ov) && ov.length >= 3) {
            palHex = ov.slice();
            overviewHex = ov[Math.min(2, ov.length - 1)];
          } else if (typeof ov === 'object') {
            if (Array.isArray(ov.palette) && ov.palette.length >= 3) palHex = ov.palette.slice();
            if (ov.overview) overviewHex = ov.overview;
            else if (Array.isArray(ov.palette)) overviewHex = ov.palette[Math.min(2, ov.palette.length - 1)];
          }
        }
        terrainPalettes[i] = {
          overviewRGB: parseHexRGB(overviewHex, [100, 100, 100]),
          palHex: palHex,
          palRGB: palHex.map(function (h) { return parseHexRGB(h); })
        };
      }

      // Magma 7-stop palette override support (accepts 7-stop magmaStops OR 3..8-stop lava palette!)
      if (palOv.magmaStops && Array.isArray(palOv.magmaStops) && palOv.magmaStops.length >= 7) {
        magmaStops = palOv.magmaStops.map(function (c) { return parseHexRGB(c); });
      } else if (palOv.lava && Array.isArray(palOv.lava) && palOv.lava.length >= 3) {
        const src = palOv.lava.map(function (c) { return parseHexRGB(c); });
        if (src.length >= 7) {
          magmaStops = src.slice(0, 7);
        } else {
          // Resample 3..6 mod lava stops cleanly into 7 volcanic stops
          magmaStops = [];
          for (let s = 0; s < 7; s++) {
            const pos = (s / 6) * (src.length - 1);
            const i0 = Math.floor(pos);
            const i1 = Math.min(src.length - 1, i0 + 1);
            magmaStops.push(lerpRGB(src[i0], src[i1], pos - i0));
          }
        }
      } else {
        magmaStops = DEFAULT_MAGMA_STOPS;
      }

      // Factions (catalog base + modState overrides/additions)
      factionTable = [];
      factionByKey = {};
      for (let i = 0; i < Cat.FACTIONS.length; i++) {
        const f = Cat.FACTIONS[i];
        const entry = Object.assign({}, f, {
          edgeRGB: parseHexRGB(f.edge, [20, 20, 25]),
          midRGB: parseHexRGB(f.mid, [90, 95, 110]),
          coreRGB: parseHexRGB(f.core, [150, 160, 175]),
          hiRGB: parseHexRGB(f.hi, [220, 230, 240])
        });
        factionTable[f.id] = entry;
        factionByKey[f.key] = entry;
      }
      if (modState && modState.factions) {
        const list = Array.isArray(modState.factions)
          ? modState.factions
          : Object.values(modState.factions);
        for (let i = 0; i < list.length; i++) {
          const mf = list[i];
          if (!mf || typeof mf !== 'object') continue;
          const fid = typeof mf.id === 'number' ? mf.id : factionTable.length;
          const prev = factionTable[fid] || factionTable[0];
          const merged = Object.assign({}, prev, mf, { id: fid });
          merged.edgeRGB = parseHexRGB(merged.edge, prev.edgeRGB);
          merged.midRGB = parseHexRGB(merged.mid, prev.midRGB);
          merged.coreRGB = parseHexRGB(merged.core, prev.coreRGB);
          merged.hiRGB = parseHexRGB(merged.hi, prev.hiRGB);
          if (mf.insigniaMatrix) {
            const bakedIns = bakeSpriteMatrix(mf.insigniaMatrix, canvas);
            if (bakedIns) merged.insigniaCanvas = bakedIns;
          }
          factionTable[fid] = merged;
          if (merged.key) factionByKey[merged.key] = merged;
        }
      }

      // Particles mod config (supports both normalized density/speed AND mod_loader ashCount/emberCount/emberHot/emberCool)
      const pMod = (modState && modState.particles) || {};
      const ashDens = typeof pMod.ashCount === 'number'
        ? clamp(pMod.ashCount / 96, 0, 4)
        : (typeof pMod.ashDensity === 'number' ? clamp(pMod.ashDensity, 0, 4) : (typeof pMod.density === 'number' ? clamp(pMod.density, 0, 4) : 1.0));
      const embDens = typeof pMod.emberCount === 'number'
        ? clamp(pMod.emberCount / 90, 0, 4)
        : (typeof pMod.emberDensity === 'number' ? clamp(pMod.emberDensity, 0, 4) : (typeof pMod.density === 'number' ? clamp(pMod.density, 0, 4) : 1.0));
      const spdVal = typeof pMod.speed === 'number' ? clamp(pMod.speed, 0.1, 4)
        : (typeof pMod.ashSpeed === 'number' ? clamp(pMod.ashSpeed, 0.1, 4) : (typeof pMod.emberSpeed === 'number' ? clamp(pMod.emberSpeed, 0.1, 4) : 1.0));
      particleCfg = {
        enabled: pMod.enabled !== false,
        ashDensity: ashDens,
        emberDensity: embDens,
        ashAlpha: typeof pMod.ashAlpha === 'number' ? clamp(pMod.ashAlpha, 0, 1) : 1.0,
        speed: spdVal,
        ashSpeed: typeof pMod.ashSpeed === 'number' ? clamp(pMod.ashSpeed, 0.1, 4) : spdVal,
        emberSpeed: typeof pMod.emberSpeed === 'number' ? clamp(pMod.emberSpeed, 0.1, 4) : spdVal,
        ashRGB: pMod.ashColor ? parseHexRGB(pMod.ashColor) : [196, 190, 184],
        emberHotRGB: (pMod.emberHot || pMod.emberHotColor) ? parseHexRGB(pMod.emberHot || pMod.emberHotColor) : (pMod.emberColor ? parseHexRGB(pMod.emberColor) : [255, 232, 112]),
        emberCoolRGB: (pMod.emberCool || pMod.emberCoolColor) ? parseHexRGB(pMod.emberCool || pMod.emberCoolColor) : (pMod.emberColor ? shadeRGB(parseHexRGB(pMod.emberColor), 0.72) : [255, 108, 30])
      };

      // Bake custom mod sprite matrices
      spriteMatrixCache.clear();
      if (modState && modState.spriteMatrices && typeof modState.spriteMatrices === 'object') {
        const keys = Object.keys(modState.spriteMatrices);
        for (let i = 0; i < keys.length; i++) {
          const baked = bakeSpriteMatrix(modState.spriteMatrices[keys[i]], canvas);
          if (baked) spriteMatrixCache.set(keys[i], baked);
        }
      }

      pennantCache.clear();
    }

    function getFaction(ownerId) {
      if (typeof ownerId === 'string' && factionByKey[ownerId]) return factionByKey[ownerId];
      return factionTable[ownerId | 0] || factionTable[0];
    }

    function ensureCrustData() {
      if (crustFromAsset && crustData) return crustData;
      const img = resolveAsset(assets, 'lava_crust');
      if (img) {
        const c = createOffscreenCanvas(128, 128, canvas);
        if (c) {
          const g = c.getContext('2d');
          if (g) {
            g.imageSmoothingEnabled = false;
            g.drawImage(img, 0, 0, 128, 128);
            try {
              crustData = g.getImageData(0, 0, 128, 128).data;
              crustFromAsset = true;
              return crustData;
            } catch (_e) {
              // Tainted canvas fallback
            }
          }
        }
      }
      if (!crustData) {
        crustData = buildFallbackCrustBuffer();
      }
      return crustData;
    }

    // -------------------------------------------------------------------------
    // World Indexing & Particle Seed Initialization
    // -------------------------------------------------------------------------

    function rebuildLavaIndex() {
      lavaCells = [];
      emberAnchors = [];
      if (!world) return;
      const W = world.w, H = world.h, ter = world.terrain;
      for (let y = 0; y < H; y++) {
        const row = y * W;
        for (let x = 0; x < W; x++) {
          if (ter[row + x] === 14) {
            lavaCells.push((y << 12) | x);
          }
        }
      }
      // Sample up to 140 deterministic lava cells for rising ember anchors
      const step = Math.max(1, (lavaCells.length / 140) | 0);
      for (let i = 0; i < lavaCells.length; i += step) {
        const packed = lavaCells[i];
        emberAnchors.push([packed & 4095, packed >>> 12]);
      }
      rebuildParticleSeeds();
    }

    function rebuildParticleSeeds() {
      const seed = (world && world.seed) || 20261201;
      ashSeeds = [];
      const ashCount = 96;
      for (let i = 0; i < ashCount; i++) {
        ashSeeds.push({
          x: hash2(i, 1, seed + 91) * 1280,
          y: hash2(i, 2, seed + 91) * 720,
          vx: -18 + hash2(i, 3, seed + 91) * 11,
          vy: 6 + hash2(i, 4, seed + 91) * 12,
          sz: hash2(i, 5, seed + 91) > 0.72 ? 2 : 1,
          a: 0.24 + hash2(i, 6, seed + 91) * 0.34,
          ph: hash2(i, 7, seed + 91) * TAU
        });
      }
      emberSeeds = [];
      const emberCount = 90;
      const nAnchors = emberAnchors.length;
      for (let i = 0; i < emberCount; i++) {
        let ox = 690 * CELL_PX, oy = 268 * CELL_PX;
        if (nAnchors > 0) {
          const idx = (hash2(i, 11, seed + 211) * nAnchors) | 0;
          ox = (emberAnchors[idx][0] + hash2(i, 12, seed + 211) * 4 - 2) * CELL_PX;
          oy = (emberAnchors[idx][1] + hash2(i, 13, seed + 211) * 4 - 2) * CELL_PX;
        }
        emberSeeds.push({
          ox: ox,
          oy: oy,
          life: 1.8 + hash2(i, 14, seed + 211) * 2.2,
          ph: hash2(i, 15, seed + 211) * 10.0,
          vx: -14 + hash2(i, 16, seed + 211) * 24,
          vy: -42 + hash2(i, 17, seed + 211) * 22,
          hot: hash2(i, 18, seed + 211) > 0.42
        });
      }
    }

    // -------------------------------------------------------------------------
    // Overview Canvas (1024 x 512) & Base Territory Overlay (512 x 256)
    // -------------------------------------------------------------------------

    function computeOverviewPixel(x, y) {
      const PA = getPrismArt();
      if (PA && PA.computeOverviewPixel) {
        return PA.computeOverviewPixel(world, x, y, currentRealm, {
          terrainPalettes: terrainPalettes,
          magmaStops: magmaStops,
          hasModOverrides: hasModOverrides,
          modState: modState
        });
      }
      const W = world.w, H = world.h;
      const idx = y * W + x;
      const tid = world.terrain[idx];
      const elev = world.elevation[idx];
      const pal = terrainPalettes[tid] || terrainPalettes[0];

      // Neighbor lookups (clamped to world edge)
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < W - 1 ? x + 1 : W - 1;
      const ym = y > 0 ? y - 1 : 0;
      const yp = y < H - 1 ? y + 1 : H - 1;

      const tL = world.terrain[y * W + xm];
      const tR = world.terrain[y * W + xp];
      const tU = world.terrain[ym * W + x];
      const tD = world.terrain[yp * W + x];

      // Deep / shallow water styling with crisp coastal shelf & depth gradient
      if (tid === 0 || tid === 1) {
        const edgeDist = Math.min(x, y, W - 1 - x, H - 1 - y);
        let rgb = pal.overviewRGB.slice();
        if (tid === 0 || edgeDist < 3) {
          // Deep ocean bathymetry shading (smoothly fades to backdrop #0c1d2e near world border)
          rgb = terrainPalettes[0].overviewRGB.slice();
          const depthF = 0.78 + (elev / 48) * 0.28;
          rgb = shadeRGB(rgb, depthF);
          const wave = hashInt(x >> 1, y, 31) & 7;
          if (wave === 0) rgb = shadeRGB(rgb, 1.07);
          if (edgeDist < 16) {
            rgb = lerpRGB([12, 29, 46], rgb, edgeDist / 16);
          }
        } else {
          // Shallow water bright coastal halo next to land
          const nearLand = (tL > 1 || tR > 1 || tU > 1 || tD > 1);
          if (nearLand) {
            rgb = lerpRGB(rgb, [130, 206, 218], 0.38);
          }
        }
        return rgb;
      }

      // Molten lava: glowing volcanic gradient driven by lavaFlow distance-inward
      if (tid === 14) {
        const flow = world.lavaFlow ? world.lavaFlow[idx] / 255 : 0.6;
        const n = hash2(x, y, 409) * 0.16;
        const h = clamp(0.28 + flow * 0.68 + n - 0.08, 0, 1);
        return sampleMagmaStop(h);
      }

      // Land pixel with pixel-cluster noise + NW-SE hillshade relief
      const hNoise = hash2(x, y, 73);
      const baseRGB = hNoise > 0.68 ? pal.palRGB[Math.min(3, pal.palRGB.length - 1)]
        : hNoise < 0.24 ? pal.palRGB[0]
          : pal.overviewRGB;

      const eL = world.elevation[y * W + xm];
      const eR = world.elevation[y * W + xp];
      const eU = world.elevation[ym * W + x];
      const eD = world.elevation[yp * W + x];
      // NW sun directional slope
      const slope = ((eL - eR) + (eU - eD)) * 0.011;
      let shade = clamp(1.0 + slope, 0.66, 1.32);

      // Extra alpine relief contrast on mountain & snow peaks
      if (tid === 12 || tid === 13) {
        shade = clamp(1.0 + slope * 1.9, 0.52, 1.38);
      }

      let rgb = shadeRGB(baseRGB, shade);

      // Crisp dark 1px coastline rim where land meets water
      const touchesWater = (tL <= 1 || tR <= 1 || tU <= 1 || tD <= 1);
      if (touchesWater) {
        rgb = shadeRGB(rgb, 0.44);
      } else if (tL === 14 || tR === 14 || tU === 14 || tD === 14) {
        // Warm molten shore glow onto basalt/scorch banks around lava gorge
        rgb = lerpRGB(rgb, [235, 96, 22], 0.36);
      } else if (elev - eD >= 18 || elev - eR >= 20) {
        // Crisp dark south/east cliff shadow edge
        rgb = shadeRGB(rgb, 0.56);
      }

      // Subtle resource glint dots on overview (crystals, gold)
      const res = world.resource[idx];
      if (res === 5) rgb = [85, 245, 232];
      else if (res === 7) rgb = [250, 212, 82];

      return rgb;
    }

    function updateOverviewRect(x0, y0, x1, y1) {
      if (!world) return;
      const W = world.w, H = world.h;
      if (!overviewCanvas) {
        overviewCanvas = createOffscreenCanvas(W, H, canvas);
        if (!overviewCanvas) return;
        overviewCtx = overviewCanvas.getContext('2d');
        overviewImgData = overviewCtx.createImageData(W, H);
      }
      x0 = clamp((x0 | 0) - 1, 0, W - 1);
      y0 = clamp((y0 | 0) - 1, 0, H - 1);
      x1 = clamp((x1 | 0) + 1, 0, W - 1);
      y1 = clamp((y1 | 0) + 1, 0, H - 1);

      const data = overviewImgData.data;
      for (let y = y0; y <= y1; y++) {
        const rowOff = y * W;
        for (let x = x0; x <= x1; x++) {
          const rgb = computeOverviewPixel(x, y);
          const p = (rowOff + x) * 4;
          data[p] = rgb[0];
          data[p + 1] = rgb[1];
          data[p + 2] = rgb[2];
          data[p + 3] = 255;
        }
      }
      overviewCtx.putImageData(overviewImgData, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
      stats.overviewUpdates++;
    }

    function updateTerritoryOverlayRect(x0, y0, x1, y1) {
      if (!world) return;
      const W = world.w, H = world.h;
      const tw = (W / territoryScale) | 0;
      const th = (H / territoryScale) | 0;
      if (!territoryCanvas) {
        territoryCanvas = createOffscreenCanvas(tw, th, canvas);
        if (!territoryCanvas) return;
        territoryCtx = territoryCanvas.getContext('2d');
      }
      const tx0 = clamp(((x0 - 2) / territoryScale) | 0, 0, tw - 1);
      const ty0 = clamp(((y0 - 2) / territoryScale) | 0, 0, th - 1);
      const tx1 = clamp(((x1 + 2) / territoryScale) | 0, 0, tw - 1);
      const ty1 = clamp(((y1 + 2) / territoryScale) | 0, 0, th - 1);
      const rw = tx1 - tx0 + 1;
      const rh = ty1 - ty0 + 1;
      const img = territoryCtx.createImageData(rw, rh);
      const d = img.data;
      const own = world.owner;
      const ter = world.terrain;

      for (let ty = ty0; ty <= ty1; ty++) {
        const wy = ty * territoryScale;
        for (let tx = tx0; tx <= tx1; tx++) {
          const wx = tx * territoryScale;
          const idx = wy * W + wx;
          const t = ter[idx];
          const o = own[idx];
          if (o <= 0 || t === 0 || t === 14) continue;
          const fac = getFaction(o);
          // Subtle frontier border ONLY where two active factions meet (never harsh neon coastlines!)
          const oL = wx >= territoryScale ? own[wy * W + (wx - territoryScale)] : o;
          const oR = wx + territoryScale < W ? own[wy * W + (wx + territoryScale)] : o;
          const oU = wy >= territoryScale ? own[(wy - territoryScale) * W + wx] : o;
          const oD = wy + territoryScale < H ? own[(wy + territoryScale) * W + wx] : o;
          const isFrontier = (oL > 0 && oL !== o) || (oR > 0 && oR !== o) || (oU > 0 && oU !== o) || (oD > 0 && oD !== o);
          const p = ((ty - ty0) * rw + (tx - tx0)) * 4;
          const rgb = isFrontier ? fac.coreRGB : fac.midRGB;
          d[p] = rgb[0];
          d[p + 1] = rgb[1];
          d[p + 2] = rgb[2];
          d[p + 3] = isFrontier ? 108 : 42;
        }
      }
      territoryCtx.putImageData(img, tx0, ty0);
    }

    // -------------------------------------------------------------------------
    // Chunked Detail Terrain Baking (64x64 cells = 512x512 world px)
    // -------------------------------------------------------------------------

    function sampleMagmaStop(h) {
      if (h < 0.16) return magmaStops[0];
      if (h < 0.27) return magmaStops[1];
      if (h < 0.42) return magmaStops[2];
      if (h < 0.59) return magmaStops[3];
      if (h < 0.75) return magmaStops[4];
      if (h < 0.89) return magmaStops[5];
      return magmaStops[6];
    }

    function bakeTerrainChunk(cx, cy) {
      const c = createOffscreenCanvas(CHUNK_PX, CHUNK_PX, canvas);
      if (!c) return null;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      const img = g.createImageData(CHUNK_PX, CHUNK_PX);
      const data = img.data;

      const W = world.w, H = world.h;
      const ter = world.terrain;
      const elv = world.elevation;
      const res = world.resource;
      const xStart = cx * CHUNK_CELLS;
      const yStart = cy * CHUNK_CELLS;
      const seed = world.seed || 20261201;

      // Helper to write a 2x2 crisp pixel-art block inside the 512x512 chunk ImageData
      function setPx2(px, py, r, gr, b) {
        if (px < 0 || py < 0 || px >= CHUNK_PX - 1 || py >= CHUNK_PX - 1) return;
        const p0 = (py * CHUNK_PX + px) * 4;
        const p1 = p0 + 4;
        const p2 = p0 + CHUNK_PX * 4;
        const p3 = p2 + 4;
        data[p0] = r; data[p0 + 1] = gr; data[p0 + 2] = b; data[p0 + 3] = 255;
        data[p1] = r; data[p1 + 1] = gr; data[p1 + 2] = b; data[p1 + 3] = 255;
        data[p2] = r; data[p2 + 1] = gr; data[p2 + 2] = b; data[p2 + 3] = 255;
        data[p3] = r; data[p3 + 1] = gr; data[p3 + 2] = b; data[p3 + 3] = 255;
      }

      function setPx1(px, py, r, gr, b) {
        if (px < 0 || py < 0 || px >= CHUNK_PX || py >= CHUNK_PX) return;
        const p = (py * CHUNK_PX + px) * 4;
        data[p] = r; data[p + 1] = gr; data[p + 2] = b; data[p + 3] = 255;
      }

      // Pass 1: PrismArt 3-realm terrain & shoreline baker (when loaded)
      const PA = getPrismArt();
      if (PA && PA.bakeTerrainChunk) {
        const handled = PA.bakeTerrainChunk(g, img, world, cx, cy, CHUNK_CELLS, currentRealm, {
          terrainPalettes: terrainPalettes,
          magmaStops: magmaStops,
          hasModOverrides: hasModOverrides,
          modState: modState,
          chunkPx: CHUNK_PX,
          cellPx: CELL_PX
        });
        if (handled) return c;
      }

      // Fallback Pass 1: Crisp 2x2 pixel-cluster terrain surface + relief shading + shore glow
      for (let ly = 0; ly < CHUNK_CELLS; ly++) {
        const wy = yStart + ly;
        if (wy >= H) break;
        const rowOff = wy * W;
        const py0 = ly * CELL_PX;
        for (let lx = 0; lx < CHUNK_CELLS; lx++) {
          const wx = xStart + lx;
          if (wx >= W) break;
          const idx = rowOff + wx;
          const tid = ter[idx];
          const el = elv[idx];
          const pal = terrainPalettes[tid] || terrainPalettes[0];
          const pRGB = pal.palRGB;
          const px0 = lx * CELL_PX;

          // Neighbor info for transitions, coastlines, cliffs, and lava glow
          const tL = wx > 0 ? ter[idx - 1] : tid;
          const tR = wx < W - 1 ? ter[idx + 1] : tid;
          const tU = wy > 0 ? ter[idx - W] : tid;
          const tD = wy < H - 1 ? ter[idx + W] : tid;
          const eL = wx > 0 ? elv[idx - 1] : el;
          const eR = wx < W - 1 ? elv[idx + 1] : el;
          const eU = wy > 0 ? elv[idx - W] : el;
          const eD = wy < H - 1 ? elv[idx + W] : el;

          const slope = ((eL - eR) + (eU - eD)) * 0.008;
          const baseShade = clamp(1.0 + slope, 0.74, 1.24);

          // Lava cells get dark obsidian underlayer (living magma draws live on top!)
          if (tid === 14) {
            for (let sy = 0; sy < CELL_PX; sy += 2) {
              for (let sx = 0; sx < CELL_PX; sx += 2) {
                setPx2(px0 + sx, py0 + sy, 42, 14, 12);
              }
            }
            continue;
          }

          // Check 1-cell & 2-cell proximity to lava for warm stepped Neon volcanic rim glow!
          const adjLavaL = (tL === 14);
          const adjLavaR = (tR === 14);
          const adjLavaU = (tU === 14);
          const adjLavaD = (tD === 14);
          const adjLava = adjLavaL || adjLavaR || adjLavaU || adjLavaD;
          const farLavaL = !adjLava && wx > 1 && ter[idx - 2] === 14;
          const farLavaR = !adjLava && wx < W - 2 && ter[idx + 2] === 14;
          const farLavaU = !adjLava && wy > 1 && ter[idx - W * 2] === 14;
          const farLavaD = !adjLava && wy < H - 2 && ter[idx + W * 2] === 14;
          const nearLava2 = farLavaL || farLavaR || farLavaU || farLavaD;

          // Render 4x4 sub-clusters of 2x2 crisp pixels per 8x8 cell
          for (let cy2 = 0; cy2 < 4; cy2++) {
            for (let cx2 = 0; cx2 < 4; cx2++) {
              const gx = wx * 4 + cx2;
              const gy = wy * 4 + cy2;
              const h = hashInt(gx, gy, seed + tid * 31) & 255;

              let ci = 1;
              if (tid === 15) {
                // Ruins Plaza: crisp dressed stone flagstones with mortar lines
                const mortar = (cy2 === 0 || (cx2 === 0 && ((wy + wx) & 1) === 0) || (cx2 === 2 && ((wy + wx) & 1) === 1));
                ci = mortar ? 0 : (h > 200 ? 3 : h > 90 ? 2 : 1);
              } else if (tid === 0 || tid === 1) {
                // Water horizontal subtle banding
                ci = ((gx + gy * 3) & 7) === 0 ? 2 : (h < 60 ? 0 : 1);
              } else if (tid === 12 || tid === 13) {
                // Mountain / Snow faceted ridges
                const facet = (cx2 + cy2) < 4;
                ci = facet ? (h > 110 ? 3 : 2) : (h > 160 ? 1 : 0);
              } else {
                // Organic Neon-style pixel cluster dithering
                if (h < 42) ci = 0;
                else if (h < 146) ci = 1;
                else if (h < 224) ci = 2;
                else ci = Math.min(3, pRGB.length - 1);
              }

              let col = shadeRGB(pRGB[ci] || pRGB[1], baseShade);

              // Organic pixel-cluster dither blend along land-to-land biome borders (prevents harsh straight lines!)
              if (tid > 1 && tid !== 12 && tid !== 15) {
                let blendTid = -1;
                if (cx2 === 0 && tL !== tid && tL > 1 && tL !== 14 && (h & 3) === 0) blendTid = tL;
                else if (cx2 === 3 && tR !== tid && tR > 1 && tR !== 14 && (h & 3) === 1) blendTid = tR;
                else if (cy2 === 0 && tU !== tid && tU > 1 && tU !== 14 && (h & 3) === 2) blendTid = tU;
                else if (cy2 === 3 && tD !== tid && tD > 1 && tD !== 14 && (h & 3) === 3) blendTid = tD;
                if (blendTid >= 0 && terrainPalettes[blendTid]) {
                  const bp = terrainPalettes[blendTid].palRGB;
                  col = shadeRGB(bp[ci % bp.length] || bp[1], baseShade);
                }
              }

              // Subtle scorched glowing cracks on scorch terrain
              if (tid === 10 && h > 246) {
                col = [235, 92, 18];
              }
              // Jade flecks on jade shelf
              if (tid === 9 && h > 244) {
                col = [78, 198, 186];
              }
              // Marsh murky puddles
              if (tid === 5 && h < 34) {
                col = [28, 62, 68];
              }

              // Warm stepped volcanic rim glow bleeding from molten lava onto scorch & basalt cliffs!
              if (adjLava) {
                let glow = 0;
                if (adjLavaL) glow = Math.max(glow, cx2 === 0 ? 0.68 : cx2 === 1 ? 0.42 : cx2 === 2 ? 0.22 : 0.10);
                if (adjLavaR) glow = Math.max(glow, cx2 === 3 ? 0.68 : cx2 === 2 ? 0.42 : cx2 === 1 ? 0.22 : 0.10);
                if (adjLavaU) glow = Math.max(glow, cy2 === 0 ? 0.68 : cy2 === 1 ? 0.42 : cy2 === 2 ? 0.22 : 0.10);
                if (adjLavaD) glow = Math.max(glow, cy2 === 3 ? 0.68 : cy2 === 2 ? 0.42 : cy2 === 1 ? 0.22 : 0.10);
                if (glow > 0) {
                  const rimCol = glow > 0.50 ? [252, 118, 24] : [214, 62, 16];
                  col = lerpRGB(col, rimCol, glow);
                }
              } else if (nearLava2) {
                let glow2 = 0;
                if (farLavaL && cx2 <= 1) glow2 = Math.max(glow2, cx2 === 0 ? 0.20 : 0.10);
                if (farLavaR && cx2 >= 2) glow2 = Math.max(glow2, cx2 === 3 ? 0.20 : 0.10);
                if (farLavaU && cy2 <= 1) glow2 = Math.max(glow2, cy2 === 0 ? 0.20 : 0.10);
                if (farLavaD && cy2 >= 2) glow2 = Math.max(glow2, cy2 === 3 ? 0.20 : 0.10);
                if (glow2 > 0) {
                  col = lerpRGB(col, [186, 52, 16], glow2);
                }
              }

              setPx2(px0 + cx2 * 2, py0 + cy2 * 2, col[0], col[1], col[2]);
            }
          }

          // Crisp 1px coastline dark rim + shallow highlight
          if (tid > 1) {
            if (tD <= 1) {
              for (let sx = 0; sx < CELL_PX; sx++) {
                setPx1(px0 + sx, py0 + CELL_PX - 1, 18, 22, 28);
                setPx1(px0 + sx, py0 + CELL_PX - 2, 46, 50, 56);
              }
            }
            if (tU <= 1) {
              for (let sx = 0; sx < CELL_PX; sx++) setPx1(px0 + sx, py0, 22, 26, 32);
            }
            if (tL <= 1) {
              for (let sy = 0; sy < CELL_PX; sy++) setPx1(px0, py0 + sy, 22, 26, 32);
            }
            if (tR <= 1) {
              for (let sy = 0; sy < CELL_PX; sy++) setPx1(px0 + CELL_PX - 1, py0 + sy, 18, 22, 28);
            }
          }

          // Crisp obsidian cliff rim facing molten lava
          if (tid !== 14 && adjLava) {
            if (adjLavaD) {
              for (let sx = 0; sx < CELL_PX; sx++) {
                setPx1(px0 + sx, py0 + CELL_PX - 1, 20, 10, 12);
                setPx1(px0 + sx, py0 + CELL_PX - 2, 56, 26, 22);
              }
            }
            if (adjLavaU) {
              for (let sx = 0; sx < CELL_PX; sx++) setPx1(px0 + sx, py0, 24, 12, 14);
            }
            if (adjLavaL) {
              for (let sy = 0; sy < CELL_PX; sy++) setPx1(px0, py0 + sy, 24, 12, 14);
            }
            if (adjLavaR) {
              for (let sy = 0; sy < CELL_PX; sy++) setPx1(px0 + CELL_PX - 1, py0 + sy, 20, 10, 12);
            }
          }

          // Stepped cliff relief edges where elevation drops sharply
          if (tid > 1 && el - eD >= 14 && tD !== 14) {
            for (let sx = 0; sx < CELL_PX; sx++) {
              setPx1(px0 + sx, py0 + CELL_PX - 1, 16, 18, 24);
              setPx1(px0 + sx, py0 + CELL_PX - 2, 48, 52, 62);
              setPx1(px0 + sx, py0 + CELL_PX - 3, 78, 84, 96);
            }
          }
          if (tid > 1 && el - eR >= 16 && tR !== 14) {
            for (let sy = 0; sy < CELL_PX; sy++) {
              setPx1(px0 + CELL_PX - 1, py0 + sy, 20, 22, 28);
            }
          }
          // Subtle cast shadow onto lower cell below a cliff
          if (tid > 1 && eU - el >= 14) {
            for (let sx = 0; sx < CELL_PX; sx++) {
              const pA = (py0 * CHUNK_PX + px0 + sx) * 4;
              const pB = ((py0 + 1) * CHUNK_PX + px0 + sx) * 4;
              data[pA] = (data[pA] * 0.58) | 0;
              data[pA + 1] = (data[pA + 1] * 0.58) | 0;
              data[pA + 2] = (data[pA + 2] * 0.62) | 0;
              data[pB] = (data[pB] * 0.78) | 0;
              data[pB + 1] = (data[pB + 1] * 0.78) | 0;
              data[pB + 2] = (data[pB + 2] * 0.80) | 0;
            }
          }
        }
      }

      g.putImageData(img, 0, 0);

      // Pass 2: Crisp pixel-art trees, mountain peaks, and static resource deposits
      for (let ly = 0; ly < CHUNK_CELLS; ly++) {
        const wy = yStart + ly;
        if (wy >= H) break;
        const rowOff = wy * W;
        const py = ly * CELL_PX;
        for (let lx = 0; lx < CHUNK_CELLS; lx++) {
          const wx = xStart + lx;
          if (wx >= W) break;
          const idx = rowOff + wx;
          const tid = ter[idx];
          const rid = res[idx];
          const px = lx * CELL_PX;
          const h = hash2(wx, wy, seed + 419);

          // Woodland pixel pine/oak canopy clusters with organic varied spacing, dark outline & drop shadow
          if (tid === 4 && h > 0.42) {
            const ox = ((hashInt(wx, wy, 17) % 5) - 2);
            const oy = ((hashInt(wx, wy, 29) % 5) - 2);
            const tx = px + 4 + ox;
            const ty = py + 4 + oy;
            const isAshPine = wx > 540; // Khar-Vesh darker hardy pines vs Vaelora lush greens
            const bigTree = h > 0.78;
            // Soft cast shadow
            g.fillStyle = 'rgba(8, 12, 16, 0.44)';
            g.fillRect(tx - (bigTree ? 3 : 2), ty + 2, bigTree ? 8 : 6, 3);
            // Dark crisp tree silhouette outline
            g.fillStyle = isAshPine ? '#0d1215' : '#0a190e';
            if (bigTree) {
              g.fillRect(tx - 4, ty - 2, 9, 5);
              g.fillRect(tx - 3, ty - 5, 7, 3);
              g.fillRect(tx - 1, ty - 6, 3, 1);
            } else {
              g.fillRect(tx - 3, ty - 2, 7, 5);
              g.fillRect(tx - 2, ty - 4, 5, 2);
            }
            // Trunk speck
            g.fillStyle = '#3b281c';
            g.fillRect(tx, ty + 2, 1, 2);
            // Deep & mid foliage layers
            g.fillStyle = isAshPine ? '#1f302a' : '#1d4522';
            g.fillRect(tx - (bigTree ? 3 : 2), ty - 1, bigTree ? 7 : 5, 3);
            g.fillStyle = isAshPine ? '#2d453b' : '#2c632f';
            g.fillRect(tx - (bigTree ? 2 : 2), ty - (bigTree ? 4 : 3), bigTree ? 5 : 4, bigTree ? 4 : 3);
            // Sunlit NW crown highlight
            g.fillStyle = isAshPine ? '#4b6b58' : '#529648';
            g.fillRect(tx - (bigTree ? 2 : 1), ty - (bigTree ? 4 : 3), bigTree ? 3 : 2, 2);
          }

          // Sculpted faceted mountain peaks
          if (tid === 12 && h > 0.62) {
            const tx = px + 4;
            const ty = py + 5;
            g.fillStyle = '#181a22';
            g.fillRect(tx - 4, ty - 1, 9, 4);
            g.fillRect(tx - 3, ty - 3, 7, 2);
            g.fillRect(tx - 1, ty - 5, 3, 2);
            // Sunlit west slope
            g.fillStyle = '#7b8294';
            g.fillRect(tx - 3, ty - 1, 3, 3);
            g.fillRect(tx - 2, ty - 3, 2, 2);
            g.fillRect(tx - 1, ty - 4, 1, 1);
            // Shadowed east slope
            g.fillStyle = '#3c404d';
            g.fillRect(tx, ty - 1, 4, 3);
            g.fillRect(tx, ty - 3, 3, 2);
            // Snow cap tip on high peaks
            if (elv[idx] > 205) {
              g.fillStyle = '#dce8f5';
              g.fillRect(tx - 1, ty - 4, 2, 2);
            }
          }

          // Static resource deposit markers (crystal=5 is rendered LIVE with anim_crystals.png)
          if (rid > 0 && rid !== 5) {
            drawStaticResourceMarker(g, px + 4, py + 4, rid);
          }
        }
      }

      return c;
    }

    function drawStaticResourceMarker(g, cx, cy, rid) {
      // Drop shadow
      g.fillStyle = 'rgba(6, 8, 12, 0.45)';
      g.fillRect(cx - 3, cy + 2, 7, 2);

      switch (rid) {
        case 1: // wood: stacked timber logs
          g.fillStyle = '#140c08';
          g.fillRect(cx - 4, cy - 2, 8, 5);
          g.fillStyle = '#7d4d2c';
          g.fillRect(cx - 3, cy - 1, 6, 3);
          g.fillStyle = '#a86e42';
          g.fillRect(cx - 3, cy - 1, 5, 1);
          g.fillStyle = '#d4a674';
          g.fillRect(cx + 2, cy - 1, 1, 1);
          g.fillRect(cx + 2, cy + 1, 1, 1);
          break;
        case 2: // stone: faceted quarry boulders
          g.fillStyle = '#151820';
          g.fillRect(cx - 4, cy - 2, 8, 5);
          g.fillRect(cx - 2, cy - 3, 5, 1);
          g.fillStyle = '#6c7585';
          g.fillRect(cx - 3, cy - 1, 6, 3);
          g.fillStyle = '#aab6c7';
          g.fillRect(cx - 2, cy - 2, 3, 2);
          break;
        case 3: // earth: clay bank mounds
          g.fillStyle = '#1c120d';
          g.fillRect(cx - 4, cy - 1, 8, 4);
          g.fillStyle = '#996a48';
          g.fillRect(cx - 3, cy, 6, 2);
          g.fillStyle = '#c4936c';
          g.fillRect(cx - 2, cy - 1, 4, 1);
          break;
        case 4: // ore: dark rock with metallic copper/iron veins
          g.fillStyle = '#161214';
          g.fillRect(cx - 4, cy - 3, 8, 6);
          g.fillStyle = '#47424a';
          g.fillRect(cx - 3, cy - 2, 6, 4);
          g.fillStyle = '#d9844e';
          g.fillRect(cx - 2, cy - 1, 2, 2);
          g.fillRect(cx + 1, cy, 2, 1);
          g.fillStyle = '#ffd29c';
          g.fillRect(cx - 2, cy - 1, 1, 1);
          break;
        case 6: // coal: glossy dark anthracite seam
          g.fillStyle = '#09090d';
          g.fillRect(cx - 4, cy - 2, 8, 5);
          g.fillStyle = '#252630';
          g.fillRect(cx - 3, cy - 1, 6, 3);
          g.fillStyle = '#5a5d70';
          g.fillRect(cx - 2, cy - 1, 2, 1);
          g.fillRect(cx + 1, cy, 1, 1);
          break;
        case 7: // gold: gleaming ancient relic gold
          g.fillStyle = '#1f1505';
          g.fillRect(cx - 3, cy - 2, 7, 5);
          g.fillStyle = '#d99a1e';
          g.fillRect(cx - 2, cy - 1, 5, 3);
          g.fillStyle = '#ffe169';
          g.fillRect(cx - 2, cy - 1, 3, 2);
          g.fillStyle = '#fff9cc';
          g.fillRect(cx - 1, cy - 1, 1, 1);
          break;
        default:
          break;
      }
    }

    function getOrBakeChunk(cx, cy) {
      const key = cx + ',' + cy;
      let entry = chunkCache.get(key);
      if (entry) {
        entry.lastUsed = frameCounter;
        return entry.canvas;
      }
      // LRU eviction if cache full
      if (chunkCache.size >= MAX_CACHED_CHUNKS) {
        let oldestKey = null;
        let oldestTick = Infinity;
        chunkCache.forEach(function (val, k) {
          if (val.lastUsed < oldestTick) {
            oldestTick = val.lastUsed;
            oldestKey = k;
          }
        });
        if (oldestKey !== null) chunkCache.delete(oldestKey);
      }
      const c = bakeTerrainChunk(cx, cy);
      if (!c) return null;
      chunkCache.set(key, { canvas: c, lastUsed: frameCounter });
      stats.cachedChunks = chunkCache.size;
      return c;
    }

    // -------------------------------------------------------------------------
    // Living Magma Pass (Mid & Close Detail — Neon 7-Stop Dual-Phase Kernel)
    // -------------------------------------------------------------------------

    function renderLivingMagma(ctx, t, cMinX, cMinY, cMaxX, cMaxY) {
      const PA = getPrismArt();
      if (PA && PA.renderHazardFlows) {
        const ok = PA.renderHazardFlows(ctx, world, t, cMinX, cMinY, cMaxX, cMaxY, activeZoom, currentRealm, {
          terrainPalettes: terrainPalettes,
          magmaStops: magmaStops,
          hasModOverrides: hasModOverrides,
          modState: modState,
          cellPx: CELL_PX
        });
        if (ok !== false) {
          stats.draws++;
          return;
        }
      }
      const W = world.w, H = world.h;
      const ter = world.terrain;
      const flowArr = world.lavaFlow;

      // Scan visible cells to see if any lava is on screen & compute tight bbox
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

      const sub = 4; // 4x4 texels per 8x8 cell => crisp 2x2 world-px texels
      const bw = (lx1 - lx0 + 1) * sub;
      const bh = (ly1 - ly0 + 1) * sub;

      if (!lavaCanvas || lavaBufW < bw || lavaBufH < bh) {
        lavaBufW = Math.max(bw, 256);
        lavaBufH = Math.max(bh, 256);
        lavaCanvas = createOffscreenCanvas(lavaBufW, lavaBufH, canvas);
        if (!lavaCanvas) return;
        lavaCtx = lavaCanvas.getContext('2d');
        lavaImgData = lavaCtx.createImageData(lavaBufW, lavaBufH);
      }

      const crust = ensureCrustData();
      const data = lavaImgData.data;

      // Clear active region alpha to 0
      for (let py = 0; py < bh; py++) {
        let off = (py * lavaBufW) * 4;
        for (let px = 0; px < bw; px++) {
          data[off + 3] = 0;
          off += 4;
        }
      }

      // Dual-phase continuous advection constants (matches Neon LavaShader.gdshader)
      const cycle = 3.2;
      const p0 = (t / cycle) - Math.floor(t / cycle);
      const p1 = (t / cycle + 0.5) - Math.floor(t / cycle + 0.5);
      const blendW = Math.abs(p0 * 2.0 - 1.0);
      const adv0 = p0 * 54.0; // downward drift in 128px crust space
      const adv1 = p1 * 54.0;
      const glintTick = Math.floor(t * 5.5);

      for (let cy = ly0; cy <= ly1; cy++) {
        const row = cy * W;
        const rowU = cy > 0 ? (cy - 1) * W : row;
        const rowD = cy < H - 1 ? (cy + 1) * W : row;
        for (let cx = lx0; cx <= lx1; cx++) {
          const idx = row + cx;
          if (ter[idx] !== 14) continue;

          // Smooth corner/neighbor flow interpolation so lava core isn't blocky 8x8 squares
          const fC = flowArr ? flowArr[idx] / 255.0 : 0.65;
          const fL = (cx > 0 && ter[idx - 1] === 14) ? flowArr[idx - 1] / 255.0 : 0.0;
          const fR = (cx < W - 1 && ter[idx + 1] === 14) ? flowArr[idx + 1] / 255.0 : 0.0;
          const fU = (ter[rowU + cx] === 14) ? flowArr[rowU + cx] / 255.0 : 0.0;
          const fD = (ter[rowD + cx] === 14) ? flowArr[rowD + cx] / 255.0 : 0.0;

          const basePx = (cx - lx0) * sub;
          const basePy = (cy - ly0) * sub;

          for (let sy = 0; sy < sub; sy++) {
            const fy = (sy + 0.5) / sub; // 0.125..0.875
            const wyTex = cy * sub + sy;
            const outRow = (basePy + sy) * lavaBufW;

            for (let sx = 0; sx < sub; sx++) {
              const fx = (sx + 0.5) / sub;
              const wxTex = cx * sub + sx;

              // Bilinear-like inward distance from bank (0 at shore -> 1 at molten core)
              const hLerp = fx < 0.5
                ? fL + (fC - fL) * (fx + 0.5)
                : fC + (fR - fC) * (fx - 0.5);
              const vLerp = fy < 0.5
                ? fU + (fC - fU) * (fy + 0.5)
                : fC + (fD - fC) * (fy - 0.5);
              const distIn = (hLerp + vLerp) * 0.5;

              // Dual-phase crust texture sampling (128x128 tileable)
              const u0 = (wxTex * 1.15 + Math.sin(wyTex * 0.045 - t * 0.7) * 2.5) | 0;
              const v0 = (wyTex * 1.15 - adv0) | 0;
              const u1 = (wxTex * 1.15 + 47 + Math.sin(wyTex * 0.045 - t * 0.7) * 2.5) | 0;
              const v1 = (wyTex * 1.15 + 78 - adv1) | 0;

              const c0Off = (((v0 & 127) << 7) | (u0 & 127)) << 2;
              const c1Off = (((v1 & 127) << 7) | (u1 & 127)) << 2;

              const crR = (crust[c0Off] * (1 - blendW) + crust[c1Off] * blendW) / 255.0;
              const crG = (crust[c0Off + 1] * (1 - blendW) + crust[c1Off + 1] * blendW) / 255.0;
              const crB = (crust[c0Off + 2] * (1 - blendW) + crust[c1Off + 2] * blendW) / 255.0;

              // Traveling waves & sinuous bright molten core ribbon (tuned to Neon LavaShader.gdshader!)
              const streamPos = wyTex * 0.085 - t * 1.45;
              const wave1 = Math.sin(streamPos + wxTex * 0.09 + crB * 3.2) * 0.5 + 0.5;
              const wave2 = Math.sin(streamPos * 2.15 - t * 0.9 - wxTex * 0.14) * 0.5 + 0.5;
              const centerHeat = clamp((distIn - 0.04) / 0.88, 0, 1);
              // Sinuous meandering white-gold ribbon rather than flat full-width yellow
              const ribbonWave = Math.sin(wyTex * 0.055 - t * 1.15 + crB * 2.4) * 0.5 + 0.5;
              const core = Math.pow(centerHeat, 1.35) * (0.42 + 0.58 * ribbonWave);

              const crackGlow = Math.pow(crR, 1.18) * 0.54;
              const cooledPlate = (1.0 - crR > 0.48 && crG > 0.52)
                ? (1.0 - core * 0.85) * (1.0 - centerHeat * 0.28)
                : 0.0;

              let heat = 0.16 + centerHeat * 0.34 + core * 0.32 + crackGlow * 0.34;
              heat += (wave1 * 0.15 + wave2 * 0.10 - 0.11) * (0.45 + 0.55 * centerHeat);
              if (cooledPlate > 0) {
                heat = heat * (1 - cooledPlate * 0.72) + (0.09 + crR * 0.28) * (cooledPlate * 0.72);
              }

              // Animated crisp pixel shoreline ember glints right along basalt banks
              if (distIn < 0.14) {
                const gh = hash2(wxTex + glintTick * 7, wyTex + glintTick * 13, 887);
                if (gh > 0.88) {
                  heat = Math.max(heat, 0.86);
                } else if (distIn < 0.06) {
                  heat = Math.min(heat, 0.32 + 0.14 * wave2);
                }
              }

              const col = sampleMagmaStop(clamp(heat, 0, 1));
              const outOff = (outRow + basePx + sx) * 4;
              data[outOff] = col[0];
              data[outOff + 1] = col[1];
              data[outOff + 2] = col[2];
              data[outOff + 3] = 255;
            }
          }
        }
      }

      lavaCtx.putImageData(lavaImgData, 0, 0, 0, 0, bw, bh);
      ctx.drawImage(
        lavaCanvas,
        0, 0, bw, bh,
        lx0 * CELL_PX, ly0 * CELL_PX,
        (lx1 - lx0 + 1) * CELL_PX, (ly1 - ly0 + 1) * CELL_PX
      );
      stats.draws++;
    }

    // -------------------------------------------------------------------------
    // Animated Water Glints, Shoreline Foam & Shimmering Crystals (Mid/Close)
    // -------------------------------------------------------------------------

    function renderAnimatedEnvironment(ctx, t, cMinX, cMinY, cMaxX, cMaxY) {
      const PA = getPrismArt();
      if (PA && PA.renderShorelinesAndWater) {
        const ok = PA.renderShorelinesAndWater(ctx, world, t, cMinX, cMinY, cMaxX, cMaxY, activeZoom, currentRealm, {
          terrainPalettes: terrainPalettes,
          magmaStops: magmaStops,
          hasModOverrides: hasModOverrides,
          cellPx: CELL_PX
        });
        if (ok !== false) {
          stats.draws++;
          return;
        }
      }
      const W = world.w, H = world.h;
      const ter = world.terrain;
      const res = world.resource;
      const waveTick = Math.floor(t * 3.2);
      const foamPhase = Math.sin(t * 2.8);
      const crystalImg = resolveAsset(assets, 'anim_crystals');
      const crystalFr = posmod(Math.floor(t * 4.8), 6);

      for (let y = cMinY; y <= cMaxY; y++) {
        const row = y * W;
        const py = y * CELL_PX;
        for (let x = cMinX; x <= cMaxX; x++) {
          const idx = row + x;
          const tid = ter[idx];
          const px = x * CELL_PX;

          // Animated water glints & coastal foam
          if (tid === 0 || tid === 1) {
            const h = hashInt(x, y, 503) & 31;
            if (h === ((waveTick + (y & 7)) & 31)) {
              const drift = ((waveTick + x) & 3);
              ctx.fillStyle = tid === 1 ? 'rgba(182, 238, 245, 0.55)' : 'rgba(105, 178, 212, 0.42)';
              ctx.fillRect(px + drift, py + ((h >> 2) & 5) + 1, 3, 1);
            }
            if (tid === 1) {
              // Shoreline foam hugging adjacent land cells
              const landU = y > 0 && ter[idx - W] > 1;
              const landD = y < H - 1 && ter[idx + W] > 1;
              const landL = x > 0 && ter[idx - 1] > 1;
              const landR = x < W - 1 && ter[idx + 1] > 1;
              if (landU || landD || landL || landR) {
                const fOff = (foamPhase + Math.sin(x * 0.9 + y * 0.7)) > 0 ? 1 : 0;
                ctx.fillStyle = 'rgba(218, 246, 252, 0.58)';
                if (landU) ctx.fillRect(px + 1, py + fOff, 6, 1);
                if (landD) ctx.fillRect(px + 1, py + CELL_PX - 1 - fOff, 6, 1);
                if (landL) ctx.fillRect(px + fOff, py + 1, 1, 6);
                if (landR) ctx.fillRect(px + CELL_PX - 1 - fOff, py + 1, 1, 6);
              }
            }
          } else if (tid === 10 && (hashInt(x, y, 719) & 63) === 0) {
            // Sparse pulsing volcanic ember fissure vents on scorched banks (Neon AmbientFX!)
            const p = 0.5 + 0.5 * Math.sin(t * 3.4 + x * 0.7 + y * 1.1);
            ctx.fillStyle = 'rgba(20, 12, 14, 0.88)';
            ctx.fillRect(px + 1, py + 3, 6, 2);
            ctx.fillStyle = rgbCss([242, (72 + 90 * p) | 0, 16], 0.92);
            ctx.fillRect(px + 2, py + 3, 4, 1);
            ctx.fillStyle = rgbCss([255, 224, 96], 0.65 + 0.35 * p);
            ctx.fillRect(px + 3, py + 3, 2, 1);
          }

          // Live animated Jade Crystal clusters using actual anim_crystals.png!
          if (res[idx] === 5) {
            const cx = px + 4;
            const cy = py + 4;
            const fr = (crystalFr + ((x + y) % 6)) % 6;
            if (crystalImg) {
              ctx.drawImage(crystalImg, fr * 40, 0, 40, 36, cx - 7, cy - 7, 14, 13);
            } else {
              // Crisp pixel fallback crystal cluster
              ctx.fillStyle = '#09181c';
              ctx.fillRect(cx - 4, cy - 4, 8, 8);
              ctx.fillStyle = '#29d9d0';
              ctx.fillRect(cx - 3, cy - 3, 6, 6);
              ctx.fillStyle = '#b8fffc';
              ctx.fillRect(cx - 1, cy - 2, 2, 3);
            }
            stats.draws++;
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // Structure Rendering (Roads, Bridges, Walls, Gates, Houses, Towers, Keeps)
    // -------------------------------------------------------------------------

    function drawPennant(ctx, x, y, ownerId, t, dir, wPx, hPx, isKeep) {
      const pennantImg = resolveAsset(assets, 'anim_pennants');
      const fac = getFaction(ownerId);
      const bf = posmod(Math.floor(t * 8.4 + y * 0.05 + x * 0.03), 8);

      if (pennantImg) {
        let srcCanvas = pennantImg;
        let srcY = 0;
        if (fac.id === 2) {
          srcY = isKeep ? 36 : 0; // row 2 royal crimson/gold for keep, row 0 crimson
        } else if (fac.id === 1) {
          srcY = 18; // row 1 emerald
        } else {
          // Recolor emerald row into amber/cobalt/custom mod faction colors!
          let cached = pennantCache.get(fac.id);
          if (!cached) {
            cached = buildRecoloredPennantRow(pennantImg, fac, canvas);
            if (cached) pennantCache.set(fac.id, cached);
          }
          if (cached) {
            srcCanvas = cached;
            srcY = 0;
          } else {
            srcY = fac.pennantRow >= 0 ? fac.pennantRow * 18 : 0;
          }
        }
        ctx.save();
        if (dir < 0) {
          ctx.translate(x, y);
          ctx.scale(-1, 1);
          ctx.drawImage(srcCanvas, bf * 36, srcY, 36, 18, 0, 0, wPx, hPx);
        } else {
          ctx.drawImage(srcCanvas, bf * 36, srcY, 36, 18, x, y, wPx, hPx);
        }
        ctx.restore();
        stats.draws++;
        return;
      }

      // Crisp procedural pixel pennant fallback
      const wave = Math.sin(t * 8.0 + x * 0.1) > 0 ? 1 : 0;
      const sx = dir < 0 ? -1 : 1;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(sx, 1);
      ctx.fillStyle = '#141010';
      ctx.fillRect(0, 0, 2, hPx + 2);
      ctx.fillRect(1, 0, wPx, hPx);
      ctx.fillStyle = '#f2c14e';
      ctx.fillRect(0, 0, 2, 2);
      ctx.fillStyle = fac.core;
      ctx.fillRect(2, 1, wPx - 2, hPx - 2);
      ctx.fillStyle = fac.mid;
      ctx.fillRect(Math.floor(wPx * 0.55), 1 + wave, Math.floor(wPx * 0.35), hPx - 2);
      ctx.restore();
    }

    function drawBrazierSprite(ctx, cx, cy, size, t, phaseSeed) {
      const brImg = resolveAsset(assets, 'anim_braziers');
      const fr = posmod(Math.floor(t * 8.5 + (phaseSeed || 0)), 6);
      if (brImg) {
        const half = size * 0.5;
        ctx.drawImage(brImg, fr * 24, 0, 24, 24, cx - half, cy - half, size, size);
        stats.draws++;
      } else {
        const pulse = 0.5 + 0.5 * Math.sin(t * 9.0 + (phaseSeed || 0));
        ctx.fillStyle = 'rgba(255, 130, 32, 0.25)';
        ctx.fillRect(cx - size * 0.45, cy - size * 0.45, size * 0.9, size * 0.9);
        ctx.fillStyle = '#140c0a';
        ctx.fillRect(cx - size * 0.28, cy - size * 0.28, size * 0.56, size * 0.56);
        ctx.fillStyle = pulse > 0.5 ? '#ffae2b' : '#f05a14';
        ctx.fillRect(cx - size * 0.18, cy - size * 0.18, size * 0.36, size * 0.36);
        ctx.fillStyle = '#fff39c';
        ctx.fillRect(cx - 1, cy - 1, 2, 2);
      }
    }

    function drawGroundStructure(ctx, st, t) {
      const PArch = getPrismArch();
      if (PArch && PArch.drawGround && PArch.drawGround(ctx, st, t, currentRealm, world)) {
        stats.draws++;
        return;
      }
      const Forge = getForge();
      if (Forge && Forge.drawGroundStructure(ctx, st, t, { frame: activeFrame, scene: activeScene, world, realm: currentRealm })) {
        stats.draws++;
        return;
      }
      const px = st.x * CELL_PX;
      const py = st.y * CELL_PX;
      const pw = (st.w || 1) * CELL_PX;
      const ph = (st.h || 1) * CELL_PX;

      // 1. Roads (actual tiles_roads.png + crisp dark curb borders)
      if (st.type === 'road' || st.type === 'road_slate') {
        const roadImg = resolveAsset(assets, 'tiles_roads');
        const isSlate = st.type === 'road_slate';
        const rowIdx = isSlate ? 3 : 0;

        // Crisp dark outer curb shadow
        ctx.fillStyle = '#151821';
        ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);

        if (roadImg) {
          for (let dy = 0; dy < (st.h || 1); dy++) {
            for (let dx = 0; dx < (st.w || 1); dx++) {
              const colIdx = (hashInt(st.x + dx, st.y + dy, 31) & 3);
              const rOff = rowIdx + ((hashInt(st.x + dx, st.y + dy, 67) & 1) ? 1 : 0);
              ctx.drawImage(
                roadImg,
                colIdx * 16, Math.min(4, rOff) * 16, 16, 16,
                px + dx * CELL_PX, py + dy * CELL_PX, CELL_PX, CELL_PX
              );
            }
          }
          stats.draws++;
        } else {
          ctx.fillStyle = isSlate ? '#4d5361' : '#636d7d';
          ctx.fillRect(px, py, pw, ph);
          ctx.fillStyle = isSlate ? '#383d47' : '#4a5260';
          for (let y = 0; y < ph; y += 4) {
            ctx.fillRect(px, py + y, pw, 1);
          }
        }
        // Subtle sunlit top/left inner curb bevel
        ctx.fillStyle = isSlate ? 'rgba(180,190,210,0.22)' : 'rgba(200,214,230,0.26)';
        ctx.fillRect(px, py, pw, 1);
        return;
      }

      // 2. Bridges (stone & chain timber) with +0.35 cell visual rim overhang, deep piers,
      //    magma/water reflection sheen, heavy crenellated parapets & corner braziers!
      if (st.type === 'bridge_stone' || st.type === 'bridge_wood') {
        const isStone = st.type === 'bridge_stone';
        const horiz = pw >= ph;
        const roadImg = resolveAsset(assets, 'tiles_roads');
        const rimPad = Math.round(CELL_PX * 0.35); // +3px visual parapet overhang
        const rx = horiz ? px : px - rimPad;
        const ry = horiz ? py - rimPad : py;
        const rw = horiz ? pw : pw + rimPad * 2;
        const rh = horiz ? ph + rimPad * 2 : ph;

        // Determine if bridge spans lava or water for pier reflections
        const midCellX = clamp((st.x + (st.w >> 1)) | 0, 0, world.w - 1);
        const midCellY = clamp((st.y + (st.h >> 1)) | 0, 0, world.h - 1);
        const underTid = world.terrain[midCellY * world.w + midCellX];
        const overLava = (underTid === 14);

        // Deep dark-outlined piers dipping visibly into magma/water underneath!
        const spanLen = horiz ? rw : rh;
        const pierSpacing = Math.max(24, Math.min(44, Math.floor(spanLen / 4)));
        for (let d = pierSpacing * 0.6; d < spanLen - 12; d += pierSpacing) {
          if (horiz) {
            const bx = Math.round(rx + d);
            // Pointed stone/timber buttresses extending above & below bridge deck
            ctx.fillStyle = '#0c0e14';
            ctx.fillRect(bx - 6, ry - 6, 12, rh + 14);
            ctx.fillRect(bx - 4, ry - 8, 8, rh + 17);
            ctx.fillStyle = isStone ? '#5f6a7c' : '#573923';
            ctx.fillRect(bx - 5, ry - 5, 10, rh + 11);
            ctx.fillStyle = isStone ? '#93a1b8' : '#805636';
            ctx.fillRect(bx - 3, ry - 6, 6, 3);
            // Lower submerged pier face dipping into lava/water
            ctx.fillStyle = isStone ? '#39404d' : '#362113';
            ctx.fillRect(bx - 4, ry + rh + 2, 8, 4);
            // Vivid molten orange or cyan water reflection sheen hugging pier waterline!
            const sheen = 0.66 + 0.28 * Math.sin(t * 4.6 + d * 0.2);
            ctx.fillStyle = overLava
              ? rgbCss([255, 194, 62], sheen)
              : rgbCss([150, 238, 255], sheen * 0.85);
            ctx.fillRect(bx - 5, ry + rh + 6, 10, 2);
            ctx.fillStyle = overLava
              ? rgbCss([255, 118, 22], sheen * 0.65)
              : rgbCss([92, 198, 230], sheen * 0.55);
            ctx.fillRect(bx - 6, ry + rh + 8, 12, 2);
          } else {
            const by = Math.round(ry + d);
            ctx.fillStyle = '#0c0e14';
            ctx.fillRect(rx - 6, by - 5, rw + 12, 10);
            ctx.fillStyle = isStone ? '#5f6a7c' : '#573923';
            ctx.fillRect(rx - 5, by - 4, rw + 10, 8);
            const sheen = 0.65 + 0.25 * Math.sin(t * 4.6 + d * 0.2);
            ctx.fillStyle = overLava
              ? rgbCss([255, 190, 56], sheen)
              : rgbCss([150, 238, 255], sheen * 0.85);
            ctx.fillRect(rx - 5, by + 4, rw + 10, 2);
          }
        }

        // Cast shadow below bridge onto gorge/water
        ctx.fillStyle = 'rgba(5, 6, 10, 0.58)';
        ctx.fillRect(rx, ry + rh, rw, 5);

        // Crisp dark outer bridge outline
        ctx.fillStyle = '#0d0f16';
        ctx.fillRect(rx - 1, ry - 1, rw + 2, rh + 2);

        if (isStone) {
          // Stone causeway deck
          if (roadImg) {
            ctx.fillStyle = '#4e5666';
            ctx.fillRect(rx, ry, rw, rh);
            for (let dy = 0; dy < (st.h || 2); dy++) {
              for (let dx = 0; dx < (st.w || 4); dx++) {
                const colIdx = (dx + dy) & 3;
                ctx.drawImage(roadImg, colIdx * 16, 0, 16, 16, px + dx * CELL_PX, py + dy * CELL_PX, CELL_PX, CELL_PX);
              }
            }
          } else {
            ctx.fillStyle = '#5f697a';
            ctx.fillRect(rx, ry, rw, rh);
          }
          // Heavy dark-outlined stone parapets & crenellation posts with golden studs
          if (horiz) {
            ctx.fillStyle = '#12151e';
            ctx.fillRect(rx, ry, rw, 4);
            ctx.fillRect(rx, ry + rh - 4, rw, 4);
            ctx.fillStyle = '#8b97ab';
            ctx.fillRect(rx + 1, ry + 1, rw - 2, 2);
            ctx.fillRect(rx + 1, ry + rh - 3, rw - 2, 2);
            for (let sx = 6; sx < rw - 5; sx += 11) {
              ctx.fillStyle = '#141720';
              ctx.fillRect(rx + sx - 1, ry - 1, 5, 5);
              ctx.fillRect(rx + sx - 1, ry + rh - 4, 5, 5);
              ctx.fillStyle = '#a4b2c7';
              ctx.fillRect(rx + sx, ry, 3, 3);
              ctx.fillRect(rx + sx, ry + rh - 3, 3, 3);
              ctx.fillStyle = '#ffbe42';
              ctx.fillRect(rx + sx + 1, ry + 1, 1, 1);
              ctx.fillRect(rx + sx + 1, ry + rh - 2, 1, 1);
            }
          } else {
            ctx.fillStyle = '#12151e';
            ctx.fillRect(rx, ry, 4, rh);
            ctx.fillRect(rx + rw - 4, ry, 4, rh);
            ctx.fillStyle = '#8b97ab';
            ctx.fillRect(rx + 1, ry + 1, 2, rh - 2);
            ctx.fillRect(rx + rw - 3, ry + 1, 2, rh - 2);
            for (let sy = 6; sy < rh - 5; sy += 11) {
              ctx.fillStyle = '#141720';
              ctx.fillRect(rx - 1, ry + sy - 1, 5, 5);
              ctx.fillRect(rx + rw - 4, ry + sy - 1, 5, 5);
              ctx.fillStyle = '#ffbe42';
              ctx.fillRect(rx + 1, ry + sy + 1, 1, 1);
              ctx.fillRect(rx + rw - 2, ry + sy + 1, 1, 1);
            }
          }
        } else {
          // Chain Timber Bridge: dark timber planks + iron chains, heavy posts & nails
          ctx.fillStyle = '#664026';
          ctx.fillRect(rx, ry, rw, rh);
          if (horiz) {
            for (let sx = 0; sx < rw; sx += 4) {
              ctx.fillStyle = (sx & 4) ? '#784d30' : '#57351e';
              ctx.fillRect(rx + sx, ry + 3, 3, rh - 6);
              ctx.fillStyle = '#29170d';
              ctx.fillRect(rx + sx + 3, ry + 3, 1, rh - 6);
              ctx.fillStyle = '#b5a28a';
              ctx.fillRect(rx + sx + 1, ry + 4, 1, 1);
              ctx.fillRect(rx + sx + 1, ry + rh - 5, 1, 1);
            }
            ctx.fillStyle = '#1c120c';
            ctx.fillRect(rx, ry, rw, 3);
            ctx.fillRect(rx, ry + rh - 3, rw, 3);
            ctx.fillStyle = '#9ea8b8';
            for (let sx = 2; sx < rw - 2; sx += 6) {
              ctx.fillRect(rx + sx, ry + 1, 3, 1);
              ctx.fillRect(rx + sx, ry + rh - 2, 3, 1);
            }
            for (let sx = 8; sx < rw - 6; sx += 16) {
              ctx.fillStyle = '#140c08';
              ctx.fillRect(rx + sx - 1, ry - 1, 4, 4);
              ctx.fillRect(rx + sx - 1, ry + rh - 3, 4, 4);
              ctx.fillStyle = '#a37146';
              ctx.fillRect(rx + sx, ry, 2, 2);
              ctx.fillRect(rx + sx, ry + rh - 2, 2, 2);
            }
          } else {
            for (let sy = 0; sy < rh; sy += 4) {
              ctx.fillStyle = (sy & 4) ? '#784d30' : '#57351e';
              ctx.fillRect(rx + 3, ry + sy, rw - 6, 3);
              ctx.fillStyle = '#29170d';
              ctx.fillRect(rx + 3, ry + sy + 3, rw - 6, 1);
            }
            ctx.fillStyle = '#1c120c';
            ctx.fillRect(rx, ry, 3, rh);
            ctx.fillRect(rx + rw - 3, ry, 3, rh);
          }
        }

        // Breached bridge gap!
        if (st.breached) {
          const mx = rx + rw * 0.5;
          const my = ry + rh * 0.5;
          const gapW = Math.min(rw * 0.42, 20);
          const gapH = Math.min(rh * 0.85, 18);
          ctx.fillStyle = overLava ? '#d9440d' : '#183b54';
          ctx.fillRect(mx - gapW * 0.5, my - gapH * 0.5, gapW, gapH);
          ctx.fillStyle = '#181414';
          ctx.fillRect(mx - gapW * 0.5 - 2, my - gapH * 0.5, 2, gapH);
          ctx.fillRect(mx + gapW * 0.5, my - gapH * 0.5, 2, gapH);
        }

        // Animated bridgehead corner braziers (Neon signature!)
        const brSz = Math.max(8, Math.min(13, Math.min(rw, rh) * 0.62));
        drawBrazierSprite(ctx, rx + 2, ry + 1, brSz, t, st.x * 0.3);
        drawBrazierSprite(ctx, rx + rw - 2, ry + 1, brSz, t, st.x * 0.3 + 1.5);
        drawBrazierSprite(ctx, rx + 2, ry + rh - 1, brSz, t, st.x * 0.3 + 3.0);
        drawBrazierSprite(ctx, rx + rw - 2, ry + rh - 1, brSz, t, st.x * 0.3 + 4.5);
        stats.draws++;
      }
    }

    function drawElevatedStructure(ctx, st, t) {
      const px = st.x * CELL_PX;
      const py = st.y * CELL_PX;
      const pw = (st.w || 1) * CELL_PX;
      const ph = (st.h || 1) * CELL_PX;
      const cx = px + pw * 0.5;
      const cy = py + ph * 0.5;
      const fac = getFaction(st.owner);

      // Custom mod sprite matrix replacement if defined for this structure type
      const modMat = spriteMatrixCache.get(st.type) || spriteMatrixCache.get('struct_' + st.type);
      if (modMat && !st.breached) {
        ctx.fillStyle = 'rgba(6, 8, 12, 0.45)';
        ctx.fillRect(px + 2, py + 3, pw, ph);
        ctx.drawImage(modMat, px, py, pw, ph);
        drawStructureHP(ctx, st, px, py, pw);
        stats.draws++;
        return;
      }

      // Bespoke Kiln & Tide modular connected architecture (walls, gates, houses, towers, keep, flag)
      const PArch = getPrismArch();
      if (PArch && PArch.drawElevated && PArch.drawElevated(ctx, st, t, fac, currentRealm, activeStructs)) {
        drawStructureHP(ctx, st, px, py, pw);
        stats.draws++;
        return;
      }

      // Forge structure pixel art (wall variants, river works, network nodes, orbital interiors)
      const Forge = getForge();
      if (Forge && Forge.drawElevatedStructure(ctx, st, t, {
        getFaction,
        drawStructureHP,
        drawBreachedRubble,
        frame: activeFrame,
        scene: activeScene,
        world,
        realm: currentRealm
      })) {
        stats.draws++;
        return;
      }

      // 1. Curtain Wall (dimensional stone ashlar masonry + battlements + shadows)
      if (st.type === 'wall') {
        if (st.breached) {
          drawBreachedRubble(ctx, px, py, pw, ph, t, st.x + st.y);
          return;
        }
        // Cast shadow
        ctx.fillStyle = 'rgba(5, 7, 13, 0.54)';
        ctx.fillRect(px + 2, py + 3, pw + 1, ph + 1);
        // Dark crisp outer outline
        ctx.fillStyle = '#10131a';
        ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
        // Dark masonry base / recessed parapet groove
        ctx.fillStyle = '#363d4a';
        ctx.fillRect(px, py, pw, ph);
        // Walkway & dressed stone blocks
        ctx.fillStyle = '#626d80';
        ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(2, ph - 3));
        // Ashlar mortar joints & crenellated merlons
        if (pw >= ph) {
          for (let sx = 1; sx < pw - 2; sx += 6) {
            ctx.fillStyle = '#252a34';
            ctx.fillRect(px + sx + 4, py + 1, 1, ph - 2);
            ctx.fillStyle = '#9aa8bd';
            ctx.fillRect(px + sx, py, 4, 2);
            ctx.fillStyle = '#4e5869';
            ctx.fillRect(px + sx, py + ph - 3, 4, 2);
          }
          if (st.owner > 0) {
            ctx.fillStyle = fac.mid;
            ctx.fillRect(px + 1, py + ph - 2, pw - 2, 1);
          }
        } else {
          for (let sy = 1; sy < ph - 2; sy += 6) {
            ctx.fillStyle = '#252a34';
            ctx.fillRect(px + 1, py + sy + 4, pw - 2, 1);
            ctx.fillStyle = '#9aa8bd';
            ctx.fillRect(px, py + sy, 3, 4);
            ctx.fillStyle = '#7e8ca3';
            ctx.fillRect(px + pw - 3, py + sy, 3, 4);
          }
          if (st.owner > 0) {
            ctx.fillStyle = fac.mid;
            ctx.fillRect(px + Math.floor(pw * 0.5) - 1, py + 1, 2, ph - 2);
          }
        }
        drawStructureHP(ctx, st, px, py, pw);
        stats.draws++;
        return;
      }

      // 2. Portcullis Gatehouse (bold furnace arch + iron grille + flanking masonry bastions!)
      if (st.type === 'gate') {
        const pulse = 0.5 + 0.5 * Math.sin(t * 5.2 + st.x);
        if (st.breached) {
          // Dramatic breached gatehouse: shattered stone piers, bent iron bars & smoldering glow
          drawBreachedRubble(ctx, px - 2, py - 2, pw + 4, ph + 4, t, st.x * 3 + st.y);
          ctx.fillStyle = '#0e1017';
          ctx.fillRect(px - 2, py - 2, pw + 4, 5);
          ctx.fillRect(px - 2, py + ph - 3, pw + 4, 5);
          ctx.fillStyle = '#6c768a';
          ctx.fillRect(px - 1, py - 1, pw + 2, 3);
          ctx.fillRect(px - 1, py + ph - 2, pw + 2, 3);
          ctx.fillStyle = rgbCss([255, 128, 30], 0.45 + 0.25 * pulse);
          ctx.fillRect(cx - 3, cy - 3, 6, 6);
          stats.draws++;
          return;
        }
        // Deep cast shadow
        ctx.fillStyle = 'rgba(5, 7, 13, 0.58)';
        ctx.fillRect(px + 2, py + 3, pw + 2, ph + 2);
        // Dark outer outline with slight architectural overhang
        ctx.fillStyle = '#0d0f17';
        ctx.fillRect(px - 2, py - 2, pw + 4, ph + 4);
        // Glowing furnace hearth interior behind the portcullis arch (Fort Magma signature!)
        ctx.fillStyle = '#2d1c19';
        ctx.fillRect(px, py + 2, pw, ph - 4);
        ctx.fillStyle = rgbCss([235, 96, 18], 0.52 + 0.25 * pulse);
        ctx.fillRect(px + 2, py + 3, pw - 4, ph - 6);
        ctx.fillStyle = rgbCss([255, 198, 68], 0.72 + 0.24 * pulse);
        ctx.fillRect(cx - 3, cy - 3, 6, 6);
        // Heavy iron portcullis grille silhouetted against warm interior firelight!
        ctx.fillStyle = '#12141c';
        for (let sx = 2; sx < pw - 1; sx += 3) ctx.fillRect(px + sx, py + 2, 1.4, ph - 4);
        for (let sy = 4; sy < ph - 2; sy += 4) ctx.fillRect(px + 1, py + sy, pw - 2, 1.4);
        ctx.fillStyle = '#8b96ab';
        for (let sx = 2; sx < pw - 1; sx += 3) ctx.fillRect(px + sx, py + 2, 1, 2);
        // Heavy flanking stone gatehouse piers (top & bottom) with crenellations
        ctx.fillStyle = '#0f121a';
        ctx.fillRect(px - 2, py - 2, pw + 4, 5);
        ctx.fillRect(px - 2, py + ph - 3, pw + 4, 5);
        ctx.fillStyle = '#7c889e';
        ctx.fillRect(px - 1, py - 1, pw + 2, 3);
        ctx.fillRect(px - 1, py + ph - 2, pw + 2, 3);
        ctx.fillStyle = '#a8b6cc';
        ctx.fillRect(px, py - 1, 3, 2);
        ctx.fillRect(px + pw - 3, py - 1, 3, 2);
        ctx.fillRect(px, py + ph - 2, 3, 2);
        ctx.fillRect(px + pw - 3, py + ph - 2, 3, 2);
        // Faction trim banner strip + flanking torch braziers
        if (st.owner > 0) {
          ctx.fillStyle = fac.core;
          ctx.fillRect(cx - 4, py, 8, 1.5);
          ctx.fillRect(cx - 4, py + ph - 1.5, 8, 1.5);
        }
        drawBrazierSprite(ctx, px - 1, py + 1, 7, t, st.x * 0.4);
        drawBrazierSprite(ctx, px - 1, py + ph - 1, 7, t, st.x * 0.4 + 2.1);
        drawStructureHP(ctx, st, px, py, pw);
        stats.draws++;
        return;
      }

      // 3. Timber House (pitched pixel gable roof, shingle stripes, ridge beam, chimney & warm window!)
      if (st.type === 'house') {
        if (st.breached) {
          drawBreachedRubble(ctx, px, py, pw, ph, t, st.x + st.y * 5);
          return;
        }
        const pad = 1;
        const hx = px - pad;
        const hy = py - pad;
        const hw = pw + pad * 2;
        const hh = ph + pad * 2;
        const wallH = Math.max(5, Math.round(hh * 0.34));
        const roofH = hh - wallH;
        const ridgeY = hy + Math.max(3, Math.round(roofH * 0.46));

        // Soft diagonal drop shadow
        ctx.fillStyle = 'rgba(6, 9, 14, 0.46)';
        ctx.fillRect(hx + 3, hy + 4, hw, hh - 1);

        // Crisp dark cottage outline
        ctx.fillStyle = '#121015';
        ctx.fillRect(hx, hy + 1, hw, hh - 1);
        ctx.fillRect(hx + 1, hy, hw - 2, 2);

        // Lower stone & plaster walls with timber framing posts
        const wy = hy + roofH;
        ctx.fillStyle = '#a89780';
        ctx.fillRect(hx + 1, wy, hw - 2, wallH - 1);
        ctx.fillStyle = '#756654';
        ctx.fillRect(hx + 1, wy + wallH - 2, hw - 2, 1);
        // Dark timber corner beams & central door
        ctx.fillStyle = '#38251a';
        ctx.fillRect(hx + 1, wy, 2, wallH - 1);
        ctx.fillRect(hx + hw - 3, wy, 2, wallH - 1);
        ctx.fillRect(Math.round(cx - 1.5), wy + 1, 3, wallH - 2);

        // Warm glowing flickering amber window specks with dark sill frames!
        const wp = 0.62 + 0.38 * Math.sin(t * 3.8 + st.x * 1.7 + st.y);
        ctx.fillStyle = '#261a14';
        ctx.fillRect(hx + 4, wy + 1, 3, 3);
        ctx.fillStyle = rgbCss([255, 206, 82], wp);
        ctx.fillRect(hx + 4.5, wy + 1.5, 2, 2);
        if (hw >= 16) {
          ctx.fillStyle = '#261a14';
          ctx.fillRect(hx + hw - 7, wy + 1, 3, 3);
          ctx.fillStyle = rgbCss([255, 194, 72], wp);
          ctx.fillRect(hx + hw - 6.5, wy + 1.5, 2, 2);
        }

        // Pitched gable roof with tasteful subtle faction tint (slate/terracotta/moss-slate)
        let roofBase = [114, 62, 48];
        if (st.owner === 1) roofBase = [56, 88, 68];       // weathered sage-slate
        else if (st.owner === 2) roofBase = [122, 46, 52]; // crimson terracotta
        else if (st.owner === 3) roofBase = [132, 92, 42]; // warm ochre shingle
        else if (st.owner === 4) roofBase = [54, 78, 114]; // cobalt slate
        else if (st.owner > 0) roofBase = lerpRGB([74, 78, 88], fac.midRGB, 0.45);

        const roofSun = shadeRGB(roofBase, 1.28);
        const roofMid = roofBase;
        const roofShad = shadeRGB(roofBase, 0.74);

        // Upper sunlit slope & lower shadowed slope
        ctx.fillStyle = rgbCss(roofSun);
        ctx.fillRect(hx + 1, hy + 1, hw - 2, ridgeY - hy);
        ctx.fillStyle = rgbCss(roofMid);
        ctx.fillRect(hx + 1, ridgeY, hw - 2, wy - ridgeY);
        // Stepped gable eaves & horizontal shingle tile stripes
        ctx.fillStyle = rgbCss(roofShad);
        for (let sy = hy + 3; sy < wy; sy += 2) {
          if (sy === ridgeY) continue;
          ctx.fillRect(hx + 1, sy, hw - 2, 1);
        }
        // Subtle gable end trim triangles (left & right timber fascia)
        ctx.fillStyle = '#2b1e18';
        ctx.fillRect(hx + 1, hy + 1, 1, roofH - 1);
        ctx.fillRect(hx + hw - 2, hy + 1, 1, roofH - 1);
        // Bold dark pitched ridge beam + sunlit highlight
        ctx.fillStyle = '#1f1714';
        ctx.fillRect(hx + 1, ridgeY - 1, hw - 2, 2);
        ctx.fillStyle = '#d4c3ab';
        ctx.fillRect(hx + 2, ridgeY - 1, hw - 4, 1);
        // Eaves shadow overhang onto wall
        ctx.fillStyle = 'rgba(10, 8, 12, 0.55)';
        ctx.fillRect(hx + 1, wy, hw - 2, 1);

        // Stone chimney on upper roof slope + tiny deterministic rising smoke puff
        ctx.fillStyle = '#181920';
        ctx.fillRect(hx + hw - 5, hy - 1, 4, 5);
        ctx.fillStyle = '#757b8a';
        ctx.fillRect(hx + hw - 4, hy, 2, 3);
        const smP = (t * 0.85 + (st.x * 0.37)) % 1.0;
        ctx.fillStyle = 'rgba(210, 214, 224,' + (0.50 * (1 - smP)).toFixed(2) + ')';
        ctx.fillRect(Math.round(hx + hw - 4 - smP * 3.5), Math.round(hy - 1 - smP * 6.5), 2, 2);

        drawStructureHP(ctx, st, px, py, pw);
        stats.draws++;
        return;
      }

      // 4. War Banner Flag (animated 8-frame anim_pennants.png in live st.owner color!)
      if (st.type === 'flag') {
        ctx.fillStyle = 'rgba(6, 8, 12, 0.45)';
        ctx.fillRect(cx - 2, cy + 2, 6, 2);
        // Pedestal base
        ctx.fillStyle = '#141720';
        ctx.fillRect(cx - 3, cy, 6, 4);
        ctx.fillStyle = '#7c8696';
        ctx.fillRect(cx - 2, cy + 1, 4, 2);
        // Flagpole & fluttering heraldic pennant
        drawPennant(ctx, cx - 1, cy - 10, st.owner, t, 1, 18, 9, false);
        drawStructureHP(ctx, st, px, py, pw);
        return;
      }

      // 5. Grand Citadel Keep (Heroic Fort Magma multi-tier citadel — intact OR breached/captured!)
      if (st.type === 'keep') {
        drawCitadelKeep(ctx, st, px, py, pw, ph, cx, cy, fac, t);
        drawStructureHP(ctx, st, px, py, pw);
        return;
      }

      // 6. Modular Towers (ACTUAL towers_sheet.png + rotating 24-angle ballista + gears + braziers + pennants!)
      const towerIdx = TOWER_TYPE_IDX[st.type];
      if (towerIdx !== undefined) {
        if (st.breached) {
          drawBreachedRubble(ctx, px, py, pw, ph, t, st.x * 2 + st.y);
          return;
        }
        drawTowerSprite(ctx, st, towerIdx, px, py, pw, ph, cx, cy, fac, t);
        drawStructureHP(ctx, st, px, py, pw);
        return;
      }

      // Fallback for any custom mod structure type
      ctx.fillStyle = '#141720';
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = fac.mid;
      ctx.fillRect(px + 1, py + 1, pw - 2, ph - 2);
      ctx.fillStyle = fac.core;
      ctx.fillRect(px + 2, py + 2, pw - 4, Math.max(1, (ph >> 1) - 2));
      drawStructureHP(ctx, st, px, py, pw);
    }

    function drawTowerSprite(ctx, st, towerIdx, px, py, pw, ph, cx, cy, fac, t) {
      const towersImg = resolveAsset(assets, 'towers_sheet');
      const ballistaImg = resolveAsset(assets, 'ballista_sheet');
      const gearsImg = resolveAsset(assets, 'anim_gears');

      // Heroic Neon-proportioned W1 sprite scaling (~1.38x boost so crisp pixel towers pop!)
      const scaleMult = (st.type === 'wall_corner') ? 1.72 : 2.02;
      const drawSize = Math.max(pw, ph) * scaleMult;
      const half = drawSize * 0.5;
      const aimRad = typeof st.aimRad === 'number'
        ? st.aimRad
        : ((typeof st.facing === 'number' ? st.facing : 180) * Math.PI / 180);

      if (towersImg) {
        ctx.drawImage(
          towersImg,
          towerIdx * 80, 0, 80, 80,
          cx - half, cy - half * 0.92, drawSize, drawSize
        );
        stats.draws++;
      } else {
        ctx.fillStyle = 'rgba(6,8,12,0.48)';
        ctx.fillRect(px + 2, py + 3, pw, ph);
        ctx.fillStyle = '#12151c';
        ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
        ctx.fillStyle = '#5c6678';
        ctx.fillRect(px, py, pw, ph);
        ctx.fillStyle = '#8b97ab';
        ctx.fillRect(px + 2, py + 2, pw - 4, ph - 5);
      }

      // Flickering warm furnace slit glow on south masonry shaft (Neon TowerNode.gd!)
      if (st.type !== 'tower_ruin' && st.type !== 'tower_spire') {
        const pulse = 0.5 + 0.5 * Math.sin(t * 4.6 + towerIdx * 1.7 + st.x * 0.3);
        ctx.fillStyle = rgbCss([255, (140 + 80 * pulse) | 0, 42], 0.88);
        const wy = cy + drawSize * 0.25;
        ctx.fillRect(cx - drawSize * 0.11, wy, Math.max(1.5, drawSize * 0.06), Math.max(2, drawSize * 0.09));
        ctx.fillRect(cx + drawSize * 0.05, wy, Math.max(1.5, drawSize * 0.06), Math.max(2, drawSize * 0.09));
      }

      // Spire pulsing cyan prism glow
      if (st.type === 'tower_spire') {
        const sp = 0.5 + 0.5 * Math.sin(t * 3.8 + st.x * 0.5);
        ctx.fillStyle = rgbCss([46, 240, 224], 0.20 + 0.16 * sp);
        ctx.beginPath();
        ctx.arc(cx, cy - drawSize * 0.02, drawSize * (0.17 + 0.04 * sp), 0, TAU);
        ctx.fill();
        ctx.fillStyle = rgbCss([218, 255, 252], 0.76 + 0.24 * sp);
        ctx.fillRect(cx - 1.5, cy - 2.6, 3.0, 4.4);
      }

      // Brazier tower animated fire cap
      if (st.type === 'tower_brazier') {
        drawBrazierSprite(ctx, cx, cy - drawSize * 0.06, drawSize * 0.36, t, st.x * 0.2);
      }

      // Turret brass turntable gear + 24-angle rotating heavy siege ballista!
      if (st.type === 'tower_ballista' || st.type === 'tower_outpost') {
        if (gearsImg) {
          const gSpeed = (st.tracking || st.recoil) ? 9.5 : 2.8;
          const gf = posmod(Math.floor(t * gSpeed + aimRad * 4.0 + st.x * 0.1), 8);
          const gRow = st.type === 'tower_outpost' ? 1 : 0;
          const gSz = drawSize * 0.30;
          ctx.drawImage(gearsImg, gf * 24, gRow * 24, 24, 24, cx - gSz * 0.5, cy - gSz * 0.5 - drawSize * 0.04, gSz, gSz);
        }
        if (ballistaImg) {
          const normAng = posmod(aimRad, TAU);
          const k = Math.round((normAng / TAU) * 24) % 24;
          const bRow = st.recoil ? 1 : 0;
          const bSz = drawSize * 0.56;
          ctx.drawImage(
            ballistaImg,
            k * 44, bRow * 44, 44, 44,
            cx - bSz * 0.5, cy - bSz * 0.52, bSz, bSz
          );
          stats.draws++;
        }
      }

      // Live faction heraldic pennant (swaps immediately on capture turnover!)
      if (st.owner > 0 && st.type !== 'wall_corner') {
        const pW = drawSize * 0.46;
        const pH = pW * 0.5;
        const dir = (st.owner === 1 || st.owner === 4) ? 1 : -1;
        const poleX = cx + (dir > 0 ? drawSize * 0.16 : -drawSize * 0.16);
        const poleY = cy - drawSize * 0.36;
        drawPennant(ctx, poleX, poleY, st.owner, t, dir, pW, pH, false);
      }

      // Optional custom mod faction badge overlay
      const badge = spriteMatrixCache.get('badge_' + fac.key) || spriteMatrixCache.get('faction_' + fac.key);
      if (badge) {
        ctx.drawImage(badge, cx - 4, py + ph - 7, 8, 8);
      }
    }

    function drawCitadelKeep(ctx, st, px, py, pw, ph, cx, cy, fac, t) {
      const towersImg = resolveAsset(assets, 'towers_sheet');
      const ballistaImg = resolveAsset(assets, 'ballista_sheet');
      const gearsImg = resolveAsset(assets, 'anim_gears');
      const roadImg = resolveAsset(assets, 'tiles_roads');
      const aimRad = typeof st.aimRad === 'number'
        ? st.aimRad
        : ((typeof st.facing === 'number' ? st.facing : 180) * Math.PI / 180);
      const isBreached = !!st.breached;

      // Expand visual footprint slightly (+2px) so citadel commands its courtyard heroically
      const kx = px - 2;
      const ky = py - 2;
      const kw = pw + 4;
      const kh = ph + 4;

      // Deep fortress cast shadow
      ctx.fillStyle = 'rgba(4, 5, 11, 0.62)';
      ctx.fillRect(kx + 4, ky + 5, kw, kh);

      // Outer obsidian foundation border
      ctx.fillStyle = '#0c0e16';
      ctx.fillRect(kx - 1, ky - 1, kw + 2, kh + 2);

      // Tier 1: Ashlar & flagstone courtyard plinth
      if (roadImg) {
        ctx.fillStyle = '#3b4252';
        ctx.fillRect(kx, ky, kw, kh);
        for (let dy = 0; dy < (st.h || 6); dy++) {
          for (let dx = 0; dx < (st.w || 6); dx++) {
            ctx.drawImage(roadImg, ((dx + dy) & 3) * 16, 48, 16, 16, px + dx * CELL_PX, py + dy * CELL_PX, CELL_PX, CELL_PX);
          }
        }
      } else {
        ctx.fillStyle = '#404859';
        ctx.fillRect(kx, ky, kw, kh);
      }

      // Outer crenellated stone parapet with bright NW highlight & crimson/faction accent trim
      ctx.fillStyle = '#8b99b0';
      ctx.fillRect(kx + 1, ky + 1, kw - 2, 2.5);
      ctx.fillRect(kx + 1, ky + 1, 2.5, kh - 2);
      ctx.fillStyle = '#4d5669';
      ctx.fillRect(kx + 1, ky + kh - 3.5, kw - 2, 2.5);
      ctx.fillRect(kx + kw - 3.5, ky + 1, 2.5, kh - 2);
      // Crenellation notches along perimeter
      ctx.fillStyle = '#181c26';
      for (let sx = 6; sx < kw - 6; sx += 7) {
        ctx.fillRect(kx + sx, ky + 1, 2.5, 2.5);
        ctx.fillRect(kx + sx, ky + kh - 3.5, 2.5, 2.5);
      }
      for (let sy = 6; sy < kh - 6; sy += 7) {
        ctx.fillRect(kx + 1, ky + sy, 2.5, 2.5);
        ctx.fillRect(kx + kw - 3.5, ky + sy, 2.5, 2.5);
      }
      // Live faction trim ribbon framing inner courtyard parapet (swaps on capture!)
      const trimCol = st.owner > 0 ? fac.mid : '#8f242c';
      ctx.strokeStyle = trimCol;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(kx + 4, ky + 4, kw - 8, kh - 8);

      // Tier 2: Stepped Fort Magma slate pyramid roof
      const m1 = Math.max(6, Math.floor(Math.min(kw, kh) * 0.14));
      ctx.fillStyle = '#0e111a';
      ctx.fillRect(kx + m1 - 1, ky + m1 - 1, kw - m1 * 2 + 2, kh - m1 * 2 + 2);
      ctx.fillStyle = isBreached ? '#2a2e38' : '#323a4a';
      ctx.fillRect(kx + m1, ky + m1, kw - m1 * 2, kh - m1 * 2);
      // Pyramid facet ridges (4 crisp sloped roof planes!)
      ctx.fillStyle = isBreached ? '#434957' : '#58647a';
      ctx.fillRect(kx + m1 + 1, ky + m1 + 1, kw - m1 * 2 - 2, 3);
      ctx.fillRect(kx + m1 + 1, ky + m1 + 1, 3, kh - m1 * 2 - 2);
      ctx.fillStyle = '#1d222e';
      ctx.fillRect(kx + m1 + 1, ky + kh - m1 - 4, kw - m1 * 2 - 2, 3);
      ctx.fillRect(kx + kw - m1 - 4, ky + m1 + 1, 3, kh - m1 * 2 - 2);

      // Tier 3: Upper stepped crown platform
      const m2 = Math.max(10, Math.floor(Math.min(kw, kh) * 0.24));
      ctx.fillStyle = '#12151f';
      ctx.fillRect(kx + m2 - 1, ky + m2 - 1, kw - m2 * 2 + 2, kh - m2 * 2 + 2);
      ctx.fillStyle = '#475266';
      ctx.fillRect(kx + m2, ky + m2, kw - m2 * 2, kh - m2 * 2);
      ctx.fillStyle = st.owner > 0 ? fac.core : '#d93848';
      ctx.fillRect(kx + m2 + 1, ky + m2 + 1, kw - m2 * 2 - 2, 1.5);
      ctx.fillRect(kx + m2 + 1, ky + kh - m2 - 2.5, kw - m2 * 2 - 2, 1.5);

      // Warm glowing amber furnace windows lining south & north citadel shafts!
      const wPulse = 0.55 + 0.45 * Math.sin(t * 5.0 + st.x);
      for (let wx = kx + m1 + 3; wx < kx + kw - m1 - 4; wx += 6) {
        ctx.fillStyle = 'rgba(255, 118, 22,' + (0.28 + 0.20 * wPulse).toFixed(2) + ')';
        ctx.fillRect(wx - 1, ky + kh - m1 + 0.5, 4.5, 4);
        ctx.fillStyle = rgbCss([255, (175 + 70 * wPulse) | 0, 52], 0.95);
        ctx.fillRect(wx, ky + kh - m1 + 1, 2.5, 2.8);
        ctx.fillRect(wx, ky + m1 - 3.5, 2.2, 2.2);
      }

      // Spinning brass mechanical gears flanking the keep courtyard
      if (gearsImg) {
        const gf = posmod(Math.floor(t * (isBreached ? 1.8 : 5.4) + st.x), 8);
        const gfRev = posmod(-Math.floor(t * (isBreached ? 1.8 : 5.4) + st.x), 8);
        ctx.drawImage(gearsImg, gf * 24, 0, 24, 24, kx + 3, cy - 5, 10, 10);
        ctx.drawImage(gearsImg, gfRev * 24, 24, 24, 24, kx + kw - 13, cy - 5, 10, 10);
      }

      // 4 dimensional corner stone turrets with flickering braziers
      const cSz = 8;
      const corners = [
        [kx + 1, ky + 1],
        [kx + kw - cSz - 1, ky + 1],
        [kx + 1, ky + kh - cSz - 1],
        [kx + kw - cSz - 1, ky + kh - cSz - 1]
      ];
      for (let ci = 0; ci < 4; ci++) {
        const bx = corners[ci][0];
        const by = corners[ci][1];
        ctx.fillStyle = '#0e1018';
        ctx.fillRect(bx - 1, by - 1, cSz + 2, cSz + 2);
        ctx.fillStyle = '#68748a';
        ctx.fillRect(bx, by, cSz, cSz);
        ctx.fillStyle = '#9aa8bf';
        ctx.fillRect(bx, by, cSz, 2);
        drawBrazierSprite(ctx, bx + cSz * 0.5, by + cSz * 0.5, 8.5, t, ci * 1.6);
      }

      if (isBreached) {
        // Conquered / breached keep: dramatic smoking breach crater + cracked central turret!
        const crSz = Math.min(kw, kh) * 0.44;
        drawBreachedRubble(ctx, cx - crSz * 0.5, cy - crSz * 0.5, crSz, crSz, t, st.x + st.y);
        ctx.fillStyle = rgbCss([255, 130, 32], 0.42 + 0.25 * wPulse);
        ctx.fillRect(cx - 4, cy - 4, 8, 8);
      } else {
        // Heroic central crest turret (towers_sheet idx 4 = keep_turret) + 24-angle siege ballista!
        const turretSz = Math.min(kw, kh) * 0.86;
        if (towersImg) {
          ctx.drawImage(towersImg, 4 * 80, 0, 80, 80, cx - turretSz * 0.5, cy - turretSz * 0.5, turretSz, turretSz);
        }
        if (ballistaImg) {
          const normAng = posmod(aimRad, TAU);
          const k = Math.round((normAng / TAU) * 24) % 24;
          const bRow = st.recoil ? 1 : 0;
          const bSz = turretSz * 0.64;
          ctx.drawImage(ballistaImg, k * 44, bRow * 44, 44, 44, cx - bSz * 0.5, cy - bSz * 0.52, bSz, bSz);
        }
      }

      // 4 prominent fluttering corner heraldic pennants in LIVE st.owner color (reads unmistakably on capture!)
      if (st.owner > 0) {
        drawPennant(ctx, kx + 4, ky - 8, st.owner, t, 1, 20, 10, true);
        drawPennant(ctx, kx + kw - 4, ky - 8, st.owner, t, -1, 20, 10, true);
        drawPennant(ctx, kx + m1 + 2, ky + m1 - 9, st.owner, t, 1, 18, 9, true);
        drawPennant(ctx, kx + kw - m1 - 2, ky + m1 - 9, st.owner, t, -1, 18, 9, true);
      }

      // Custom mod faction badge on keep
      const badge = spriteMatrixCache.get('badge_' + fac.key) || spriteMatrixCache.get('faction_' + fac.key);
      if (badge) {
        ctx.drawImage(badge, cx - 5, ky + kh - 12, 10, 10);
      }
      stats.draws++;
    }

    function drawBreachedRubble(ctx, px, py, pw, ph, t, seed) {
      // Scorched crater & jagged collapsed stone blocks
      ctx.fillStyle = 'rgba(14, 12, 14, 0.72)';
      ctx.fillRect(px + 1, py + 1, pw - 2, ph - 2);
      const count = Math.max(4, Math.min(18, ((pw * ph) / 36) | 0));
      for (let i = 0; i < count; i++) {
        const rx = px + 1 + hash2(i, 1, seed) * Math.max(1, pw - 5);
        const ry = py + 1 + hash2(i, 2, seed) * Math.max(1, ph - 5);
        const sz = 2 + (hashInt(i, 3, seed) & 2);
        ctx.fillStyle = '#181a20';
        ctx.fillRect(rx - 1, ry - 1, sz + 2, sz + 2);
        ctx.fillStyle = (i & 1) ? '#636a78' : '#434854';
        ctx.fillRect(rx, ry, sz, sz);
      }
      // Rising deterministic dark smoke puffs from breach
      for (let i = 0; i < 3; i++) {
        const p = (t * 0.55 + i * 0.33 + hash2(i, 7, seed)) % 1.0;
        const sx = px + pw * (0.25 + i * 0.25) - p * 4;
        const sy = py + ph * 0.5 - p * 12;
        const r = 2 + p * 3.5;
        ctx.fillStyle = 'rgba(32, 30, 34,' + (0.55 * (1 - p)).toFixed(2) + ')';
        ctx.fillRect(sx - r * 0.5, sy - r * 0.5, r, r);
      }
    }

    function drawStructureHP(ctx, st, px, py, pw) {
      if (st.breached || !st.maxHp || st.hp >= st.maxHp || st.hp <= 0) return;
      const frac = clamp(st.hp / st.maxHp, 0, 1);
      const barW = Math.max(10, pw - 2);
      const bx = px + (pw - barW) * 0.5;
      const by = py - 4;
      ctx.fillStyle = '#0e1015';
      ctx.fillRect(bx - 1, by - 1, barW + 2, 3.5);
      ctx.fillStyle = frac > 0.5 ? '#3be374' : frac > 0.25 ? '#f5b82e' : '#f23847';
      ctx.fillRect(bx, by, barW * frac, 1.5);
    }

    // -------------------------------------------------------------------------
    // Forces, Commanders, Insignia, Bolts, Impacts, Splashes & Captures
    // -------------------------------------------------------------------------

    function drawInsignia(ctx, cx, cy, insignia, sz, color) {
      const u = Math.max(1, sz * 0.14);
      ctx.fillStyle = '#120d08';
      // Crisp 1px halo behind insignia
      const drawShape = function (ox, oy, col) {
        ctx.fillStyle = col;
        switch (insignia) {
          case 'crown':
            ctx.fillRect(cx - 2.5 * u + ox, cy + 0.5 * u + oy, 5 * u, 1.4 * u);
            ctx.fillRect(cx - 2.5 * u + ox, cy - 1.5 * u + oy, 1.1 * u, 2.2 * u);
            ctx.fillRect(cx - 0.55 * u + ox, cy - 2.1 * u + oy, 1.1 * u, 2.8 * u);
            ctx.fillRect(cx + 1.4 * u + ox, cy - 1.5 * u + oy, 1.1 * u, 2.2 * u);
            break;
          case 'chevron':
            ctx.fillRect(cx - 2.2 * u + ox, cy + 0.2 * u + oy, 1.5 * u, 1.2 * u);
            ctx.fillRect(cx - 0.9 * u + ox, cy - 1.2 * u + oy, 1.8 * u, 1.4 * u);
            ctx.fillRect(cx + 0.7 * u + ox, cy + 0.2 * u + oy, 1.5 * u, 1.2 * u);
            break;
          case 'diamond':
            ctx.fillRect(cx - 0.8 * u + ox, cy - 2.2 * u + oy, 1.6 * u, 4.4 * u);
            ctx.fillRect(cx - 2.2 * u + ox, cy - 0.8 * u + oy, 4.4 * u, 1.6 * u);
            break;
          case 'cross':
            ctx.fillRect(cx - 0.7 * u + ox, cy - 2.2 * u + oy, 1.4 * u, 4.4 * u);
            ctx.fillRect(cx - 2.2 * u + ox, cy - 0.7 * u + oy, 4.4 * u, 1.4 * u);
            break;
          case 'shield':
            ctx.fillRect(cx - 2 * u + ox, cy - 2 * u + oy, 4 * u, 2.4 * u);
            ctx.fillRect(cx - 1.3 * u + ox, cy + 0.4 * u + oy, 2.6 * u, 1.2 * u);
            ctx.fillRect(cx - 0.6 * u + ox, cy + 1.5 * u + oy, 1.2 * u, 0.9 * u);
            break;
          case 'star':
          default:
            ctx.fillRect(cx - 0.7 * u + ox, cy - 2.2 * u + oy, 1.4 * u, 4.4 * u);
            ctx.fillRect(cx - 2.2 * u + ox, cy - 0.7 * u + oy, 4.4 * u, 1.4 * u);
            ctx.fillRect(cx - 1.4 * u + ox, cy - 1.4 * u + oy, 2.8 * u, 2.8 * u);
            break;
        }
      };
      drawShape(0.8, 0.8, 'rgba(10, 8, 6, 0.85)');
      drawShape(0, 0, color || '#fff08a');
    }

    function renderForcesAndCombat(ctx, frame, scene, zoom, viewBox) {
      const units = frame.units || [];
      const bolts = frame.bolts || [];
      const impacts = frame.impacts || [];
      const splashes = frame.splashes || [];
      const captures = frame.captures || [];
      const t = frame.t || 0;

      const isMacro = zoom < OVERVIEW_LOD_ZOOM;
      const baseSz = (scene && scene.settings && typeof scene.settings.unitSizePx === 'number')
        ? clamp(scene.settings.unitSizePx, 3.5, 8.0)
        : 5.5;

      // Minimum readable screen size in macro overview so armies stay crystal-clear
      const macroMinWorld = isMacro ? (3.6 / Math.max(0.08, zoom)) : 0;

      const vx0 = viewBox.x0 - 40;
      const vy0 = viewBox.y0 - 40;
      const vx1 = viewBox.x1 + 40;
      const vy1 = viewBox.y1 + 40;

      // Pass 0: Splashes (PrismFX asymmetric pixel arcs/droplets — zero circular outlines!)
      const PFX = getPrismFX();
      const splashImg = resolveAsset(assets, 'anim_splash');
      for (let i = 0; i < splashes.length; i++) {
        const sp = splashes[i];
        const sx = sp.x * CELL_PX;
        const sy = sp.y * CELL_PX;
        if (sx < vx0 || sx > vx1 || sy < vy0 || sy > vy1) continue;
        if (PFX && PFX.drawSplash) {
          PFX.drawSplash(ctx, sp, { realm: currentRealm, zoom: zoom, world: world, pxSpace: false });
          stats.draws++;
          continue;
        }
        const frac = clamp((sp.age || 0) / Math.max(0.01, sp.maxAge || 0.6), 0, 1);
        const sc = sp.scale || 1.0;

        if (sp.kind === 'water') {
          // Crisp cyan/white concentric pixel rings + water droplets
          const r1 = (3 + frac * 13) * sc;
          const r2 = (1.5 + frac * 8) * sc;
          const a = 1.0 - frac;
          ctx.strokeStyle = 'rgba(15, 45, 65,' + (a * 0.75).toFixed(2) + ')';
          ctx.lineWidth = isMacro ? 4 : 2.2;
          ctx.beginPath();
          ctx.arc(sx, sy, r1 + 0.8, 0, TAU);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(175, 244, 255,' + (a * 0.95).toFixed(2) + ')';
          ctx.lineWidth = isMacro ? 2.5 : 1.4;
          ctx.beginPath();
          ctx.arc(sx, sy, r1, 0, TAU);
          ctx.stroke();
          if (frac < 0.75) {
            ctx.strokeStyle = 'rgba(240, 252, 255,' + (a * 0.85).toFixed(2) + ')';
            ctx.beginPath();
            ctx.arc(sx, sy, r2, 0, TAU);
            ctx.stroke();
          }
          // Tiny flying droplets
          for (let d = 0; d < 6; d++) {
            const ang = d * (TAU / 6) + 0.4;
            const dr = (2 + frac * 11) * sc;
            ctx.fillStyle = 'rgba(215, 250, 255,' + a.toFixed(2) + ')';
            ctx.fillRect(sx + Math.cos(ang) * dr - 1, sy + Math.sin(ang) * dr - 1, 2, 2);
          }
        } else if (splashImg && !isMacro) {
          // ACTUAL 8-frame 56x56 Neon magma splash sprite sheet!
          const fr = clamp(Math.floor(frac * 8), 0, 7);
          const drawSz = 22 * sc;
          ctx.drawImage(
            splashImg,
            fr * 56, 0, 56, 56,
            Math.round(sx - drawSz * 0.5), Math.round(sy - drawSz * 0.5),
            Math.round(drawSz), Math.round(drawSz)
          );
          stats.draws++;
        } else {
          // Crisp volcanic splash ring (macro or fallback)
          const r = (4 + frac * (isMacro ? 26 : 13)) * sc;
          const a = 1.0 - frac;
          ctx.strokeStyle = 'rgba(56, 12, 6,' + (a * 0.8).toFixed(2) + ')';
          ctx.lineWidth = isMacro ? 5 : 2.5;
          ctx.beginPath();
          ctx.arc(sx, sy, r + 1, 0, TAU);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255, 224, 96,' + a.toFixed(2) + ')';
          ctx.lineWidth = isMacro ? 3 : 1.5;
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, TAU);
          ctx.stroke();
        }
      }

      // Pass 0b: Forge fading death traces & burst particles by cause
      const Forge = getForge();
      if (Forge) {
        Forge.renderDeathTracesAndParticles(ctx, frame, zoom, viewBox, { realm: currentRealm });
      }

      // Pass 1: Commander subtle notched corner-bracket ground stamp (no circular outlines)
      if (!isMacro) {
        for (let i = 0; i < units.length; i++) {
          const u = units[i];
          if (!u.alive || !u.commander || u.sinking) continue;
          const ux = Math.round(u.x * CELL_PX);
          const uy = Math.round(u.y * CELL_PX);
          if (ux < vx0 || ux > vx1 || uy < vy0 || uy > vy1) continue;
          const fac = getFaction(u.owner);
          const rad = Math.round((u.auraRadius || 5) * CELL_PX * 0.55);
          const bk = Math.max(4, Math.round(rad * 0.28));
          const pulse = 0.26 + 0.14 * Math.sin(t * 3.2 + i);
          ctx.fillStyle = rgbCss(fac.coreRGB, pulse);
          // 4 paired corner brackets forming a quiet diamond-notched command zone
          ctx.fillRect(ux - rad, uy - rad, bk, 1);
          ctx.fillRect(ux - rad, uy - rad, 1, bk);
          ctx.fillRect(ux + rad - bk, uy - rad, bk, 1);
          ctx.fillRect(ux + rad, uy - rad, 1, bk);
          ctx.fillRect(ux - rad, uy + rad, bk, 1);
          ctx.fillRect(ux - rad, uy + rad - bk, 1, bk);
          ctx.fillRect(ux + rad - bk, uy + rad, bk, 1);
          ctx.fillRect(ux + rad, uy + rad - bk, 1, bk);
        }
      }

      // Pass 2: Ground shadows (skip submerged sinking units and macro LOD)
      if (!isMacro) {
        ctx.fillStyle = 'rgba(5, 8, 15, 0.42)';
        for (let i = 0; i < units.length; i++) {
          const u = units[i];
          if (!u.alive || u.sinking) continue;
          const ux = u.x * CELL_PX;
          const uy = u.y * CELL_PX;
          if (ux < vx0 || ux > vx1 || uy < vy0 || uy > vy1) continue;
          const sc = u.scale || 1.0;
          const sw = Math.max(3, (u.commander ? baseSz * 1.45 : baseSz) * sc);
          const offY = u.falling ? 4 : 2;
          ctx.fillRect(Math.round(ux - sw * 0.5) + 1, Math.round(uy - sw * 0.5) + offY, sw, sw);
        }
      }

      // Pass 3: Tiny bright crisp square pixel unit markers + distinct commanders!
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u.alive) continue;
        const ux = u.x * CELL_PX;
        const uy = u.y * CELL_PX;
        if (ux < vx0 || ux > vx1 || uy < vy0 || uy > vy1) continue;

        const fac = getFaction(u.owner);
        const sc = u.scale || 1.0;
        const isCmd = !!u.commander;
        let sz = Math.max(3, (isCmd ? baseSz * 1.48 : baseSz) * sc);
        if (isMacro) {
          sz = Math.max(sz, isCmd ? macroMinWorld * 1.65 : macroMinWorld);
        }
        const rx = Math.round(ux - sz * 0.5);
        const bobY = Forge ? Forge.getUnitBobOffset(u, t, isMacro) : 0;
        const uyDraw = uy + bobY;
        const ry = Math.round(uyDraw - sz * 0.5);
        if (Forge) {
          Forge.drawUnitPrePass(ctx, u, ux, uyDraw, sz, t, isMacro, fac);
        }

        let edgeRGB = fac.edgeRGB;
        let midRGB = fac.midRGB;
        let coreRGB = fac.coreRGB;
        let hiRGB = fac.hiRGB;

        // Hot fiery tint when struck/falling into lava (Neon UnitRenderer.gd!)
        const hot = u.hot || 0;
        if (hot > 0) {
          edgeRGB = lerpRGB(edgeRGB, [72, 13, 5], hot);
          midRGB = lerpRGB(midRGB, [250, 112, 20], hot * 0.82);
          coreRGB = lerpRGB(coreRGB, [255, 224, 92], hot * 0.80);
        }

        // Wavering / low-morale subtle amber edge flicker
        const wavering = (typeof u.morale === 'number' && u.morale < 0.45);
        if (wavering && Math.sin(t * 14.0 + i * 2.3) > 0.25) {
          edgeRGB = [235, 168, 32];
        }

        const edgeC = rgbCss(edgeRGB);
        const midC = rgbCss(midRGB);
        const coreC = rgbCss(coreRGB);
        const hiC = rgbCss(hiRGB);

        if (u.sinking && !isMacro) {
          // Path-based lava entry sinking: stepped obsidian crust collar (zero circular outlines!)
          const sf = clamp(u.sinkFrac || 0, 0, 1);
          const cw = Math.round(sz + 4 + sf * 7);
          const ch = Math.max(3, Math.round(3 + sf * 3));
          const syLine = Math.round(uy + sz * 0.5);
          ctx.fillStyle = 'rgba(28, 14, 22, 0.86)';
          ctx.fillRect(Math.round(ux - cw * 0.5 - 1), syLine - 1, cw + 2, ch + 1);
          ctx.fillStyle = 'rgba(239, 100, 38,' + (0.85 * (1 - sf * 0.35)).toFixed(2) + ')';
          ctx.fillRect(Math.round(ux - cw * 0.5), syLine, cw, 2);
          ctx.fillStyle = 'rgba(255, 191, 85,' + (0.90 * (1 - sf * 0.35)).toFixed(2) + ')';
          ctx.fillRect(Math.round(ux - cw * 0.3), syLine, Math.max(2, Math.round(cw * 0.6)), 1);

          const visH = Math.max(2, Math.round(sz * (1 - sf * 0.72)));
          const topY = syLine - visH;
          ctx.fillStyle = edgeC;
          ctx.fillRect(rx, topY, sz, visH);
          if (sz >= 4 && visH >= 3) {
            ctx.fillStyle = coreC;
            ctx.fillRect(rx + 1, topY + 1, sz - 2, visH - 2);
            ctx.fillStyle = hiC;
            ctx.fillRect(rx + 1, topY + 1, 1, 1);
          }
        } else if (u.falling && !isMacro) {
          // Fiery kinetic arc trail streak + rotated square marker with dark border!
          const pxPrev = (typeof u.prevX === 'number' ? u.prevX : u.x) * CELL_PX;
          const pyPrev = (typeof u.prevY === 'number' ? u.prevY : u.y) * CELL_PX;
          const dx = ux - pxPrev;
          const dy = uy - pyPrev;
          const dist = Math.hypot(dx, dy);
          if (dist > 0.5) {
            const stretch = Math.max(1.0, Math.min(14.0 / dist, 4.5));
            const tx = ux - dx * stretch;
            const ty = uy - dy * stretch;
            ctx.strokeStyle = 'rgba(66, 13, 8, 0.78)';
            ctx.lineWidth = 3.8;
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(ux, uy);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(255, 194, 62, 0.92)';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(ux, uy);
            ctx.stroke();
          }
          ctx.save();
          ctx.translate(Math.round(ux), Math.round(uy));
          ctx.rotate(u.rot || 0);
          const h = -sz * 0.5;
          ctx.fillStyle = 'rgba(15, 5, 8, 0.85)';
          ctx.fillRect(h - 1, h - 1, sz + 2, sz + 2);
          ctx.fillStyle = edgeC;
          ctx.fillRect(h, h, sz, sz);
          if (sz >= 4) {
            ctx.fillStyle = coreC;
            ctx.fillRect(h + 1, h + 1, sz - 2, sz - 2);
            ctx.fillStyle = hiC;
            ctx.fillRect(h + 1, h + 1, 2, 2);
          }
          ctx.restore();
        } else {
          // Crisp signature un-rotated square pixel marker (dark rim, mid, bright core, hi speck!)
          const border = isMacro ? Math.max(1.5, sz * 0.22) : 1;
          ctx.fillStyle = edgeC;
          ctx.fillRect(rx, ry, sz, sz);
          if (sz >= 5 && !isMacro) {
            ctx.fillStyle = midC;
            ctx.fillRect(rx + 1, ry + 1, sz - 2, sz - 2);
            ctx.fillStyle = coreC;
            ctx.fillRect(rx + 1, ry + 1, sz - 3, sz - 3);
            ctx.fillStyle = hiC;
            ctx.fillRect(rx + 1, ry + 1, 1, 1);
          } else {
            ctx.fillStyle = coreC;
            ctx.fillRect(rx + border, ry + border, Math.max(1, sz - border * 2), Math.max(1, sz - border * 2));
          }

          // Commander golden corner accents + crisp pixel insignia
          if (isCmd) {
            ctx.fillStyle = '#ffe55c';
            const cs = Math.max(1, border);
            ctx.fillRect(rx, ry, cs, cs);
            ctx.fillRect(rx + sz - cs, ry, cs, cs);
            ctx.fillRect(rx, ry + sz - cs, cs, cs);
            ctx.fillRect(rx + sz - cs, ry + sz - cs, cs, cs);

            const customIns = fac.insigniaCanvas
              || spriteMatrixCache.get('insignia_' + (u.insignia || 'star'))
              || spriteMatrixCache.get(u.insignia || '');
            if (customIns) {
              ctx.drawImage(customIns, ux - sz * 0.45, uyDraw - sz * 0.45, sz * 0.9, sz * 0.9);
            } else {
              drawInsignia(ctx, ux, uyDraw, u.insignia || 'star', sz, '#fff294');
            }
          }
        }
        if (Forge) {
          Forge.drawUnitPostPass(ctx, u, ux, uyDraw, sz, t, isMacro);
        }
      }

      // Pass 4: Heavy siege ballista bolts (PrismFX directional stepped tracer!)
      for (let i = 0; i < bolts.length; i++) {
        const b = bolts[i];
        const bx = b.x * CELL_PX;
        const by = b.y * CELL_PX;
        if (bx < vx0 || bx > vx1 || by < vy0 || by > vy1) continue;
        if (PFX && PFX.drawBolt) {
          PFX.drawBolt(ctx, b, { realm: currentRealm, zoom: zoom, fac: getFaction(b.owner), pxSpace: false });
          stats.draws++;
          continue;
        }
        const len = Math.hypot(b.dirX || 1, b.dirY || 0) || 1;
        const dx = (b.dirX || 1) / len;
        const dy = (b.dirY || 0) / len;
        const streakLen = isMacro ? 26 : 15;
        const midLen = streakLen * 0.45;
        const tailX = bx - dx * streakLen;
        const tailY = by - dy * streakLen;
        const midX = bx - dx * midLen;
        const midY = by - dy * midLen;

        ctx.strokeStyle = 'rgba(46, 10, 8, 0.82)';
        ctx.lineWidth = isMacro ? 5.5 : 3.6;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(bx, by);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 96, 20, 0.88)';
        ctx.lineWidth = isMacro ? 3.2 : 2.0;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(midX, midY);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 220, 76, 1.0)';
        ctx.lineWidth = isMacro ? 3.2 : 2.0;
        ctx.beginPath();
        ctx.moveTo(midX, midY);
        ctx.lineTo(bx, by);
        ctx.stroke();

        const tip = isMacro ? 5 : 3;
        ctx.fillStyle = '#fffadc';
        ctx.fillRect(Math.round(bx - tip * 0.5), Math.round(by - tip * 0.5), tip, tip);
      }

      // Pass 5: Asymmetric deterministic impact chips/debris/sparks (replaces generic bursts!)
      for (let i = 0; i < impacts.length; i++) {
        const imp = impacts[i];
        const ix = imp.x * CELL_PX;
        const iy = imp.y * CELL_PX;
        if (ix < vx0 || ix > vx1 || iy < vy0 || iy > vy1) continue;
        if (PFX && PFX.drawImpact) {
          // Infer surface from world terrain at impact cell if not provided
          let surf = imp.surface;
          if (!surf && world && world.terrain) {
            const cx = clamp(Math.floor(imp.x), 0, world.w - 1);
            const cy = clamp(Math.floor(imp.y), 0, world.h - 1);
            const tid = world.terrain[cy * world.w + cx];
            if (tid === 0 || tid === 1 || tid === 5) surf = 'wet';
            else if (tid === 4) surf = 'wood';
            else if (tid === 14) surf = 'molten';
            else if (tid === 9) surf = 'salt';
            else if (tid === 2 || tid === 6) surf = 'soil';
            else surf = 'stone';
          }
          PFX.drawImpact(ctx, imp, { realm: currentRealm, zoom: zoom, surface: surf, color: imp.color, pxSpace: false });
          stats.draws++;
          continue;
        }
        const k = clamp((imp.age || 0) / Math.max(0.01, imp.maxAge || 0.35), 0, 1);
        const rad = (imp.radius || 1.2) * CELL_PX;
        const r = (isMacro ? 4 : 1.5) + k * (isMacro ? Math.max(rad, 18) : rad);
        const a = 1.0 - k;
        const colRGB = imp.color ? parseHexRGB(imp.color, [255, 220, 90]) : [255, 220, 90];

        if (k < 0.48) {
          const coreR = isMacro ? 5 : (rad > 10 ? 3.0 : 1.8);
          ctx.fillStyle = 'rgba(52, 15, 8,' + (a * 0.82).toFixed(2) + ')';
          ctx.fillRect(Math.round(ix - coreR - 1), Math.round(iy - coreR - 1), (coreR + 1) * 2, (coreR + 1) * 2);
          ctx.fillStyle = 'rgba(255, 250, 220,' + a.toFixed(2) + ')';
          ctx.fillRect(Math.round(ix - coreR), Math.round(iy - coreR), coreR * 2, coreR * 2);
        }
        const nSparks = rad > 10 ? 6 : 4;
        const spSz = isMacro ? 4 : 2;
        for (let s = 0; s < nSparks; s++) {
          const ang = s * (TAU / nSparks) + 0.35;
          const sx = ix + Math.cos(ang) * r;
          const sy = iy + Math.sin(ang) * r;
          ctx.fillStyle = 'rgba(46, 10, 5,' + (a * 0.85).toFixed(2) + ')';
          ctx.fillRect(Math.round(sx - spSz * 0.5 - 0.5), Math.round(sy - spSz * 0.5 - 0.5), spSz + 1, spSz + 1);
          ctx.fillStyle = rgbCss(colRGB, a);
          ctx.fillRect(Math.round(sx - spSz * 0.5), Math.round(sy - spSz * 0.5), spSz, spSz);
        }
      }

      // Pass 6: Expanding notched diamond capture stamp (replaces circular rings!)
      for (let i = 0; i < captures.length; i++) {
        const cap = captures[i];
        const cx = cap.x * CELL_PX;
        const cy = cap.y * CELL_PX;
        const fac = getFaction(cap.owner);
        if (PFX && PFX.drawCapture) {
          PFX.drawCapture(ctx, cap, { realm: currentRealm, zoom: zoom, fac: fac, color: fac.core, dark: fac.edge, hi: fac.hi, pxSpace: false });
          stats.draws++;
          continue;
        }
        const k = clamp((cap.age || 0) / Math.max(0.05, cap.maxAge || 1.2), 0, 1);
        const a = 1.0 - k;
        const maxR = Math.max(isMacro ? 140 : 48, (cap.radius || 10) * CELL_PX);
        const r = 6 + (1 - Math.pow(1 - k, 2)) * maxR;

        // Dark contrast halo ring
        ctx.strokeStyle = 'rgba(10, 12, 18,' + (a * 0.72).toFixed(2) + ')';
        ctx.lineWidth = isMacro ? 14 : 5;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.stroke();

        // Bright faction primary ring
        ctx.strokeStyle = rgbCss(fac.coreRGB, a * 0.96);
        ctx.lineWidth = isMacro ? 8 : 2.6;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.stroke();

        // Inner highlight echo ring
        if (k > 0.12) {
          ctx.strokeStyle = rgbCss(fac.hiRGB, a * 0.78);
          ctx.lineWidth = isMacro ? 4 : 1.4;
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.68, 0, TAU);
          ctx.stroke();
        }
      }

      // Pass 7: Forge fictional impact pulses with wall-shielded arc stops (no circular rings!)
      if (Forge) {
        Forge.renderImpactPulses(ctx, frame, zoom, viewBox, { realm: currentRealm });
      }
    }

    // -------------------------------------------------------------------------
    // Ambient FX (Deterministic Ash Motes & Volcanic Embers from frame.t)
    // -------------------------------------------------------------------------

    function renderAmbientFX(ctx, t, viewW, viewH, cam, isMacro) {
      if (!particleCfg.enabled) return;
      const eSpd = particleCfg.emberSpeed || particleCfg.speed;
      const aSpd = particleCfg.ashSpeed || particleCfg.speed;
      const isTide = currentRealm === 'tide';
      const isStar = currentRealm === 'star';

      // 1. World-space rising sparks/spores/salt motes directly over lava/hazard gorge (Mid/Close)
      if (!isMacro && particleCfg.emberDensity > 0 && emberSeeds.length > 0) {
        const mult = isStar ? 0.45 : (isTide ? 0.35 : 0.85);
        const count = Math.min(emberSeeds.length, Math.round(emberSeeds.length * particleCfg.emberDensity * mult));
        const hotCol = hasModOverrides ? particleCfg.emberHotRGB : (isStar ? [110, 228, 210] : (isTide ? [150, 174, 112] : [255, 191, 85]));
        const coolCol = hasModOverrides ? particleCfg.emberCoolRGB : (isStar ? [137, 131, 172] : (isTide ? [80, 119, 93] : [239, 100, 38]));
        for (let i = 0; i < count; i++) {
          const e = emberSeeds[i];
          const age = posmod(t * eSpd + e.ph, e.life);
          const frac = age / e.life;
          const x = e.ox + e.vx * age * 0.32 + Math.sin(age * 3.4 + e.ph) * 2.5;
          const y = e.oy + e.vy * age * (isStar ? 0.14 : 0.30);
          const al = Math.sin(frac * Math.PI);
          if (al <= 0.08) continue;
          const col = e.hot ? hotCol : coolCol;
          ctx.fillStyle = rgbCss(col, (e.hot ? 0.85 : 0.65) * al);
          ctx.fillRect(Math.round(x), Math.round(y), (frac < 0.36 && e.hot) ? 2 : 1, 1);
        }
      }

      // 2. Screen-space sparse drifting atmospheric motes (quiet — never static speckle)
      if (particleCfg.ashDensity > 0) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const count = Math.min(ashSeeds.length, Math.round(ashSeeds.length * particleCfg.ashDensity * (isMacro ? 0.22 : 0.42)));
        const sxScale = viewW / 1280;
        const syScale = viewH / 720;
        const ashAlphaMult = (particleCfg.ashAlpha !== undefined ? particleCfg.ashAlpha : 1.0) * 0.52;
        const moteCol = hasModOverrides ? particleCfg.ashRGB : (isStar ? [137, 131, 172] : (isTide ? [158, 186, 152] : [188, 166, 158]));
        for (let i = 0; i < count; i++) {
          const a = ashSeeds[i];
          const x = posmod((a.x + a.vx * t * aSpd * (isStar ? 0.45 : 0.8) + Math.sin(t * 1.1 + a.ph) * 4.0) * sxScale, viewW);
          const y = posmod((a.y + a.vy * t * aSpd * (isStar ? 0.35 : 0.7)) * syScale, viewH);
          ctx.fillStyle = rgbCss(moteCol, a.a * ashAlphaMult * (isMacro ? 0.55 : 1.0));
          ctx.fillRect(Math.round(x), Math.round(y), isStar ? 2 : a.sz, 1);
        }
        ctx.restore();
      }
    }

    // -------------------------------------------------------------------------
    // Dynamic Territory Changes & Macro Overview Overlays
    // -------------------------------------------------------------------------

    function drawDynamicOwnerChanges(ctx, ownerChanges, t, alphaScale) {
      if (!ownerChanges || !ownerChanges.length) return;
      for (let i = 0; i < ownerChanges.length; i++) {
        const oc = ownerChanges[i];
        if (!oc || !oc.owner) continue;
        const fac = getFaction(oc.owner);
        const cx = oc.x * CELL_PX;
        const cy = oc.y * CELL_PX;
        const rad = (oc.radius || 18) * CELL_PX;

        ctx.save();
        // Translucent faction control zone fill (~20% wash so underlying terrain & citadel shine!)
        ctx.fillStyle = rgbCss(fac.coreRGB, 0.20 * alphaScale);
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, TAU);
        ctx.fill();

        // Subtle crisp faction border rim so captured territory reads cleanly at wide overview
        ctx.strokeStyle = rgbCss(fac.coreRGB, 0.68 * alphaScale);
        ctx.lineWidth = Math.max(3, rad * 0.032);
        ctx.setLineDash([14, 9]);
        ctx.lineDashOffset = -t * 12;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
    }

    function renderMacroOverview(ctx, frame, scene, cam, opts, viewBox) {
      const Forge = getForge();
      if (scene && scene.theme === 'orbital' && Forge) {
        Forge.renderOrbitalScene(ctx, frame, scene, cam, opts, viewBox, opts.width || canvas.width || 1280, opts.height || canvas.height || 720, {
          drawGroundStructure,
          drawElevatedStructure,
          getFaction,
          drawStructureHP,
          drawBreachedRubble,
          frame,
          scene,
          world
        });
        renderForcesAndCombat(ctx, frame, scene, cam.zoom, viewBox);
        return;
      }

      const W = world.w, H = world.h;
      const worldWpx = W * CELL_PX;
      const worldHpx = H * CELL_PX;
      const t = frame.t || 0;

      // 1. Pre-baked cartographic terrain atlas
      if (overviewCanvas) {
        ctx.drawImage(overviewCanvas, 0, 0, W, H, 0, 0, worldWpx, worldHpx);
        stats.draws++;
      }

      // 2. Animated hazard / ocean / stellar void macro pass
      const PA = getPrismArt();
      if (PA && PA.renderMacroAnimated) {
        PA.renderMacroAnimated(ctx, world, t, cam.zoom, currentRealm, lavaCells, {
          hasModOverrides: hasModOverrides,
          magmaStops: magmaStops,
          cellPx: CELL_PX
        });
      } else {
        if (lavaCells.length > 0) {
          const flowArr = world.lavaFlow;
          const stride = 3;
          for (let i = 0; i < lavaCells.length; i += stride) {
            const packed = lavaCells[i];
            const lx = packed & 4095;
            const ly = packed >>> 12;
            const fl = flowArr ? flowArr[ly * W + lx] : 128;
            if (fl < 95) continue;
            const pulse = Math.sin(ly * 0.16 - t * 3.2 + lx * 0.08);
            if (pulse > 0.25) {
              ctx.fillStyle = pulse > 0.72 ? '#ffbf55' : '#ef6426';
              ctx.fillRect(lx * CELL_PX, ly * CELL_PX, CELL_PX * 2.2, CELL_PX * 2.2);
            }
          }
        }
        const seaTick = Math.floor(t * 2.4);
        ctx.fillStyle = 'rgba(130, 198, 228, 0.36)';
        for (let i = 0; i < 42; i++) {
          const gx = ((hashInt(i, seaTick, 19) % 100) + 455) * CELL_PX;
          const gy = ((hashInt(i, seaTick + 7, 37) % 440) + 36) * CELL_PX;
          ctx.fillRect(gx, gy, 24, 6);
        }
      }

      // 4. Territory control overlay (base world.owner + live frame.ownerChanges)
      const showTerr = opts.showTerritory !== undefined
        ? opts.showTerritory
        : !(scene && scene.settings && scene.settings.showTerritoryOverview === false);
      if (showTerr) {
        if (territoryCanvas) {
          ctx.drawImage(territoryCanvas, 0, 0, territoryCanvas.width, territoryCanvas.height, 0, 0, worldWpx, worldHpx);
          stats.draws++;
        }
        drawDynamicOwnerChanges(ctx, frame.ownerChanges, t, 1.0);
      }

      // 5. Chunky contour cartographic structure pips (black plum ink, NW bevel, jade keep seal)
      const structs = frame.structures || (scene && scene.structures) || [];
      const plumInk = currentRealm === 'ember' ? '#180E19' : (currentRealm === 'star' ? '#100C1C' : '#15111E');
      for (let i = 0; i < structs.length; i++) {
        const st = structs[i];
        const px = st.x * CELL_PX;
        const py = st.y * CELL_PX;
        const pw = (st.w || 1) * CELL_PX;
        const ph = (st.h || 1) * CELL_PX;
        const cx = px + pw * 0.5;
        const cy = py + ph * 0.5;
        const fac = getFaction(st.owner);

        if (st.type === 'bridge_stone' || st.type === 'bridge_wood') {
          ctx.fillStyle = 'rgba(12,8,18,0.58)';
          ctx.fillRect(px + 10, py + 12, pw + 4, ph + 4);
          ctx.fillStyle = plumInk;
          ctx.fillRect(px - 8, py - 8, pw + 16, ph + 16);
          ctx.fillStyle = st.type === 'bridge_stone' ? '#8EA39B' : '#9C784E';
          ctx.fillRect(px, py, pw, ph);
        } else if (st.type === 'keep') {
          const r = 48;
          ctx.fillStyle = 'rgba(12,8,18,0.60)';
          ctx.fillRect(cx - r + 14, cy - r + 14, r * 2, r * 2);
          ctx.fillStyle = plumInk;
          ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
          ctx.fillStyle = fac.mid;
          ctx.fillRect(cx - r + 10, cy - r + 10, (r - 10) * 2, (r - 10) * 2);
          ctx.fillStyle = fac.core;
          ctx.fillRect(cx - r + 10, cy - r + 10, (r - 10) * 2, 16);
          ctx.fillStyle = '#6EE4D2';
          ctx.fillRect(cx - 12, cy - 12, 24, 24);
        } else if (st.type === 'flag' || st.type.indexOf('tower_') === 0 || st.type === 'gate') {
          const r = st.type === 'flag' ? 22 : 28;
          ctx.fillStyle = plumInk;
          ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
          ctx.fillStyle = st.breached ? '#4a3d49' : fac.core;
          ctx.fillRect(cx - r + 6, cy - r + 6, (r - 6) * 2, (r - 6) * 2);
          if (!st.breached) {
            ctx.fillStyle = fac.hi;
            ctx.fillRect(cx - r + 6, cy - r + 6, (r - 6) * 2, 6);
          }
        }
      }

      // 5b. Forge network links & material cues in macro overview
      if (Forge) {
        if (opts.showLinks !== false) Forge.renderNetworkLinks(ctx, frame, scene, cam.zoom, viewBox, { realm: currentRealm });
        Forge.renderMaterialsLayer(ctx, frame, scene, world, cam.zoom, viewBox, Object.assign({}, opts, { realm: currentRealm }));
      }

      // 6. Rimmed army force clusters, bolts, impacts, splashes, and expanding capture pulses
      renderForcesAndCombat(ctx, frame, scene, cam.zoom, viewBox);
    }

    // -------------------------------------------------------------------------
    // Opt-In Director/Editor Overlays (NEVER drawn in clean film mode!)
    // -------------------------------------------------------------------------

    function renderOptionalOverlays(ctx, scene, cam, opts, viewW, viewH, viewBox) {
      const zoom = cam.zoom;

      // 1. Optional cell grid (close zoom only)
      if (opts.showGrid && zoom >= 0.75) {
        const x0 = Math.max(0, Math.floor(viewBox.x0 / CELL_PX));
        const y0 = Math.max(0, Math.floor(viewBox.y0 / CELL_PX));
        const x1 = Math.min(world.w, Math.ceil(viewBox.x1 / CELL_PX));
        const y1 = Math.min(world.h, Math.ceil(viewBox.y1 / CELL_PX));
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
        ctx.lineWidth = 1 / zoom;
        ctx.beginPath();
        for (let x = x0; x <= x1; x++) {
          ctx.moveTo(x * CELL_PX, y0 * CELL_PX);
          ctx.lineTo(x * CELL_PX, y1 * CELL_PX);
        }
        for (let y = y0; y <= y1; y++) {
          ctx.moveTo(x0 * CELL_PX, y * CELL_PX);
          ctx.lineTo(x1 * CELL_PX, y * CELL_PX);
        }
        ctx.stroke();
      }

      // 2. Optional group waypoint paths
      if (opts.showPaths && scene && Array.isArray(scene.groups)) {
        for (let i = 0; i < scene.groups.length; i++) {
          const g = scene.groups[i];
          if (!g.waypoints || g.waypoints.length < 2) continue;
          const fac = getFaction(g.owner);
          const isSel = opts.selectedGroupId && opts.selectedGroupId === g.id;
          ctx.save();
          ctx.strokeStyle = isSel ? '#ffffff' : rgbCss(fac.coreRGB, 0.80);
          ctx.lineWidth = (isSel ? 2.8 : 1.6) / zoom;
          ctx.setLineDash([6 / zoom, 4 / zoom]);
          ctx.beginPath();
          for (let j = 0; j < g.waypoints.length; j++) {
            const wx = g.waypoints[j][0] * CELL_PX;
            const wy = g.waypoints[j][1] * CELL_PX;
            if (j === 0) ctx.moveTo(wx, wy);
            else ctx.lineTo(wx, wy);
          }
          ctx.stroke();
          ctx.setLineDash([]);
          const nodeR = (isSel ? 5 : 3.5) / zoom;
          for (let j = 0; j < g.waypoints.length; j++) {
            const wx = g.waypoints[j][0] * CELL_PX;
            const wy = g.waypoints[j][1] * CELL_PX;
            ctx.fillStyle = '#0e1017';
            ctx.fillRect(wx - nodeR - 1 / zoom, wy - nodeR - 1 / zoom, (nodeR + 1 / zoom) * 2, (nodeR + 1 / zoom) * 2);
            ctx.fillStyle = isSel ? '#ffe966' : fac.core;
            ctx.fillRect(wx - nodeR, wy - nodeR, nodeR * 2, nodeR * 2);
          }
          ctx.restore();
        }
      }

      // 2b. Selectable group movement boundary overlays (leash circle or rect)
      const Forge = getForge();
      if (Forge) {
        Forge.renderGroupBoundaries(ctx, scene, cam, opts, getFaction);
      }

      // 3. Optional selected structure highlight brackets
      if (opts.selectedStructId && scene && Array.isArray(scene.structures)) {
        const st = scene.structures.find(function (s) { return s.id === opts.selectedStructId; });
        if (st) {
          const px = st.x * CELL_PX;
          const py = st.y * CELL_PX;
          const pw = (st.w || 1) * CELL_PX;
          const ph = (st.h || 1) * CELL_PX;
          ctx.strokeStyle = '#ffe866';
          ctx.lineWidth = 2 / zoom;
          ctx.strokeRect(px - 2 / zoom, py - 2 / zoom, pw + 4 / zoom, ph + 4 / zoom);
        }
      }

      // 4. Optional editor brush hover cursor
      if (opts.hoverCell && typeof opts.hoverCell.x === 'number' && typeof opts.hoverCell.y === 'number') {
        const hx = (opts.hoverCell.x + 0.5) * CELL_PX;
        const hy = (opts.hoverCell.y + 0.5) * CELL_PX;
        const r = Math.max(0.5, (opts.brushRadius || 1) - 0.5) * CELL_PX;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6 / zoom;
        ctx.beginPath();
        ctx.arc(hx, hy, r + CELL_PX * 0.5, 0, TAU);
        ctx.stroke();
      }

      // 5. Optional cartographic continent & landmark labels (strictly opt-in, terrestrial only!)
      if (opts.showLabels === true && !(scene && scene.theme === 'orbital') && Array.isArray(Cat.CONTINENTS)) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const camWx = cam.x * CELL_PX;
        const camWy = cam.y * CELL_PX;
        const toScreen = function (cxCell, cyCell) {
          return [
            (cxCell * CELL_PX - camWx) * zoom + viewW * 0.5,
            (cyCell * CELL_PX - camWy) * zoom + viewH * 0.5
          ];
        };

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let i = 0; i < Cat.CONTINENTS.length; i++) {
          const cont = Cat.CONTINENTS[i];
          const b = cont.bounds;
          const center = toScreen((b.x0 + b.x1) * 0.5, b.y0 - 6);
          if (zoom < 0.65) {
            ctx.font = '700 18px "Trebuchet MS", "Segoe UI", sans-serif';
            ctx.lineWidth = 4;
            ctx.strokeStyle = 'rgba(6, 10, 18, 0.90)';
            ctx.strokeText(cont.name.toUpperCase(), center[0], center[1]);
            ctx.fillStyle = '#f5ebd1';
            ctx.fillText(cont.name.toUpperCase(), center[0], center[1]);

            ctx.font = '600 11px "Trebuchet MS", "Segoe UI", sans-serif';
            ctx.lineWidth = 3;
            ctx.strokeText(cont.subtitle, center[0], center[1] + 15);
            ctx.fillStyle = '#cbd5e1';
            ctx.fillText(cont.subtitle, center[0], center[1] + 15);
          }

          const lms = cont.landmarks || [];
          ctx.font = '600 11px "Trebuchet MS", "Segoe UI", sans-serif';
          ctx.lineWidth = 3;
          for (let j = 0; j < lms.length; j++) {
            const lm = lms[j];
            const pt = toScreen(lm.x, lm.y - 12);
            if (pt[0] < -80 || pt[0] > viewW + 80 || pt[1] < -20 || pt[1] > viewH + 20) continue;
            ctx.strokeStyle = 'rgba(6, 8, 14, 0.88)';
            ctx.strokeText(lm.name, pt[0], pt[1]);
            ctx.fillStyle = '#edf2f7';
            ctx.fillText(lm.name, pt[0], pt[1]);
          }
        }

        // Sundered Sea label at wide zoom
        if (zoom < 0.45) {
          const seaPt = toScreen(504, 256);
          ctx.font = 'italic 600 12px Georgia, serif';
          ctx.fillStyle = 'rgba(5, 14, 24, 0.85)';
          ctx.fillText('THE SUNDERED SEA', seaPt[0] + 1, seaPt[1] + 1);
          ctx.fillStyle = '#7bbad6';
          ctx.fillText('THE SUNDERED SEA', seaPt[0], seaPt[1]);
        }
        ctx.restore();
      }
    }

    // -------------------------------------------------------------------------
    // Public API Methods
    // -------------------------------------------------------------------------

    function setWorld(newWorld, newModState) {
      world = newWorld;
      if (newModState !== undefined) modState = newModState;
      rebuildResolvedTables();
      chunkCache.clear();
      stats.cachedChunks = 0;
      overviewCanvas = null;
      territoryCanvas = null;
      if (world) {
        rebuildLavaIndex();
        updateOverviewRect(0, 0, world.w - 1, world.h - 1);
        updateTerritoryOverlayRect(0, 0, world.w - 1, world.h - 1);
      }
    }

    function setRealm(name) {
      const next = normalizeRealm(name);
      if (next === currentRealm && overviewCanvas) return currentRealm;
      currentRealm = next;
      rebuildResolvedTables();
      chunkCache.clear();
      stats.cachedChunks = 0;
      overviewCanvas = null;
      territoryCanvas = null;
      if (world) {
        updateOverviewRect(0, 0, world.w - 1, world.h - 1);
        updateTerritoryOverlayRect(0, 0, world.w - 1, world.h - 1);
      }
      return currentRealm;
    }

    function getRealm() {
      return currentRealm;
    }

    function setModState(newModState) {
      modState = newModState || null;
      rebuildResolvedTables();
      chunkCache.clear();
      stats.cachedChunks = 0;
      if (world) {
        updateOverviewRect(0, 0, world.w - 1, world.h - 1);
        updateTerritoryOverlayRect(0, 0, world.w - 1, world.h - 1);
      }
    }

    function markDirtyRect(x0, y0, x1, y1) {
      if (!world) return;
      const cx0 = clamp(Math.floor((x0 - 1) / CHUNK_CELLS), 0, Math.floor((world.w - 1) / CHUNK_CELLS));
      const cy0 = clamp(Math.floor((y0 - 1) / CHUNK_CELLS), 0, Math.floor((world.h - 1) / CHUNK_CELLS));
      const cx1 = clamp(Math.floor((x1 + 1) / CHUNK_CELLS), 0, Math.floor((world.w - 1) / CHUNK_CELLS));
      const cy1 = clamp(Math.floor((y1 + 1) / CHUNK_CELLS), 0, Math.floor((world.h - 1) / CHUNK_CELLS));
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          chunkCache.delete(cx + ',' + cy);
        }
      }
      stats.cachedChunks = chunkCache.size;
      updateOverviewRect(x0, y0, x1, y1);
      updateTerritoryOverlayRect(x0, y0, x1, y1);
      rebuildLavaIndex();
    }

    function render(frame, worldArg, scene, cam, opts) {
      if (!canvas || !mainCtx) return;
      if (worldArg && worldArg !== world) {
        setWorld(worldArg, modState);
      }
      if (!world) return;

      opts = opts || {};
      if (opts.realm !== undefined && normalizeRealm(opts.realm) !== currentRealm) {
        setRealm(opts.realm);
      }
      frame = frame || { t: 0, units: [], structures: [], bolts: [], impacts: [], splashes: [], captures: [], ownerChanges: [] };
      cam = cam || { x: world.w * 0.5, y: world.h * 0.5, zoom: 0.15625 };
      activeFrame = frame;
      activeScene = scene || null;
      activeStructs = frame.structures || (scene && scene.structures) || null;

      const viewW = opts.width || canvas.width || 1280;
      const viewH = opts.height || canvas.height || 720;
      if (canvas.width !== viewW) canvas.width = viewW;
      if (canvas.height !== viewH) canvas.height = viewH;

      frameCounter++;
      stats.draws = 0;

      const ctx = mainCtx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = false;

      const Forge = getForge();
      const isOrbital = !!(scene && scene.theme === 'orbital');

      // Realm-matched backdrop for terrestrial scenes (orbital draws its own deep-space backdrop)
      if (!isOrbital) {
        ctx.fillStyle = getBackdropHex();
        ctx.fillRect(0, 0, viewW, viewH);
      }

      const zoom = Math.max(0.05, cam.zoom || 0.16);
      activeZoom = zoom;
      const camWx = cam.x * CELL_PX;
      const camWy = cam.y * CELL_PX;
      const tx = Math.round(viewW * 0.5 - camWx * zoom);
      const ty = Math.round(viewH * 0.5 - camWy * zoom);

      const halfWorldW = (viewW * 0.5) / zoom;
      const halfWorldH = (viewH * 0.5) / zoom;
      const viewBox = {
        x0: camWx - halfWorldW,
        y0: camWy - halfWorldH,
        x1: camWx + halfWorldW,
        y1: camWy + halfWorldH
      };

      const isMacro = zoom < OVERVIEW_LOD_ZOOM;
      stats.mode = isOrbital ? (isMacro ? 'orbital-fleet' : 'orbital-detail') : (isMacro ? 'overview' : 'detail');

      ctx.save();
      ctx.setTransform(zoom, 0, 0, zoom, tx, ty);
      ctx.imageSmoothingEnabled = false;

      if (isOrbital && Forge) {
        Forge.renderOrbitalScene(ctx, frame, scene, cam, Object.assign({}, opts, { realm: currentRealm }), viewBox, viewW, viewH, {
          drawGroundStructure,
          drawElevatedStructure,
          getFaction,
          drawStructureHP,
          drawBreachedRubble,
          frame,
          scene,
          world,
          realm: currentRealm
        });
        renderForcesAndCombat(ctx, frame, scene, zoom, viewBox);
      } else if (isMacro) {
        renderMacroOverview(ctx, frame, scene, cam, opts, viewBox);
      } else {
        // ---- MID & CLOSE DETAIL MODE (Chunk-Cached Terrain + Living Magma + Sprites) ----
        const cMinX = clamp(Math.floor(viewBox.x0 / CELL_PX) - 1, 0, world.w - 1);
        const cMinY = clamp(Math.floor(viewBox.y0 / CELL_PX) - 1, 0, world.h - 1);
        const cMaxX = clamp(Math.ceil(viewBox.x1 / CELL_PX) + 1, 0, world.w - 1);
        const cMaxY = clamp(Math.ceil(viewBox.y1 / CELL_PX) + 1, 0, world.h - 1);

        // 1. Visible static terrain chunks (lazy LRU cached, zero seams)
        const chX0 = Math.floor(cMinX / CHUNK_CELLS);
        const chY0 = Math.floor(cMinY / CHUNK_CELLS);
        const chX1 = Math.floor(cMaxX / CHUNK_CELLS);
        const chY1 = Math.floor(cMaxY / CHUNK_CELLS);

        for (let cy = chY0; cy <= chY1; cy++) {
          for (let cx = chX0; cx <= chX1; cx++) {
            const chunk = getOrBakeChunk(cx, cy);
            if (chunk) {
              ctx.drawImage(chunk, cx * CHUNK_PX, cy * CHUNK_PX);
              stats.draws++;
            }
          }
        }

        // 2. Living magma pass (7-stop volcanic palette + dual-phase crust cracks + shore glints)
        renderLivingMagma(ctx, frame.t || 0, cMinX, cMinY, cMaxX, cMaxY);

        // 3. Animated water glints, shoreline foam, fissure vents & shimmering crystals
        renderAnimatedEnvironment(ctx, frame.t || 0, cMinX, cMinY, cMaxX, cMaxY);

        // 4. Optional subtle territory tint in detail view if explicitly toggled on
        if (opts.showTerritory === true) {
          if (territoryCanvas) {
            ctx.save();
            ctx.globalAlpha = 0.28;
            ctx.drawImage(territoryCanvas, 0, 0, territoryCanvas.width, territoryCanvas.height, 0, 0, world.w * CELL_PX, world.h * CELL_PX);
            ctx.restore();
          }
          drawDynamicOwnerChanges(ctx, frame.ownerChanges, frame.t || 0, 0.50);
        }

        // 5. Ground-level structures (roads & bridges) rendered BEFORE units
        const structs = frame.structures || (scene && scene.structures) || [];
        const elevated = [];
        for (let i = 0; i < structs.length; i++) {
          const st = structs[i];
          const sx0 = st.x * CELL_PX;
          const sy0 = st.y * CELL_PX;
          const sx1 = sx0 + (st.w || 1) * CELL_PX;
          const sy1 = sy0 + (st.h || 1) * CELL_PX;
          if (sx1 < viewBox.x0 - 48 || sx0 > viewBox.x1 + 48 || sy1 < viewBox.y0 - 48 || sy0 > viewBox.y1 + 48) {
            continue;
          }
          if (st.type === 'road' || st.type === 'road_slate' || st.type === 'bridge_stone' || st.type === 'bridge_wood' || (Forge && Forge.isGroundStructure(st.type))) {
            drawGroundStructure(ctx, st, frame.t || 0);
          } else {
            elevated.push(st);
          }
        }

        // 5b. Forge component network conduits (routed beneath elevated props & units)
        if (Forge) {
          if (opts.showLinks !== false) Forge.renderNetworkLinks(ctx, frame, scene, zoom, viewBox, { realm: currentRealm });
        }

        // 6. Sort elevated structures by south Y edge for crisp overlapping depth
        elevated.sort(function (a, b) {
          return (a.y + (a.h || 1)) - (b.y + (b.h || 1));
        });
        for (let i = 0; i < elevated.length; i++) {
          drawElevatedStructure(ctx, elevated[i], frame.t || 0);
        }

        // 6b. Forge shared material cues (wet/heat/basalt crust/steam/debris + optional overlay)
        if (Forge) {
          Forge.renderMaterialsLayer(ctx, frame, scene, world, zoom, viewBox, Object.assign({}, opts, { realm: currentRealm }));
        }

        // 7. Forces, commanders, splashes, bolts, impacts, and capture pulses
        renderForcesAndCombat(ctx, frame, scene, zoom, viewBox);
      }

      // 8. Ambient volcanic embers & drifting ash motes (terrestrial scenes only)
      if (!isOrbital) {
        renderAmbientFX(ctx, frame.t || 0, viewW, viewH, cam, isMacro);
      }

      // 9. Opt-in overlays (grid, paths, selection, brush cursor, cartographic labels)
      renderOptionalOverlays(ctx, scene, cam, opts, viewW, viewH, viewBox);

      ctx.restore();
      stats.cachedChunks = chunkCache.size;
    }

    /**
     * Render crisp two-continent minimap with dynamic territory, lava glow,
     * troop pips, capture pulses, and white camera viewport rectangle.
     */
    function renderMinimap(ctx, w, h, worldArg, frame, cam, viewW, viewH) {
      if (!ctx) return;
      if (worldArg && worldArg !== world) setWorld(worldArg, modState);
      if (!world) return;

      const Forge = getForge();
      if (activeScene && activeScene.theme === 'orbital' && Forge) {
        Forge.renderOrbitalMinimap(ctx, w, h, world, activeScene, frame, cam, viewW, viewH, getFaction);
        return;
      }

      const W = world.w, H = world.h;
      const sx = w / W;
      const sy = h / H;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = getBackdropHex();
      ctx.fillRect(0, 0, w, h);

      if (overviewCanvas) {
        ctx.drawImage(overviewCanvas, 0, 0, W, H, 0, 0, w, h);
      }
      if (territoryCanvas) {
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.drawImage(territoryCanvas, 0, 0, territoryCanvas.width, territoryCanvas.height, 0, 0, w, h);
        ctx.restore();
      }

      // Dynamic captured territory zones on minimap
      if (frame && frame.ownerChanges) {
        for (let i = 0; i < frame.ownerChanges.length; i++) {
          const oc = frame.ownerChanges[i];
          if (!oc || !oc.owner) continue;
          const fac = getFaction(oc.owner);
          ctx.fillStyle = rgbCss(fac.coreRGB, 0.42);
          ctx.beginPath();
          ctx.arc(oc.x * sx, oc.y * sy, Math.max(2, (oc.radius || 16) * sx), 0, TAU);
          ctx.fill();
        }
      }

      // Troop pips on minimap (sampled stride for huge armies)
      if (frame && frame.units && frame.units.length > 0) {
        const units = frame.units;
        const step = units.length > 600 ? 2 : 1;
        for (let i = 0; i < units.length; i += step) {
          const u = units[i];
          if (!u.alive) continue;
          const fac = getFaction(u.owner);
          ctx.fillStyle = fac.core;
          const px = Math.round(u.x * sx);
          const py = Math.round(u.y * sy);
          const sz = u.commander ? 3 : 2;
          ctx.fillRect(px, py, sz, sz);
        }
      }

      // Active capture rings on minimap
      if (frame && frame.captures) {
        for (let i = 0; i < frame.captures.length; i++) {
          const cap = frame.captures[i];
          const k = clamp((cap.age || 0) / Math.max(0.05, cap.maxAge || 1.2), 0, 1);
          const fac = getFaction(cap.owner);
          ctx.strokeStyle = rgbCss(fac.hiRGB, 1 - k);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cap.x * sx, cap.y * sy, 3 + k * 14, 0, TAU);
          ctx.stroke();
        }
      }

      // Crisp dark-outlined white camera viewport rectangle
      if (cam && viewW > 0 && viewH > 0) {
        const zoom = Math.max(0.05, cam.zoom || 0.16);
        const visCellsW = (viewW / zoom) / CELL_PX;
        const visCellsH = (viewH / zoom) / CELL_PX;
        const rx = (cam.x - visCellsW * 0.5) * sx;
        const ry = (cam.y - visCellsH * 0.5) * sy;
        const rw = visCellsW * sx;
        const rh = visCellsH * sy;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
        ctx.lineWidth = 3;
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.25;
        ctx.strokeRect(rx, ry, rw, rh);
      }

      ctx.restore();
    }

    function getStats() {
      return {
        cachedChunks: stats.cachedChunks,
        draws: stats.draws,
        mode: stats.mode,
        overviewUpdates: stats.overviewUpdates
      };
    }

    // Initialize default tables immediately so renderer is ready before setWorld
    rebuildResolvedTables();

    return {
      CELL_PX: CELL_PX,
      CHUNK_CELLS: CHUNK_CELLS,
      OVERVIEW_LOD_ZOOM: OVERVIEW_LOD_ZOOM,
      REALMS: REALMS,
      setRealm: setRealm,
      getRealm: getRealm,
      setWorld: setWorld,
      setModState: setModState,
      markDirtyRect: markDirtyRect,
      render: render,
      renderMinimap: renderMinimap,
      getStats: getStats
    };
  }

  return {
    CELL_PX: CELL_PX,
    CHUNK_CELLS: CHUNK_CELLS,
    OVERVIEW_LOD_ZOOM: OVERVIEW_LOD_ZOOM,
    REALMS: REALMS,
    normalizeRealm: normalizeRealm,
    createRenderer: createRenderer
  };
});
