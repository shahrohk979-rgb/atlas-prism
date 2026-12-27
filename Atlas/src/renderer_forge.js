/**
 * src/renderer_forge.js — Crisp Retro Pixel-Art Renderer Module for Ashen Atlas Forge.
 *
 * Dual-environment UMD module:
 *   - Browser: window.Atlas.RendererForge
 *   - Node.js: module.exports
 * Zero DOM dependencies beyond passed canvas/ctx, zero eval, zero network/HTTP calls.
 *
 * Delivers:
 *   1. Deep-space Orbital Mode (stepped nebula, curved planetary horizon limb,
 *      3-layer parallax twinkling pixel starfield, 3 distinct massive capital ship
 *      silhouettes — Vanguard Dreadnought, Aegis Carrier, Solstice Frigate —
 *      plus enterable cutaway deck bay, room washes, gravity grids, vacuum frost,
 *      and breach warning stripes).
 *   2. New Forge structure pixel art (deck_floor, boat_dock, wall_wood, wall_stone,
 *      wall_glass, wall_metal, water_wheel, junction_node, powered_gate, signal_light,
 *      hull_bulkhead, view_window, airlock, reactor_core, grav_emitter, air_scrubber,
 *      console_desk, med_bay, cargo_crate, thruster_pod).
 *   3. Orthogonal pixel-routed component network conduits with flowing power pulses.
 *   4. Shared composable material cues (wet darkening, heat shimmer/embers, basalt crust,
 *      billowing steam, material debris, optional inspectable material tint overlay)
 *      and fictional geometric radial impact pulses with wall-shielded arc stops.
 *   5. Army Forge visuals: deep-water skiff boats with V-wakes, shallow wading ripples,
 *      low-G bob/halo, vacuum O2 warnings, cause-coded death particles & fading traces
 *      with aggregated xN casualty pills, and selectable group movement boundaries.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.RendererForge = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CELL_PX = 8;
  const TAU = Math.PI * 2;
  let activeRealm = 'tide';

  function getPrismArch() {
    return (typeof globalThis !== 'undefined' && globalThis.Atlas && globalThis.Atlas.PrismArch) || null;
  }

  function getPrismFX() {
    return (typeof globalThis !== 'undefined' && globalThis.Atlas && globalThis.Atlas.PrismFX) || null;
  }

  function realmKeyInk() {
    const PA = getPrismArch();
    if (PA && PA.getPal) return PA.getPal(activeRealm).ink;
    return '#15101D';
  }

  const GROUND_TYPES = {
    deck_floor: true,
    boat_dock: true
  };

  const ELEVATED_TYPES = {
    wall_wood: true,
    wall_stone: true,
    wall_glass: true,
    wall_metal: true,
    water_wheel: true,
    junction_node: true,
    powered_gate: true,
    signal_light: true,
    hull_bulkhead: true,
    view_window: true,
    airlock: true,
    reactor_core: true,
    grav_emitter: true,
    air_scrubber: true,
    console_desk: true,
    med_bay: true,
    cargo_crate: true,
    thruster_pod: true
  };

  // ---------------------------------------------------------------------------
  // Pure Deterministic Helpers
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

  function parseHexRGB(hex, fallback) {
    if (Array.isArray(hex) && hex.length >= 3) return [hex[0] | 0, hex[1] | 0, hex[2] | 0];
    if (typeof hex !== 'string') return fallback || [120, 140, 165];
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
    return fallback || [120, 140, 165];
  }

  function rgbCss(rgb, a) {
    if (a === undefined || a >= 1) {
      return 'rgb(' + (rgb[0] | 0) + ',' + (rgb[1] | 0) + ',' + (rgb[2] | 0) + ')';
    }
    return 'rgba(' + (rgb[0] | 0) + ',' + (rgb[1] | 0) + ',' + (rgb[2] | 0) + ',' + a.toFixed(3) + ')';
  }

  function shadeRGB(rgb, factor) {
    return [
      clamp((rgb[0] * factor) | 0, 0, 255),
      clamp((rgb[1] * factor) | 0, 0, 255),
      clamp((rgb[2] * factor) | 0, 0, 255)
    ];
  }

  function lerpRGB(a, b, t) {
    const it = 1 - t;
    return [
      (a[0] * it + b[0] * t) | 0,
      (a[1] * it + b[1] * t) | 0,
      (a[2] * it + b[2] * t) | 0
    ];
  }

  // Per-frame lookup caches (WeakMap so zero memory leaks across frames)
  const matMapCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  const powerMapCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  function getMatLookup(frame) {
    if (!frame || !frame.materials) return null;
    if (matMapCache && matMapCache.has(frame)) return matMapCache.get(frame);
    const m = frame.materials;
    const map = new Map();
    const cells = m.overlayCells || m.cells || (Array.isArray(m) ? m : null);
    if (Array.isArray(cells)) {
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (c && typeof c.x === 'number' && typeof c.y === 'number') {
          map.set((c.x | 0) + ',' + (c.y | 0), c);
        }
      }
    } else if (cells && typeof cells === 'object') {
      if (typeof cells.forEach === 'function') {
        cells.forEach(function (v, k) { map.set(k, v); });
      } else {
        const keys = Object.keys(cells);
        for (let i = 0; i < keys.length; i++) map.set(keys[i], cells[keys[i]]);
      }
    }
    if (matMapCache) matMapCache.set(frame, map);
    return map;
  }

  function sampleCellMat(frame, cx, cy) {
    const map = getMatLookup(frame);
    if (!map || map.size === 0) return null;
    return map.get((cx | 0) + ',' + (cy | 0)) || null;
  }

  function getPowerLookup(frame) {
    if (!frame) return null;
    if (powerMapCache && powerMapCache.has(frame)) return powerMapCache.get(frame);
    const map = new Map();
    const net = frame.network;
    if (net) {
      const nodes = net.nodes || net.components;
      if (Array.isArray(nodes)) {
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          if (!n) continue;
          const p = (n.powered !== undefined) ? !!n.powered : (n.active !== undefined ? !!n.active : !!n.on);
          if (n.id) map.set(n.id, p);
          if (n.structId) map.set(n.structId, p);
        }
      } else if (nodes && typeof nodes === 'object') {
        const keys = Object.keys(nodes);
        for (let i = 0; i < keys.length; i++) {
          const v = nodes[keys[i]];
          const p = typeof v === 'boolean' ? v : !!(v && (v.powered !== undefined ? v.powered : v.active));
          map.set(keys[i], p);
        }
      }
      if (net.powered && typeof net.powered === 'object') {
        if (Array.isArray(net.powered)) {
          for (let i = 0; i < net.powered.length; i++) map.set(net.powered[i], true);
        } else {
          const keys = Object.keys(net.powered);
          for (let i = 0; i < keys.length; i++) map.set(keys[i], !!net.powered[keys[i]]);
        }
      }
    }
    if (powerMapCache) powerMapCache.set(frame, map);
    return map;
  }

  function isStructPowered(st, frame, scene) {
    if (!st) return false;
    if (st.breached) return false;
    if (typeof st.powered === 'boolean') return st.powered;
    const pmap = getPowerLookup(frame);
    if (pmap && st.id && pmap.has(st.id)) return pmap.get(st.id);
    if (typeof st.active === 'boolean') return st.active;
    // Fallback to scene links if frame didn't populate per-struct powered flags
    if (scene && Array.isArray(scene.links) && st.id) {
      let touched = false;
      let anyActive = false;
      for (let i = 0; i < scene.links.length; i++) {
        const l = scene.links[i];
        if (l.from === st.id || l.to === st.id) {
          touched = true;
          if (l.active !== false) anyActive = true;
        }
      }
      if (touched) return anyActive;
    }
    // Generators default active unless explicitly off
    if (st.type === 'water_wheel' || st.type === 'reactor_core') return true;
    return true;
  }

  function getStructHeatWet(st, frame) {
    let wet = typeof st.wet === 'number' ? st.wet : 0;
    let heat = typeof st.heat === 'number' ? st.heat : 0;
    if (frame && frame.materials) {
      const cx = Math.floor(st.x + (st.w || 1) * 0.5);
      const cy = Math.floor(st.y + (st.h || 1) * 0.5);
      const c = sampleCellMat(frame, cx, cy) || sampleCellMat(frame, st.x, st.y);
      if (c) {
        if (typeof c.wet === 'number' && c.wet > wet) wet = c.wet;
        if (typeof c.heat === 'number' && c.heat > heat) heat = c.heat;
      }
    }
    return { wet: clamp(wet, 0, 1), heat: clamp(heat, 0, 1) };
  }

  // ---------------------------------------------------------------------------
  // 1. ORBITAL MODE: DEEP-SPACE BACKDROP, PARALLAX STARS & 3 CAPITAL SHIPS
  // ---------------------------------------------------------------------------

  // Deterministic pre-seeded starfield tables (3 parallax depths)
  const STAR_LAYERS = (function () {
    const layers = [];
    const specs = [
      { count: 190, parallax: 0.05, drift: 1.1, size: 1, palette: ['#4c628a', '#6882ad', '#8ba4cc', '#5a6e94'] },
      { count: 105, parallax: 0.14, drift: 2.6, size: 1.5, palette: ['#c2d9ff', '#ffe2a6', '#7cecff', '#dce8ff', '#ffd09c'] },
      { count: 44,  parallax: 0.28, drift: 4.8, size: 2, palette: ['#ffffff', '#98f2ff', '#ffe599', '#d2e4ff'] }
    ];
    for (let L = 0; L < specs.length; L++) {
      const sp = specs[L];
      const arr = [];
      for (let i = 0; i < sp.count; i++) {
        arr.push({
          x: hash2(i, L * 19 + 1, 7703),
          y: hash2(i, L * 19 + 7, 7703),
          ph: hash2(i, L * 19 + 13, 7703) * TAU,
          spd: 1.6 + hash2(i, L * 19 + 29, 7703) * 3.2,
          col: sp.palette[hashInt(i, L, 7703) % sp.palette.length],
          cross: L === 2 && (hashInt(i, 91, 7703) % 3 === 0)
        });
      }
      layers.push({ parallax: sp.parallax, drift: sp.drift, size: sp.size, stars: arr });
    }
    return layers;
  })();

  function renderOrbitalBackdrop(ctx, frame, scene, cam, viewW, viewH) {
    const t = (frame && frame.t) || 0;
    const cx = (cam && cam.x) || 512;
    const cy = (cam && cam.y) || 256;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;

    // 1. Pixel-stepped deep-space vertical bands tuned to active realm
    const bands = 18;
    const bandH = Math.ceil(viewH / bands);
    let topRGB = [10, 9, 20];
    let midRGB = [20, 18, 38];
    let botRGB = [11, 10, 22];
    if (activeRealm === 'ember') {
      topRGB = [16, 10, 18];
      midRGB = [34, 18, 28];
      botRGB = [14, 9, 16];
    } else if (activeRealm === 'tide') {
      topRGB = [10, 16, 24];
      midRGB = [18, 34, 42];
      botRGB = [10, 16, 24];
    }
    for (let i = 0; i < bands; i++) {
      const f = i / (bands - 1);
      const col = f < 0.62
        ? lerpRGB(topRGB, midRGB, f / 0.62)
        : lerpRGB(midRGB, botRGB, (f - 0.62) / 0.38);
      ctx.fillStyle = rgbCss(col);
      ctx.fillRect(0, i * bandH, viewW, bandH + 1);
    }

    // 2. Crisp pixel-stepped, Bayer-dithered nebula dust clouds (vivid yet keeps silhouettes razor-crisp)
    const nebOffX = -cx * 0.08 - t * 0.8;
    const nebOffY = -cy * 0.05;
    const nebCell = 4;
    const nebClouds = [
      { bx: 0.16, by: 0.23, rx: 190, ry: 68, tilt: -0.18, c0: [18, 48, 86],  c1: [30, 108, 146], c2: [86, 206, 232], seed: 11 },
      { bx: 0.72, by: 0.21, rx: 220, ry: 72, tilt: 0.14,  c0: [52, 22, 74],  c1: [112, 42, 118], c2: [212, 114, 152], seed: 23 },
      { bx: 0.44, by: 0.56, rx: 250, ry: 64, tilt: -0.09, c0: [18, 56, 84],  c1: [28, 128, 134], c2: [96, 224, 196], seed: 37 },
      { bx: 0.86, by: 0.64, rx: 185, ry: 58, tilt: 0.22,  c0: [64, 34, 24],  c1: [148, 78, 38],  c2: [242, 166, 84], seed: 53 },
      { bx: 0.26, by: 0.72, rx: 165, ry: 52, tilt: -0.12, c0: [38, 22, 72],  c1: [82, 46, 138],  c2: [144, 110, 220], seed: 71 }
    ];
    for (let w = 0; w < nebClouds.length; w++) {
      const nc = nebClouds[w];
      const wrapW = viewW + nc.rx * 2;
      const wrapH = viewH + nc.ry * 2;
      const wcx = posmod(nc.bx * viewW + nebOffX * (0.45 + w * 0.08), wrapW) - nc.rx;
      const wcy = posmod(nc.by * viewH + nebOffY * (0.45 + w * 0.06), wrapH) - nc.ry;
      const stepX = nebCell * 4;
      const stepY = nebCell * 3;
      const cosT = Math.cos(nc.tilt);
      const sinT = Math.sin(nc.tilt);
      for (let ly = -nc.ry; ly <= nc.ry; ly += stepY) {
        for (let lx = -nc.rx; lx <= nc.rx; lx += stepX) {
          const ux = (lx * cosT - ly * sinT) / nc.rx;
          const uy = (lx * sinT + ly * cosT) / nc.ry;
          const d2 = ux * ux + uy * uy;
          if (d2 >= 1.15) continue;
          const n1 = hash2(Math.round(lx / stepX), Math.round(ly / stepY), nc.seed);
          const n2 = hash2(Math.round(lx / stepX) + 17, Math.round(ly / stepY) - 11, nc.seed + 5);
          // Stepped ribbon density with organic frayed edge
          const dens = (1 - Math.sqrt(d2)) * (0.58 + n1 * 0.62) + (Math.sin(ux * 4.5 + nc.seed) * 0.14);
          if (dens < 0.24) continue;
          const px = Math.round((wcx + lx) / nebCell) * nebCell;
          const py = Math.round((wcy + ly) / nebCell) * nebCell;
          if (px < -stepX || px > viewW + stepX || py < -stepY || py > viewH + stepY) continue;
          if (dens > 0.72) {
            ctx.fillStyle = rgbCss(nc.c2, 0.14);
            ctx.fillRect(px, py, stepX - (n2 > 0.5 ? nebCell : 0), stepY - nebCell);
            if (n2 > 0.62) {
              ctx.fillStyle = rgbCss(nc.c2, 0.34);
              ctx.fillRect(px + nebCell, py + nebCell, 2, 2);
            }
          } else if (dens > 0.46) {
            ctx.fillStyle = rgbCss(nc.c1, 0.18);
            ctx.fillRect(px, py, stepX + (n1 > 0.6 ? nebCell : 0), stepY);
            if (n2 > 0.76) {
              ctx.fillStyle = rgbCss(nc.c2, 0.28);
              ctx.fillRect(px + 4, py + 2, 2, 2);
            }
          } else if ((Math.round(lx / stepX) + Math.round(ly / stepY)) % 2 === 0 || n1 > 0.55) {
            ctx.fillStyle = rgbCss(nc.c0, 0.24);
            ctx.fillRect(px, py, stepX - nebCell, stepY);
          }
        }
      }
      // Subtle crisp nebula core dust motes & filament specks
      for (let m = 0; m < 10; m++) {
        const mx = Math.round(wcx + (hash2(m, 3, nc.seed) - 0.5) * nc.rx * 1.35);
        const my = Math.round(wcy + (hash2(m, 9, nc.seed) - 0.5) * nc.ry * 1.15);
        if (mx < 0 || mx >= viewW || my < 0 || my >= viewH) continue;
        const tw = 0.4 + 0.5 * Math.sin(t * (1.8 + m * 0.25) + m * 2.1 + nc.seed);
        ctx.fillStyle = rgbCss(nc.c2, 0.48 * tw);
        ctx.fillRect(mx, my, m % 3 === 0 ? 3 : 2, 2);
      }
    }

    // 3. Subtle distant orbital station ring arc in upper-left background
    ctx.save();
    ctx.strokeStyle = 'rgba(72, 180, 220, 0.12)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(viewW * 0.14 - cx * 0.04, -viewH * 0.32 - cy * 0.03, viewW * 0.56, 0.25, 1.35);
    ctx.stroke();
    // Distant orbital station beacon specks along ring
    for (let b = 0; b < 6; b++) {
      const ang = 0.36 + b * 0.17;
      const rRing = viewW * 0.56;
      const bx = Math.round(viewW * 0.14 - cx * 0.04 + Math.cos(ang) * rRing);
      const by = Math.round(-viewH * 0.32 - cy * 0.03 + Math.sin(ang) * rRing);
      if (bx >= 0 && bx < viewW && by >= 0 && by < viewH) {
        const blink = Math.sin(t * 2.2 + b * 1.9) > 0.2;
        ctx.fillStyle = blink ? 'rgba(110, 232, 255, 0.42)' : 'rgba(255, 192, 92, 0.26)';
        ctx.fillRect(bx, by, 2, 2);
      }
    }
    ctx.restore();

    // 4. 3-Layer Parallax Twinkling Crisp Pixel Starfield
    for (let L = 0; L < STAR_LAYERS.length; L++) {
      const layer = STAR_LAYERS[L];
      const ox = -cx * CELL_PX * layer.parallax * 0.18 - t * layer.drift;
      const oy = -cy * CELL_PX * layer.parallax * 0.18;
      const stars = layer.stars;
      for (let i = 0; i < stars.length; i++) {
        const st = stars[i];
        const sx = Math.round(posmod(st.x * viewW + ox, viewW));
        const sy = Math.round(posmod(st.y * viewH + oy, viewH));
        const tw = 0.5 + 0.5 * Math.sin(t * st.spd + st.ph);
        if (L === 0 && tw < 0.25) continue;
        ctx.globalAlpha = L === 0 ? (0.35 + 0.45 * tw) : (0.55 + 0.45 * tw);
        ctx.fillStyle = st.col;
        const sz = layer.size;
        ctx.fillRect(sx, sy, sz, sz);
        if (st.cross && tw > 0.68) {
          ctx.globalAlpha = 0.55 * tw;
          ctx.fillRect(sx - 2, sy, 1, 2);
          ctx.fillRect(sx + sz + 1, sy, 1, 2);
          ctx.fillRect(sx, sy - 2, 2, 1);
          ctx.fillRect(sx, sy + sz + 1, 2, 1);
        }
      }
    }
    ctx.globalAlpha = 1.0;

    // 5. Curved Planetary Horizon Limb in lower background with Cyan/Amber atmospheric rim
    const limbR = Math.round(viewW * 1.18);
    const limbCx = Math.round(viewW * 0.62 - (cx - 512) * 0.09);
    const limbCy = Math.round(viewH + limbR - Math.max(58, viewH * 0.12) - (cy - 256) * 0.06);

    // Outer soft atmospheric scatter halo
    ctx.strokeStyle = 'rgba(42, 168, 224, 0.14)';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.arc(limbCx, limbCy, limbR + 6, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();

    // Mid cyan atmosphere band
    ctx.strokeStyle = 'rgba(72, 212, 255, 0.34)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(limbCx, limbCy, limbR + 2, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();

    // Warm amber sunrise terminator rim along upper-left horizon arc
    ctx.strokeStyle = 'rgba(255, 174, 68, 0.52)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(limbCx, limbCy, limbR + 1, Math.PI * 1.24, Math.PI * 1.56);
    ctx.stroke();

    // Crisp bright cyan-white top horizon edge
    ctx.strokeStyle = 'rgba(176, 245, 255, 0.72)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(limbCx, limbCy, limbR, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();

    // Dark planetary body occluding lower stars
    ctx.fillStyle = '#050912';
    ctx.beginPath();
    ctx.arc(limbCx, limbCy, limbR - 1, Math.PI, TAU);
    ctx.lineTo(viewW + 10, viewH + 10);
    ctx.lineTo(-10, viewH + 10);
    ctx.closePath();
    ctx.fill();

    // Subtle illuminated stepped cloud bands & night-side city-light arcs on dark planet limb
    for (let k = 0; k < 6; k++) {
      const a0 = Math.PI * (1.20 + k * 0.10);
      ctx.beginPath();
      ctx.arc(limbCx, limbCy, limbR - 9 - k * 7, a0, a0 + 0.17);
      ctx.strokeStyle = k % 3 === 0 ? 'rgba(64, 178, 224, 0.24)' : (k % 3 === 1 ? 'rgba(228, 152, 68, 0.18)' : 'rgba(92, 118, 198, 0.16)');
      ctx.lineWidth = k % 2 === 0 ? 3 : 2;
      ctx.stroke();
    }
    for (let c = 0; c < 14; c++) {
      const ang = Math.PI * (1.26 + hash2(c, 5, 409) * 0.50);
      const rad = limbR - 14 - hash2(c, 8, 409) * 34;
      const pxL = Math.round(limbCx + Math.cos(ang) * rad);
      const pyL = Math.round(limbCy + Math.sin(ang) * rad);
      if (pxL >= 0 && pxL < viewW && pyL >= 0 && pyL < viewH) {
        ctx.fillStyle = (c % 3 === 0) ? 'rgba(255, 206, 118, 0.36)' : 'rgba(116, 222, 255, 0.28)';
        ctx.fillRect(pxL, pyL, 2, 2);
      }
    }

    ctx.restore();
  }

  // ---- Ship Silhouette Drawing Primitives (crisp retro pixel-art bevelled hull) ----

  function drawPoly(ctx, pts, fill, stroke, lineW) {
    if (!pts || pts.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(Math.round(pts[0][0]), Math.round(pts[0][1]));
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(Math.round(pts[i][0]), Math.round(pts[i][1]));
    }
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke && lineW > 0) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineW;
      ctx.lineJoin = 'miter';
      ctx.stroke();
    }
  }

  function drawPlasmaPlume(ctx, x, y, nozzleH, power, t, seed, style) {
    const PA = getPrismArch();
    if (PA && PA.drawShipThrusterPlume) {
      PA.drawShipThrusterPlume(ctx, x, y, nozzleH, power, t, seed, style, activeRealm);
      return;
    }
    const p = clamp(power === undefined ? 1.0 : power, 0, 1.3);
    if (p <= 0.04) {
      // Cold engine idle glow
      ctx.fillStyle = '#1b2b3d';
      ctx.fillRect(Math.round(x - 4), Math.round(y - nozzleH * 0.35), 4, Math.round(nozzleH * 0.7));
      return;
    }
    const flicker = 0.84 + 0.22 * Math.sin(t * 22.0 + seed * 3.7) + 0.10 * Math.cos(t * 37.0 + seed);
    const len = Math.round(nozzleH * (2.6 + 2.1 * p) * flicker);
    const halfH = Math.max(3, Math.round(nozzleH * 0.46));

    const outerCol = style === 'amber' ? 'rgba(255, 130, 32, 0.36)' : 'rgba(32, 150, 255, 0.34)';
    const midCol   = style === 'amber' ? '#ff9d2e' : '#38d2ff';
    const coreCol  = style === 'amber' ? '#fff0a6' : '#d8fcff';

    // Stepped retro pixel plume (5 horizontal tapered steps pointing -X)
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const f0 = s / steps;
      const f1 = (s + 1) / steps;
      const segX = Math.round(x - len * f1);
      const segW = Math.max(2, Math.round(len * (f1 - f0)) + 1);
      const shOuter = Math.max(2, Math.round(halfH * 1.45 * (1 - f0 * 0.82)));
      ctx.fillStyle = outerCol;
      ctx.fillRect(segX, Math.round(y - shOuter), segW, shOuter * 2);

      if (s < steps - 1) {
        const shMid = Math.max(2, Math.round(halfH * 0.92 * (1 - f0 * 0.85)));
        ctx.fillStyle = midCol;
        ctx.fillRect(segX, Math.round(y - shMid), segW, shMid * 2);
      }
      if (s < 3) {
        const shCore = Math.max(1, Math.round(halfH * 0.48 * (1 - f0 * 0.72)));
        ctx.fillStyle = coreCol;
        ctx.fillRect(segX, Math.round(y - shCore), segW, shCore * 2);
      }
    }

    // Animated shock diamond & trailing plasma sparks
    const dOff = Math.round((t * 90 + seed * 17) % Math.max(12, len * 0.75));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(Math.round(x - dOff - 3), Math.round(y - 2), 4, 4);
    for (let k = 0; k < 3; k++) {
      const spProg = posmod(t * 2.4 + k * 0.33 + seed * 0.19, 1.0);
      const sx = Math.round(x - len * (0.4 + spProg * 0.95));
      const sy = Math.round(y + Math.sin(seed + k * 4.1 + spProg * 8) * halfH * 0.65);
      ctx.fillStyle = style === 'amber' ? 'rgba(255, 224, 110,' + (1 - spProg).toFixed(2) + ')' : 'rgba(130, 240, 255,' + (1 - spProg).toFixed(2) + ')';
      ctx.fillRect(sx, sy, 3, 2);
    }
  }

  function drawNavBeacon(ctx, x, y, color, t, phase, size) {
    const on = Math.sin(t * 4.2 + phase) > 0.15;
    const sz = size || 4;
    ctx.fillStyle = '#0b0f18';
    ctx.fillRect(Math.round(x - sz * 0.5 - 1), Math.round(y - sz * 0.5 - 1), sz + 2, sz + 2);
    if (on) {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.28;
      ctx.fillRect(Math.round(x - sz * 1.5), Math.round(y - sz * 1.5), sz * 3, sz * 3);
      ctx.globalAlpha = 1.0;
      ctx.fillRect(Math.round(x - sz * 0.5), Math.round(y - sz * 0.5), sz, sz);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(Math.round(x - 1), Math.round(y - 1), 2, 2);
    } else {
      ctx.fillStyle = '#252e3d';
      ctx.fillRect(Math.round(x - sz * 0.5), Math.round(y - sz * 0.5), sz, sz);
    }
  }

  function drawTurretBlister(ctx, cx, cy, r, accent) {
    const rr = Math.max(4, Math.round(r));
    ctx.fillStyle = '#0b0f18';
    ctx.fillRect(Math.round(cx - rr - 1), Math.round(cy - rr - 1), rr * 2 + 2, rr * 2 + 2);
    ctx.fillStyle = '#334057';
    ctx.fillRect(Math.round(cx - rr), Math.round(cy - rr), rr * 2, rr * 2);
    ctx.fillStyle = '#687d9e';
    ctx.fillRect(Math.round(cx - rr + 1), Math.round(cy - rr + 1), rr * 2 - 2, Math.max(2, rr - 1));
    ctx.fillStyle = accent || '#48d8ff';
    ctx.fillRect(Math.round(cx - 2), Math.round(cy - 1), 4, 2);
    // Twin forward micro-barrels
    ctx.fillStyle = '#0b0f18';
    ctx.fillRect(Math.round(cx + rr), Math.round(cy - 3), rr + 3, 2);
    ctx.fillRect(Math.round(cx + rr), Math.round(cy + 1), rr + 3, 2);
    ctx.fillStyle = '#8fa4c4';
    ctx.fillRect(Math.round(cx + rr), Math.round(cy - 2), rr + 2, 1);
    ctx.fillRect(Math.round(cx + rr), Math.round(cy + 2), rr + 2, 1);
  }

  function withPolyClip(ctx, pts, drawFn, strokeCol, lineW) {
    if (!pts || pts.length < 3) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(Math.round(pts[0][0]), Math.round(pts[0][1]));
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(Math.round(pts[i][0]), Math.round(pts[i][1]));
    }
    ctx.closePath();
    ctx.clip();
    drawFn();
    ctx.restore();
    if (strokeCol && lineW > 0) {
      drawPoly(ctx, pts, null, strokeCol, lineW);
    }
  }

  // Crisp 3x5 retro pixel glyph font for hull IDs & floor stencils (no DOM fonts)
  const PIXEL_FONT_3X5 = {
    '0': [7, 5, 5, 5, 7], '1': [2, 6, 2, 2, 7], '2': [7, 1, 7, 4, 7], '3': [7, 1, 3, 1, 7],
    '4': [5, 5, 7, 1, 1], '5': [7, 4, 7, 1, 7], '6': [7, 4, 7, 5, 7], '7': [7, 1, 2, 2, 2],
    '8': [7, 5, 7, 5, 7], '9': [7, 5, 7, 1, 7], '-': [0, 0, 7, 0, 0], 'A': [2, 5, 7, 5, 5],
    'B': [6, 5, 6, 5, 6], 'C': [7, 4, 4, 4, 7], 'D': [6, 5, 5, 5, 6], 'E': [7, 4, 6, 4, 7],
    'G': [7, 4, 5, 5, 7], 'H': [5, 5, 7, 5, 5], 'I': [7, 2, 2, 2, 7], 'K': [5, 5, 6, 5, 5],
    'L': [4, 4, 4, 4, 7], 'M': [5, 7, 7, 5, 5], 'N': [7, 5, 5, 5, 5], 'O': [7, 5, 5, 5, 7],
    'P': [7, 5, 7, 4, 4], 'Q': [7, 5, 5, 7, 1], 'R': [6, 5, 6, 5, 5], 'S': [7, 4, 7, 1, 7],
    'T': [7, 2, 2, 2, 2], 'U': [5, 5, 5, 5, 7], 'V': [5, 5, 5, 5, 2], 'X': [5, 5, 2, 5, 5]
  };

  function drawPixelText(ctx, text, x, y, scale, color) {
    const s = Math.max(1, Math.round(scale || 1));
    ctx.fillStyle = color;
    let cx = Math.round(x);
    const cy = Math.round(y);
    const up = String(text || '').toUpperCase();
    for (let i = 0; i < up.length; i++) {
      const g = PIXEL_FONT_3X5[up[i]];
      if (g) {
        for (let r = 0; r < 5; r++) {
          const bits = g[r];
          if (bits & 4) ctx.fillRect(cx, cy + r * s, s, s);
          if (bits & 2) ctx.fillRect(cx + s, cy + r * s, s, s);
          if (bits & 1) ctx.fillRect(cx + s * 2, cy + r * s, s, s);
        }
      }
      cx += s * 4;
    }
  }

  function drawHazardStripeRect(ctx, x, y, w, h, stripeW, colA, colB) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    ctx.clip();
    ctx.fillStyle = colB;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    ctx.fillStyle = colA;
    const sw = Math.max(2, Math.round(stripeW || 5));
    for (let d = -h; d < w + h; d += sw * 2) {
      ctx.beginPath();
      ctx.moveTo(x + d, y + h);
      ctx.lineTo(x + d + sw, y + h);
      ctx.lineTo(x + d + sw + h, y);
      ctx.lineTo(x + d + h, y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawWindowBand(ctx, x, y, len, vertical, step, winLen, winThk, warmCol, coolCol, seed, t) {
    const p = Math.max(4, Math.round(step));
    const wl = Math.max(2, Math.round(winLen));
    const wt = Math.max(2, Math.round(winThk));
    // Dark recessed window trench behind glass slits
    ctx.fillStyle = '#09101c';
    if (vertical) {
      ctx.fillRect(Math.round(x - 1), Math.round(y - 1), wt + 2, Math.round(len + 2));
    } else {
      ctx.fillRect(Math.round(x - 1), Math.round(y - 1), Math.round(len + 2), wt + 2);
    }
    for (let d = 2, i = 0; d + wl <= len - 1; d += p, i++) {
      const hv = hashInt(i, seed, 311);
      if ((hv & 7) === 0) continue; // occasional darkened cabin window
      const isWarm = (hv & 3) < 2;
      const pulse = (hv & 15) === 1 ? (0.55 + 0.45 * Math.sin(t * 2.1 + i * 1.7 + seed)) : 1.0;
      const col = isWarm ? warmCol : coolCol;
      ctx.globalAlpha = pulse;
      ctx.fillStyle = col;
      if (vertical) {
        ctx.fillRect(Math.round(x), Math.round(y + d), wt, wl);
        if (wt >= 3) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.round(x), Math.round(y + d), 1, Math.max(1, wl - 2));
        }
      } else {
        ctx.fillRect(Math.round(x + d), Math.round(y), wl, wt);
        if (wt >= 3) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.round(x + d), Math.round(y), Math.max(1, wl - 2), 1);
        }
      }
    }
    ctx.globalAlpha = 1.0;
  }

  function drawRecessedVent(ctx, x, y, w, h, vertical, glowCol) {
    const rx = Math.round(x), ry = Math.round(y), rw = Math.round(w), rh = Math.round(h);
    ctx.fillStyle = '#090e18';
    ctx.fillRect(rx, ry, rw, rh);
    if (glowCol) {
      ctx.fillStyle = glowCol;
      ctx.fillRect(rx + 1, ry + 1, Math.max(1, rw - 2), Math.max(1, rh - 2));
    }
    ctx.fillStyle = '#293549';
    if (vertical) {
      for (let vy = ry + 2; vy < ry + rh - 2; vy += 4) {
        ctx.fillRect(rx + 1, vy, Math.max(1, rw - 2), 2);
      }
    } else {
      for (let vx = rx + 2; vx < rx + rw - 2; vx += 4) {
        ctx.fillRect(vx, ry + 1, 2, Math.max(1, rh - 2));
      }
    }
    ctx.fillStyle = '#6c81a0';
    ctx.fillRect(rx, ry, rw, 1);
  }

  function drawHullPanelDetail(ctx, x0, y0, w, h, step, seed) {
    const PA = getPrismArch();
    if (PA && PA.drawShipHullPanels) {
      PA.drawShipHullPanels(ctx, x0, y0, w, h, step, seed, activeRealm);
      return;
    }
    // Crisp stepped panel seams, alternating subtle armor plates & corner rivet dots
    const rx0 = Math.round(x0), ry0 = Math.round(y0), rw = Math.round(w), rh = Math.round(h);
    const stp = Math.max(14, Math.round(step));
    let idx = 0;
    for (let x = rx0; x < rx0 + rw - 4; x += stp, idx++) {
      const pw = Math.min(stp, rx0 + rw - x);
      const hv = hashInt(idx, seed, 907);
      if ((hv & 3) === 0 && pw > 8 && rh > 8) {
        ctx.fillStyle = 'rgba(176, 200, 232, 0.08)';
        ctx.fillRect(x + 2, ry0 + 2, pw - 4, rh - 4);
      } else if ((hv & 3) === 1 && pw > 8 && rh > 8) {
        ctx.fillStyle = 'rgba(8, 12, 22, 0.22)';
        ctx.fillRect(x + 2, ry0 + 2, pw - 4, rh - 4);
      }
      if (x > rx0) {
        ctx.fillStyle = 'rgba(9, 13, 22, 0.68)';
        ctx.fillRect(x, ry0 + 1, 2, rh - 2);
        ctx.fillStyle = 'rgba(162, 188, 222, 0.24)';
        ctx.fillRect(x + 2, ry0 + 1, 1, rh - 2);
      }
      // Rivet dots beside seam
      if (pw >= 12 && rh >= 12) {
        ctx.fillStyle = 'rgba(182, 206, 236, 0.36)';
        ctx.fillRect(x + 4, ry0 + 4, 2, 2);
        ctx.fillRect(x + 4, ry0 + rh - 6, 2, 2);
        if (pw >= 22) {
          ctx.fillRect(x + pw - 5, ry0 + 4, 2, 2);
          ctx.fillRect(x + pw - 5, ry0 + rh - 6, 2, 2);
        }
      }
    }
    ctx.fillStyle = 'rgba(168, 194, 228, 0.28)';
    ctx.fillRect(rx0 + 2, ry0 + 1, Math.max(1, rw - 4), 2);
    ctx.fillStyle = 'rgba(9, 13, 22, 0.56)';
    ctx.fillRect(rx0 + 2, ry0 + rh - 3, Math.max(1, rw - 4), 2);
  }

  function resolveShipVariant(ship) {
    const raw = String(ship.variant || ship.shipClass || ship.class || ship.kind || ship.type || ship.name || 'dreadnought').toLowerCase();
    if (raw.indexOf('carrier') >= 0 || raw.indexOf('aegis') >= 0 || raw.indexOf('tender') >= 0) return 'carrier';
    if (raw.indexOf('frigate') >= 0 || raw.indexOf('solstice') >= 0 || raw.indexOf('corvette') >= 0 || raw.indexOf('escort') >= 0) return 'frigate';
    return 'dreadnought';
  }

  function drawDreadnoughtShip(ctx, ship, sx, sy, sw, sh, t, zoom, frame, deferRoomLabels) {
    const midY = sy + sh * 0.5;
    const hullRGB = parseHexRGB(ship.hullColor || '#485569', [72, 85, 105]);
    const deepHull = rgbCss(shadeRGB(hullRGB, 0.34));
    const darkHull = rgbCss(shadeRGB(hullRGB, 0.52));
    const midHull  = rgbCss(shadeRGB(hullRGB, 0.88));
    const hiHull   = rgbCss(shadeRGB(hullRGB, 1.32));
    const specHull = rgbCss(shadeRGB(hullRGB, 1.66));
    const accent   = ship.accent || '#40c8ff';
    const power    = ship.thrusterPower !== undefined ? ship.thrusterPower : 1.0;

    // 1. Rear Plasma Engine Bank (twin heavy outboard + central stern bells firing -X)
    const engX = sx + sw * 0.05;
    drawPlasmaPlume(ctx, engX, sy + sh * 0.18, sh * 0.13, power, t, 1.1, 'cyan');
    drawPlasmaPlume(ctx, engX, sy + sh * 0.82, sh * 0.13, power, t, 2.3, 'cyan');
    drawPlasmaPlume(ctx, sx + sw * 0.08, midY - sh * 0.12, sh * 0.11, power * 0.92, t, 3.7, 'cyan');
    drawPlasmaPlume(ctx, sx + sw * 0.08, midY + sh * 0.12, sh * 0.11, power * 0.92, t, 4.9, 'cyan');

    // 2. Flanking Armored Engine/Weapon Nacelles (clipped stepped plates, coolant trenches & lights!)
    const nacX = sx + sw * 0.04;
    const nacW = sw * 0.52;
    const nacH = sh * 0.21;
    const upNacPts = [
      [nacX, sy + sh * 0.08],
      [nacX + nacW * 0.86, sy + sh * 0.04],
      [nacX + nacW, sy + sh * 0.14],
      [nacX + nacW * 0.92, sy + nacH + sh * 0.04],
      [nacX, sy + nacH + sh * 0.04]
    ];
    const loNacPts = [
      [nacX, sy + sh - nacH - sh * 0.04],
      [nacX + nacW * 0.92, sy + sh - nacH - sh * 0.04],
      [nacX + nacW, sy + sh * 0.86],
      [nacX + nacW * 0.86, sy + sh * 0.96],
      [nacX, sy + sh * 0.92]
    ];

    withPolyClip(ctx, upNacPts, function () {
      ctx.fillStyle = midHull;
      ctx.fillRect(nacX, sy, nacW + 4, sh * 0.30);
      // Stepped sunlit armor cap & lower shadow skirt
      ctx.fillStyle = hiHull;
      ctx.fillRect(nacX, sy + sh * 0.04, nacW * 0.92, sh * 0.075);
      ctx.fillStyle = specHull;
      ctx.fillRect(nacX + 10, sy + sh * 0.06, nacW * 0.74, 3);
      ctx.fillStyle = darkHull;
      ctx.fillRect(nacX, sy + sh * 0.18, nacW, sh * 0.09);
      // Recessed radiator cooling bay with animated coolant glow
      const coolPulse = 0.55 + 0.38 * Math.sin(t * 3.8 + 0.7);
      drawRecessedVent(ctx, nacX + nacW * 0.10, sy + sh * 0.115, nacW * 0.42, sh * 0.045, false, rgbCss([56, 206, 255], 0.42 * coolPulse));
      drawHullPanelDetail(ctx, nacX + 4, sy + sh * 0.08, nacW * 0.86, sh * 0.15, Math.max(22, Math.round(sw * 0.048)), 11);
      // Striped squadron accent band & warm/cool observation slit band
      drawHazardStripeRect(ctx, nacX + nacW * 0.58, sy + sh * 0.06, 16, sh * 0.18, 4, '#f2a83b', '#141a26');
      drawWindowBand(ctx, nacX + nacW * 0.68, sy + sh * 0.135, nacW * 0.22, false, 8, 4, 3, '#ffd666', '#7eeeff', 14, t);
      // Running chase lights along outer nacelle rim
      const ch = Math.floor(t * 5.0) % 6;
      for (let k = 0; k < 6; k++) {
        ctx.fillStyle = (k === ch) ? '#ffffff' : '#3cd8ff';
        ctx.fillRect(Math.round(nacX + nacW * (0.14 + k * 0.12)), Math.round(sy + sh * 0.075), 4, 3);
      }
    }, '#070b12', 4);

    withPolyClip(ctx, loNacPts, function () {
      ctx.fillStyle = darkHull;
      ctx.fillRect(nacX, sy + sh * 0.70, nacW + 4, sh * 0.30);
      ctx.fillStyle = midHull;
      ctx.fillRect(nacX, sy + sh * 0.75, nacW * 0.90, sh * 0.07);
      ctx.fillStyle = deepHull;
      ctx.fillRect(nacX, sy + sh * 0.89, nacW, sh * 0.09);
      const coolPulse = 0.55 + 0.38 * Math.sin(t * 3.8 + 2.2);
      drawRecessedVent(ctx, nacX + nacW * 0.10, sy + sh * 0.84, nacW * 0.42, sh * 0.045, false, rgbCss([255, 168, 52], 0.34 * coolPulse));
      drawHullPanelDetail(ctx, nacX + 4, sy + sh * 0.77, nacW * 0.86, sh * 0.15, Math.max(22, Math.round(sw * 0.048)), 17);
      drawHazardStripeRect(ctx, nacX + nacW * 0.58, sy + sh * 0.76, 16, sh * 0.18, 4, '#f2a83b', '#141a26');
      drawWindowBand(ctx, nacX + nacW * 0.68, sy + sh * 0.84, nacW * 0.22, false, 8, 4, 3, '#ffd666', '#7eeeff', 19, t);
      const ch = Math.floor(t * 5.0 + 3) % 6;
      for (let k = 0; k < 6; k++) {
        ctx.fillStyle = (k === ch) ? '#ffffff' : '#ffbe40';
        ctx.fillRect(Math.round(nacX + nacW * (0.14 + k * 0.12)), Math.round(sy + sh * 0.905), 4, 3);
      }
    }, '#070b12', 4);

    // 3. Main Armored Hull Core + Swept Twin-Prow Mandibles (strictly clipped interior armor!)
    const hullPts = [
      [sx + sw * 0.07, sy + sh * 0.21],
      [sx + sw * 0.66, sy + sh * 0.16],
      [sx + sw * 0.95, sy + sh * 0.27],
      [sx + sw,        sy + sh * 0.36],
      [sx + sw * 0.88, sy + sh * 0.42],
      [sx + sw * 0.76, sy + sh * 0.44],
      [sx + sw * 0.76, sy + sh * 0.56],
      [sx + sw * 0.88, sy + sh * 0.58],
      [sx + sw,        sy + sh * 0.64],
      [sx + sw * 0.95, sy + sh * 0.73],
      [sx + sw * 0.66, sy + sh * 0.84],
      [sx + sw * 0.07, sy + sh * 0.79]
    ];

    withPolyClip(ctx, hullPts, function () {
      ctx.fillStyle = midHull;
      ctx.fillRect(sx, sy, sw + 2, sh + 2);

      // Sunlit upper armor deck bevel & shadowed ventral hull plane
      drawPoly(ctx, [
        [sx + sw * 0.06, sy + sh * 0.20],
        [sx + sw * 0.67, sy + sh * 0.15],
        [sx + sw * 0.96, sy + sh * 0.27],
        [sx + sw * 0.99, sy + sh * 0.36],
        [sx + sw * 0.86, sy + sh * 0.42],
        [sx + sw * 0.06, sy + sh * 0.38]
      ], hiHull, null, 0);
      drawPoly(ctx, [
        [sx + sw * 0.06, sy + sh * 0.62],
        [sx + sw * 0.86, sy + sh * 0.58],
        [sx + sw * 0.99, sy + sh * 0.64],
        [sx + sw * 0.96, sy + sh * 0.73],
        [sx + sw * 0.67, sy + sh * 0.85],
        [sx + sw * 0.06, sy + sh * 0.80]
      ], darkHull, null, 0);

      // Layered stepped steel hull plates & deep mechanical seam lines across aft & mid hull
      const aftW = Math.round(sw * 0.18);
      drawHullPanelDetail(ctx, sx + sw * 0.07, sy + sh * 0.22, aftW, sh * 0.19, 26, 31);
      drawHullPanelDetail(ctx, sx + sw * 0.07, sy + sh * 0.41, aftW, sh * 0.18, 22, 37);
      drawHullPanelDetail(ctx, sx + sw * 0.07, sy + sh * 0.59, aftW, sh * 0.19, 26, 41);

      // Aft recessed reactor feed trenches & armored vertical rib manifolds (visible in room.png too!)
      const manX = Math.round(sx + sw * 0.11);
      ctx.fillStyle = deepHull;
      ctx.fillRect(manX, Math.round(sy + sh * 0.25), Math.round(sw * 0.095), Math.round(sh * 0.50));
      for (let ryF = 0.28; ryF <= 0.68; ryF += 0.10) {
        const yB = Math.round(sy + sh * ryF);
        ctx.fillStyle = '#182233';
        ctx.fillRect(manX + 4, yB, Math.round(sw * 0.08), 8);
        const pGlow = 0.50 + 0.45 * Math.sin(t * 4.5 + ryF * 18);
        ctx.fillStyle = (ryF === 0.48) ? rgbCss([255, 190, 64], pGlow) : rgbCss([64, 218, 255], pGlow);
        ctx.fillRect(manX + 6, yB + 2, Math.round(sw * 0.07), 3);
      }
      // Vertical structural bulkhead girders over aft trench
      for (let gx = manX + 12; gx < manX + sw * 0.09; gx += 18) {
        ctx.fillStyle = '#4f607a';
        ctx.fillRect(Math.round(gx), Math.round(sy + sh * 0.24), 4, Math.round(sh * 0.52));
        ctx.fillStyle = '#8fa6c8';
        ctx.fillRect(Math.round(gx), Math.round(sy + sh * 0.24), 1, Math.round(sh * 0.52));
      }
      // Aft vertical window bands & engineering warning strip
      drawWindowBand(ctx, sx + sw * 0.09, sy + sh * 0.26, sh * 0.15, true, 7, 4, 3, '#ffd666', '#7eeeff', 51, t);
      drawWindowBand(ctx, sx + sw * 0.09, sy + sh * 0.59, sh * 0.15, true, 7, 4, 3, '#ffd666', '#7eeeff', 53, t);
      drawHazardStripeRect(ctx, sx + sw * 0.195, sy + sh * 0.28, 6, sh * 0.44, 4, '#e8a832', '#121824');

      // Upper & lower hull flanks around midship
      drawHullPanelDetail(ctx, sx + sw * 0.24, sy + sh * 0.18, sw * 0.44, sh * 0.09, 30, 23);
      drawHullPanelDetail(ctx, sx + sw * 0.24, sy + sh * 0.73, sw * 0.44, sh * 0.09, 30, 29);
      ctx.fillStyle = specHull;
      ctx.fillRect(Math.round(sx + sw * 0.12), Math.round(sy + sh * 0.19), Math.round(sw * 0.54), 3);

      // Detailed twin prow mandibles: armor seams, dark mechanical recesses, chevron stripes & window bands!
      drawHullPanelDetail(ctx, sx + sw * 0.71, sy + sh * 0.23, sw * 0.25, sh * 0.18, 22, 61);
      drawHullPanelDetail(ctx, sx + sw * 0.71, sy + sh * 0.59, sw * 0.25, sh * 0.18, 22, 67);
      // Recessed dark weapon/sensor rail trenches on each mandible
      drawRecessedVent(ctx, sx + sw * 0.77, sy + sh * 0.365, sw * 0.16, sh * 0.036, false, 'rgba(64, 212, 255, 0.32)');
      drawRecessedVent(ctx, sx + sw * 0.77, sy + sh * 0.60, sw * 0.16, sh * 0.036, false, 'rgba(64, 212, 255, 0.32)');
      // Clean clipped faction stripes across mandibles
      drawPoly(ctx, [
        [sx + sw * 0.75, sy + sh * 0.21],
        [sx + sw * 0.80, sy + sh * 0.22],
        [sx + sw * 0.77, sy + sh * 0.36],
        [sx + sw * 0.72, sy + sh * 0.35]
      ], accent, '#070b12', 2);
      drawPoly(ctx, [
        [sx + sw * 0.82, sy + sh * 0.23],
        [sx + sw * 0.85, sy + sh * 0.24],
        [sx + sw * 0.825, sy + sh * 0.36],
        [sx + sw * 0.795, sy + sh * 0.355]
      ], '#ffd666', '#070b12', 1.5);
      drawPoly(ctx, [
        [sx + sw * 0.75, sy + sh * 0.79],
        [sx + sw * 0.80, sy + sh * 0.78],
        [sx + sw * 0.77, sy + sh * 0.64],
        [sx + sw * 0.72, sy + sh * 0.65]
      ], accent, '#070b12', 2);
      drawPoly(ctx, [
        [sx + sw * 0.82, sy + sh * 0.77],
        [sx + sw * 0.85, sy + sh * 0.76],
        [sx + sw * 0.825, sy + sh * 0.64],
        [sx + sw * 0.795, sy + sh * 0.645]
      ], '#ffd666', '#070b12', 1.5);
      // Warm/cool prow observation window bands
      drawWindowBand(ctx, sx + sw * 0.86, sy + sh * 0.31, sw * 0.09, false, 7, 4, 3, '#ffd666', '#8af6ff', 71, t);
      drawWindowBand(ctx, sx + sw * 0.86, sy + sh * 0.675, sw * 0.09, false, 7, 4, 3, '#ffd666', '#8af6ff', 73, t);
      // Crisp hull identity marking on upper mandible & aft flank
      if (zoom >= 0.20) {
        drawPixelText(ctx, ship.hullId || 'V-01', sx + sw * 0.865, sy + sh * 0.255, 2, 'rgba(218, 240, 255, 0.80)');
        drawPixelText(ctx, '01', sx + sw * 0.135, sy + sh * 0.222, 1, 'rgba(255, 214, 102, 0.78)');
      }
      // Subtle specular edge along top and cleft
      ctx.fillStyle = 'rgba(220, 244, 255, 0.24)';
      ctx.fillRect(Math.round(sx + sw * 0.70), Math.round(sy + sh * 0.22), Math.round(sw * 0.24), 2);
    }, '#070b12', 4.5);

    // Central Twin-Prow Sensor / Launch Cleft glow + animated charging rail
    const cleftPulse = 0.55 + 0.45 * Math.sin(t * 4.5);
    ctx.fillStyle = '#070c18';
    ctx.fillRect(Math.round(sx + sw * 0.76), Math.round(sy + sh * 0.44), Math.round(sw * 0.14), Math.round(sh * 0.12));
    ctx.fillStyle = '#1f2c40';
    ctx.fillRect(Math.round(sx + sw * 0.76), Math.round(sy + sh * 0.44), Math.round(sw * 0.15), 3);
    ctx.fillRect(Math.round(sx + sw * 0.76), Math.round(sy + sh * 0.56 - 3), Math.round(sw * 0.15), 3);
    ctx.fillStyle = rgbCss(parseHexRGB(accent, [64, 200, 255]), 0.30 + 0.32 * cleftPulse);
    ctx.fillRect(Math.round(sx + sw * 0.77), Math.round(midY - 3), Math.round(sw * 0.17), 6);
    const railStep = Math.floor(t * 7) % 6;
    for (let g = 0; g < 6; g++) {
      const lit = (g === railStep) || (g === (railStep + 1) % 6);
      ctx.fillStyle = lit ? '#ffffff' : accent;
      ctx.fillRect(Math.round(sx + sw * (0.775 + g * 0.028)), Math.round(midY - 2), 4, 4);
    }

    // Stern armored nozzle housings with inner plasma glow ring
    const nozzleYs = [0.18, 0.38, 0.62, 0.82];
    for (let i = 0; i < nozzleYs.length; i++) {
      const ny = sy + sh * nozzleYs[i];
      const nh = sh * 0.11;
      const nx = (i === 0 || i === 3) ? sx + sw * 0.03 : sx + sw * 0.06;
      ctx.fillStyle = '#070b12';
      ctx.fillRect(Math.round(nx - 5), Math.round(ny - nh * 0.5 - 2), 22, Math.round(nh + 4));
      ctx.fillStyle = '#283448';
      ctx.fillRect(Math.round(nx - 3), Math.round(ny - nh * 0.5), 18, Math.round(nh));
      ctx.fillStyle = '#5c708e';
      ctx.fillRect(Math.round(nx + 4), Math.round(ny - nh * 0.5 + 1), 10, 3);
      ctx.fillStyle = '#141c2b';
      ctx.fillRect(Math.round(nx + 10), Math.round(ny - nh * 0.4), 3, Math.round(nh * 0.8));
      ctx.fillStyle = power > 0.1 ? accent : '#344154';
      ctx.fillRect(Math.round(nx - 3), Math.round(ny - nh * 0.34), 4, Math.round(nh * 0.68));
      ctx.fillStyle = power > 0.1 ? '#d8fcff' : '#3d4c63';
      ctx.fillRect(Math.round(nx - 3), Math.round(ny - nh * 0.18), 2, Math.round(nh * 0.36));
    }

    // 6 Armored Turret Blisters along exterior hull flanks (outside cutaway!)
    const turR = Math.max(5, Math.round(sh * 0.030));
    drawTurretBlister(ctx, sx + sw * 0.24, sy + sh * 0.145, turR, accent);
    drawTurretBlister(ctx, sx + sw * 0.48, sy + sh * 0.135, turR, accent);
    drawTurretBlister(ctx, sx + sw * 0.24, sy + sh * 0.855, turR, accent);
    drawTurretBlister(ctx, sx + sw * 0.48, sy + sh * 0.865, turR, accent);
    drawTurretBlister(ctx, sx + sw * 0.82, sy + sh * 0.325, turR * 0.85, '#ffbe40');
    drawTurretBlister(ctx, sx + sw * 0.82, sy + sh * 0.675, turR * 0.85, '#ffbe40');

    // Blinking Navigation Beacons (port red, starboard green, twin prow white-cyan)
    drawNavBeacon(ctx, sx + sw * 0.55, sy + sh * 0.08, '#ff3850', t, 0.0, 5);
    drawNavBeacon(ctx, sx + sw * 0.55, sy + sh * 0.92, '#38f288', t, 0.0, 5);
    drawNavBeacon(ctx, sx + sw * 0.985, sy + sh * 0.36, '#a8f8ff', t, 1.8, 4);
    drawNavBeacon(ctx, sx + sw * 0.985, sy + sh * 0.64, '#a8f8ff', t, 1.8, 4);

    // If NOT cutaway, add armored dorsal spine ridge & stepped bridge superstructure
    if (!ship.cutaway) {
      const spinePts = [
        [sx + sw * 0.18, sy + sh * 0.38],
        [sx + sw * 0.68, sy + sh * 0.36],
        [sx + sw * 0.74, midY],
        [sx + sw * 0.68, sy + sh * 0.64],
        [sx + sw * 0.18, sy + sh * 0.62]
      ];
      withPolyClip(ctx, spinePts, function () {
        ctx.fillStyle = hiHull;
        ctx.fillRect(sx + sw * 0.16, sy + sh * 0.34, sw * 0.60, sh * 0.32);
        drawHullPanelDetail(ctx, sx + sw * 0.20, sy + sh * 0.38, sw * 0.48, sh * 0.24, 24, 83);
        drawWindowBand(ctx, sx + sw * 0.24, midY - 6, sw * 0.34, false, 8, 4, 3, '#ffd666', '#8af6ff', 89, t);
        drawWindowBand(ctx, sx + sw * 0.24, midY + 4, sw * 0.34, false, 8, 4, 3, '#ffd666', '#8af6ff', 91, t);
      }, '#070b12', 3);
      ctx.fillStyle = '#182436';
      ctx.fillRect(Math.round(sx + sw * 0.58), Math.round(midY - sh * 0.08), Math.round(sw * 0.09), Math.round(sh * 0.16));
      ctx.fillStyle = '#ffd666';
      ctx.fillRect(Math.round(sx + sw * 0.64), Math.round(midY - sh * 0.055), 3, Math.round(sh * 0.11));
    } else {
      // Cutaway architectural framing rim around the enterable deck bay!
      const cutX = (ship.cutX !== undefined ? ship.cutX : (ship.x + Math.round(ship.w * 0.22))) * CELL_PX;
      const cutY = (ship.cutY !== undefined ? ship.cutY : (ship.y + Math.round(ship.h * 0.24))) * CELL_PX;
      const cutW = (ship.cutW !== undefined ? ship.cutW : Math.round(ship.w * 0.54)) * CELL_PX;
      const cutH = (ship.cutH !== undefined ? ship.cutH : Math.round(ship.h * 0.52)) * CELL_PX;

      // Cross-section sliced armor collar with ribbed structural edge
      ctx.fillStyle = '#070b12';
      ctx.fillRect(Math.round(cutX - 12), Math.round(cutY - 12), Math.round(cutW + 24), Math.round(cutH + 24));
      ctx.fillStyle = '#5c7294';
      ctx.fillRect(Math.round(cutX - 9), Math.round(cutY - 9), Math.round(cutW + 18), Math.round(cutH + 18));
      ctx.fillStyle = '#1b2435';
      ctx.fillRect(Math.round(cutX - 6), Math.round(cutY - 6), Math.round(cutW + 12), Math.round(cutH + 12));
      // Structural cross-section ribbing ticks
      ctx.fillStyle = '#8fa8cb';
      for (let rx = cutX + 8; rx < cutX + cutW - 8; rx += 28) {
        ctx.fillRect(Math.round(rx), Math.round(cutY - 9), 8, 2);
        ctx.fillRect(Math.round(rx), Math.round(cutY + cutH + 7), 8, 2);
      }
      // Corner cutaway cyan brackets
      ctx.fillStyle = accent;
      const bk = 16;
      ctx.fillRect(Math.round(cutX - 10), Math.round(cutY - 10), bk, 3);
      ctx.fillRect(Math.round(cutX - 10), Math.round(cutY - 10), 3, bk);
      ctx.fillRect(Math.round(cutX + cutW + 10 - bk), Math.round(cutY - 10), bk, 3);
      ctx.fillRect(Math.round(cutX + cutW + 7), Math.round(cutY - 10), 3, bk);
      ctx.fillRect(Math.round(cutX - 10), Math.round(cutY + cutH + 7), bk, 3);
      ctx.fillRect(Math.round(cutX - 10), Math.round(cutY + cutH + 10 - bk), 3, bk);
      ctx.fillRect(Math.round(cutX + cutW + 10 - bk), Math.round(cutY + cutH + 7), bk, 3);
      ctx.fillRect(Math.round(cutX + cutW + 7), Math.round(cutY + cutH + 10 - bk), 3, bk);

      // Render recessed interior deck & live room states (labels deferred in renderOrbitalScene so conduits never bisect them!)
      renderCutawayRooms(ctx, ship, cutX, cutY, cutW, cutH, frame, t, zoom, !!deferRoomLabels);
    }
  }

  function drawCarrierShip(ctx, ship, sx, sy, sw, sh, t) {
    const hullRGB = parseHexRGB(ship.hullColor || '#525b6c', [82, 91, 108]);
    const deepHull = rgbCss(shadeRGB(hullRGB, 0.34));
    const darkHull = rgbCss(shadeRGB(hullRGB, 0.54));
    const midHull  = rgbCss(shadeRGB(hullRGB, 0.88));
    const hiHull   = rgbCss(shadeRGB(hullRGB, 1.30));
    const specHull = rgbCss(shadeRGB(hullRGB, 1.62));
    const accent   = ship.accent || '#f2a83b';
    const power    = ship.thrusterPower !== undefined ? ship.thrusterPower : 0.92;

    // 1. Quad Aft Engine Plumes (amber-gold carrier thrusters + cyan stabilizers!)
    drawPlasmaPlume(ctx, sx + sw * 0.04, sy + sh * 0.24, sh * 0.13, power, t, 5.1, 'amber');
    drawPlasmaPlume(ctx, sx + sw * 0.06, sy + sh * 0.37, sh * 0.10, power * 0.85, t, 6.2, 'cyan');
    drawPlasmaPlume(ctx, sx + sw * 0.04, sy + sh * 0.65, sh * 0.13, power, t, 7.3, 'amber');
    drawPlasmaPlume(ctx, sx + sw * 0.06, sy + sh * 0.78, sh * 0.10, power * 0.85, t, 8.4, 'cyan');

    // 2. Side Corrugated Thermal Radiator Fins with armored mounting rails & wave glow
    const finX0 = sx + sw * 0.16;
    const finW  = sw * 0.38;
    ctx.fillStyle = '#070b12';
    ctx.fillRect(Math.round(finX0 - 4), Math.round(sy - 1), Math.round(finW + 8), Math.round(sh * 0.15));
    ctx.fillRect(Math.round(finX0 - 4), Math.round(sy + sh * 0.86), Math.round(finW + 8), Math.round(sh * 0.15));
    ctx.fillStyle = '#252e40';
    ctx.fillRect(Math.round(finX0 - 2), Math.round(sy + sh * 0.095), Math.round(finW + 4), Math.round(sh * 0.04));
    ctx.fillRect(Math.round(finX0 - 2), Math.round(sy + sh * 0.86), Math.round(finW + 4), Math.round(sh * 0.04));
    for (let rx = finX0; rx < finX0 + finW - 4; rx += 12) {
      ctx.fillStyle = '#364359';
      ctx.fillRect(Math.round(rx), Math.round(sy + 2), 8, Math.round(sh * 0.11));
      ctx.fillRect(Math.round(rx), Math.round(sy + sh * 0.87), 8, Math.round(sh * 0.11));
      const wave = 0.42 + 0.50 * Math.max(0, Math.sin(t * 2.8 - rx * 0.025));
      ctx.fillStyle = rgbCss([238, 128, 42], wave);
      ctx.fillRect(Math.round(rx + 2), Math.round(sy + 4), 4, Math.round(sh * 0.068));
      ctx.fillRect(Math.round(rx + 2), Math.round(sy + sh * 0.89), 4, Math.round(sh * 0.068));
      ctx.fillStyle = '#ffe08a';
      ctx.fillRect(Math.round(rx + 3), Math.round(sy + 5), 2, 3);
      ctx.fillRect(Math.round(rx + 3), Math.round(sy + sh * 0.90), 2, 3);
    }

    // 3. Armored Truss Cross-Bridges & Umbilical Conduits between the Twin Hulls
    const bridges = [
      { x: sx + sw * 0.20, w: sw * 0.16 },
      { x: sx + sw * 0.56, w: sw * 0.18 }
    ];
    for (let b = 0; b < bridges.length; b++) {
      const br = bridges[b];
      ctx.fillStyle = '#070b12';
      ctx.fillRect(Math.round(br.x - 3), Math.round(sy + sh * 0.39), Math.round(br.w + 6), Math.round(sh * 0.22));
      ctx.fillStyle = deepHull;
      ctx.fillRect(Math.round(br.x), Math.round(sy + sh * 0.41), Math.round(br.w), Math.round(sh * 0.18));
      ctx.fillStyle = darkHull;
      ctx.fillRect(Math.round(br.x + 2), Math.round(sy + sh * 0.44), Math.round(br.w - 4), Math.round(sh * 0.12));
      // Vertical structural struts
      ctx.fillStyle = '#5c6e8a';
      for (let gx = br.x + 8; gx < br.x + br.w - 6; gx += 16) {
        ctx.fillRect(Math.round(gx), Math.round(sy + sh * 0.41), 4, Math.round(sh * 0.18));
      }
      // Twin illuminated transfer conduits
      ctx.fillStyle = accent;
      ctx.fillRect(Math.round(br.x + 4), Math.round(sy + sh * 0.46), Math.round(br.w - 8), 3);
      ctx.fillStyle = '#38d2ff';
      ctx.fillRect(Math.round(br.x + 4), Math.round(sy + sh * 0.52), Math.round(br.w - 8), 2);
    }

    // 4. Upper & Lower Asymmetric Catamaran Launch Hulls (clipped rich exterior plating!)
    const upY0 = sy + sh * 0.11;
    const upY1 = sy + sh * 0.43;
    const loY0 = sy + sh * 0.56;
    const loY1 = sy + sh * 0.88;
    const upPts = [
      [sx + sw * 0.04, upY0 + sh * 0.04],
      [sx + sw * 0.88, upY0],
      [sx + sw * 0.94, upY0 + sh * 0.07],
      [sx + sw * 0.94, upY1 - sh * 0.04],
      [sx + sw * 0.86, upY1],
      [sx + sw * 0.04, upY1]
    ];
    const loPts = [
      [sx + sw * 0.04, loY0],
      [sx + sw * 0.96, loY0],
      [sx + sw,        loY0 + sh * 0.06],
      [sx + sw,        loY1 - sh * 0.07],
      [sx + sw * 0.93, loY1],
      [sx + sw * 0.04, loY1 - sh * 0.04]
    ];

    const decks = [
      { pts: upPts, y0: upY0, y1: upY1, x0: sx + sw * 0.10, x1: sx + sw * 0.91, num: '01', base: midHull, hi: hiHull, dk: darkHull, lightCol: '#48e8ff', seed: 101 },
      { pts: loPts, y0: loY0, y1: loY1, x0: sx + sw * 0.10, x1: sx + sw * 0.97, num: '02', base: darkHull, hi: midHull, dk: deepHull, lightCol: accent, seed: 211 }
    ];

    for (let r = 0; r < decks.length; r++) {
      const dk = decks[r];
      withPolyClip(ctx, dk.pts, function () {
        ctx.fillStyle = dk.base;
        ctx.fillRect(sx, dk.y0 - 4, sw + 4, (dk.y1 - dk.y0) + 8);
        // Sunlit armored upper apron & shadowed lower armored keel
        ctx.fillStyle = dk.hi;
        ctx.fillRect(sx + sw * 0.04, dk.y0, sw * 0.92, (dk.y1 - dk.y0) * 0.24);
        ctx.fillStyle = specHull;
        ctx.fillRect(sx + sw * 0.06, dk.y0 + 3, sw * 0.80, 2);
        ctx.fillStyle = dk.dk;
        ctx.fillRect(sx + sw * 0.04, dk.y1 - (dk.y1 - dk.y0) * 0.22, sw * 0.96, (dk.y1 - dk.y0) * 0.24);

        // Stepped hull plating seams along outer armor skirts
        drawHullPanelDetail(ctx, sx + sw * 0.05, dk.y0 + 2, sw * 0.88, (dk.y1 - dk.y0) * 0.22, 26, dk.seed);
        drawHullPanelDetail(ctx, sx + sw * 0.05, dk.y1 - (dk.y1 - dk.y0) * 0.20, sw * 0.90, (dk.y1 - dk.y0) * 0.20, 26, dk.seed + 7);

        // Warm/cool crew window bands along inner armor walls
        drawWindowBand(ctx, sx + sw * 0.14, dk.y0 + 7, sw * 0.66, false, 9, 4, 3, '#ffd666', '#7ceeff', dk.seed + 3, t);
        drawWindowBand(ctx, sx + sw * 0.14, dk.y1 - 11, sw * 0.66, false, 11, 4, 3, '#ffd666', '#7ceeff', dk.seed + 9, t);

        // Recessed side hangar bays on armor skirt with warm glow
        for (let h = 0; h < 2; h++) {
          const hx = sx + sw * (0.42 + h * 0.24);
          const hy = r === 0 ? (dk.y1 - 15) : (dk.y0 + 4);
          ctx.fillStyle = '#090e18';
          ctx.fillRect(Math.round(hx), Math.round(hy), 34, 11);
          ctx.fillStyle = 'rgba(255, 178, 72, 0.30)';
          ctx.fillRect(Math.round(hx + 2), Math.round(hy + 2), 30, 7);
          ctx.fillStyle = '#ffd666';
          ctx.fillRect(Math.round(hx + 4), Math.round(hy + 2), 4, 2);
          ctx.fillRect(Math.round(hx + 26), Math.round(hy + 2), 4, 2);
        }

        // Launch deck tarmac recessed trough
        const ry0 = dk.y0 + (dk.y1 - dk.y0) * 0.24;
        const ry1 = dk.y1 - (dk.y1 - dk.y0) * 0.22;
        const rh = ry1 - ry0;
        const ryMid = (ry0 + ry1) * 0.5;
        const rLen = dk.x1 - dk.x0;
        ctx.fillStyle = '#111724';
        ctx.fillRect(Math.round(dk.x0 - 4), Math.round(ry0 - 2), Math.round(rLen + 8), Math.round(rh + 4));
        ctx.fillStyle = '#1b2434';
        ctx.fillRect(Math.round(dk.x0), Math.round(ry0), Math.round(rLen), Math.round(rh));
        // Subtle tarmac expansion joints & deck arresting wires
        ctx.fillStyle = 'rgba(10, 14, 22, 0.65)';
        for (let tx = dk.x0 + 28; tx < dk.x1 - 10; tx += 36) {
          ctx.fillRect(Math.round(tx), Math.round(ry0), 2, Math.round(rh));
        }
        // Angled yellow-black blast hazard apron at stern bay
        drawHazardStripeRect(ctx, dk.x0 + 2, ry0 + 2, 26, rh - 4, 5, accent, '#141924');
        // Pixel runway stencil number ('01' / '02') + bow squadron stripes
        drawPixelText(ctx, dk.num, dk.x0 + 36, ryMid - 5, 2, 'rgba(245, 212, 105, 0.85)');
        ctx.fillStyle = '#f5d469';
        for (let dx = dk.x0 + 62; dx < dk.x1 - 24; dx += 22) {
          ctx.fillRect(Math.round(dx), Math.round(ryMid - 1.5), 12, 3);
        }
        // Bow launch chevron marker
        ctx.fillStyle = '#d9ecf8';
        ctx.fillRect(Math.round(dk.x1 - 18), Math.round(ry0 + 5), 4, Math.round(rh - 10));
        ctx.fillStyle = accent;
        ctx.fillRect(Math.round(dk.x1 - 12), Math.round(ry0 + 5), 4, Math.round(rh - 10));

        // Animated catapult pulse sweeping aft->bow along centerline!
        const catX = dk.x0 + 34 + posmod(t * 140 + r * 95, Math.max(40, rLen - 48));
        ctx.fillStyle = rgbCss(parseHexRGB(dk.lightCol, [72, 232, 255]), 0.55);
        ctx.fillRect(Math.round(catX - 10), Math.round(ryMid - 3), 20, 6);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(catX), Math.round(ryMid - 1.5), 6, 3);

        // Chasing runway guide lights along upper & lower deck rims
        const nLights = 12;
        const chaseIdx = Math.floor(t * 7.0 + r * 3) % nLights;
        for (let k = 0; k < nLights; k++) {
          const lx = dk.x0 + 34 + (k / (nLights - 1)) * (rLen - 52);
          const isChase = (k === chaseIdx) || (k === (chaseIdx + 1) % nLights);
          ctx.fillStyle = isChase ? '#ffffff' : dk.lightCol;
          const lsz = isChase ? 4 : 3;
          ctx.fillRect(Math.round(lx), Math.round(ry0 + 2), lsz, lsz);
          ctx.fillRect(Math.round(lx), Math.round(ry1 - lsz - 2), lsz, lsz);
        }
      }, '#070b12', 4.5);

      // Twin armored nozzle housings on stern of each catamaran hull
      const engYs = r === 0 ? [0.24, 0.37] : [0.65, 0.78];
      for (let e = 0; e < engYs.length; e++) {
        const ny = sy + sh * engYs[e];
        const nh = e === 0 ? sh * 0.11 : sh * 0.09;
        const nx = sx + sw * 0.03;
        ctx.fillStyle = '#070b12';
        ctx.fillRect(Math.round(nx - 4), Math.round(ny - nh * 0.5 - 2), 18, Math.round(nh + 4));
        ctx.fillStyle = '#2c374b';
        ctx.fillRect(Math.round(nx - 2), Math.round(ny - nh * 0.5), 14, Math.round(nh));
        ctx.fillStyle = e === 0 ? '#ff9d2e' : '#48e8ff';
        ctx.fillRect(Math.round(nx - 2), Math.round(ny - nh * 0.32), 4, Math.round(nh * 0.64));
      }
    }

    // 5. Offset Stepped Dorsal Command Island / Control Tower
    const islX = sx + sw * 0.24;
    const islY = upY0 - sh * 0.055;
    const islW = sw * 0.19;
    const islH = sh * 0.18;
    ctx.fillStyle = '#070b12';
    ctx.fillRect(Math.round(islX - 3), Math.round(islY - 3), Math.round(islW + 6), Math.round(islH + 6));
    ctx.fillStyle = '#2f3c52';
    ctx.fillRect(Math.round(islX), Math.round(islY), Math.round(islW), Math.round(islH));
    // Upper armored bridge cap & hull stripe
    ctx.fillStyle = hiHull;
    ctx.fillRect(Math.round(islX), Math.round(islY), Math.round(islW), Math.round(islH * 0.42));
    ctx.fillStyle = accent;
    ctx.fillRect(Math.round(islX + 2), Math.round(islY + islH * 0.36), Math.round(islW - 4), 2);
    // Dual warm & cool command tower window bands
    drawWindowBand(ctx, islX + 6, islY + islH * 0.48, islW - 12, false, 7, 4, 3, '#ffd666', '#8af6ff', 301, t);
    drawWindowBand(ctx, islX + 8, islY + islH * 0.72, islW - 16, false, 9, 4, 2, '#ffd666', '#8af6ff', 307, t);
    drawPixelText(ctx, 'AE', islX + 5, islY + 3, 1, '#e8f6ff');
    // Rotating radar dish bar & mast strobes
    const dishW = Math.max(4, Math.round(14 * (0.45 + 0.55 * Math.abs(Math.cos(t * 2.2)))));
    ctx.fillStyle = '#9db2d1';
    ctx.fillRect(Math.round(islX + islW * 0.32), Math.round(islY - 10), 3, 11);
    ctx.fillRect(Math.round(islX + islW * 0.32 - dishW * 0.5 + 1), Math.round(islY - 11), dishW, 3);
    drawNavBeacon(ctx, islX + islW * 0.80, islY + 5, '#ff3850', t, 0.9, 4);
    drawNavBeacon(ctx, sx + sw * 0.935, upY0 + 7, '#38f288', t, 2.1, 4);
    drawNavBeacon(ctx, sx + sw * 0.99, loY1 - 12, '#ffe066', t, 3.3, 4);
  }

  function drawFrigateShip(ctx, ship, sx, sy, sw, sh, t) {
    const midY = sy + sh * 0.5;
    const hullRGB = parseHexRGB(ship.hullColor || '#465466', [70, 84, 102]);
    const deepHull = rgbCss(shadeRGB(hullRGB, 0.34));
    const darkHull = rgbCss(shadeRGB(hullRGB, 0.52));
    const midHull  = rgbCss(shadeRGB(hullRGB, 0.90));
    const hiHull   = rgbCss(shadeRGB(hullRGB, 1.35));
    const specHull = rgbCss(shadeRGB(hullRGB, 1.66));
    const accent   = ship.accent || '#30e8a8';
    const power    = ship.thrusterPower !== undefined ? ship.thrusterPower : 0.85;

    // 1. Compact High-Intensity Twin Needle-Jet Plasma Thrusters
    drawPlasmaPlume(ctx, sx + sw * 0.08, midY - sh * 0.14, sh * 0.13, power, t, 9.1, 'cyan');
    drawPlasmaPlume(ctx, sx + sw * 0.08, midY + sh * 0.14, sh * 0.13, power, t, 10.4, 'cyan');

    // 2. Swept-Back Angled Aft Wing Pylons (stepped armor, recesses, stripes & micro thrusters!)
    const upWing = [
      [sx + sw * 0.14, midY - sh * 0.14],
      [sx + sw * 0.34, midY - sh * 0.18],
      [sx + sw * 0.22, sy + sh * 0.03],
      [sx + sw * 0.10, sy + sh * 0.06]
    ];
    const loWing = [
      [sx + sw * 0.14, midY + sh * 0.14],
      [sx + sw * 0.34, midY + sh * 0.18],
      [sx + sw * 0.22, sy + sh * 0.97],
      [sx + sw * 0.10, sy + sh * 0.94]
    ];
    withPolyClip(ctx, upWing, function () {
      ctx.fillStyle = midHull;
      ctx.fillRect(sx + sw * 0.08, sy, sw * 0.28, sh * 0.45);
      ctx.fillStyle = hiHull;
      ctx.fillRect(sx + sw * 0.10, sy + sh * 0.04, sw * 0.24, sh * 0.14);
      drawHullPanelDetail(ctx, sx + sw * 0.11, sy + sh * 0.08, sw * 0.22, sh * 0.24, 16, 401);
      ctx.fillStyle = accent;
      ctx.fillRect(Math.round(sx + sw * 0.13), Math.round(sy + sh * 0.11), Math.round(sw * 0.15), 4);
      ctx.fillStyle = '#ffd666';
      ctx.fillRect(Math.round(sx + sw * 0.14), Math.round(sy + sh * 0.18), Math.round(sw * 0.12), 2);
      drawRecessedVent(ctx, sx + sw * 0.15, sy + sh * 0.24, 18, 7, false, 'rgba(48, 232, 168, 0.30)');
    }, '#070b12', 3.5);
    withPolyClip(ctx, loWing, function () {
      ctx.fillStyle = darkHull;
      ctx.fillRect(sx + sw * 0.08, midY, sw * 0.28, sh * 0.50);
      ctx.fillStyle = midHull;
      ctx.fillRect(sx + sw * 0.10, sy + sh * 0.72, sw * 0.22, sh * 0.10);
      drawHullPanelDetail(ctx, sx + sw * 0.11, sy + sh * 0.68, sw * 0.22, sh * 0.24, 16, 409);
      ctx.fillStyle = accent;
      ctx.fillRect(Math.round(sx + sw * 0.13), Math.round(sy + sh * 0.86), Math.round(sw * 0.15), 4);
      ctx.fillStyle = '#ffd666';
      ctx.fillRect(Math.round(sx + sw * 0.14), Math.round(sy + sh * 0.81), Math.round(sw * 0.12), 2);
      drawRecessedVent(ctx, sx + sw * 0.15, sy + sh * 0.71, 18, 7, false, 'rgba(48, 232, 168, 0.25)');
    }, '#070b12', 3.5);

    // 3. Sleek Elongated Needle-Corvette Spine & Forward Sensor Spire (clipped armor panels & window bands!)
    const bodyPts = [
      [sx + sw * 0.07, midY - sh * 0.22],
      [sx + sw * 0.56, midY - sh * 0.17],
      [sx + sw * 0.84, midY - sh * 0.07],
      [sx + sw,        midY],
      [sx + sw * 0.84, midY + sh * 0.07],
      [sx + sw * 0.56, midY + sh * 0.17],
      [sx + sw * 0.07, midY + sh * 0.22]
    ];
    withPolyClip(ctx, bodyPts, function () {
      ctx.fillStyle = midHull;
      ctx.fillRect(sx, midY - sh * 0.24, sw + 2, sh * 0.48);
      // Upper sunlit ridge & lower keel shadow
      drawPoly(ctx, [
        [sx + sw * 0.06, midY - sh * 0.23],
        [sx + sw * 0.56, midY - sh * 0.17],
        [sx + sw * 0.99, midY],
        [sx + sw * 0.06, midY]
      ], hiHull, null, 0);
      drawPoly(ctx, [
        [sx + sw * 0.06, midY + sh * 0.03],
        [sx + sw * 0.99, midY],
        [sx + sw * 0.56, midY + sh * 0.17],
        [sx + sw * 0.06, midY + sh * 0.23]
      ], darkHull, null, 0);
      ctx.fillStyle = specHull;
      ctx.fillRect(Math.round(sx + sw * 0.10), Math.round(midY - sh * 0.18), Math.round(sw * 0.42), 2);
      // Panel seams & stern coolant manifold
      drawHullPanelDetail(ctx, sx + sw * 0.08, midY - sh * 0.20, sw * 0.48, sh * 0.40, 22, 419);
      drawRecessedVent(ctx, sx + sw * 0.11, midY - sh * 0.12, 24, sh * 0.24, true, 'rgba(64, 212, 255, 0.26)');
      // Forward recessed sensor rail & animated scanning pulse!
      ctx.fillStyle = deepHull;
      ctx.fillRect(Math.round(sx + sw * 0.56), Math.round(midY - 3), Math.round(sw * 0.36), 6);
      const scanOff = posmod(t * 95, Math.max(16, sw * 0.34));
      ctx.fillStyle = accent;
      ctx.fillRect(Math.round(sx + sw * 0.56), Math.round(midY - 2), Math.round(sw * 0.30), 4);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(Math.round(sx + sw * 0.56 + scanOff), Math.round(midY - 2), 6, 4);
      // Warm/cool crew window bands flanking midship & forward hull
      drawWindowBand(ctx, sx + sw * 0.24, midY - sh * 0.12, sw * 0.18, false, 8, 4, 3, '#ffd666', '#8af6ff', 421, t);
      drawWindowBand(ctx, sx + sw * 0.24, midY + sh * 0.085, sw * 0.18, false, 8, 4, 3, '#ffd666', '#8af6ff', 431, t);
      drawWindowBand(ctx, sx + sw * 0.60, midY - sh * 0.08, sw * 0.16, false, 7, 3, 2, '#ffd666', '#8af6ff', 433, t);
      // Squadron ID stripes & pixel stencil ('S3')
      drawHazardStripeRect(ctx, sx + sw * 0.36, midY - sh * 0.20, 8, sh * 0.40, 4, accent, '#121926');
      drawPixelText(ctx, ship.hullId || 'S3', sx + sw * 0.28, midY - 3, 1, '#e8fff5');
    }, '#070b12', 4);

    // Stern armored nozzle collars
    const nYs = [midY - sh * 0.14, midY + sh * 0.14];
    for (let i = 0; i < 2; i++) {
      ctx.fillStyle = '#070b12';
      ctx.fillRect(Math.round(sx + sw * 0.065), Math.round(nYs[i] - sh * 0.065), 14, Math.round(sh * 0.13));
      ctx.fillStyle = '#2d3a4f';
      ctx.fillRect(Math.round(sx + sw * 0.07), Math.round(nYs[i] - sh * 0.055), 11, Math.round(sh * 0.11));
      ctx.fillStyle = '#48e8ff';
      ctx.fillRect(Math.round(sx + sw * 0.07), Math.round(nYs[i] - sh * 0.035), 3, Math.round(sh * 0.07));
    }

    // Forward twin needle antennae
    ctx.fillStyle = '#9eb6d4';
    ctx.fillRect(Math.round(sx + sw * 0.80), Math.round(midY - sh * 0.10), Math.round(sw * 0.16), 2);
    ctx.fillRect(Math.round(sx + sw * 0.80), Math.round(midY + sh * 0.09), Math.round(sw * 0.16), 2);

    // 4. Prominent 3D-Shaded Ringed Centrifuge Habitation Section (curved foreshortened portholes!)
    const ringX = Math.round(sx + sw * 0.44);
    const ringW = Math.max(20, Math.round(sw * 0.115));
    const ringY0 = Math.round(sy + sh * 0.08);
    const ringH = Math.round(sh * 0.84);
    // Docking collar shadow behind drum
    ctx.fillStyle = '#070b12';
    ctx.fillRect(ringX - 6, Math.round(midY - sh * 0.24), ringW + 12, Math.round(sh * 0.48));
    // Drum cylindrical shell with 3D vertical shading
    ctx.fillStyle = '#070b12';
    ctx.fillRect(ringX - 3, ringY0 - 3, ringW + 6, ringH + 6);
    ctx.fillStyle = '#253144';
    ctx.fillRect(ringX, ringY0, ringW, ringH);
    ctx.fillStyle = midHull;
    ctx.fillRect(ringX, Math.round(ringY0 + ringH * 0.14), ringW, Math.round(ringH * 0.72));
    ctx.fillStyle = hiHull;
    ctx.fillRect(ringX, Math.round(ringY0 + ringH * 0.28), ringW, Math.round(ringH * 0.44));
    ctx.fillStyle = specHull;
    ctx.fillRect(ringX + 2, Math.round(ringY0 + ringH * 0.42), ringW - 4, Math.round(ringH * 0.16));
    // Side rim flange rings & hazard trim
    ctx.fillStyle = deepHull;
    ctx.fillRect(ringX + 3, ringY0, 2, ringH);
    ctx.fillRect(ringX + ringW - 5, ringY0, 2, ringH);
    ctx.fillStyle = accent;
    ctx.fillRect(ringX + 1, ringY0 + 3, ringW - 2, 2);
    ctx.fillRect(ringX + 1, ringY0 + ringH - 5, ringW - 2, 2);

    // Double scrolling habitat window band with cylindrical foreshortening!
    const bandW = Math.max(4, Math.round(ringW * 0.24));
    const winX1 = Math.round(ringX + ringW * 0.24);
    const winX2 = Math.round(ringX + ringW * 0.56);
    ctx.fillStyle = '#09101c';
    ctx.fillRect(winX1 - 1, ringY0 + 7, bandW + 2, ringH - 14);
    ctx.fillRect(winX2 - 1, ringY0 + 7, bandW + 2, ringH - 14);
    const nSeg = 9;
    const phase = posmod(t * 0.55, 1.0);
    for (let s = 0; s < nSeg; s++) {
      const ang = ((s + phase) / nSeg) * Math.PI - Math.PI * 0.5;
      const pyS = midY + Math.sin(ang) * (ringH * 0.43);
      const vis = Math.cos(ang);
      if (vis <= 0.12) continue;
      const wh = Math.max(2, Math.round(6 * vis));
      ctx.fillStyle = (s & 1) ? '#fff0a8' : '#7ae8ff';
      ctx.globalAlpha = 0.45 + 0.55 * vis;
      ctx.fillRect(winX1, Math.round(pyS - wh * 0.5), bandW, wh);
      ctx.fillStyle = (s & 1) ? '#7ae8ff' : '#ffd666';
      ctx.fillRect(winX2, Math.round(pyS - wh * 0.5), bandW, wh);
    }
    ctx.globalAlpha = 1.0;

    // Dorsal point-defense turret blister & navigation beacons
    drawTurretBlister(ctx, sx + sw * 0.26, midY, Math.max(4, Math.round(sh * 0.044)), accent);
    drawNavBeacon(ctx, sx + sw * 0.16, sy + sh * 0.05, '#ff3850', t, 0.4, 4);
    drawNavBeacon(ctx, sx + sw * 0.16, sy + sh * 0.95, '#38f288', t, 0.4, 4);
    drawNavBeacon(ctx, ringX + ringW * 0.5, ringY0 - 1, '#ffd666', t, 1.3, 3);
    drawNavBeacon(ctx, ringX + ringW * 0.5, ringY0 + ringH + 1, '#ffd666', t, 1.3, 3);
    drawNavBeacon(ctx, sx + sw, midY, '#7ef4ff', t, 2.6, 4);
  }

  function resolveRoomKind(r) {
    const raw = String((r.kind || '') + ' ' + (r.name || '') + ' ' + (r.id || '')).toLowerCase();
    if (raw.indexOf('corridor') >= 0 || raw.indexOf('spine') >= 0 || raw.indexOf('hall') >= 0 || raw.indexOf('passage') >= 0) return 'corridor';
    if (raw.indexOf('bridge') >= 0 || raw.indexOf('command') >= 0 || raw.indexOf('helm') >= 0 || raw.indexOf('cic') >= 0) return 'bridge';
    if (raw.indexOf('med') >= 0 || raw.indexOf('infirmary') >= 0 || raw.indexOf('clinic') >= 0 || raw.indexOf('bio') >= 0) return 'med_bay';
    if (raw.indexOf('life') >= 0 || raw.indexOf('scrubber') >= 0 || raw.indexOf('oxygen') >= 0 || raw.indexOf('o2') >= 0 || raw.indexOf('hydro') >= 0 || raw.indexOf('garden') >= 0) return 'life_support';
    if (raw.indexOf('grav') >= 0) return 'gravity';
    if (raw.indexOf('reactor') >= 0 || raw.indexOf('engine') >= 0 || raw.indexOf('fusion') >= 0 || raw.indexOf('power') >= 0) return 'reactor';
    if (raw.indexOf('airlock') >= 0 || raw.indexOf('dock') >= 0 || raw.indexOf('hangar') >= 0 || raw.indexOf('shuttle') >= 0 || raw.indexOf('launch') >= 0) return 'airlock';
    if (raw.indexOf('quarter') >= 0 || raw.indexOf('bunk') >= 0 || raw.indexOf('hab') >= 0 || raw.indexOf('crew') >= 0 || raw.indexOf('barracks') >= 0 || raw.indexOf('dorm') >= 0 || raw.indexOf('mess') >= 0) return 'quarters';
    if (raw.indexOf('cargo') >= 0 || raw.indexOf('storage') >= 0 || raw.indexOf('supply') >= 0 || raw.indexOf('hold') >= 0) return 'cargo';
    if (raw.indexOf('armory') >= 0 || raw.indexOf('weapon') >= 0 || raw.indexOf('munitions') >= 0) return 'armory';
    if (raw.indexOf('sensor') >= 0 || raw.indexOf('comms') >= 0 || raw.indexOf('lab') >= 0 || raw.indexOf('science') >= 0) return 'bridge';
    return 'default';
  }

  function drawRoomFloorGrate(ctx, x, y, w, h, vertical, flowCol) {
    const rx = Math.round(x), ry = Math.round(y), rw = Math.round(w), rh = Math.round(h);
    if (rw < 4 || rh < 4) return;
    ctx.fillStyle = '#090e18';
    ctx.fillRect(rx, ry, rw, rh);
    if (flowCol) {
      ctx.fillStyle = flowCol;
      ctx.fillRect(rx + 1, ry + 1, rw - 2, rh - 2);
    }
    ctx.fillStyle = 'rgba(72, 92, 118, 0.72)';
    if (vertical) {
      for (let vy = ry + 2; vy < ry + rh - 1; vy += 3) ctx.fillRect(rx + 1, vy, rw - 2, 1);
    } else {
      for (let vx = rx + 2; vx < rx + rw - 1; vx += 3) ctx.fillRect(vx, ry + 1, 1, rh - 2);
    }
    ctx.strokeStyle = 'rgba(130, 162, 198, 0.30)';
    ctx.lineWidth = 1;
    ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
  }

  function drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, pipeCol, hiCol, lightCol, isLit, t, idx) {
    // Wall-integrated perimeter utility piping (flush along walls, leaves paths/corners open!)
    const pad = 7;
    if (rw > 34 && rh > 28) {
      ctx.fillStyle = 'rgba(8, 12, 22, 0.65)';
      ctx.fillRect(rx + 14, ry + pad, rw - 28, 3);
      ctx.fillRect(rx + 14, ry + rh - pad - 3, rw - 28, 3);
      ctx.fillStyle = pipeCol;
      ctx.fillRect(rx + 14, ry + pad + 1, rw - 28, 1);
      ctx.fillRect(rx + 14, ry + rh - pad - 2, rw - 28, 1);
      // Pipe flange collars
      ctx.fillStyle = hiCol;
      for (let px = rx + 22; px < rx + rw - 20; px += 18) {
        ctx.fillRect(px, ry + pad, 2, 3);
        ctx.fillRect(px, ry + rh - pad - 3, 2, 3);
      }
      // Side recessed vent strips (flush, walkable, offset clear of corner junction nodes!)
      if (rh > 52) {
        drawRoomFloorGrate(ctx, rx + pad, ry + 22, 6, 16, true, null);
        drawRoomFloorGrate(ctx, rx + rw - pad - 6, ry + rh - 38, 6, 16, true, null);
      }
    }
    // Inset floor edge strip lights respecting isLit (gentle glow pool when lit, dim ember when off!)
    if (rw > 28) {
      const stripY1 = ry + pad + 2;
      const stripY2 = ry + rh - pad - 4;
      const pulse = isLit ? (0.65 + 0.30 * Math.sin(t * 2.6 + idx * 1.4)) : 0.14;
      if (isLit) {
        ctx.fillStyle = rgbCss(lightCol, 0.12 * pulse);
        ctx.fillRect(rx + Math.round(rw * 0.25), stripY1 - 1, Math.round(rw * 0.50), 7);
        ctx.fillRect(rx + Math.round(rw * 0.25), stripY2 - 3, Math.round(rw * 0.50), 7);
      }
      ctx.fillStyle = isLit ? rgbCss(lightCol, 0.85 * pulse) : 'rgba(180, 62, 74, 0.32)';
      ctx.fillRect(rx + Math.round(rw * 0.30), stripY1 + 1, Math.round(rw * 0.40), 2);
      ctx.fillRect(rx + Math.round(rw * 0.30), stripY2, Math.round(rw * 0.40), 2);
    }
  }

  function drawRoomThemedFloor(ctx, kind, rx, ry, rw, rh, isLit, t, idx, zoom) {
    const cx = Math.round(rx + rw * 0.5);
    const cy = Math.round(ry + rh * 0.5);
    const fine = zoom >= 0.62;

    if (kind === 'corridor') {
      // Sleek spine runner with underfloor side utility trenches & animated guide chevrons
      if (rh >= 16) {
        drawRoomFloorGrate(ctx, rx + 8, ry + 3, Math.max(8, rw - 16), 4, false, isLit ? 'rgba(42, 118, 152, 0.28)' : null);
        drawRoomFloorGrate(ctx, rx + 8, ry + rh - 7, Math.max(8, rw - 16), 4, false, isLit ? 'rgba(42, 118, 152, 0.28)' : null);
      }
      // Flush central brushed steel walkway strip
      ctx.fillStyle = 'rgba(20, 30, 46, 0.52)';
      ctx.fillRect(rx + 4, cy - 3, Math.max(1, rw - 8), 6);
      ctx.fillStyle = 'rgba(155, 185, 218, 0.20)';
      ctx.fillRect(rx + 4, cy - 3, Math.max(1, rw - 8), 1);
      ctx.fillRect(rx + 4, cy + 2, Math.max(1, rw - 8), 1);
      // Animated recessed floor guide-light bars moving down corridor when lit
      const chase = Math.floor(t * 4.5) % 4;
      for (let gx = rx + 14, k = 0; gx < rx + rw - 12; gx += 18, k++) {
        const active = isLit && ((k % 4) === chase);
        ctx.fillStyle = isLit
          ? (active ? '#fff2b0' : 'rgba(242, 194, 78, 0.45)')
          : 'rgba(120, 48, 56, 0.35)';
        ctx.fillRect(gx, cy - 1, 6, 2);
      }
      if (fine) {
        // Subtle hazard ticks at ends
        drawHazardStripeRect(ctx, rx + 4, cy - 4, 8, 8, 2, 'rgba(232,168,50,0.45)', 'rgba(14,18,28,0.45)');
        drawHazardStripeRect(ctx, rx + rw - 12, cy - 4, 8, 8, 2, 'rgba(232,168,50,0.45)', 'rgba(14,18,28,0.45)');
      }
      return;
    }

    if (kind === 'bridge') {
      drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, '#3b587a', '#8ab4db', [72, 224, 255], isLit, t, idx);
      // Recessed tactical holo-map floor inlay (flush under feet, zero obstacles!)
      const mR = Math.max(12, Math.min(rw, rh) * 0.24);
      ctx.fillStyle = isLit ? 'rgba(10, 42, 66, 0.62)' : 'rgba(8, 16, 28, 0.60)';
      ctx.beginPath();
      ctx.arc(cx, cy + 2, mR, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = isLit ? 'rgba(72, 228, 255, 0.46)' : 'rgba(56, 86, 114, 0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy + 2, mR * 0.60, 0, TAU);
      ctx.stroke();
      // Crosshair axes & animated sweeping radar wedge when lit
      ctx.fillStyle = isLit ? 'rgba(92, 232, 255, 0.30)' : 'rgba(62, 82, 108, 0.22)';
      ctx.fillRect(Math.round(cx - mR + 2), cy + 2, Math.round(mR * 2 - 4), 1);
      ctx.fillRect(cx, Math.round(cy + 2 - mR + 2), 1, Math.round(mR * 2 - 4));
      if (isLit) {
        const ang = t * 1.45;
        ctx.fillStyle = 'rgba(128, 248, 255, 0.20)';
        ctx.beginPath();
        ctx.moveTo(cx, cy + 2);
        ctx.arc(cx, cy + 2, mR - 1, ang - 0.55, ang);
        ctx.closePath();
        ctx.fill();
        // Tiny blinking tactical blips
        ctx.fillStyle = Math.sin(t * 5.0) > 0 ? '#ffd666' : '#54ffad';
        ctx.fillRect(Math.round(cx + mR * 0.36), Math.round(cy - mR * 0.22), 2, 2);
        ctx.fillStyle = '#8af6ff';
        ctx.fillRect(Math.round(cx - mR * 0.42), Math.round(cy + mR * 0.25), 2, 2);
      }
      if (fine) {
        // Flush angled bridge command floor chevrons leading from doorway
        ctx.fillStyle = isLit ? 'rgba(72, 224, 255, 0.30)' : 'rgba(72, 92, 118, 0.25)';
        ctx.fillRect(cx - 8, ry + rh - 18, 16, 2);
        ctx.fillRect(cx - 5, ry + rh - 22, 10, 2);
        // Subtle copper bus lines running forward toward consoles
        ctx.fillStyle = 'rgba(182, 128, 56, 0.38)';
        ctx.fillRect(rx + 22, ry + 14, rw - 44, 1);
        drawPixelText(ctx, 'CMD', rx + rw - 24, ry + rh - 16, 1, isLit ? 'rgba(138, 246, 255, 0.52)' : 'rgba(92, 114, 140, 0.36)');
      }
      return;
    }

    if (kind === 'life_support') {
      drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, '#2d7a6e', '#76d1bc', [64, 245, 164], isLit, t, idx);
      // Twin recessed underfloor O2 / hydroponic filtration trenches visible beneath glass deck slats!
      const trH = Math.max(8, Math.round(rh * 0.16));
      const flowCol = isLit ? 'rgba(32, 168, 142, 0.46)' : 'rgba(16, 48, 46, 0.55)';
      const tX = rx + 12;
      const tW = Math.max(16, rw - 24);
      drawRoomFloorGrate(ctx, tX, ry + 20, tW, trH, false, flowCol);
      drawRoomFloorGrate(ctx, tX, ry + rh - 20 - trH, tW, trH, false, flowCol);
      if (isLit) {
        // Animated flowing O2 bubbles along underfloor filtration channels!
        for (let b = 0; b < 5; b++) {
          const bp = posmod(t * 0.32 + b * 0.21, 1.0);
          ctx.fillStyle = 'rgba(156, 255, 224, 0.72)';
          ctx.fillRect(Math.round(tX + 3 + bp * (tW - 8)), ry + 22 + (b & 1) * 3, 2, 2);
          ctx.fillRect(Math.round(tX + tW - 5 - bp * (tW - 8)), ry + rh - 18 - trH + (b & 1) * 3, 2, 2);
        }
      }
      // Subtle floor botanical/filtration center mat & O2 stencil
      ctx.fillStyle = isLit ? 'rgba(48, 128, 108, 0.22)' : 'rgba(18, 42, 38, 0.28)';
      ctx.fillRect(cx - 14, cy - 8, 28, 16);
      if (fine) {
        drawPixelText(ctx, 'O2', cx - 3, cy - 2, 1, isLit ? 'rgba(128, 255, 206, 0.60)' : 'rgba(72, 112, 104, 0.40)');
        // Brass manifold valve rings flush along side walls
        ctx.fillStyle = '#c29248';
        ctx.fillRect(rx + 9, cy - 2, 3, 4);
        ctx.fillRect(rx + rw - 12, cy - 2, 3, 4);
      }
      return;
    }

    if (kind === 'airlock') {
      drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, '#5c5234', '#d9a84c', [255, 192, 64], isLit, t, idx);
      // Heavy flush painted hazard docking apron & directional hatch arrows
      const apX = rx + 14, apY = ry + 18, apW = Math.max(20, rw - 28), apH = Math.max(20, rh - 34);
      ctx.strokeStyle = isLit ? 'rgba(232, 178, 56, 0.52)' : 'rgba(120, 92, 42, 0.34)';
      ctx.lineWidth = 2;
      ctx.strokeRect(apX, apY, apW, apH);
      // Diagonal worn caution stripe bands flush top & bottom
      drawHazardStripeRect(ctx, apX + 2, apY + 2, apW - 4, 6, 4, isLit ? 'rgba(232, 172, 46, 0.58)' : 'rgba(110, 82, 34, 0.42)', 'rgba(16, 20, 30, 0.60)');
      drawHazardStripeRect(ctx, apX + 2, apY + apH - 8, apW - 4, 6, 4, isLit ? 'rgba(232, 172, 46, 0.58)' : 'rgba(110, 82, 34, 0.42)', 'rgba(16, 20, 30, 0.60)');
      // Underfloor decompression piston grate in center
      drawRoomFloorGrate(ctx, cx - 12, cy - 8, 24, 16, false, isLit ? 'rgba(182, 128, 42, 0.24)' : null);
      if (fine) {
        drawPixelText(ctx, 'BAY', cx - 6, cy + 11, 1, isLit ? 'rgba(255, 212, 102, 0.62)' : 'rgba(120, 100, 62, 0.40)');
        // Animated amber perimeter lock LEDs
        const chase = Math.floor(t * 4.0) % 4;
        for (let k = 0; k < 4; k++) {
          ctx.fillStyle = isLit && k === chase ? '#fff0a6' : (isLit ? 'rgba(255, 176, 56, 0.42)' : 'rgba(92, 56, 42, 0.32)');
          ctx.fillRect(apX + 8 + k * Math.max(8, Math.floor((apW - 18) / 3)), apY + 10, 3, 2);
        }
      }
      return;
    }

    if (kind === 'reactor') {
      drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, '#4f627a', '#ffbe40', [255, 168, 56], isLit, t, idx);
      // Concentric octagonal blast ring & underfloor radiating coolant/plasma trenches!
      const tCol = isLit ? 'rgba(255, 142, 44, 0.42)' : 'rgba(42, 32, 30, 0.45)';
      const cCol = isLit ? 'rgba(64, 214, 255, 0.36)' : 'rgba(22, 36, 52, 0.45)';
      drawRoomFloorGrate(ctx, cx - 5, ry + 14, 10, Math.max(12, rh - 28), true, cCol);
      drawRoomFloorGrate(ctx, rx + 12, cy - 5, Math.max(12, rw - 24), 10, false, tCol);
      // Outer warning floor ring (flush painted deck)
      const rRing = Math.max(14, Math.min(rw, rh) * 0.28);
      ctx.strokeStyle = isLit ? 'rgba(255, 178, 56, 0.56)' : 'rgba(98, 72, 46, 0.36)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, rRing, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      if (isLit) {
        // Animated heat/coolant pulse packets flowing inward along trenches!
        const fp = posmod(t * 1.4, 1.0);
        const off = Math.round((1 - fp) * (Math.min(rw, rh) * 0.36));
        ctx.fillStyle = '#8af6ff';
        ctx.fillRect(cx - 2, cy - off - 1, 4, 3);
        ctx.fillRect(cx - 2, cy + off - 1, 4, 3);
        ctx.fillStyle = '#ffd278';
        ctx.fillRect(cx - off - 1, cy - 2, 3, 4);
        ctx.fillRect(cx + off - 1, cy - 2, 3, 4);
      }
      if (fine) {
        drawHazardStripeRect(ctx, rx + 12, ry + rh - 16, 18, 5, 3, isLit ? 'rgba(255, 176, 52, 0.55)' : 'rgba(96, 72, 44, 0.35)', 'rgba(14, 18, 28, 0.65)');
        drawPixelText(ctx, 'RX', rx + rw - 19, ry + rh - 16, 1, isLit ? 'rgba(255, 206, 102, 0.62)' : 'rgba(100, 82, 62, 0.38)');
      }
      return;
    }

    if (kind === 'gravity') {
      drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, '#3c5e7d', '#86c8ec', [72, 232, 255], isLit, t, idx);
      // Recessed gyroscope spokes under translucent deck + concentric anti-grav coils!
      ctx.fillStyle = isLit ? 'rgba(56, 178, 224, 0.20)' : 'rgba(22, 36, 52, 0.30)';
      ctx.fillRect(rx + 14, cy - 1, rw - 28, 2);
      ctx.fillRect(cx - 1, ry + 16, 2, rh - 32);
      const maxR = Math.max(14, Math.min(rw, rh) * 0.34);
      for (let g = 1; g <= 3; g++) {
        const rr = maxR * (g / 3);
        ctx.strokeStyle = isLit
          ? ('rgba(78, 228, 255,' + (0.46 - g * 0.08).toFixed(2) + ')')
          : 'rgba(56, 82, 108, 0.28)';
        ctx.lineWidth = g === 3 ? 1.5 : 1;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, TAU);
        ctx.stroke();
      }
      if (isLit) {
        // Animated inward-contracting harmonic wave ring across floor inlay
        const p = 1.0 - posmod(t * 0.85, 1.0);
        ctx.strokeStyle = 'rgba(156, 248, 255,' + (0.58 * p).toFixed(2) + ')';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(3, maxR * p), 0, TAU);
        ctx.stroke();
      }
      // Corner grounding stabilizer pads (flush steel diamonds)
      if (fine) {
        const pads = [[rx + 16, ry + 24], [rx + rw - 20, ry + 24], [rx + 16, ry + rh - 20], [rx + rw - 20, ry + rh - 20]];
        for (let i = 0; i < pads.length; i++) {
          ctx.fillStyle = '#25354d';
          ctx.fillRect(pads[i][0], pads[i][1], 5, 5);
          ctx.fillStyle = isLit ? '#76eeff' : '#3d4d63';
          ctx.fillRect(pads[i][0] + 1, pads[i][1] + 1, 3, 3);
        }
        drawPixelText(ctx, '1G', rx + rw - 20, ry + rh - 15, 1, isLit ? 'rgba(138, 246, 255, 0.62)' : 'rgba(72, 98, 124, 0.36)');
      }
      return;
    }

    if (kind === 'med_bay') {
      drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, '#688c9a', '#b6e6e8', [96, 255, 186], isLit, t, idx);
      // Clean muted sterile interlocking ceramic floor tile grid
      ctx.fillStyle = 'rgba(210, 244, 248, 0.10)';
      for (let ty = ry + 14; ty < ry + rh - 14; ty += 12) {
        for (let tx = rx + 14; tx < rx + rw - 14; tx += 12) {
          if (((tx + ty) / 12 | 0) % 2 === 0) ctx.fillRect(tx, ty, 11, 11);
        }
      }
      // Subtle flush central white/mint medical cross emblem!
      ctx.fillStyle = isLit ? 'rgba(196, 252, 244, 0.24)' : 'rgba(92, 118, 128, 0.22)';
      ctx.fillRect(cx - 10, cy - 3, 20, 6);
      ctx.fillRect(cx - 3, cy - 10, 6, 20);
      ctx.fillStyle = isLit ? 'rgba(84, 255, 173, 0.45)' : 'rgba(64, 92, 96, 0.28)';
      ctx.fillRect(cx - 8, cy - 2, 16, 4);
      ctx.fillRect(cx - 2, cy - 8, 4, 16);
      if (isLit) {
        // Gentle mint diagnostic scanline sweeping across emblem
        const syS = cy - 9 + Math.floor(posmod(t * 11, 18));
        ctx.fillStyle = 'rgba(210, 255, 236, 0.72)';
        ctx.fillRect(cx - 10, syS, 20, 1);
      }
      // Flush corner drain grates
      if (fine) {
        drawRoomFloorGrate(ctx, rx + 14, ry + rh - 16, 12, 5, false, null);
        drawPixelText(ctx, 'MED', rx + rw - 24, ry + rh - 15, 1, isLit ? 'rgba(128, 255, 198, 0.65)' : 'rgba(86, 112, 116, 0.36)');
      }
      return;
    }

    if (kind === 'quarters') {
      drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, '#6b533b', '#c29b6c', [255, 198, 108], isLit, t, idx);
      // Warm residential central rug inlay (retro muted rust/ochre/teal weave — fully walkable!)
      const rugW = Math.max(20, Math.round(rw * 0.48));
      const rugH = Math.max(14, Math.round(rh * 0.42));
      const rgX = cx - Math.round(rugW * 0.5);
      const rgY = cy - Math.round(rugH * 0.5);
      ctx.fillStyle = isLit ? 'rgba(104, 62, 52, 0.48)' : 'rgba(42, 28, 26, 0.45)';
      ctx.fillRect(rgX, rgY, rugW, rugH);
      ctx.strokeStyle = isLit ? 'rgba(214, 158, 76, 0.45)' : 'rgba(92, 68, 42, 0.30)';
      ctx.lineWidth = 1;
      ctx.strokeRect(rgX + 2.5, rgY + 2.5, rugW - 5, rugH - 5);
      // Flush wall-integrated sleeping berth alcove markings on left/right walls (no blocking obstacles!)
      if (rh >= 48) {
        const bH = 12;
        for (let by = ry + 18; by + bH < ry + rh - 16; by += 18) {
          ctx.fillStyle = 'rgba(24, 30, 42, 0.52)';
          ctx.fillRect(rx + 6, by, 10, bH);
          ctx.fillStyle = isLit ? 'rgba(210, 184, 138, 0.38)' : 'rgba(82, 74, 62, 0.30)';
          ctx.fillRect(rx + 7, by + 1, 8, 3);
          ctx.fillStyle = 'rgba(64, 128, 132, 0.35)';
          ctx.fillRect(rx + 7, by + 5, 8, 6);
          if (isLit) {
            ctx.fillStyle = 'rgba(255, 206, 118, 0.65)';
            ctx.fillRect(rx + 15, by + 2, 1, 2);
          }
        }
      }
      if (fine) {
        drawPixelText(ctx, 'HAB', rx + rw - 24, ry + rh - 15, 1, isLit ? 'rgba(255, 212, 136, 0.58)' : 'rgba(112, 92, 72, 0.36)');
      }
      return;
    }

    if (kind === 'cargo' || kind === 'armory') {
      const isArm = kind === 'armory';
      drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, isArm ? '#6c4246' : '#5e5638', isArm ? '#d96e72' : '#c9b066', isArm ? [255, 118, 92] : [242, 198, 86], isLit, t, idx);
      // Ribbed freight deck bay outlines & flush tie-down anchor rings
      ctx.strokeStyle = isLit ? (isArm ? 'rgba(232, 102, 86, 0.34)' : 'rgba(224, 188, 82, 0.32)') : 'rgba(82, 78, 62, 0.25)';
      ctx.lineWidth = 1;
      const bw = Math.max(18, Math.floor((rw - 30) * 0.5));
      const bh = Math.max(16, Math.floor((rh - 38) * 0.5));
      ctx.strokeRect(rx + 12.5, ry + 18.5, bw, bh);
      ctx.strokeRect(rx + rw - 12.5 - bw, ry + 18.5, bw, bh);
      // Recessed conveyor track trough across floor
      drawRoomFloorGrate(ctx, rx + 12, ry + rh - 22, Math.max(16, rw - 24), 7, false, null);
      if (fine) {
        drawPixelText(ctx, isArm ? 'ARM' : 'A1', rx + 15, ry + 21, 1, isLit ? 'rgba(248, 212, 118, 0.52)' : 'rgba(102, 94, 68, 0.34)');
        drawPixelText(ctx, isArm ? 'W2' : 'B2', rx + rw - bw - 10, ry + 21, 1, isLit ? 'rgba(248, 212, 118, 0.52)' : 'rgba(102, 94, 68, 0.34)');
      }
      return;
    }

    // Default industrial room theme
    drawRoomCornerVentsAndPipes(ctx, rx, ry, rw, rh, '#465870', '#8fa8c8', [110, 224, 255], isLit, t, idx);
    drawRoomFloorGrate(ctx, cx - 10, cy - 6, 20, 12, false, isLit ? 'rgba(64, 148, 188, 0.20)' : null);
  }

  function renderCutawayRoomLabels(ctx, scene, frame, zoom) {
    if (zoom < 0.72) return;
    const ships = (scene && Array.isArray(scene.orbitalShips)) ? scene.orbitalShips : [];
    const liveById = {};
    if (frame && Array.isArray(frame.rooms)) {
      for (let i = 0; i < frame.rooms.length; i++) {
        const lr = frame.rooms[i];
        if (lr && lr.id) liveById[lr.id] = lr;
      }
    }
    let baseRooms = [];
    for (let s = 0; s < ships.length; s++) {
      if (ships[s] && ships[s].cutaway && Array.isArray(ships[s].rooms)) {
        baseRooms = baseRooms.concat(ships[s].rooms);
      }
    }
    if (baseRooms.length === 0 && frame && Array.isArray(frame.rooms)) {
      baseRooms = frame.rooms;
    }
    if (baseRooms.length === 0) return;

    ctx.save();
    ctx.font = '700 6px "Trebuchet MS", "Segoe UI", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let i = 0; i < baseRooms.length; i++) {
      const br = baseRooms[i];
      if (!br || !br.name) continue;
      const lr = (br.id && liveById[br.id]) || null;
      const r = lr ? Object.assign({}, br, lr) : br;
      const rx = Math.round(r.x * CELL_PX);
      const ry = Math.round(r.y * CELL_PX);
      const rh = Math.round(r.h * CELL_PX);
      const isLit = (r.lit !== false) && (r.powered !== false);
      const hasGrav = (r.hasGravity !== undefined) ? !!r.hasGravity : (r.gravity !== undefined ? r.gravity > 0.1 : true);
      const isPress = (r.pressurized !== undefined) ? !!r.pressurized : !r.breached;
      const isBreached = !!r.breached;
      const kind = resolveRoomKind(r);

      const tag = r.name.toUpperCase();
      const tw = Math.ceil(ctx.measureText(tag).width) + 6;
      // Clear vertical power conduits along left room edge and shared corridor bulkheads
      const lx = kind === 'corridor' ? (rx + 18) : (rx + 20);
      const ly = kind === 'corridor' ? Math.round(ry + (rh - 9) * 0.5) : (ry + 16);
      ctx.fillStyle = 'rgba(6, 10, 19, 0.88)';
      ctx.fillRect(lx - 1, ly - 1, tw + 2, 11);
      ctx.fillStyle = isBreached ? '#ff4d66' : (!isLit ? '#46546b' : '#40c8ff');
      ctx.fillRect(lx - 1, ly, 1.5, 9);
      ctx.fillStyle = isBreached ? '#ff6278' : (!isLit ? '#7a8aa3' : '#d2f2ff');
      ctx.fillText(tag, lx + 3, ly + 1.5);

      let bx = lx + tw + 3;
      if (!hasGrav) {
        ctx.fillStyle = 'rgba(255, 190, 56, 0.90)';
        ctx.fillRect(bx, ly, 12, 9);
        ctx.fillStyle = '#0c1018';
        ctx.fillText('0G', bx + 2, ly + 1.5);
        bx += 14;
      }
      if (!isPress) {
        ctx.fillStyle = 'rgba(255, 56, 82, 0.92)';
        ctx.fillRect(bx, ly, 16, 9);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('VAC', bx + 1.5, ly + 1.5);
      }
    }
    ctx.restore();
  }

  function renderCutawayRooms(ctx, ship, cutX, cutY, cutW, cutH, frame, t, zoom, skipLabels) {
    // Base recessed metallic deck
    ctx.fillStyle = '#0d1320';
    ctx.fillRect(Math.round(cutX), Math.round(cutY), Math.round(cutW), Math.round(cutH));

    // Subtle deck plating grid lines across interior
    if (zoom >= 0.45) {
      ctx.fillStyle = 'rgba(72, 92, 122, 0.14)';
      for (let gx = cutX + 16; gx < cutX + cutW; gx += 16) {
        ctx.fillRect(Math.round(gx), Math.round(cutY), 1, Math.round(cutH));
      }
      for (let gy = cutY + 16; gy < cutY + cutH; gy += 16) {
        ctx.fillRect(Math.round(cutX), Math.round(gy), Math.round(cutW), 1);
      }
    }

    // Merge live frame.rooms state over static ship.rooms
    const liveById = {};
    if (frame && Array.isArray(frame.rooms)) {
      for (let i = 0; i < frame.rooms.length; i++) {
        const lr = frame.rooms[i];
        if (lr && lr.id) liveById[lr.id] = lr;
      }
    }
    const baseRooms = (ship && Array.isArray(ship.rooms) && ship.rooms.length > 0)
      ? ship.rooms
      : (frame && Array.isArray(frame.rooms) ? frame.rooms : []);

    for (let i = 0; i < baseRooms.length; i++) {
      const br = baseRooms[i];
      const lr = (br.id && liveById[br.id]) || null;
      const r = lr ? Object.assign({}, br, lr) : br;
      const rx = Math.round(r.x * CELL_PX);
      const ry = Math.round(r.y * CELL_PX);
      const rw = Math.round(r.w * CELL_PX);
      const rh = Math.round(r.h * CELL_PX);

      const isLit = (r.lit !== false) && (r.powered !== false);
      const hasGrav = (r.hasGravity !== undefined) ? !!r.hasGravity : (r.gravity !== undefined ? r.gravity > 0.1 : true);
      const isPress = (r.pressurized !== undefined) ? !!r.pressurized : !r.breached;
      const isBreached = !!r.breached;
      const kind = resolveRoomKind(r);

      // 1. Room themed floor wash + stepped perimeter shadow framing
      const roomRGB = parseHexRGB(r.color || '#1b283b', [27, 40, 59]);
      ctx.fillStyle = rgbCss(isLit ? shadeRGB(roomRGB, 1.34) : shadeRGB(roomRGB, 0.50), 0.94);
      ctx.fillRect(rx + 2, ry + 2, Math.max(1, rw - 4), Math.max(1, rh - 4));

      // Wall-integrated recessed outer floor shadow bevel (gives real depth!)
      ctx.fillStyle = 'rgba(6, 10, 18, 0.34)';
      ctx.fillRect(rx + 2, ry + 2, Math.max(1, rw - 4), 5);
      ctx.fillRect(rx + 2, ry + rh - 7, Math.max(1, rw - 4), 5);
      ctx.fillRect(rx + 2, ry + 2, 5, Math.max(1, rh - 4));
      ctx.fillRect(rx + rw - 7, ry + 2, 5, Math.max(1, rh - 4));

      // Crisp room tile plate pattern (distinct scale for med/quarters vs heavy bays)
      if (zoom >= 0.55) {
        const pStep = (kind === 'med_bay') ? 12 : 16;
        ctx.fillStyle = isLit ? 'rgba(8, 12, 22, 0.24)' : 'rgba(4, 7, 14, 0.34)';
        for (let gx = rx + pStep; gx < rx + rw - 4; gx += pStep) {
          ctx.fillRect(gx, ry + 4, 1, Math.max(1, rh - 8));
        }
        for (let gy = ry + pStep; gy < ry + rh - 4; gy += pStep) {
          ctx.fillRect(rx + 4, gy, Math.max(1, rw - 8), 1);
        }
      }

      // Subtle inner floor trim
      ctx.strokeStyle = rgbCss(shadeRGB(roomRGB, isLit ? 2.05 : 0.88), 0.48);
      ctx.lineWidth = 1;
      ctx.strokeRect(rx + 3.5, ry + 3.5, Math.max(1, rw - 7), Math.max(1, rh - 7));

      // 2. Lit ceiling light pool vs Dim unpowered shadow overlay
      if (isLit) {
        const warm = (kind === 'reactor' || kind === 'airlock' || kind === 'cargo' || kind === 'quarters');
        ctx.fillStyle = warm ? 'rgba(255, 198, 92, 0.08)' : 'rgba(110, 224, 255, 0.08)';
        ctx.fillRect(rx + Math.round(rw * 0.14), ry + Math.round(rh * 0.14), Math.round(rw * 0.72), Math.round(rh * 0.72));
      } else {
        ctx.fillStyle = 'rgba(4, 7, 15, 0.56)';
        ctx.fillRect(rx + 2, ry + 2, Math.max(1, rw - 4), Math.max(1, rh - 4));
      }

      // 3. Detailed uniquely themed walkable floor / wall-integrated graphics!
      if (zoom >= 0.42) {
        drawRoomThemedFloor(ctx, kind, rx, ry, rw, rh, isLit, t, i, zoom);
      }

      // 4. Subtle cyan artificial gravity field grid when hasGravity is true
      if (hasGrav && isLit) {
        const gPulse = 0.07 + 0.04 * Math.sin(t * 2.4 + i);
        ctx.fillStyle = 'rgba(72, 232, 255,' + gPulse.toFixed(3) + ')';
        const step = zoom >= 0.9 ? 16 : 20;
        for (let gy = ry + 12; gy < ry + rh - 10; gy += step) {
          for (let gx = rx + 12; gx < rx + rw - 10; gx += step) {
            ctx.fillRect(gx, gy, 2, 2);
          }
        }
      }

      // 5. Depressurized frost/blue tint when !pressurized
      if (!isPress) {
        ctx.fillStyle = 'rgba(76, 188, 255, 0.24)';
        ctx.fillRect(rx + 2, ry + 2, Math.max(1, rw - 4), Math.max(1, rh - 4));
        ctx.fillStyle = 'rgba(186, 242, 255, 0.65)';
        ctx.fillRect(rx + 4, ry + 4, 6, 2);
        ctx.fillRect(rx + 4, ry + 4, 2, 6);
        ctx.fillRect(rx + rw - 10, ry + 4, 6, 2);
        ctx.fillRect(rx + rw - 6, ry + 4, 2, 6);
      }

      // 6. Red hatched warning stripes when breached or vacuum-depressurized!
      if (isBreached || !isPress) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(rx + 2, ry + 2, Math.max(1, rw - 4), Math.max(1, rh - 4));
        ctx.clip();
        const warnAlpha = isBreached ? (0.28 + 0.16 * Math.sin(t * 6.5)) : 0.16;
        ctx.strokeStyle = 'rgba(255, 48, 72,' + warnAlpha.toFixed(3) + ')';
        ctx.lineWidth = isBreached ? 4 : 2;
        ctx.beginPath();
        for (let d = -rh; d < rw + rh; d += 14) {
          ctx.moveTo(rx + d, ry);
          ctx.lineTo(rx + d - rh, ry + rh);
        }
        ctx.stroke();
        ctx.restore();

        ctx.strokeStyle = isBreached ? 'rgba(255, 62, 86, 0.85)' : 'rgba(110, 210, 255, 0.65)';
        ctx.lineWidth = 2;
        ctx.strokeRect(rx + 3, ry + 3, Math.max(1, rw - 6), Math.max(1, rh - 6));
      }

      // 7. Standalone label fallback when called directly outside renderOrbitalScene
      if (!skipLabels && zoom >= 0.72 && r.name) {
        ctx.save();
        ctx.font = '700 6px "Trebuchet MS", "Segoe UI", monospace';
        const tag = r.name.toUpperCase();
        const tw = ctx.measureText(tag).width + 6;
        const lx = rx + 9;
        const ly = kind === 'corridor' ? Math.round(ry + (rh - 9) * 0.5) : (ry + 15);
        ctx.fillStyle = 'rgba(6, 10, 19, 0.88)';
        ctx.fillRect(lx, ly, tw, 9);
        ctx.fillStyle = isBreached ? '#ff6278' : (!isLit ? '#7a8aa3' : '#d2f2ff');
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(tag, lx + 3, ly + 1.5);
        ctx.restore();
      }
    }
  }

  function renderOrbitalScene(ctx, frame, scene, cam, opts, viewBox, viewW, viewH, helpers) {
    const prevRealm = activeRealm;
    if (opts && opts.realm) activeRealm = opts.realm;
    else if (helpers && helpers.realm) activeRealm = helpers.realm;
    try {
      const t = (frame && frame.t) || 0;
      const zoom = (cam && cam.zoom) || 0.25;

      // 1. Deep-space backdrop, pixel-stepped nebula dust clouds, curved planet limb & parallax starfield
      renderOrbitalBackdrop(ctx, frame, scene, cam, viewW || 1280, viewH || 720);

      // 2. Render all Orbital Ships in world-space (transform already active on ctx!)
      const ships = (scene && Array.isArray(scene.orbitalShips)) ? scene.orbitalShips : [];
      for (let i = 0; i < ships.length; i++) {
        const ship = ships[i];
        if (!ship) continue;
        const sx = ship.x * CELL_PX;
        const sy = ship.y * CELL_PX;
        const sw = ship.w * CELL_PX;
        const sh = ship.h * CELL_PX;
        // Generous viewBox cull (include plasma engine plumes extending left)
        if (viewBox && (sx + sw + 220 < viewBox.x0 || sx - 320 > viewBox.x1 || sy + sh + 80 < viewBox.y0 || sy - 80 > viewBox.y1)) {
          continue;
        }
        const variant = resolveShipVariant(ship);
        if (variant === 'carrier') {
          drawCarrierShip(ctx, ship, sx, sy, sw, sh, t);
        } else if (variant === 'frigate') {
          drawFrigateShip(ctx, ship, sx, sy, sw, sh, t);
        } else {
          drawDreadnoughtShip(ctx, ship, sx, sy, sw, sh, t, zoom, frame, true);
        }
      }

      // 3. Draw cutaway interior structures (ground deck_floor first, then elevated props/walls/cores)
      const structs = (frame && frame.structures) || (scene && scene.structures) || [];
      const elevated = [];
      for (let i = 0; i < structs.length; i++) {
        const st = structs[i];
        const sx0 = st.x * CELL_PX;
        const sy0 = st.y * CELL_PX;
        const sx1 = sx0 + (st.w || 1) * CELL_PX;
        const sy1 = sy0 + (st.h || 1) * CELL_PX;
        if (viewBox && (sx1 < viewBox.x0 - 48 || sx0 > viewBox.x1 + 48 || sy1 < viewBox.y0 - 48 || sy0 > viewBox.y1 + 48)) {
          continue;
        }
        if (st.type === 'deck_floor') {
          if (zoom >= 0.65) {
            drawDeckFloor(ctx, st, t, true);
          }
        } else if (isGroundStructure(st.type) || st.type === 'road' || st.type === 'road_slate' || st.type === 'bridge_stone' || st.type === 'bridge_wood') {
          if (helpers && helpers.drawGroundStructure) helpers.drawGroundStructure(ctx, st, t);
        } else {
          elevated.push(st);
        }
      }

      // 4. Component network wires & flowing conduits beneath props/units
      renderNetworkLinks(ctx, frame, scene, zoom, viewBox, opts);

      // 4.5. Clean room signage badges drawn after conduits so lines never slice labels, below walls/troops/portals!
      renderCutawayRoomLabels(ctx, scene, frame, zoom);

      // 5. Elevated interior structures (bulkheads, viewports, airlocks, reactor, grav_emitter, scrubbers, consoles, crates, thrusters)
      elevated.sort(function (a, b) {
        return (a.y + (a.h || 1)) - (b.y + (b.h || 1));
      });
      for (let i = 0; i < elevated.length; i++) {
        if (helpers && helpers.drawElevatedStructure) {
          helpers.drawElevatedStructure(ctx, elevated[i], t);
        } else {
          drawElevatedStructure(ctx, elevated[i], t, helpers);
        }
      }

      // 6. Shared material cues (heat around reactor, steam, debris, optional material overlay)
      renderMaterialsLayer(ctx, frame, scene, null, zoom, viewBox, opts);
    } finally {
      activeRealm = prevRealm;
    }
  }

  function renderOrbitalMinimap(ctx, w, h, world, scene, frame, cam, viewW, viewH, getFaction) {
    const W = world ? world.w : 1024;
    const H = world ? world.h : 512;
    const sx = w / W;
    const sy = h / H;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#050914';
    ctx.fillRect(0, 0, w, h);

    // Faint minimap stars
    ctx.fillStyle = 'rgba(130, 175, 225, 0.35)';
    for (let i = 0; i < 36; i++) {
      ctx.fillRect(Math.round(hash2(i, 1, 88) * w), Math.round(hash2(i, 2, 88) * h), 1, 1);
    }

    // Ship silhouettes on minimap
    const ships = (scene && Array.isArray(scene.orbitalShips)) ? scene.orbitalShips : [];
    for (let i = 0; i < ships.length; i++) {
      const sh = ships[i];
      ctx.fillStyle = sh.cutaway ? '#587499' : '#3d4f6b';
      ctx.fillRect(Math.round(sh.x * sx), Math.round(sh.y * sy), Math.max(4, Math.round(sh.w * sx)), Math.max(3, Math.round(sh.h * sy)));
      ctx.strokeStyle = sh.accent || '#48d8ff';
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(sh.x * sx) + 0.5, Math.round(sh.y * sy) + 0.5, Math.max(4, Math.round(sh.w * sx)), Math.max(3, Math.round(sh.h * sy)));
    }

    // Crew pips
    if (frame && Array.isArray(frame.units)) {
      for (let i = 0; i < frame.units.length; i++) {
        const u = frame.units[i];
        if (!u.alive) continue;
        const fac = getFaction ? getFaction(u.owner) : { core: '#40a0ff' };
        ctx.fillStyle = fac.core;
        ctx.fillRect(Math.round(u.x * sx), Math.round(u.y * sy), u.commander ? 3 : 2, u.commander ? 3 : 2);
      }
    }

    // White camera viewport rectangle
    if (cam && viewW && viewH) {
      const z = Math.max(0.05, cam.zoom || 0.2);
      const cw = (viewW / (z * CELL_PX)) * sx;
      const ch = (viewH / (z * CELL_PX)) * sy;
      const rx = (cam.x * sx) - cw * 0.5;
      const ry = (cam.y * sy) - ch * 0.5;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(Math.round(rx) + 0.5, Math.round(ry) + 0.5, Math.max(4, Math.round(cw)), Math.max(4, Math.round(ch)));
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // 2. NEW STRUCTURE PIXEL ART (GROUND & ELEVATED)
  // ---------------------------------------------------------------------------

  function isGroundStructure(type) {
    return !!GROUND_TYPES[type];
  }

  function isForgeElevated(type) {
    return !!ELEVATED_TYPES[type];
  }

  function drawDeckFloor(ctx, st, t, overlayOnly) {
    const px = st.x * CELL_PX;
    const py = st.y * CELL_PX;
    const pw = (st.w || 1) * CELL_PX;
    const ph = (st.h || 1) * CELL_PX;
    const PA = getPrismArch();
    if (PA && PA.drawShipDeckOverlay) {
      PA.drawShipDeckOverlay(ctx, px, py, pw, ph, t, activeRealm, overlayOnly);
      return;
    }

    if (!overlayOnly) {
      ctx.fillStyle = '#0e131e';
      ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
      ctx.fillStyle = '#1e2738';
      ctx.fillRect(px, py, pw, ph);
    }

    // Riveted metallic tile plating seams (lightweight overlay avoids obscuring themed room floors)
    const tileStep = CELL_PX * 2;
    ctx.fillStyle = overlayOnly ? 'rgba(10, 14, 24, 0.16)' : '#131926';
    for (let x = px; x < px + pw; x += tileStep) {
      ctx.fillRect(x, py, 1, ph);
    }
    for (let y = py; y < py + ph; y += tileStep) {
      ctx.fillRect(px, y, pw, 1);
    }
    // Corner rivets (skip random floor grates in overlayOnly so custom room floor art stays crisp!)
    for (let y = py; y < py + ph - 6; y += tileStep) {
      for (let x = px; x < px + pw - 6; x += tileStep) {
        ctx.fillStyle = overlayOnly ? 'rgba(155, 182, 218, 0.11)' : '#3d4c66';
        ctx.fillRect(x + 2, y + 2, 1, 1);
        ctx.fillRect(x + tileStep - 3, y + 2, 1, 1);
        ctx.fillRect(x + 2, y + tileStep - 3, 1, 1);
        ctx.fillRect(x + tileStep - 3, y + tileStep - 3, 1, 1);
        if (!overlayOnly && (hashInt(x, y, 41) & 7) === 0 && x + 12 <= px + pw && y + 12 <= py + ph) {
          ctx.fillStyle = '#101622';
          ctx.fillRect(x + 4, y + 4, 8, 8);
          ctx.fillStyle = '#313f56';
          ctx.fillRect(x + 5, y + 5, 6, 1);
          ctx.fillRect(x + 5, y + 7, 6, 1);
          ctx.fillRect(x + 5, y + 9, 6, 1);
        }
      }
    }
    void t;
  }

  function drawBoatDock(ctx, st, t) {
    const px = st.x * CELL_PX;
    const py = st.y * CELL_PX;
    const pw = (st.w || 3) * CELL_PX;
    const ph = (st.h || 2) * CELL_PX;

    if (st.breached) {
      // Floating broken planks & water ripples
      ctx.fillStyle = 'rgba(125, 225, 250, 0.45)';
      ctx.fillRect(px + 2, py + 2, pw - 4, ph - 4);
      ctx.fillStyle = '#5c3a20';
      ctx.fillRect(px + 3, py + 4, 7, 3);
      ctx.fillRect(px + pw - 10, py + ph - 7, 8, 3);
      return;
    }

    // Gentle animated waterline foam lapping around pier edge
    const foam = 0.42 + 0.28 * Math.sin(t * 3.4 + st.x * 0.5);
    ctx.fillStyle = 'rgba(165, 240, 255,' + foam.toFixed(2) + ')';
    ctx.fillRect(px - 2, py + ph, pw + 4, 2);
    ctx.fillRect(px - 2, py - 2, pw + 4, 1);

    // Submerged timber pilings + drop shadow
    ctx.fillStyle = 'rgba(6, 14, 24, 0.58)';
    ctx.fillRect(px + 1, py + ph - 1, pw, 4);

    // Dark ink pier outline
    ctx.fillStyle = '#140e0a';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);

    // Timber pier decking planks
    ctx.fillStyle = '#6c4527';
    ctx.fillRect(px, py, pw, ph);
    const horiz = pw >= ph;
    if (horiz) {
      for (let x = px; x < px + pw; x += 4) {
        ctx.fillStyle = ((x >> 2) & 1) ? '#7e5332' : '#5e3b20';
        ctx.fillRect(x, py + 1, 3, ph - 2);
        ctx.fillStyle = '#29170c';
        ctx.fillRect(x + 3, py + 1, 1, ph - 2);
        ctx.fillStyle = '#b8a58e';
        ctx.fillRect(x + 1, py + 2, 1, 1);
        ctx.fillRect(x + 1, py + ph - 3, 1, 1);
      }
    } else {
      for (let y = py; y < py + ph; y += 4) {
        ctx.fillStyle = ((y >> 2) & 1) ? '#7e5332' : '#5e3b20';
        ctx.fillRect(px + 1, y, pw - 2, 3);
        ctx.fillStyle = '#29170c';
        ctx.fillRect(px + 1, y + 3, pw - 2, 1);
        ctx.fillStyle = '#b8a58e';
        ctx.fillRect(px + 2, y + 1, 1, 1);
        ctx.fillRect(px + pw - 3, y + 1, 1, 1);
      }
    }

    // Corner timber pilings & iron mooring bollards with coiled rope!
    const corners = [
      [px + 1, py + 1],
      [px + pw - 5, py + 1],
      [px + 1, py + ph - 5],
      [px + pw - 5, py + ph - 5]
    ];
    for (let i = 0; i < corners.length; i++) {
      const cx = corners[i][0];
      const cy = corners[i][1];
      ctx.fillStyle = '#120d09';
      ctx.fillRect(cx - 1, cy - 1, 5, 5);
      ctx.fillStyle = '#384152';
      ctx.fillRect(cx, cy, 3, 3);
      ctx.fillStyle = '#9aa8bd';
      ctx.fillRect(cx, cy, 2, 1);
    }
    // Coiled hemp mooring rope beside pier
    ctx.fillStyle = '#c8a66e';
    ctx.fillRect(px + 5, py + 3, 3, 3);
    ctx.fillStyle = '#755a30';
    ctx.fillRect(px + 6, py + 4, 1, 1);
  }

  function drawGroundStructure(ctx, st, t, helpers) {
    if (!st) return false;
    if (st.type === 'deck_floor') {
      drawDeckFloor(ctx, st, t, false);
      return true;
    }
    if (st.type === 'boat_dock') {
      drawBoatDock(ctx, st, t);
      return true;
    }
    void helpers;
    return false;
  }

  // ---- Elevated Forge Structures ----

  function drawWallWood(ctx, st, px, py, pw, ph, t, hw) {
    if (st.breached) {
      // Splintered wood stakes & broken timber debris
      ctx.fillStyle = 'rgba(20, 14, 10, 0.55)';
      ctx.fillRect(px + 1, py + 1, pw - 2, ph - 2);
      for (let i = 0; i < Math.max(4, Math.floor((pw + ph) / 4)); i++) {
        const rx = px + hash2(i, 1, st.x + 11) * Math.max(2, pw - 5);
        const ry = py + hash2(i, 2, st.y + 13) * Math.max(2, ph - 4);
        ctx.fillStyle = '#18100a';
        ctx.fillRect(Math.round(rx - 1), Math.round(ry - 1), 6, 3);
        ctx.fillStyle = (i & 1) ? '#8a5933' : '#5e381e';
        ctx.fillRect(Math.round(rx), Math.round(ry), 4, 2);
      }
      return;
    }
    // Cast shadow
    ctx.fillStyle = 'rgba(6, 8, 12, 0.48)';
    ctx.fillRect(px + 2, py + 3, pw + 1, ph + 1);
    // Dark outline
    ctx.fillStyle = '#120d09';
    ctx.fillRect(px - 1, py - 2, pw + 2, ph + 3);

    // Base bark palette shifted by wet darkening or heat charring
    let baseRGB = [122, 76, 44];
    let hiRGB   = [178, 126, 78];
    if (hw.wet > 0.2) {
      baseRGB = shadeRGB(baseRGB, 1 - hw.wet * 0.35);
      hiRGB   = shadeRGB(hiRGB, 1 - hw.wet * 0.28);
    }
    if (hw.heat > 0.35) {
      baseRGB = lerpRGB(baseRGB, [36, 22, 18], (hw.heat - 0.35) * 1.1);
      hiRGB   = lerpRGB(hiRGB, [180, 62, 22], (hw.heat - 0.35) * 0.9);
    }

    // Vertical sharpened palisade stakes
    for (let x = px; x < px + pw; x += 4) {
      const w = Math.min(3, px + pw - x);
      const jitter = (hashInt(x, py, 5) & 1);
      ctx.fillStyle = rgbCss(shadeRGB(baseRGB, jitter ? 1.08 : 0.88));
      ctx.fillRect(x, py - 1 + jitter, w, ph + 1 - jitter);
      // Conical sharpened wood tip
      ctx.fillStyle = rgbCss(hiRGB);
      ctx.fillRect(x + (w > 2 ? 1 : 0), py - 2 + jitter, 1, 2);
      // Dark crevice between stakes
      ctx.fillStyle = '#1c120b';
      ctx.fillRect(x + w, py - 1, 1, ph + 1);
    }
    // Horizontal cross-beam & rawhide lashings
    const beamY = py + Math.floor(ph * 0.55);
    ctx.fillStyle = '#3d2413';
    ctx.fillRect(px, beamY, pw, 2);
    ctx.fillStyle = '#cbb07c';
    for (let x = px + 2; x < px + pw - 1; x += 8) {
      ctx.fillRect(x, beamY - 1, 2, 4);
    }
    // Wet sheen or heat embers
    if (hw.wet > 0.35) {
      ctx.fillStyle = 'rgba(130, 215, 255, 0.32)';
      ctx.fillRect(px + 1, py, pw - 2, 1);
    }
    if (hw.heat > 0.45) {
      const em = 0.55 + 0.45 * Math.sin(t * 9.0 + st.x);
      ctx.fillStyle = 'rgba(255, 130, 32,' + em.toFixed(2) + ')';
      ctx.fillRect(px + 2, py + 1, 2, 2);
      ctx.fillRect(px + pw - 5, py + ph - 3, 2, 2);
    }
  }

  function drawWallStone(ctx, st, px, py, pw, ph, t, hw, fac) {
    const PA = getPrismArch();
    const pal = (PA && PA.getPal) ? PA.getPal(activeRealm) : null;
    if (st.breached) {
      if (PA && PA.drawBreachedRubble) {
        PA.drawBreachedRubble(ctx, px, py, pw, ph, t, st.x * 7 + st.y, activeRealm);
        return;
      }
      ctx.fillStyle = 'rgba(16, 18, 24, 0.64)';
      ctx.fillRect(px, py, pw, ph);
      for (let i = 0; i < Math.max(5, Math.floor((pw * ph) / 28)); i++) {
        const rx = px + hash2(i, 3, st.x) * Math.max(2, pw - 5);
        const ry = py + hash2(i, 5, st.y) * Math.max(2, ph - 4);
        ctx.fillStyle = '#12151e';
        ctx.fillRect(Math.round(rx - 1), Math.round(ry - 1), 5, 5);
        ctx.fillStyle = (i & 1) ? '#8491a6' : '#586273';
        ctx.fillRect(Math.round(rx), Math.round(ry), 3, 3);
      }
      return;
    }
    const ink = pal ? pal.ink : '#15101D';
    let stoneMid = pal ? parseHexRGB(pal.stoneMid) : [108, 118, 136];
    let stoneHi  = pal ? parseHexRGB(pal.stoneRim) : [166, 179, 200];
    let stoneDk  = pal ? parseHexRGB(pal.stoneDark) : [66, 74, 88];
    if (hw.wet > 0.2) {
      stoneMid = shadeRGB(stoneMid, 1 - hw.wet * 0.28);
      stoneHi  = shadeRGB(stoneHi, 1 - hw.wet * 0.22);
    }
    if (hw.heat > 0.4) {
      stoneMid = lerpRGB(stoneMid, [186, 86, 38], (hw.heat - 0.4) * 0.68);
    }
    // 2px stepped offset shadow
    if (PA && PA.drawSteppedShadow) PA.drawSteppedShadow(ctx, px, py, pw, ph, pal.shadow, 2);
    else { ctx.fillStyle = 'rgba(14,10,22,0.56)'; ctx.fillRect(px + 2, py + 2, pw, ph); }
    ctx.fillStyle = ink;
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = rgbCss(stoneDk);
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = rgbCss(stoneMid);
    ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(2, ph - 2));

    // Chamfered ashlar stone blocks, merlons & crenel shadows
    if (pw >= ph) {
      for (let sx = 0; sx < pw; sx += 7) {
        const bw = Math.min(6, pw - sx);
        ctx.fillStyle = pal ? pal.mortar : '#202632';
        ctx.fillRect(px + sx + bw, py, 1, ph);
        ctx.fillStyle = rgbCss(stoneHi);
        ctx.fillRect(px + sx + 1, py, Math.max(1, bw - 2), 2);
        // Battlement merlon cap + recessed crenel shadow
        ctx.fillStyle = ink;
        ctx.fillRect(px + sx + 1, py - 2, Math.max(2, bw - 2), 2);
        ctx.fillStyle = rgbCss(stoneHi);
        ctx.fillRect(px + sx + 2, py - 1, Math.max(1, bw - 4), 1);
        if (sx + bw < pw) {
          ctx.fillStyle = pal ? pal.soot : '#1a121c';
          ctx.fillRect(px + sx + bw - 1, py, 2, 2);
        }
      }
      if (PA && PA.drawPairedNotches && pw >= 16) PA.drawPairedNotches(ctx, px + 4, py + ph - 3, true, pal);
      if (st.owner > 0 && fac) {
        ctx.fillStyle = fac.mid;
        ctx.fillRect(px + 1, py + ph - 2, pw - 2, 1);
      }
    } else {
      for (let sy = 0; sy < ph; sy += 7) {
        const bh = Math.min(6, ph - sy);
        ctx.fillStyle = pal ? pal.mortar : '#202632';
        ctx.fillRect(px, py + sy + bh, pw, 1);
        ctx.fillStyle = rgbCss(stoneHi);
        ctx.fillRect(px, py + sy + 1, 2, Math.max(1, bh - 2));
      }
    }
    void t;
  }

  function drawWallGlass(ctx, st, px, py, pw, ph, t) {
    if (st.breached) {
      // Broken steel end frames + sparkling scattered icy-cyan glass shards!
      ctx.fillStyle = '#141c28';
      ctx.fillRect(px, py, 3, ph);
      ctx.fillRect(px + pw - 3, py, 3, ph);
      for (let i = 0; i < Math.max(6, Math.floor((pw + ph) / 3)); i++) {
        const rx = px + 2 + hash2(i, 4, st.x + 3) * Math.max(2, pw - 5);
        const ry = py + 1 + hash2(i, 9, st.y + 7) * Math.max(2, ph - 3);
        const glint = Math.sin(t * 5.0 + i * 2.1) > 0.35;
        ctx.fillStyle = glint ? '#f0feff' : '#7ae8ff';
        ctx.fillRect(Math.round(rx), Math.round(ry), 2, 2);
        ctx.fillStyle = 'rgba(130, 225, 250, 0.55)';
        ctx.fillRect(Math.round(rx + 2), Math.round(ry + 1), 1, 1);
      }
      return;
    }

    // Light translucent cast shadow
    ctx.fillStyle = 'rgba(20, 62, 88, 0.28)';
    ctx.fillRect(px + 2, py + 3, pw, ph);
    // Steel mullion outer frame
    ctx.fillStyle = '#111824';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    // Translucent icy-cyan glass body
    ctx.fillStyle = 'rgba(92, 206, 240, 0.46)';
    ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(1, ph - 2));
    ctx.fillStyle = 'rgba(176, 244, 255, 0.36)';
    ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(1, Math.floor(ph * 0.45)));

    // Crisp steel top/bottom rails & vertical mullions
    ctx.fillStyle = '#62748c';
    ctx.fillRect(px, py, pw, 2);
    ctx.fillRect(px, py + ph - 2, pw, 2);
    ctx.fillStyle = '#9bb0cc';
    ctx.fillRect(px, py, pw, 1);

    if (pw >= ph) {
      for (let x = px; x <= px + pw - 2; x += 8) {
        ctx.fillStyle = '#2d394b';
        ctx.fillRect(x, py, 2, ph);
        ctx.fillStyle = '#8fa4c2';
        ctx.fillRect(x, py, 1, ph);
      }
    } else {
      for (let y = py; y <= py + ph - 2; y += 8) {
        ctx.fillStyle = '#2d394b';
        ctx.fillRect(px, y, pw, 2);
      }
    }

    // Crisp diagonal specular glint streaks across glass panes
    const shimmer = 0.72 + 0.28 * Math.sin(t * 2.8 + st.x * 0.6);
    ctx.fillStyle = 'rgba(240, 253, 255,' + shimmer.toFixed(2) + ')';
    for (let x = px + 3; x < px + pw - 3; x += 8) {
      ctx.fillRect(x, py + 2, 2, 1);
      ctx.fillRect(x + 1, py + 3, 2, 1);
      if (ph >= 7) ctx.fillRect(x + 2, py + 4, 1, 1);
    }
  }

  function drawWallMetal(ctx, st, px, py, pw, ph, t, hw) {
    if (st.breached) {
      // Bent torn titanium plates + intermittent sparks!
      ctx.fillStyle = '#121620';
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = '#48566e';
      ctx.fillRect(px, py, Math.max(3, Math.floor(pw * 0.3)), ph);
      ctx.fillRect(px + pw - Math.max(3, Math.floor(pw * 0.28)), py, Math.max(3, Math.floor(pw * 0.28)), ph);
      if (Math.sin(t * 14.0 + st.x * 3) > 0.45) {
        ctx.fillStyle = '#68f0ff';
        ctx.fillRect(Math.round(px + pw * 0.45), Math.round(py + ph * 0.35), 2, 2);
        ctx.fillStyle = '#ffdf66';
        ctx.fillRect(Math.round(px + pw * 0.52), Math.round(py + ph * 0.55), 2, 1);
      }
      return;
    }

    ctx.fillStyle = 'rgba(5, 7, 13, 0.58)';
    ctx.fillRect(px + 2, py + 3, pw + 1, ph + 1);
    ctx.fillStyle = '#090c14';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);

    // Heavy dark-titanium bulkhead armor
    ctx.fillStyle = '#2d3748';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#4a5870';
    ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(2, ph - 3));
    // Sunlit titanium top bevel
    ctx.fillStyle = '#899cb8';
    ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), 1);

    // Bolted reinforcement ribs & hazard end-bevels
    if (pw >= ph) {
      for (let x = px + 4; x < px + pw - 3; x += 6) {
        ctx.fillStyle = '#19202d';
        ctx.fillRect(x, py, 2, ph);
        ctx.fillStyle = '#7c8fa8';
        ctx.fillRect(x, py + 1, 1, ph - 2);
      }
      // Subtle yellow-black industrial corner hazard strip
      ctx.fillStyle = '#e0a82e';
      ctx.fillRect(px + 1, py + ph - 2, 3, 1);
      ctx.fillRect(px + pw - 4, py + ph - 2, 3, 1);
    } else {
      for (let y = py + 4; y < py + ph - 3; y += 6) {
        ctx.fillStyle = '#19202d';
        ctx.fillRect(px, y, pw, 2);
        ctx.fillStyle = '#7c8fa8';
        ctx.fillRect(px + 1, y, pw - 2, 1);
      }
    }
    if (hw.heat > 0.45) {
      ctx.fillStyle = 'rgba(255, 118, 28, 0.35)';
      ctx.fillRect(px, py, pw, ph);
    }
  }

  function drawWaterWheel(ctx, st, px, py, pw, ph, t, powered) {
    const cx = px + pw * 0.5;
    const cy = py + ph * 0.5;
    const r = Math.max(7, Math.min(pw, ph) * 0.46);

    if (st.breached) {
      ctx.fillStyle = '#2b1c12';
      ctx.fillRect(px + 2, py + 2, pw - 4, ph - 4);
      ctx.fillStyle = '#704728';
      ctx.fillRect(px + 4, py + 5, 6, 3);
      return;
    }

    // Stone mill trough base & shadow
    ctx.fillStyle = 'rgba(5, 10, 18, 0.52)';
    ctx.fillRect(px + 2, py + 3, pw, ph);
    ctx.fillStyle = '#10141e';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = '#535e70';
    ctx.fillRect(px, py, pw, ph);
    // Dark flowing water trough channel underneath wheel
    ctx.fillStyle = '#163c54';
    ctx.fillRect(px + 2, py + 3, pw - 4, ph - 6);

    // Foaming animated water splash underneath when turning!
    if (powered) {
      const sp = 0.65 + 0.35 * Math.sin(t * 9.0 + st.x);
      ctx.fillStyle = 'rgba(182, 246, 255,' + sp.toFixed(2) + ')';
      ctx.fillRect(Math.round(px + 3), Math.round(py + ph - 5), pw - 6, 3);
      for (let d = 0; d < 4; d++) {
        const dp = posmod(t * 2.2 + d * 0.25, 1.0);
        ctx.fillStyle = 'rgba(220, 252, 255,' + (1 - dp).toFixed(2) + ')';
        ctx.fillRect(Math.round(cx - 5 + d * 3.5), Math.round(py + ph - 4 - dp * 5), 2, 2);
      }
    }

    // Rotating 8-spoke wooden paddle wheel
    const ang0 = powered ? (t * 3.6) : 0.35;
    // Wheel outer dark ink ring
    ctx.strokeStyle = '#160e08';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();

    // Spokes & wooden paddles
    for (let s = 0; s < 8; s++) {
      const a = ang0 + s * (TAU / 8);
      const ex = cx + Math.cos(a) * (r + 1.5);
      const ey = cy + Math.sin(a) * (r + 1.5);
      ctx.strokeStyle = '#6c4223';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      // Paddle blade tip
      ctx.fillStyle = '#a87447';
      ctx.fillRect(Math.round(ex - 1.5), Math.round(ey - 1.5), 3, 3);
    }

    // Wooden rim ring
    ctx.strokeStyle = '#99643a';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 0.5, 0, TAU);
    ctx.stroke();

    // Iron hub axle + glowing copper power terminal
    ctx.fillStyle = '#141822';
    ctx.fillRect(Math.round(cx - 3.5), Math.round(cy - 3.5), 7, 7);
    ctx.fillStyle = '#7e8ca3';
    ctx.fillRect(Math.round(cx - 2.5), Math.round(cy - 2.5), 5, 5);
    ctx.fillStyle = powered ? '#ffcf4d' : '#3a4252';
    ctx.fillRect(Math.round(cx - 1), Math.round(cy - 1), 2, 2);
  }

  function drawJunctionNode(ctx, st, px, py, pw, ph, t, powered, isOrbital) {
    const cx = Math.round(px + pw * 0.5);
    const cy = Math.round(py + ph * 0.5);
    // Pedestal base
    ctx.fillStyle = 'rgba(5, 8, 14, 0.45)';
    ctx.fillRect(cx - 3, cy, 7, 5);
    ctx.fillStyle = '#0e121c';
    ctx.fillRect(cx - 4, cy - 4, 8, 8);
    ctx.fillStyle = '#4c576b';
    ctx.fillRect(cx - 3, cy - 3, 6, 6);
    // Copper insulator ring
    ctx.fillStyle = '#c4743c';
    ctx.fillRect(cx - 2, cy - 2, 4, 4);

    if (powered) {
      const pulse = 0.65 + 0.35 * Math.sin(t * 6.2 + st.x * 0.9);
      const glowRGB = isOrbital ? [72, 232, 255] : [255, 190, 64];
      ctx.fillStyle = rgbCss(glowRGB, 0.32 * pulse);
      ctx.fillRect(cx - 6, cy - 6, 12, 12);
      ctx.fillStyle = rgbCss(glowRGB, 1.0);
      ctx.fillRect(cx - 2, cy - 2, 4, 4);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(cx - 1, cy - 1, 2, 2);
    } else {
      ctx.fillStyle = '#252e3d';
      ctx.fillRect(cx - 2, cy - 2, 4, 4);
    }
  }

  function drawPoweredGate(ctx, st, px, py, pw, ph, t, powered) {
    const isOpen = (st.open !== undefined) ? !!st.open : powered;
    const horiz = pw >= ph;

    if (st.breached) {
      ctx.fillStyle = '#141822';
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = '#5c687d';
      ctx.fillRect(px + 1, py + 1, 4, 4);
      ctx.fillRect(px + pw - 5, py + ph - 5, 4, 4);
      return;
    }

    // Recessed mechanical gate track on floor
    ctx.fillStyle = '#181e2b';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#2d374a';
    ctx.fillRect(px + 2, py + 2, Math.max(1, pw - 4), Math.max(1, ph - 4));

    if (!isOpen) {
      // CLOSED: heavy barred iron sluice grille blocking passage!
      ctx.fillStyle = '#0c1018';
      ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
      ctx.fillStyle = '#2a3344';
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = '#75859e';
      if (horiz) {
        for (let x = px + 2; x < px + pw - 1; x += 3) ctx.fillRect(x, py + 1, 1.5, ph - 2);
        ctx.fillStyle = '#d98a28';
        ctx.fillRect(px + 2, Math.round(py + ph * 0.5 - 1), pw - 4, 2);
      } else {
        for (let y = py + 2; y < py + ph - 1; y += 3) ctx.fillRect(px + 1, y, pw - 2, 1.5);
        ctx.fillStyle = '#d98a28';
        ctx.fillRect(Math.round(px + pw * 0.5 - 1), py + 2, 2, ph - 4);
      }
    } else {
      // OPEN: retracted steel leaves cleanly tucked into housings, open channel visible!
      ctx.fillStyle = '#3d4c63';
      if (horiz) {
        ctx.fillRect(px + 2, py + 1, pw - 4, 2);
        ctx.fillRect(px + 2, py + ph - 3, pw - 4, 2);
      } else {
        ctx.fillRect(px + 1, py + 2, 2, ph - 4);
        ctx.fillRect(px + pw - 3, py + 2, 2, ph - 4);
      }
      // Subtle green open chevron floor indicator
      ctx.fillStyle = 'rgba(60, 245, 136, 0.35)';
      ctx.fillRect(Math.round(px + pw * 0.5 - 2), Math.round(py + ph * 0.5 - 2), 4, 4);
    }

    // Heavy flanking gatehouse housings + indicator lamps (green=open, crimson=closed)
    const lampCol = isOpen ? '#3cf58c' : '#ff3b54';
    if (horiz) {
      ctx.fillStyle = '#0d1018';
      ctx.fillRect(px - 2, py - 2, 5, ph + 4);
      ctx.fillRect(px + pw - 3, py - 2, 5, ph + 4);
      ctx.fillStyle = '#6f7e96';
      ctx.fillRect(px - 1, py - 1, 3, ph + 2);
      ctx.fillRect(px + pw - 2, py - 1, 3, ph + 2);
      ctx.fillStyle = lampCol;
      ctx.fillRect(px, py + 1, 2, 2);
      ctx.fillRect(px + pw - 2, py + 1, 2, 2);
    } else {
      ctx.fillStyle = '#0d1018';
      ctx.fillRect(px - 2, py - 2, pw + 4, 5);
      ctx.fillRect(px - 2, py + ph - 3, pw + 4, 5);
      ctx.fillStyle = '#6f7e96';
      ctx.fillRect(px - 1, py - 1, pw + 2, 3);
      ctx.fillRect(px - 1, py + ph - 2, pw + 2, 3);
      ctx.fillStyle = lampCol;
      ctx.fillRect(px + 1, py, 2, 2);
      ctx.fillRect(px + 1, py + ph - 2, 2, 2);
    }
    void t;
  }

  function drawSignalLight(ctx, st, px, py, pw, ph, t, powered, isOrbital) {
    const cx = Math.round(px + pw * 0.5);
    const cy = Math.round(py + ph * 0.5);

    // Warm golden (or crisp cyan-gold in orbital) radial pixel halo when powered
    if (powered && !st.breached) {
      const flk = 0.88 + 0.12 * Math.sin(t * 7.4 + st.x * 1.3);
      const haloRGB = isOrbital ? [120, 232, 255] : [255, 206, 78];
      ctx.fillStyle = rgbCss(haloRGB, 0.14 * flk);
      ctx.fillRect(cx - 11, cy - 11, 22, 22);
      ctx.fillStyle = rgbCss(haloRGB, 0.28 * flk);
      ctx.fillRect(cx - 7, cy - 7, 14, 14);
      ctx.fillStyle = rgbCss(haloRGB, 0.52 * flk);
      ctx.fillRect(cx - 4, cy - 4, 8, 8);
    }

    // Iron lamp post pedestal & glazed lantern housing
    ctx.fillStyle = '#0d1018';
    ctx.fillRect(cx - 3, cy - 3, 6, 7);
    ctx.fillStyle = '#4e596c';
    ctx.fillRect(cx - 2, cy + 1, 4, 2);
    if (powered && !st.breached) {
      ctx.fillStyle = isOrbital ? '#80f4ff' : '#ffcf48';
      ctx.fillRect(cx - 2, cy - 2, 4, 3);
      ctx.fillStyle = '#fffce0';
      ctx.fillRect(cx - 1, cy - 1, 2, 2);
    } else {
      ctx.fillStyle = '#26303d';
      ctx.fillRect(cx - 2, cy - 2, 4, 3);
      ctx.fillStyle = '#4d5d73';
      ctx.fillRect(cx - 1, cy - 2, 1, 1);
    }
  }

  function drawHullBulkhead(ctx, st, px, py, pw, ph, t) {
    if (st.breached) {
      // Torn hull exposing space vacuum & frost breach sparks!
      ctx.fillStyle = '#050812';
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = '#485974';
      ctx.fillRect(px, py, Math.max(2, Math.floor(pw * 0.25)), ph);
      ctx.fillRect(px + pw - Math.max(2, Math.floor(pw * 0.25)), py, Math.max(2, Math.floor(pw * 0.25)), ph);
      if (Math.sin(t * 10 + st.x) > 0.2) {
        ctx.fillStyle = '#80f0ff';
        ctx.fillRect(Math.round(px + pw * 0.45), Math.round(py + ph * 0.4), 2, 2);
      }
      return;
    }

    ctx.fillStyle = '#080c15';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = '#283346';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#4c5e7a';
    ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(2, ph - 2));
    // Chamfered top ridge highlight
    ctx.fillStyle = '#7e96b8';
    ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), 1);

    // Panel grooves & rivets
    if (pw >= ph) {
      for (let x = px + 6; x < px + pw - 2; x += 8) {
        ctx.fillStyle = '#151c29';
        ctx.fillRect(x, py, 1, ph);
        ctx.fillStyle = '#99b2d4';
        ctx.fillRect(x + 2, py + 2, 1, 1);
      }
    } else {
      for (let y = py + 6; y < py + ph - 2; y += 8) {
        ctx.fillStyle = '#151c29';
        ctx.fillRect(px, y, pw, 1);
        ctx.fillStyle = '#99b2d4';
        ctx.fillRect(px + 2, y + 2, 1, 1);
      }
    }
  }

  function drawViewWindow(ctx, st, px, py, pw, ph, t) {
    if (st.breached) {
      // Shattered jagged viewport with red-cyan vacuum breach sparks!
      ctx.fillStyle = '#040710';
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = '#50627d';
      ctx.fillRect(px, py, 3, ph);
      ctx.fillRect(px + pw - 3, py, 3, ph);
      // Outrushing frost streaks & breach sparks
      const p = posmod(t * 2.8, 1.0);
      ctx.fillStyle = 'rgba(130, 232, 255,' + (1 - p).toFixed(2) + ')';
      ctx.fillRect(Math.round(px + pw * 0.3), Math.round(py - p * 8), 2, 4);
      ctx.fillRect(Math.round(px + pw * 0.65), Math.round(py + ph + p * 6), 2, 4);
      ctx.fillStyle = (Math.sin(t * 16 + st.x) > 0) ? '#ff3b54' : '#80f4ff';
      ctx.fillRect(Math.round(px + pw * 0.5 - 1), Math.round(py + ph * 0.5 - 1), 3, 3);
      return;
    }

    // Armored titanium viewport frame
    ctx.fillStyle = '#090d16';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = '#475873';
    ctx.fillRect(px, py, pw, ph);
    // Deep-space glass inset showing starfield glimmer!
    ctx.fillStyle = '#050a16';
    ctx.fillRect(px + 2, py + 1, Math.max(1, pw - 4), Math.max(1, ph - 2));
    // Tiny deterministic stars inside viewport
    for (let i = 0; i < Math.max(3, Math.floor((pw + ph) / 6)); i++) {
      const sx = px + 3 + Math.floor(hash2(i, 1, st.x + 19) * Math.max(1, pw - 6));
      const sy = py + 2 + Math.floor(hash2(i, 2, st.y + 23) * Math.max(1, ph - 4));
      ctx.fillStyle = (i & 1) ? '#9ae8ff' : '#ffffff';
      ctx.fillRect(sx, sy, 1, 1);
    }
    // Diagonal cyan specular glass glint
    ctx.fillStyle = 'rgba(130, 232, 255, 0.58)';
    for (let x = px + 4; x < px + pw - 4; x += 10) {
      ctx.fillRect(x, py + 2, 3, 1);
      if (ph >= 6) ctx.fillRect(x + 1, py + 3, 2, 1);
    }
    // Frame bevel corners
    ctx.fillStyle = '#8fa8cc';
    ctx.fillRect(px, py, 2, 2);
    ctx.fillRect(px + pw - 2, py, 2, 2);
  }

  function drawAirlock(ctx, st, px, py, pw, ph, t, powered) {
    const isOpen = (st.open !== undefined) ? (!!st.open && powered) : powered;

    // Armored collar frame
    ctx.fillStyle = '#090d16';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = '#334054';
    ctx.fillRect(px, py, pw, ph);

    // Hazard threshold stripes
    ctx.fillStyle = '#1b2230';
    ctx.fillRect(px + 2, py + 2, Math.max(1, pw - 4), Math.max(1, ph - 4));
    for (let x = px + 2; x < px + pw - 2; x += 4) {
      ctx.fillStyle = ((x >> 2) & 1) ? '#d9a428' : '#181c26';
      ctx.fillRect(x, py + 1, 2, 1);
      ctx.fillRect(x, py + ph - 2, 2, 1);
    }

    if (isOpen && !st.breached) {
      // Sliding double leaves retracted cleanly to left & right jambs + subtle cyan air-seal shimmer
      ctx.fillStyle = '#5a6d8a';
      ctx.fillRect(px + 1, py + 2, 2, ph - 4);
      ctx.fillRect(px + pw - 3, py + 2, 2, ph - 4);
      ctx.fillStyle = 'rgba(72, 232, 255,' + (0.24 + 0.14 * Math.sin(t * 5.0)).toFixed(2) + ')';
      ctx.fillRect(px + 3, Math.round(py + ph * 0.5 - 1), Math.max(1, pw - 6), 2);
      // Glowing emerald pass-through threshold LEDs
      ctx.fillStyle = '#3cf58c';
      ctx.fillRect(px + 1, py + 1, 2, 2);
      ctx.fillRect(px + pw - 3, py + 1, 2, 2);
    } else {
      // Sealed interlocking double blast doors
      const midX = Math.round(px + pw * 0.5);
      ctx.fillStyle = '#52637d';
      ctx.fillRect(px + 2, py + 2, Math.max(1, midX - px - 2), ph - 4);
      ctx.fillRect(midX, py + 2, Math.max(1, px + pw - midX - 2), ph - 4);
      // Central locking seam & bolt
      ctx.fillStyle = '#0c101a';
      ctx.fillRect(midX - 1, py + 2, 2, ph - 4);
      ctx.fillStyle = st.breached ? '#ff3b54' : '#ffbe40';
      ctx.fillRect(midX - 1, Math.round(py + ph * 0.5 - 1), 2, 2);
      // Status LEDs (red/amber sealed)
      ctx.fillStyle = st.breached ? '#ff3b54' : (powered ? '#ffbe40' : '#ff3b54');
      ctx.fillRect(px + 1, py + 1, 2, 2);
      ctx.fillRect(px + pw - 3, py + 1, 2, 2);
    }
  }

  function drawReactorCore(ctx, st, px, py, pw, ph, t, powered) {
    const cx = px + pw * 0.5;
    const cy = py + ph * 0.5;
    const r = Math.min(pw, ph) * 0.44;

    // Octagonal armored containment housing
    ctx.fillStyle = '#080c14';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = '#253042';
    ctx.fillRect(px, py, pw, ph);
    // 4 Corner coolant pipes & cooling fins
    ctx.fillStyle = '#5d718f';
    ctx.fillRect(px + 1, py + 1, 4, 4);
    ctx.fillRect(px + pw - 5, py + 1, 4, 4);
    ctx.fillRect(px + 1, py + ph - 5, 4, 4);
    ctx.fillRect(px + pw - 5, py + ph - 5, 4, 4);

    // Central circular containment chamber
    ctx.fillStyle = '#0c1320';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();

    if (powered && !st.breached) {
      const pulse = 0.65 + 0.35 * Math.sin(t * 5.6);
      // Wide ambient cyan fusion glow halo
      ctx.fillStyle = 'rgba(64, 224, 255,' + (0.20 * pulse).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.65, 0, TAU);
      ctx.fill();

      // Rotating fusion torus ring arcs (cyan + amber)
      const a0 = t * 2.8;
      ctx.strokeStyle = '#48e8ff';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.72, a0, a0 + 1.8);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.72, a0 + Math.PI, a0 + Math.PI + 1.8);
      ctx.stroke();

      ctx.strokeStyle = '#ffbe40';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.44, -a0 * 1.4, -a0 * 1.4 + 2.4);
      ctx.stroke();

      // Blazing white-cyan core
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(Math.round(cx - 2), Math.round(cy - 2), 4, 4);
    } else {
      // Cold powered-down metallic core
      ctx.strokeStyle = '#334054';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.68, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = '#523426';
      ctx.fillRect(Math.round(cx - 1), Math.round(cy - 1), 2, 2);
    }
  }

  function drawGravEmitter(ctx, st, px, py, pw, ph, t, powered) {
    const cx = px + pw * 0.5;
    const cy = py + ph * 0.5;
    const r = Math.min(pw, ph) * 0.45;

    ctx.fillStyle = '#090d16';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#2d394d';
    ctx.fillRect(px + 1, py + 1, pw - 2, ph - 2);
    ctx.fillStyle = '#5c708e';
    ctx.fillRect(px + 2, py + 2, 2, 2);
    ctx.fillRect(px + pw - 4, py + 2, 2, 2);
    ctx.fillRect(px + 2, py + ph - 4, 2, 2);
    ctx.fillRect(px + pw - 4, py + ph - 4, 2, 2);

    // Concentric emitter coil ring
    ctx.strokeStyle = powered ? '#48e8ff' : '#3a4659';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();

    if (powered && !st.breached) {
      // Animated contracting gravity chevron ring
      const phase = 1.0 - posmod(t * 1.4, 1.0);
      ctx.strokeStyle = 'rgba(130, 244, 255,' + (0.85 * phase).toFixed(2) + ')';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1.5, r * phase), 0, TAU);
      ctx.stroke();
      ctx.fillStyle = '#c8fcff';
      ctx.fillRect(Math.round(cx - 1), Math.round(cy - 1), 2, 2);
    } else {
      // Fault red pip
      ctx.fillStyle = '#ff3b54';
      ctx.fillRect(Math.round(cx - 1), Math.round(cy - 1), 2, 2);
    }
  }

  function drawAirScrubber(ctx, st, px, py, pw, ph, t, powered) {
    ctx.fillStyle = '#090d16';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = '#232e3f';
    ctx.fillRect(px, py, pw, ph);

    // Twin cylindrical O2 tanks (left side)
    const tankW = Math.max(3, Math.floor(pw * 0.28));
    ctx.fillStyle = '#407c7e';
    ctx.fillRect(px + 1, py + 2, tankW, ph - 4);
    ctx.fillRect(px + 2 + tankW, py + 2, tankW, ph - 4);
    ctx.fillStyle = '#8be0dc';
    ctx.fillRect(px + 2, py + 3, 1, ph - 6);
    ctx.fillRect(px + 3 + tankW, py + 3, 1, ph - 6);

    // Vent fan grill (right side) with rotating blades when powered
    const fx = px + pw - Math.max(6, Math.floor(pw * 0.42));
    const fy = py + Math.floor(ph * 0.5);
    const fr = Math.max(3, Math.floor(Math.min(pw, ph) * 0.25));
    ctx.fillStyle = '#101722';
    ctx.fillRect(fx - fr, fy - fr, fr * 2, fr * 2);
    const a = powered ? (t * 8.0) : 0.4;
    ctx.strokeStyle = powered ? '#98b4d4' : '#4a5668';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(fx - Math.cos(a) * fr, fy - Math.sin(a) * fr);
    ctx.lineTo(fx + Math.cos(a) * fr, fy + Math.sin(a) * fr);
    ctx.moveTo(fx - Math.sin(a) * fr, fy + Math.cos(a) * fr);
    ctx.lineTo(fx + Math.sin(a) * fr, fy - Math.cos(a) * fr);
    ctx.stroke();

    // Status LED pip (green when scrubbing O2, red when off)
    ctx.fillStyle = (powered && !st.breached) ? '#40f594' : '#ff3b54';
    ctx.fillRect(px + pw - 3, py + 1, 2, 2);
  }

  function drawConsoleDesk(ctx, st, px, py, pw, ph, t, powered) {
    ctx.fillStyle = 'rgba(4, 7, 14, 0.48)';
    ctx.fillRect(px + 1, py + 2, pw, ph);
    ctx.fillStyle = '#090d16';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    // Metallic desk frame
    ctx.fillStyle = '#2d374a';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#586b88';
    ctx.fillRect(px, py, pw, 2);

    // Dual glowing telemetry screens
    const sw = Math.max(3, Math.floor((pw - 4) * 0.5));
    const sh = Math.max(3, ph - 3);
    ctx.fillStyle = powered ? '#0c2a3a' : '#141a26';
    ctx.fillRect(px + 1, py + 2, sw, sh);
    ctx.fillRect(px + pw - sw - 1, py + 2, sw, sh);

    if (powered && !st.breached) {
      // Cyan radar sweep & amber telemetry bars
      ctx.fillStyle = '#48e8ff';
      const scanX = px + 2 + Math.floor(posmod(t * 6 + st.x, Math.max(1, sw - 2)));
      ctx.fillRect(scanX, py + 2, 1, sh);
      ctx.fillStyle = '#ffbe40';
      ctx.fillRect(px + pw - sw, py + 3, Math.max(1, sw - 2), 1);
      // Blinking LEDs
      ctx.fillStyle = Math.sin(t * 6.5 + st.x) > 0 ? '#40f594' : '#48e8ff';
      ctx.fillRect(px + 2, py + 1, 1, 1);
      ctx.fillStyle = Math.sin(t * 4.2 + st.y) > 0 ? '#ffbe40' : '#ff4d66';
      ctx.fillRect(px + pw - 3, py + 1, 1, 1);
    }
  }

  function drawMedBay(ctx, st, px, py, pw, ph, t, powered) {
    ctx.fillStyle = '#090d16';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    // Brushed white-slate medical housing
    ctx.fillStyle = '#7c8da6';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#b9c8dc';
    ctx.fillRect(px + 1, py + 1, pw - 2, 2);
    // Translucent cyan glass biopod canopy
    ctx.fillStyle = powered ? '#1f5a68' : '#1b2836';
    ctx.fillRect(px + 2, py + 3, Math.max(2, pw - 4), Math.max(2, ph - 5));
    if (powered && !st.breached) {
      // Soft mint-green horizontal scanline sweeping smoothly
      const scanY = py + 3 + Math.floor(posmod(t * 7 + st.x, Math.max(1, ph - 6)));
      ctx.fillStyle = '#54ffad';
      ctx.fillRect(px + 2, scanY, Math.max(2, pw - 4), 1.5);
      // Tiny crisp medical cross emblem
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(Math.round(px + pw * 0.5 - 1), py + 1, 3, 1);
      ctx.fillRect(Math.round(px + pw * 0.5), py, 1, 3);
    }
  }

  function drawCargoCrate(ctx, st, px, py, pw, ph) {
    const isAmber = (hashInt(st.x, st.y, 71) & 1) === 1;
    ctx.fillStyle = 'rgba(4, 7, 14, 0.45)';
    ctx.fillRect(px + 1, py + 2, pw, ph);
    ctx.fillStyle = '#0e1118';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = isAmber ? '#997332' : '#65693d';
    ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(1, ph - 2));
    // Lighter lid bevel
    ctx.fillStyle = isAmber ? '#c2994c' : '#858a54';
    ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), 2);
    // Iron corner brackets & cross-bracing strap
    ctx.fillStyle = '#2d3544';
    ctx.fillRect(px + 1, py + Math.floor(ph * 0.5), Math.max(1, pw - 2), 1);
    ctx.fillRect(px + Math.floor(pw * 0.5), py + 1, 1, Math.max(1, ph - 2));
  }

  function drawThrusterPod(ctx, st, px, py, pw, ph, t, powered) {
    const cy = py + ph * 0.5;
    // Blazing plasma exhaust plume firing aft (-X)
    drawPlasmaPlume(ctx, px, cy, ph * 0.85, powered ? 0.95 : 0.08, t, st.x + st.y * 0.7, 'cyan');

    // Armored nacelle cowling
    ctx.fillStyle = '#090d16';
    ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = '#334057';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#627696';
    ctx.fillRect(px + 2, py + 1, Math.max(2, pw - 4), Math.max(2, Math.floor(ph * 0.35)));
    // Nozzle throat rim
    ctx.fillStyle = '#18202e';
    ctx.fillRect(px, py + 1, 3, ph - 2);
    ctx.fillStyle = powered ? '#48e8ff' : '#3a4659';
    ctx.fillRect(px, py + 2, 2, ph - 4);
    // Armored vertical ribs
    ctx.fillStyle = '#1c2434';
    for (let x = px + 6; x < px + pw - 2; x += 6) {
      ctx.fillRect(x, py, 2, ph);
    }
  }

  function drawElevatedStructure(ctx, st, t, helpers) {
    if (!st || !ELEVATED_TYPES[st.type]) return false;
    const px = st.x * CELL_PX;
    const py = st.y * CELL_PX;
    const pw = (st.w || 1) * CELL_PX;
    const ph = (st.h || 1) * CELL_PX;
    const frame = helpers && helpers.frame;
    const scene = helpers && helpers.scene;
    const fac = (helpers && helpers.getFaction) ? helpers.getFaction(st.owner) : { mid: '#40a0ff', core: '#40a0ff' };
    const isOrbital = !!(scene && scene.theme === 'orbital');
    const prevRealm = activeRealm;
    if (helpers && helpers.realm) activeRealm = helpers.realm;
    const powered = isStructPowered(st, frame, scene);
    const hw = getStructHeatWet(st, frame);

    try {
      switch (st.type) {
        case 'wall_wood':     drawWallWood(ctx, st, px, py, pw, ph, t, hw); break;
        case 'wall_stone':    drawWallStone(ctx, st, px, py, pw, ph, t, hw, fac); break;
        case 'wall_glass':    drawWallGlass(ctx, st, px, py, pw, ph, t); break;
        case 'wall_metal':    drawWallMetal(ctx, st, px, py, pw, ph, t, hw); break;
        case 'water_wheel':   drawWaterWheel(ctx, st, px, py, pw, ph, t, powered); break;
        case 'junction_node': drawJunctionNode(ctx, st, px, py, pw, ph, t, powered, isOrbital); break;
        case 'powered_gate':  drawPoweredGate(ctx, st, px, py, pw, ph, t, powered); break;
        case 'signal_light':  drawSignalLight(ctx, st, px, py, pw, ph, t, powered, isOrbital); break;
        case 'hull_bulkhead': drawHullBulkhead(ctx, st, px, py, pw, ph, t); break;
        case 'view_window':   drawViewWindow(ctx, st, px, py, pw, ph, t); break;
        case 'airlock':       drawAirlock(ctx, st, px, py, pw, ph, t, powered); break;
        case 'reactor_core':  drawReactorCore(ctx, st, px, py, pw, ph, t, powered); break;
        case 'grav_emitter':  drawGravEmitter(ctx, st, px, py, pw, ph, t, powered); break;
        case 'air_scrubber':  drawAirScrubber(ctx, st, px, py, pw, ph, t, powered); break;
        case 'console_desk':  drawConsoleDesk(ctx, st, px, py, pw, ph, t, powered); break;
        case 'med_bay':       drawMedBay(ctx, st, px, py, pw, ph, t, powered); break;
        case 'cargo_crate':   drawCargoCrate(ctx, st, px, py, pw, ph); break;
        case 'thruster_pod':  drawThrusterPod(ctx, st, px, py, pw, ph, t, powered); break;
        default: return false;
      }
    } finally {
      activeRealm = prevRealm;
    }

    if (helpers && helpers.drawStructureHP) {
      helpers.drawStructureHP(ctx, st, px, py, pw);
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // 3. COMPONENT NETWORK WIRES & ANIMATED FLOWING PULSES
  // ---------------------------------------------------------------------------

  function renderNetworkLinks(ctx, frame, scene, zoom, viewBox, opts) {
    const net = frame && frame.network;
    let links = null;
    if (net && Array.isArray(net.links)) links = net.links;
    else if (Array.isArray(net)) links = net;
    else if (scene && Array.isArray(scene.links)) links = scene.links;
    if (!links || links.length === 0) return;

    const t = (frame && frame.t) || 0;
    const isOrbital = !!(scene && scene.theme === 'orbital');
    const isMacro = zoom < 0.35;
    const realm = (opts && opts.realm) || activeRealm;
    const PA = getPrismArch();
    const pal = (PA && PA.getPal) ? PA.getPal(realm) : null;

    // Build quick node coordinate fallback map if link uses from/to IDs instead of fromX/fromY
    let nodePos = null;
    function ensureNodePos() {
      if (nodePos) return nodePos;
      nodePos = new Map();
      const comps = (net && Array.isArray(net.nodes) ? net.nodes : null) || (scene && scene.components) || [];
      for (let i = 0; i < comps.length; i++) {
        const c = comps[i];
        if (c && c.id && typeof c.x === 'number') {
          nodePos.set(c.id, [(c.x + 0.5) * CELL_PX, (c.y + 0.5) * CELL_PX]);
        }
      }
      const structs = (frame && frame.structures) || (scene && scene.structures) || [];
      for (let i = 0; i < structs.length; i++) {
        const s = structs[i];
        if (s && s.id && !nodePos.has(s.id)) {
          nodePos.set(s.id, [(s.x + (s.w || 1) * 0.5) * CELL_PX, (s.y + (s.h || 1) * 0.5) * CELL_PX]);
        }
      }
      return nodePos;
    }

    ctx.save();
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';

    const casingW = isMacro ? 5.0 : 3.2;
    const coreW   = isMacro ? 2.6 : 1.6;
    const pulseSz = isMacro ? 4.5 : 2.6;
    const onCoreCol = pal ? pal.shipConduit : (isOrbital ? '#6EE4D2' : '#d68c24');
    const onPulseCol = isOrbital ? (pal ? pal.jade : '#8af6ff') : (pal ? pal.slitGlint : '#ffe066');
    const offCoreCol = pal ? pal.stoneDark : '#455064';
    const casingCol = pal ? pal.ink : '#15101D';

    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (!l) continue;
      let x0, y0, x1, y1;
      if (typeof l.fromX === 'number' && typeof l.toX === 'number') {
        x0 = (l.fromX + 0.5) * CELL_PX;
        y0 = (l.fromY + 0.5) * CELL_PX;
        x1 = (l.toX + 0.5) * CELL_PX;
        y1 = (l.toY + 0.5) * CELL_PX;
      } else {
        const m = ensureNodePos();
        const p0 = m.get(l.from);
        const p1 = m.get(l.to);
        if (!p0 || !p1) continue;
        x0 = p0[0]; y0 = p0[1];
        x1 = p1[0]; y1 = p1[1];
      }

      if (viewBox) {
        const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
        const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
        if (maxX < viewBox.x0 - 24 || minX > viewBox.x1 + 24 || maxY < viewBox.y0 - 24 || minY > viewBox.y1 + 24) {
          continue;
        }
      }

      // Clean pixel-routed orthogonal L-bend (or straight if aligned)
      const rx0 = Math.round(x0), ry0 = Math.round(y0);
      const rx1 = Math.round(x1), ry1 = Math.round(y1);
      const useElbow = Math.abs(rx1 - rx0) > 4 && Math.abs(ry1 - ry0) > 4;
      const ex = rx1, ey = ry0;

      const isPowered = (l.energized !== undefined)
        ? !!l.energized
        : ((l.powered !== undefined) ? !!l.powered : (l.active !== false));

      // 1. Dark plum outer conduit casing
      ctx.strokeStyle = casingCol;
      ctx.lineWidth = casingW;
      ctx.beginPath();
      ctx.moveTo(rx0, ry0);
      if (useElbow) ctx.lineTo(ex, ey);
      ctx.lineTo(rx1, ry1);
      ctx.stroke();

      // 2. Inner conduit wire color
      ctx.strokeStyle = isPowered ? onCoreCol : offCoreCol;
      ctx.lineWidth = coreW;
      ctx.beginPath();
      ctx.moveTo(rx0, ry0);
      if (useElbow) ctx.lineTo(ex, ey);
      ctx.lineTo(rx1, ry1);
      ctx.stroke();

      // 3. Flowing animated energy pulses moving from -> to when powered!
      if (isPowered) {
        const seg1 = useElbow ? Math.hypot(ex - rx0, ey - ry0) : Math.hypot(rx1 - rx0, ry1 - ry0);
        const seg2 = useElbow ? Math.hypot(rx1 - ex, ry1 - ey) : 0;
        const total = seg1 + seg2;
        if (total > 4) {
          const spacing = isMacro ? 28 : 16;
          const speed = 26;
          const offset = posmod(t * speed, spacing);
          ctx.fillStyle = onPulseCol;
          for (let d = offset; d < total; d += spacing) {
            let pxP, pyP;
            if (!useElbow || d <= seg1) {
              const f = seg1 > 0 ? d / seg1 : 0;
              pxP = rx0 + ((useElbow ? ex : rx1) - rx0) * f;
              pyP = ry0 + ((useElbow ? ey : ry1) - ry0) * f;
            } else {
              const f = seg2 > 0 ? (d - seg1) / seg2 : 0;
              pxP = ex + (rx1 - ex) * f;
              pyP = ey + (ry1 - ey) * f;
            }
            ctx.fillRect(Math.round(pxP - pulseSz * 0.5), Math.round(pyP - pulseSz * 0.5), pulseSz, pulseSz);
          }
        }
      }

      // 4. Endpoint terminal rivets
      ctx.fillStyle = '#0b0f18';
      ctx.fillRect(rx0 - 2, ry0 - 2, 4, 4);
      ctx.fillRect(rx1 - 2, ry1 - 2, 4, 4);
      ctx.fillStyle = isPowered ? onPulseCol : '#606d84';
      ctx.fillRect(rx0 - 1, ry0 - 1, 2, 2);
      ctx.fillRect(rx1 - 1, ry1 - 1, 2, 2);
    }

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // 4. SHARED MATERIAL GRID CUES, STEAM, DEBRIS & FICTIONAL IMPACT PULSES
  // ---------------------------------------------------------------------------

  function renderMaterialsLayer(ctx, frame, scene, world, zoom, viewBox, opts) {
    const mats = frame && frame.materials;
    if (!mats && !(scene && scene.materialEdits && opts && opts.showMaterials)) return;
    const t = (frame && frame.t) || 0;
    const showOverlay = !!(opts && opts.showMaterials);
    const isMacro = zoom < 0.35;

    const vx0 = viewBox ? viewBox.x0 - 24 : -1e9;
    const vy0 = viewBox ? viewBox.y0 - 24 : -1e9;
    const vx1 = viewBox ? viewBox.x1 + 24 : 1e9;
    const vy1 = viewBox ? viewBox.y1 + 24 : 1e9;

    // 1. Active Material Cells (wet darkening, heat shimmer/embers, basalt crust, optional overlay)
    const rawCells = mats && (mats.overlayCells || mats.cells);
    const cells = Array.isArray(rawCells) ? rawCells : (rawCells && typeof rawCells === 'object' ? Object.values(rawCells) : null);
    if (cells && cells.length > 0) {
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (!c || typeof c.x !== 'number') continue;
        const px = c.x * CELL_PX;
        const py = c.y * CELL_PX;
        if (px + CELL_PX < vx0 || px > vx1 || py + CELL_PX < vy0 || py > vy1) continue;

        const wet = typeof c.wet === 'number' ? c.wet : 0;
        const heat = typeof c.heat === 'number' ? c.heat : 0;
        const matKey = c.mat || '';

        // Solidified basalt crust mark (lava + water quench transition!)
        if (c.crust || c.solidified || matKey === 'basalt_crust') {
          ctx.fillStyle = '#1e2029';
          ctx.fillRect(px, py, CELL_PX, CELL_PX);
          ctx.fillStyle = '#383d4d';
          ctx.fillRect(px + 1, py + 1, CELL_PX - 2, CELL_PX - 2);
          ctx.fillStyle = '#101218';
          ctx.fillRect(px + 3, py + 1, 1, CELL_PX - 2);
          ctx.fillRect(px + 1, py + 4, CELL_PX - 2, 1);
          if (heat > 0.25) {
            ctx.fillStyle = 'rgba(255, 138, 36,' + clamp(heat, 0.2, 0.85).toFixed(2) + ')';
            ctx.fillRect(px + 3, py + 4, 2, 1);
          }
        }

        // Automatic subtle wet darkening on cells with wet > 0.2 (skip pure water cells to keep water vivid)
        if (wet > 0.2 && matKey !== 'water' && !isMacro) {
          ctx.fillStyle = 'rgba(12, 42, 74,' + clamp((wet - 0.15) * 0.34, 0.04, 0.32).toFixed(3) + ')';
          ctx.fillRect(px, py, CELL_PX, CELL_PX);
          if (wet > 0.55 && ((hashInt(c.x, c.y, Math.floor(t * 2.5)) & 7) === 0)) {
            ctx.fillStyle = 'rgba(170, 238, 255, 0.55)';
            ctx.fillRect(px + 2, py + 2, 2, 1);
          }
        }

        // Automatic subtle glowing orange heat shimmer & embers on heat > 0.35 or burning
        if ((heat > 0.35 || c.burning) && matKey !== 'lava') {
          const sh = 0.72 + 0.28 * Math.sin(t * 8.0 + c.x * 0.7 + c.y * 0.5);
          const ha = clamp((Math.max(heat, c.burning ? 0.72 : 0) - 0.30) * 0.46 * sh, 0.06, 0.45);
          ctx.fillStyle = 'rgba(255, 112, 24,' + ha.toFixed(3) + ')';
          ctx.fillRect(px, py, CELL_PX, CELL_PX);
          if ((heat > 0.55 || c.burning) && !isMacro) {
            const ep = posmod(t * 1.9 + hash2(c.x, c.y, 99), 1.0);
            ctx.fillStyle = 'rgba(255, 224, 96,' + (1 - ep).toFixed(2) + ')';
            ctx.fillRect(Math.round(px + 2 + Math.sin(ep * 6 + c.x) * 2), Math.round(py + 6 - ep * 8), 1.5, 1.5);
          }
        }

        // Optional inspectable Material Overlay when opts.showMaterials is toggled ON (subtle translucent wash)
        if (showOverlay) {
          let tintCol = null;
          if (heat > 0.40) tintCol = 'rgba(255, 102, 34, 0.22)';
          else if (wet > 0.35 && matKey !== 'water') tintCol = 'rgba(56, 188, 255, 0.20)';
          else if (matKey === 'water') tintCol = 'rgba(64, 198, 255, 0.08)';
          else if (matKey === 'soil') tintCol = 'rgba(218, 168, 92, 0.18)';
          else if (matKey === 'wood') tintCol = 'rgba(196, 128, 66, 0.18)';
          else if (matKey === 'reactor') tintCol = 'rgba(110, 218, 255, 0.16)';
          else if (c.solidified) tintCol = 'rgba(165, 185, 210, 0.26)';
          if (tintCol) {
            ctx.fillStyle = tintCol;
            ctx.fillRect(px, py, CELL_PX, CELL_PX);
          }
        }
      }
    }

    // 2. Shattered Debris Shards (frame.materials.debris)
    const PFX = getPrismFX();
    const realm = (opts && opts.realm) || activeRealm;
    const debris = mats && Array.isArray(mats.debris) ? mats.debris : null;
    if (debris && debris.length > 0) {
      for (let i = 0; i < debris.length; i++) {
        const d = debris[i];
        if (!d) continue;
        const dx = d.x * CELL_PX;
        const dy = d.y * CELL_PX;
        if (dx < vx0 || dx > vx1 || dy < vy0 || dy > vy1) continue;
        if (PFX && PFX.drawDebris) {
          PFX.drawDebris(ctx, d, { realm: realm, zoom: zoom, pxSpace: false });
          continue;
        }
        const a = (d.maxAge && d.age !== undefined) ? clamp(1 - d.age / d.maxAge, 0.15, 1.0) : 0.9;
        const kind = d.mat || d.kind || 'stone';
        let col = '#7c8696';
        if (kind === 'wood') col = '#8c5a32';
        else if (kind === 'glass') col = '#9ef4ff';
        else if (kind === 'metal' || kind === 'hull') col = '#4f5e75';
        else if (d.color) col = d.color;
        const sz = Math.max(2, Math.round((d.scale || 1.0) * 3));
        ctx.globalAlpha = a;
        ctx.fillStyle = '#0e121a';
        ctx.fillRect(Math.round(dx - sz * 0.5 - 1), Math.round(dy - sz * 0.5 - 1), sz + 2, sz + 2);
        ctx.fillStyle = col;
        ctx.fillRect(Math.round(dx - sz * 0.5), Math.round(dy - sz * 0.5), sz, sz);
      }
      ctx.globalAlpha = 1.0;
    }

    // 3. Billowing Stepped Pixel Steam Plumes (frame.materials.steam)
    const steam = mats && Array.isArray(mats.steam) ? mats.steam : null;
    if (steam && steam.length > 0) {
      for (let i = 0; i < steam.length; i++) {
        const s = steam[i];
        if (!s) continue;
        const sx = s.x * CELL_PX;
        const sy = s.y * CELL_PX;
        if (sx < vx0 || sx > vx1 || sy < vy0 || sy > vy1) continue;
        if (PFX && PFX.drawSteam) {
          PFX.drawSteam(ctx, s, { realm: realm, zoom: zoom, pxSpace: false });
          continue;
        }
        const frac = s.maxAge ? clamp((s.age || 0) / s.maxAge, 0, 1) : 0.35;
        const baseAlpha = s.alpha !== undefined ? s.alpha : (s.intensity !== undefined ? clamp(s.intensity, 0.35, 1.0) * (1 - frac) : (1 - frac));
        const alpha = baseAlpha * 0.78;
        if (alpha <= 0.04) continue;
        const rise = frac * 14;
        const drift = Math.sin(t * 2.2 + i * 1.3) * 3.5;
        const r = Math.round((3.5 + frac * 7.0) * (s.scale || s.r || s.radius || 1.0));
        const pxS = Math.round(sx + drift);
        const pyS = Math.round(sy - rise);
        // Layered blocky pixel puff (pale cyan shadow + crisp white crown)
        ctx.fillStyle = 'rgba(182, 224, 240,' + (alpha * 0.65).toFixed(3) + ')';
        ctx.fillRect(pxS - r, pyS - Math.round(r * 0.7), r * 2, Math.round(r * 1.4));
        ctx.fillStyle = 'rgba(242, 250, 255,' + alpha.toFixed(3) + ')';
        ctx.fillRect(pxS - Math.round(r * 0.68), pyS - Math.round(r * 0.95), Math.round(r * 1.36), Math.round(r * 1.1));
      }
    }
  }

  function renderImpactPulses(ctx, frame, zoom, viewBox, opts) {
    const pulses = (frame && frame.materials && Array.isArray(frame.materials.activePulses) && frame.materials.activePulses)
      || (frame && Array.isArray(frame.pulses) && frame.pulses)
      || null;
    if (!pulses || pulses.length === 0) return;

    const PFX = getPrismFX();
    const realm = (opts && opts.realm) || activeRealm;
    const isMacro = zoom < 0.35;

    for (let i = 0; i < pulses.length; i++) {
      const p = pulses[i];
      if (!p) continue;
      const cx = p.x * CELL_PX;
      const cy = p.y * CELL_PX;
      const maxR = (p.maxRadius || p.radius || 10) * CELL_PX;
      if (viewBox && (cx + maxR + 24 < viewBox.x0 || cx - maxR - 24 > viewBox.x1 || cy + maxR + 24 < viewBox.y0 || cy - maxR - 24 > viewBox.y1)) {
        continue;
      }
      if (PFX && PFX.drawPulse) {
        PFX.drawPulse(ctx, p, { realm: realm, zoom: zoom, pxSpace: false });
        continue;
      }

      const frac = p.maxAge
        ? clamp((p.age || 0) / p.maxAge, 0, 1)
        : (p.progress !== undefined ? clamp(p.progress, 0, 1) : 0.5);
      const curR = (p.curRadius !== undefined ? p.curRadius * CELL_PX : (6 + (1 - Math.pow(1 - frac, 2)) * maxR));
      const alpha = clamp(1 - frac * 0.88, 0.12, 1.0);

      ctx.save();

      // If sim supplies rays/blockedRays with wall-shielding info, draw exact blocked vs unblocked wavefront polygon!
      const rawRays = (Array.isArray(p.blockedRays) && p.blockedRays.length >= 6) ? p.blockedRays : p.rays;
      const rays = Array.isArray(rawRays) && rawRays.length >= 6 ? rawRays : null;
      if (rays) {
        // Soft geometric energy wash inside reached polygon
        ctx.fillStyle = 'rgba(72, 232, 255,' + (alpha * 0.14).toFixed(3) + ')';
        ctx.beginPath();
        for (let r = 0; r < rays.length; r++) {
          const ray = rays[r];
          const ang = typeof ray.angle === 'number' ? ray.angle : (r * TAU / rays.length);
          const dist = Math.min(curR, (ray.dist !== undefined ? ray.dist * CELL_PX : curR));
          const rx = cx + Math.cos(ang) * dist;
          const ry = cy + Math.sin(ang) * dist;
          if (r === 0) ctx.moveTo(rx, ry);
          else ctx.lineTo(rx, ry);
        }
        ctx.closePath();
        ctx.fill();

        // Draw segmented wavefront: bright cyan on free arcs, gold-white shield-stop sparks on blocked rays!
        const stepAng = TAU / rays.length;
        for (let r = 0; r < rays.length; r++) {
          const ray = rays[r];
          const ang = typeof ray.angle === 'number' ? ray.angle : (r * stepAng);
          const maxRayPx = ray.dist !== undefined ? ray.dist * CELL_PX : curR;
          const isBlocked = !!ray.blocked && curR >= maxRayPx - 2;
          const dist = Math.min(curR, maxRayPx);
          const rx = cx + Math.cos(ang) * dist;
          const ry = cy + Math.sin(ang) * dist;

          if (isBlocked) {
            // Shield-stopped deflection arc + crisp amber-gold pixel spark right at wall face!
            ctx.strokeStyle = 'rgba(255, 198, 72,' + (alpha * 0.95).toFixed(3) + ')';
            ctx.lineWidth = isMacro ? 5 : 2.6;
            ctx.beginPath();
            ctx.arc(cx, cy, dist, ang - stepAng * 0.45, ang + stepAng * 0.45);
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(Math.round(rx - 1.5), Math.round(ry - 1.5), 3, 3);
          } else {
            // Free expanding geometric cyan wavefront segment
            ctx.strokeStyle = 'rgba(10, 20, 36,' + (alpha * 0.65).toFixed(3) + ')';
            ctx.lineWidth = isMacro ? 8 : 4.2;
            ctx.beginPath();
            ctx.arc(cx, cy, dist, ang - stepAng * 0.52, ang + stepAng * 0.52);
            ctx.stroke();

            ctx.strokeStyle = 'rgba(72, 232, 255,' + (alpha * 0.95).toFixed(3) + ')';
            ctx.lineWidth = isMacro ? 4.5 : 2.2;
            ctx.beginPath();
            ctx.arc(cx, cy, dist, ang - stepAng * 0.52, ang + stepAng * 0.52);
            ctx.stroke();
          }
        }
      } else {
        // Fallback concentric geometric cyan-amber pulse rings when rays aren't supplied
        ctx.strokeStyle = 'rgba(10, 18, 32,' + (alpha * 0.65).toFixed(3) + ')';
        ctx.lineWidth = isMacro ? 9 : 4.5;
        ctx.beginPath();
        ctx.arc(cx, cy, curR, 0, TAU);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(72, 232, 255,' + (alpha * 0.95).toFixed(3) + ')';
        ctx.lineWidth = isMacro ? 5 : 2.2;
        ctx.beginPath();
        ctx.arc(cx, cy, curR, 0, TAU);
        ctx.stroke();
      }

      // Inner amber geometric harmonic ring + diamond cardinal nodes (distinctly sci-fi, non-weapon!)
      if (curR > 10) {
        ctx.strokeStyle = 'rgba(255, 190, 64,' + (alpha * 0.78).toFixed(3) + ')';
        ctx.lineWidth = isMacro ? 3 : 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(cx, cy, curR * 0.64, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Origin geometric core diamond flash
      if (frac < 0.45) {
        const cr = Math.round((1 - frac / 0.45) * 7) + 2;
        ctx.fillStyle = 'rgba(232, 253, 255,' + (1 - frac / 0.45).toFixed(2) + ')';
        ctx.fillRect(Math.round(cx - cr * 0.5), Math.round(cy - cr * 0.5), cr, cr);
      }

      ctx.restore();
    }
  }

  // ---------------------------------------------------------------------------
  // 5. ARMY FORGE ADDITIONS: BOATS, WADING, LOW-G/VACUUM, DEATH TRACES & BOUNDS
  // ---------------------------------------------------------------------------

  function getUnitBobOffset(u, t, isMacro) {
    if (isMacro || !u) return 0;
    if (u.lowGrav) {
      if (typeof u.bobZ === 'number' && Math.abs(u.bobZ) > 0.01) {
        return -u.bobZ * 2.2;
      }
      return Math.sin(t * 3.8 + (u.id || 0) * 1.7) * 1.8;
    }
    if (u.inBoat) {
      return Math.sin(t * 4.5 + (u.id || 0) * 1.1) * 0.6;
    }
    return 0;
  }

  function drawUnitPrePass(ctx, u, ux, uy, sz, t, isMacro, fac) {
    if (!u) return;

    // 1. Deep-water Boat Transit: animated V-shaped pixel wake + miniature wooden/iron skiff hull!
    if (u.inBoat) {
      const dx = (typeof u.dirX === 'number' && Math.abs(u.dirX) + Math.abs(u.dirY || 0) > 0.05)
        ? u.dirX
        : ((typeof u.vx === 'number' && Math.abs(u.vx) + Math.abs(u.vy || 0) > 0.05)
          ? u.vx
          : (typeof u.prevX === 'number' ? (u.x - u.prevX) : 1));
      const dy = (typeof u.dirY === 'number' && Math.abs(u.dirX || 0) + Math.abs(u.dirY) > 0.05)
        ? u.dirY
        : ((typeof u.vy === 'number' && Math.abs(u.vx || 0) + Math.abs(u.vy) > 0.05)
          ? u.vy
          : (typeof u.prevY === 'number' ? (u.y - u.prevY) : 0));
      const ang = (Math.hypot(dx, dy) > 0.005) ? Math.atan2(dy, dx) : 0;

      ctx.save();
      ctx.translate(Math.round(ux), Math.round(uy));
      ctx.rotate(ang);

      const hullL = isMacro ? Math.max(12, sz * 1.8) : Math.max(10, sz * 1.9);
      const hullW = isMacro ? Math.max(7, sz * 1.1) : Math.max(6, sz * 1.15);

      // Dual animated V-shaped cyan/white pixel wake trails behind stern (-X)
      const wakeShift = posmod(t * 14 + (u.id || 0) * 1.3, 4);
      for (let k = 0; k < 4; k++) {
        const dist = hullL * 0.5 + 2 + k * 3.2 + wakeShift * 0.5;
        const spread = hullW * 0.35 + k * 2.2;
        const wa = 0.85 - k * 0.18;
        ctx.fillStyle = k === 0
          ? 'rgba(235, 252, 255,' + wa.toFixed(2) + ')'
          : 'rgba(130, 232, 255,' + wa.toFixed(2) + ')';
        ctx.fillRect(Math.round(-dist), Math.round(-spread), 2.5, 1.8);
        ctx.fillRect(Math.round(-dist), Math.round(spread - 1.8), 2.5, 1.8);
      }

      // Crisp miniature skiff hull (dark ink outline, warm timber gunwales, iron prow)
      const hl = Math.round(hullL * 0.5);
      const hw = Math.round(hullW * 0.5);
      ctx.fillStyle = '#0e0c0a';
      ctx.fillRect(-hl - 1, -hw - 1, hullL + 2, hullW + 2);
      ctx.fillRect(hl, -hw + 1, 3, Math.max(2, hullW - 2)); // pointed prow outline
      ctx.fillStyle = '#7c5130';
      ctx.fillRect(-hl, -hw, hullL, hullW);
      ctx.fillStyle = '#4e3019';
      ctx.fillRect(-hl + 1, -hw + 1, hullL - 2, Math.max(2, hullW - 2));
      // Iron bow cap + faction trim stripe
      ctx.fillStyle = '#9cb0c9';
      ctx.fillRect(hl - 1, -hw + 1, 3, Math.max(2, hullW - 2));
      if (fac && fac.core) {
        ctx.fillStyle = fac.core;
        ctx.fillRect(-hl + 1, -hw, 3, 1);
        ctx.fillRect(-hl + 1, hw - 1, 3, 1);
      }
      ctx.restore();
      return;
    }

    // 2. Shallow Water Wading Ripples (asymmetric stepped pixel bars — zero circular outlines!)
    if (u.inWater && !isMacro) {
      const p1 = posmod(t * 1.8 + (u.id || 0) * 0.37, 1.0);
      const ry = Math.round(uy + sz * 0.32);
      const w1 = Math.round(sz * 0.7 + p1 * 7);
      const a1 = (1 - p1) * 0.72;
      ctx.fillStyle = 'rgba(154, 228, 222,' + a1.toFixed(2) + ')';
      ctx.fillRect(Math.round(ux - w1 * 0.5), ry + 1, Math.max(2, Math.round(w1 * 0.4)), 1);
      ctx.fillRect(Math.round(ux + w1 * 0.12), ry + 2, Math.max(2, Math.round(w1 * 0.36)), 1);
      ctx.fillStyle = 'rgba(208, 244, 238,' + (a1 * 0.75).toFixed(2) + ')';
      ctx.fillRect(Math.round(ux - w1 * 0.25), ry, Math.max(2, Math.round(w1 * 0.5)), 1);
    }

    // 3. Low-G notched corner-lozenge brackets underneath floating unit (zero circular outlines!)
    if (u.lowGrav && !isMacro) {
      const gp = 0.42 + 0.30 * Math.sin(t * 4.2 + (u.id || 0));
      const d = Math.round(sz * 0.64);
      const cx = Math.round(ux);
      const cy = Math.round(uy + 2);
      ctx.fillStyle = 'rgba(110, 228, 210,' + gp.toFixed(2) + ')';
      ctx.fillRect(cx - d, cy - 1, 2, 1);
      ctx.fillRect(cx + d - 1, cy + 1, 2, 1);
      ctx.fillRect(cx - 1, cy - d, 2, 1);
      ctx.fillRect(cx - 1, cy + d, 2, 1);
    }
  }

  function drawUnitPostPass(ctx, u, ux, uy, sz, t, isMacro) {
    if (!u || isMacro) return;
    // Blinking crisp red/white O2 warning pixel above unit when exposed to vacuum!
    if (u.inVacuum) {
      const blink = Math.sin(t * 11.0 + (u.id || 0) * 1.9) > -0.1;
      const wx = Math.round(ux);
      const wy = Math.round(uy - sz * 0.5 - 4);
      ctx.fillStyle = '#0c0d14';
      ctx.fillRect(wx - 2, wy - 2, 5, 5);
      ctx.fillStyle = blink ? '#ff334f' : '#90e8ff';
      ctx.fillRect(wx - 1, wy - 1, 3, 3);
      if (blink) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(wx, wy, 1, 1);
      }
    }
  }

  const CAUSE_COLORS = {
    melee:  { main: '#e62e45', dark: '#4d0a16', hi: '#ff9ca8' },
    bolt:   { main: '#ff9e2e', dark: '#451d08', hi: '#ffe994' },
    lava:   { main: '#ff7a18', dark: '#28110c', hi: '#fff09c' },
    pulse:  { main: '#48e8ff', dark: '#10283d', hi: '#e8ffff' },
    vacuum: { main: '#82dcff', dark: '#142a40', hi: '#f0fcff' },
    fire:   { main: '#ff6420', dark: '#261412', hi: '#ffd478' },
    heat:   { main: '#ff6420', dark: '#261412', hi: '#ffd478' }
  };

  function renderDeathTracesAndParticles(ctx, frame, zoom, viewBox, opts) {
    if (!frame) return;
    const isMacro = zoom < 0.35;
    const PFX = getPrismFX();
    const realm = (opts && opts.realm) || activeRealm;
    const vx0 = viewBox ? viewBox.x0 - 32 : -1e9;
    const vy0 = viewBox ? viewBox.y0 - 32 : -1e9;
    const vx1 = viewBox ? viewBox.x1 + 32 : 1e9;
    const vy1 = viewBox ? viewBox.y1 + 32 : 1e9;

    // 1. Fading Death Traces by Cause + Aggregated xN Multi-Casualty Badge
    const traces = Array.isArray(frame.deathTraces) ? frame.deathTraces : null;
    if (traces && traces.length > 0) {
      for (let i = 0; i < traces.length; i++) {
        const tr = traces[i];
        if (!tr) continue;
        const tx = tr.x * CELL_PX;
        const ty = tr.y * CELL_PX;
        if (tx < vx0 || tx > vx1 || ty < vy0 || ty > vy1) continue;

        const frac = tr.maxAge ? clamp((tr.age || 0) / tr.maxAge, 0, 1) : 0.25;
        const alpha = clamp(1 - frac * 0.85, 0.14, 0.92);
        const cause = tr.cause || 'melee';
        const pal = CAUSE_COLORS[cause] || CAUSE_COLORS.melee;
        const rx = Math.round(tx);
        const ry = Math.round(ty);

        ctx.save();
        if (PFX && PFX.drawDeathTrace) {
          PFX.drawDeathTrace(ctx, tr, { realm: realm, zoom: zoom, pxSpace: false });
        } else {
          ctx.globalAlpha = alpha;
          if (cause === 'pulse') {
            ctx.strokeStyle = pal.main;
            ctx.lineWidth = isMacro ? 3 : 1.4;
            ctx.beginPath();
            ctx.moveTo(rx, ry - 4);
            ctx.lineTo(rx + 4, ry);
            ctx.lineTo(rx, ry + 4);
            ctx.lineTo(rx - 4, ry);
            ctx.closePath();
            ctx.stroke();
          } else if (cause === 'lava') {
            ctx.fillStyle = pal.dark;
            ctx.fillRect(rx - 3, ry - 3, 6, 6);
            ctx.fillStyle = pal.main;
            ctx.fillRect(rx - 2, ry - 1, 4, 2);
          } else if (cause === 'vacuum') {
            ctx.fillStyle = pal.main;
            ctx.fillRect(rx - 3, ry, 7, 1);
            ctx.fillRect(rx, ry - 3, 1, 7);
            ctx.fillStyle = pal.hi;
            ctx.fillRect(rx - 1, ry - 1, 2, 2);
          } else if (cause === 'bolt') {
            ctx.fillStyle = pal.dark;
            ctx.fillRect(rx - 3, ry - 2, 6, 4);
            ctx.fillStyle = pal.main;
            ctx.fillRect(rx - 2, ry - 1, 4, 2);
          } else if (cause === 'fire' || cause === 'heat') {
            ctx.fillStyle = pal.dark;
            ctx.fillRect(rx - 3, ry - 3, 6, 6);
            ctx.fillStyle = pal.main;
            ctx.fillRect(rx - 1, ry - 1, 2, 2);
          } else {
            ctx.fillStyle = pal.dark;
            ctx.fillRect(rx - 3, ry - 2, 6, 4);
            ctx.fillStyle = pal.main;
            ctx.fillRect(rx - 2, ry - 1, 2, 2);
            ctx.fillRect(rx, ry, 2, 2);
          }

          // Fallback aggregated multi-casualty badge (PrismFX renders its own portable bitmap xN badge)
          const count = tr.count || 1;
          if (count > 1 && zoom >= 0.42) {
            const label = '\u00d7' + count;
            ctx.globalAlpha = clamp(alpha + 0.12, 0.4, 1.0);
            ctx.font = '700 6px "Trebuchet MS", monospace';
            const tw = Math.max(10, Math.ceil(ctx.measureText(label).width) + 4);
            const bx = rx + 3;
            const by = ry - 8;
            ctx.fillStyle = '#0b0f18';
            ctx.fillRect(bx - 1, by - 1, tw + 2, 9);
            ctx.fillStyle = pal.dark;
            ctx.fillRect(bx, by, tw, 7);
            ctx.fillStyle = pal.main;
            ctx.fillRect(bx, by, 1.5, 7);
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(label, bx + 2.5, by + 0.5);
          }
        }
        ctx.restore();
      }
    }

    // 2. Active Death Burst Particles by Cause
    const particles = Array.isArray(frame.deathParticles) ? frame.deathParticles : null;
    if (particles && particles.length > 0) {
      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        if (!pt) continue;
        const px = pt.x * CELL_PX;
        const py = pt.y * CELL_PX;
        if (px < vx0 || px > vx1 || py < vy0 || py > vy1) continue;
        if (PFX && PFX.drawDeathParticle) {
          PFX.drawDeathParticle(ctx, pt, { realm: realm, zoom: zoom, pxSpace: false });
          continue;
        }
        const frac = pt.maxAge ? clamp((pt.age || 0) / pt.maxAge, 0, 1) : 0.3;
        const alpha = clamp(1 - frac, 0.05, 1.0);
        const pal = CAUSE_COLORS[pt.cause] || CAUSE_COLORS.melee;
        const sz = isMacro ? 4 : (frac < 0.45 ? 2.5 : 1.8);

        ctx.globalAlpha = alpha;
        ctx.fillStyle = pal.dark;
        ctx.fillRect(Math.round(px - sz * 0.5 - 0.8), Math.round(py - sz * 0.5 - 0.8), sz + 1.6, sz + 1.6);
        ctx.fillStyle = frac < 0.3 ? pal.hi : pal.main;
        ctx.fillRect(Math.round(px - sz * 0.5), Math.round(py - sz * 0.5), sz, sz);
      }
      ctx.globalAlpha = 1.0;
    }
  }

  function renderGroupBoundaries(ctx, scene, cam, opts, getFaction) {
    if (!scene || !Array.isArray(scene.groups)) return;
    const showAll = !!(opts && opts.showPaths);
    const selId = opts && opts.selectedGroupId;
    if (!showAll && !selId) return;

    const zoom = Math.max(0.08, (cam && cam.zoom) || 1.0);

    for (let i = 0; i < scene.groups.length; i++) {
      const g = scene.groups[i];
      if (!g || !g.boundary || !g.boundary.mode || g.boundary.mode === 'none') continue;
      const isSel = !!(selId && selId === g.id);
      if (!showAll && !isSel) continue;

      const b = g.boundary;
      const fac = getFaction ? getFaction(g.owner) : { coreRGB: [72, 232, 255], core: '#48e8ff' };
      const strokeCol = isSel ? '#fff08a' : rgbCss(fac.coreRGB || [72, 232, 255], 0.88);
      const fillCol = isSel ? 'rgba(255, 240, 138, 0.08)' : rgbCss(fac.coreRGB || [72, 232, 255], 0.07);

      ctx.save();
      if (b.mode === 'leash') {
        const anchor = (g.waypoints && g.waypoints[0]) || [0, 0];
        const cx = ((typeof b.cx === 'number' ? b.cx : (typeof b.x === 'number' ? b.x : anchor[0]))) * CELL_PX;
        const cy = ((typeof b.cy === 'number' ? b.cy : (typeof b.y === 'number' ? b.y : anchor[1]))) * CELL_PX;
        const rad = Math.max(1, b.radius || 8) * CELL_PX;

        ctx.fillStyle = fillCol;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, TAU);
        ctx.fill();

        // Dark under-stroke + bright dashed leash circle
        ctx.strokeStyle = 'rgba(8, 12, 20, 0.72)';
        ctx.lineWidth = (isSel ? 4.0 : 2.6) / zoom;
        ctx.setLineDash([7 / zoom, 5 / zoom]);
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, TAU);
        ctx.stroke();

        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = (isSel ? 2.2 : 1.4) / zoom;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, TAU);
        ctx.stroke();

        // Leash center anchor cross
        ctx.setLineDash([]);
        const cs = 4 / zoom;
        ctx.beginPath();
        ctx.moveTo(cx - cs, cy); ctx.lineTo(cx + cs, cy);
        ctx.moveTo(cx, cy - cs); ctx.lineTo(cx, cy + cs);
        ctx.stroke();
      } else if (b.mode === 'rect') {
        const x0 = (b.x0 !== undefined ? b.x0 : (b.x || 0)) * CELL_PX;
        const y0 = (b.y0 !== undefined ? b.y0 : (b.y || 0)) * CELL_PX;
        const x1 = (b.x1 !== undefined ? b.x1 : ((b.x || 0) + (b.w || 10))) * CELL_PX;
        const y1 = (b.y1 !== undefined ? b.y1 : ((b.y || 0) + (b.h || 10))) * CELL_PX;
        const rw = x1 - x0;
        const rh = y1 - y0;

        ctx.fillStyle = fillCol;
        ctx.fillRect(x0, y0, rw, rh);

        ctx.strokeStyle = 'rgba(8, 12, 20, 0.72)';
        ctx.lineWidth = (isSel ? 4.0 : 2.6) / zoom;
        ctx.setLineDash([7 / zoom, 5 / zoom]);
        ctx.strokeRect(x0, y0, rw, rh);

        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = (isSel ? 2.2 : 1.4) / zoom;
        ctx.strokeRect(x0, y0, rw, rh);

        // Crisp corner L-brackets
        ctx.setLineDash([]);
        const bk = Math.min(Math.abs(rw) * 0.25, Math.abs(rh) * 0.25, 10 / zoom);
        ctx.beginPath();
        ctx.moveTo(x0, y0 + bk); ctx.lineTo(x0, y0); ctx.lineTo(x0 + bk, y0);
        ctx.moveTo(x1 - bk, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + bk);
        ctx.moveTo(x0, y1 - bk); ctx.lineTo(x0, y1); ctx.lineTo(x0 + bk, y1);
        ctx.moveTo(x1 - bk, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - bk);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  return {
    CELL_PX,
    isGroundStructure,
    isForgeElevated,
    drawGroundStructure,
    drawElevatedStructure,
    renderOrbitalBackdrop,
    renderOrbitalScene,
    renderOrbitalMinimap,
    renderNetworkLinks,
    renderMaterialsLayer,
    renderImpactPulses,
    getUnitBobOffset,
    drawUnitPrePass,
    drawUnitPostPass,
    renderDeathTracesAndParticles,
    renderGroupBoundaries
  };
});
