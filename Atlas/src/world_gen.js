/**
 * src/world_gen.js — Deterministic seeded 1024x512 two-continent world generator.
 *
 * Continents:
 *   1. Vaelora (West, Emerald Westlands): grass, dense woodland, Spine of Glass
 *      snow mountains with high passes, Sable River curving into the braided
 *      Verdant Delta (shallow fords + marsh), ruins, sand coves, quarry/timber/ore/gold.
 *   2. Khar-Vesh (East, Crimson Ashlands): volcanic ash/basalt/rust/jade shelves,
 *      Ashfang Peaks snow/mountain chain, the dramatic Y-forking living lava Ashen Gorge
 *      with basalt islands & Fort Magma plateau, crystal beds, coal/ore/stone/wood/ruins.
 *   Separated cleanly by The Sundered Sea (~115 cells wide deep ocean strait).
 *
 * Fast (<180ms in Node and Browser). Generates typed Uint8Arrays ready for zero-copy
 * simulation, chunk-cached Canvas 2D rendering, and sparse cellEdit delta overrides.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.WorldGen = factory(root.Atlas.Catalog);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cat) {
  'use strict';

  // Fast deterministic integer hash -> [0, 1)
  function hash2(x, y, seed) {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function smoothstep(t) {
    return t * t * (3 - 2 * t);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function makeValueNoise(seed, cellSize, w, h) {
    const gw = Math.ceil(w / cellSize) + 3;
    const gh = Math.ceil(h / cellSize) + 3;
    const grid = new Float32Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        grid[gy * gw + gx] = hash2(gx, gy, seed);
      }
    }
    return function sample(x, y) {
      const fx = x / cellSize;
      const fy = y / cellSize;
      const xi = fx | 0;
      const yi = fy | 0;
      const tx = smoothstep(fx - xi);
      const ty = smoothstep(fy - yi);
      const row0 = yi * gw + xi;
      const row1 = row0 + gw;
      const a = grid[row0];
      const b = grid[row0 + 1];
      const c = grid[row1];
      const d = grid[row1 + 1];
      return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
    };
  }

  // Distance to polyline segment list -> { dist, radius, t, seg }
  function polySDF(x, y, pts) {
    let bestD = 1e9;
    let bestR = 4;
    let bestArc = 0;
    let acc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0], ay = pts[i][1], ar = pts[i][2];
      const bx = pts[i + 1][0], by = pts[i + 1][1], br = pts[i + 1][2];
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const len = Math.sqrt(len2) || 1;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / (len2 || 1), 0, 1);
      const px = ax + dx * t;
      const py = ay + dy * t;
      const d = Math.hypot(x - px, y - py) - lerp(ar, br, t);
      if (d < bestD) {
        bestD = d;
        bestR = lerp(ar, br, t);
        bestArc = acc + t * len;
      }
      acc += len;
    }
    return { dist: bestD, radius: bestR, arc: bestArc };
  }

  function ellipseDist(x, y, cx, cy, rx, ry) {
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    return Math.sqrt(dx * dx + dy * dy);
  }

  // Key geometry splines (in 1024x512 cell coordinates)
  const SABLE_RIVER = [
    [164, 58, 3.0],
    [206, 112, 4.2],
    [244, 168, 5.2],
    [256, 224, 5.8],
    [256, 276, 6.2], // Sable Ford crossing (authored ambush site)
    [250, 336, 7.6],
    [246, 390, 11.5], // Verdant Delta fan
    [244, 468, 16.0]
  ];
  const DELTA_WEST_ARM = [
    [250, 342, 4.0],
    [212, 386, 5.2],
    [186, 444, 7.5],
    [166, 478, 10.0]
  ];
  const DELTA_EAST_ARM = [
    [252, 352, 4.2],
    [292, 396, 5.5],
    [322, 446, 8.0],
    [340, 480, 11.0]
  ];

  // Ashen Gorge Y-forking living molten river on Khar-Vesh (inspired by approved Neon W1!)
  const ASHEN_LAVA_MAIN = [
    [682, 46, 6.5],
    [694, 108, 7.8],
    [688, 178, 8.5],
    [678, 224, 10.2],
    [690, 268, 13.5], // Wide cauldron under Main Stone Bridge
    [686, 306, 11.0],
    [680, 342, 9.2],  // Lower Timber Chain Bridge span
    [676, 390, 8.5],
    [692, 444, 9.5],
    [708, 490, 12.0]
  ];
  const ASHEN_LAVA_NW = [
    [624, 44, 4.5],
    [642, 98, 5.2],
    [662, 146, 5.6],
    [688, 176, 4.5]
  ];
  const ASHEN_LAVA_FORK = [
    [680, 376, 5.2],
    [728, 396, 6.5],
    [776, 412, 7.6],
    [822, 444, 8.8],
    [858, 490, 11.0]
  ];

  // Basalt islands inside Ashen Gorge magma
  const LAVA_ISLANDS = [
    [688, 118, 4.0, 2.6],
    [679, 206, 4.2, 2.5],
    [687, 306, 3.6, 2.2],
    [682, 414, 4.0, 2.5],
    [778, 414, 3.8, 2.4]
  ];

  // Northern navigable fjord river on Khar-Vesh (east side)
  const CINDER_RIVER = [
    [840, 46, 4.5],
    [832, 108, 4.2],
    [828, 168, 4.0],
    [854, 212, 3.6],
    [898, 228, 4.5],
    [972, 236, 7.5]
  ];

  // Mountain spines (with carved passes!)
  const SPINE_OF_GLASS = [
    [138, 104, 15],
    [164, 148, 17],
    [186, 188, 16],
    [162, 232, 13],
    [136, 274, 12]
  ];
  const ASHFANG_PEAKS = [
    [858, 86, 16],
    [878, 134, 18],
    [892, 180, 16],
    [896, 294, 17],
    [876, 344, 16],
    [846, 384, 14]
  ];

  /**
   * Generate base world arrays for given seed.
   * Returns { seed, w, h, terrain, elevation, resource, owner, baseOwner, lavaFlow, features }
   */
  function generateWorld(seed) {
    seed = (seed === undefined ? 20261201 : seed) | 0;
    const W = Cat.WORLD_W;
    const H = Cat.WORLD_H;
    const N = W * H;

    const terrain = new Uint8Array(N);
    const elevation = new Uint8Array(N);
    const resource = new Uint8Array(N);
    const owner = new Uint8Array(N);
    const lavaFlow = new Uint8Array(N); // 0..255 distance-to-shore heat/flow hint for renderer

    const nCoarse = makeValueNoise(seed + 11, 72, W, H);
    const nMed = makeValueNoise(seed + 37, 28, W, H);
    const nFine = makeValueNoise(seed + 79, 10, W, H);
    const nBio = makeValueNoise(seed + 131, 44, W, H);
    const nBio2 = makeValueNoise(seed + 193, 18, W, H);

    // Terrain ID aliases for speed
    const T_DEEP = 0, T_SHALLOW = 1, T_SAND = 2, T_GRASS = 3, T_WOOD = 4, T_MARSH = 5;
    const T_ASH = 6, T_BASALT = 7, T_RUST = 8, T_JADE = 9, T_SCORCH = 10;
    const T_ROCK = 11, T_MTN = 12, T_SNOW = 13, T_LAVA = 14, T_RUINS = 15;

    for (let y = 0; y < H; y++) {
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const idx = rowOff + x;
        const nc = nCoarse(x, y);
        const nm = nMed(x, y);
        const nf = nFine(x, y);
        const warp = (nc - 0.5) * 0.26 + (nm - 0.5) * 0.14 + (nf - 0.5) * 0.05;

        // West continent: Vaelora (composed from overlapping lobes for natural coastline)
        const vLobe1 = ellipseDist(x, y, 224, 240, 178, 174);
        const vLobe2 = ellipseDist(x, y, 160, 152, 112, 92);
        const vLobe3 = ellipseDist(x, y, 336, 206, 98, 128);
        const vLobe4 = ellipseDist(x, y, 250, 390, 118, 72);
        const vDist = Math.min(vLobe1, vLobe2 + 0.06, vLobe3 + 0.04, vLobe4 + 0.05) + warp;
        // Cut gulf slightly east of Vaelora to guarantee wide clean ocean separation
        const westEdgeBoost = x > 432 ? (x - 432) * 0.018 : 0;
        const vHeight = 1.0 - (vDist + westEdgeBoost);

        // East continent: Khar-Vesh (volcanic asymmetric shape)
        const kLobe1 = ellipseDist(x, y, 768, 252, 186, 178);
        const kLobe2 = ellipseDist(x, y, 886, 162, 96, 108);
        const kLobe3 = ellipseDist(x, y, 658, 168, 92, 106);
        const kLobe4 = ellipseDist(x, y, 780, 392, 136, 78);
        const kDist = Math.min(kLobe1, kLobe2 + 0.04, kLobe3 + 0.05, kLobe4 + 0.05) + warp;
        const eastEdgeBoost = x < 564 ? (564 - x) * 0.018 : 0;
        const kHeight = 1.0 - (kDist + eastEdgeBoost);

        // Stepping volcanic islets in the Sundered Sea (non-bridgeable scenic markers)
        const isl1 = 1.0 - (ellipseDist(x, y, 504, 146, 16, 11) + (nf - 0.5) * 0.35);
        const isl2 = 1.0 - (ellipseDist(x, y, 514, 344, 18, 12) + (nf - 0.5) * 0.35);
        const isl3 = 1.0 - (ellipseDist(x, y, 492, 248, 11, 8) + (nf - 0.5) * 0.32);

        const marginFade = Math.min(x, y, W - 1 - x, H - 1 - y) / 26.0;
        const mMask = clamp(marginFade, 0, 1);
        const isEast = kHeight > vHeight;
        let landH = Math.max(vHeight, kHeight, isl1 * 0.45, isl2 * 0.45, isl3 * 0.38) * mMask;

        // Ocean classification
        if (landH <= 0.001) {
          terrain[idx] = T_DEEP;
          elevation[idx] = Math.round(clamp(20 + (landH + 0.5) * 40, 2, 42));
          owner[idx] = 0;
          continue;
        }
        if (landH <= 0.055) {
          terrain[idx] = T_SHALLOW;
          elevation[idx] = Math.round(44 + landH * 140);
          owner[idx] = 0;
          continue;
        }

        // Default base elevation on land
        let el = Math.round(clamp(62 + landH * 115 + (nm - 0.5) * 18, 56, 220));
        let t = T_GRASS;
        let r = 0;
        let ow = 0;
        const b1 = nBio(x, y);
        const b2 = nBio2(x, y);
        const rh = hash2(x, y, seed + 555);

        if (x > 460 && x < 548) {
          // Small Sundered Sea volcanic islets
          t = landH < 0.14 ? T_SAND : (b2 > 0.45 ? T_BASALT : T_ASH);
          if (landH > 0.22 && rh > 0.96) r = 2; // stone
          ow = 0;
        } else if (!isEast) {
          // ===================== VAELORA (WEST CONTINENT) =====================
          ow = 1; // Emerald Westlands default control
          if (landH < 0.105) {
            t = T_SAND;
          } else {
            // Varied verdant ecosystems
            if (b1 > 0.56 || (x > 292 && x < 395 && y > 118 && y < 238 && b2 > 0.36)) {
              t = T_WOOD;
            } else if (y > 325 && b1 < 0.46) {
              t = T_MARSH;
            } else if (b1 < 0.22 && y < 140) {
              t = T_ROCK;
            } else {
              t = T_GRASS;
            }
            // Northern tundra frost cap
            if (y < 92 + (nm - 0.5) * 28 && landH > 0.16) {
              t = b2 > 0.42 ? T_SNOW : T_ROCK;
              el = Math.min(240, el + 28);
            }
          }

          // Spine of Glass mountain chain (western highlands)
          const mt = polySDF(x, y, SPINE_OF_GLASS);
          const mtJag = (nm - 0.5) * 6.0 + (nf - 0.5) * 3.0;
          if (mt.dist + mtJag < 3.0) {
            // Carve two navigable high mountain passes!
            const inPass1 = Math.abs(y - 168) < 9.0 && Math.abs(x - 178) < 24.0;
            const inPass2 = Math.abs(y - 246) < 8.0 && Math.abs(x - 150) < 22.0;
            if (inPass1 || inPass2) {
              t = T_ROCK;
              el = Math.max(el, 152);
            } else if (mt.dist + mtJag < -2.2) {
              t = (y < 200 && nf > 0.38) ? T_SNOW : T_MTN;
              el = Math.min(252, 200 + Math.round(-mt.dist * 3));
            } else {
              t = T_MTN;
              el = Math.min(238, 178 + Math.round((3 - mt.dist) * 5));
            }
          } else if (mt.dist + mtJag < 9.5 && t !== T_SAND) {
            t = T_ROCK;
            el = Math.max(el, 140);
          }

          // Verdant Delta marsh apron
          const deltaD = ellipseDist(x, y, 246, 396, 86, 56) + (nm - 0.5) * 0.25;
          if (deltaD < 1.0 && landH > 0.08) {
            t = (nf > 0.68 && deltaD > 0.45) ? T_GRASS : T_MARSH;
            el = Math.min(el, 74);
          }

          // Sable River + braided delta arms
          const rMain = polySDF(x, y, SABLE_RIVER);
          const rW = polySDF(x, y, DELTA_WEST_ARM);
          const rE = polySDF(x, y, DELTA_EAST_ARM);
          const rJag = (nf - 0.5) * 2.2;
          const rMin = Math.min(rMain.dist, rW.dist, rE.dist) + rJag;
          if (rMin < 0) {
            // Two deliberate shallow fords: Sable Ford (ambush site!) & delta ford
            const isSableFord = Math.abs(y - 274) < 11.0 && Math.abs(x - 256) < 18.0;
            const isNorthFord = Math.abs(y - 166) < 8.0 && Math.abs(x - 242) < 14.0;
            const isDeltaFord = Math.abs(y - 388) < 9.0 && Math.abs(x - 290) < 14.0;
            if (isSableFord || isNorthFord || isDeltaFord) {
              t = T_SHALLOW;
              el = 56;
            } else if (rMin < -2.3) {
              t = T_DEEP;
              el = 36;
            } else {
              t = T_SHALLOW;
              el = 50;
            }
          } else if (rMin < 2.2 && y > 320 && t !== T_MTN) {
            t = T_MARSH;
          } else if (rMin < 1.8 && t === T_GRASS && rh > 0.45) {
            t = T_SAND;
          }

          // Ancient Oldwatch Ruins plaza on Vaelora
          if (ellipseDist(x, y, 132, 298, 20, 15) + (nf - 0.5) * 0.2 < 1.0 && t !== T_DEEP) {
            t = T_RUINS;
            el = Math.max(el, 108);
          }
          // Eastern embarkation roadhead clearing facing Sundered Sea
          if (ellipseDist(x, y, 366, 260, 22, 16) + (nf - 0.5) * 0.2 < 1.0 && t !== T_DEEP) {
            t = T_RUINS;
          }

          // Natural resources on Vaelora
          if (t === T_WOOD && rh > 0.962) r = 1; // wood
          else if (t === T_ROCK && rh > 0.955) r = (rh > 0.985 ? 4 : 2); // ore / stone
          else if (t === T_MARSH && rh > 0.974) r = 3; // earth / clay
          else if (t === T_RUINS && rh > 0.982) r = 7; // relic gold
          else if (t === T_GRASS && rh > 0.992) r = 1; // grove
        } else {
          // ===================== KHAR-VESH (EAST CONTINENT) =====================
          ow = 2; // Crimson Dominion default control
          if (landH < 0.095) {
            t = b2 > 0.52 ? T_BASALT : T_SAND;
          } else {
            // Iconic approved Neon W1 terrain mixture: basalt, ash, rust, jade shelves!
            if (b1 < 0.30) t = T_BASALT;
            else if (b1 < 0.52) t = T_ASH;
            else if (b1 < 0.74) t = T_RUST;
            else if (b1 < 0.87) t = T_JADE;
            else t = T_WOOD; // hardy eastern pine/ash groves on far slopes
            // Far eastern coast & northern ridge feature grass/sand patches for variety
            if (x > 875 && y > 210 && y < 325 && b2 > 0.44) t = T_GRASS;
            if (y < 94 + (nm - 0.5) * 24 && x > 790 && landH > 0.16) {
              t = b2 > 0.38 ? T_SNOW : T_ROCK;
              el = Math.min(244, el + 30);
            }
          }

          // Ashfang Peaks mountain chain (eastern backbone with central pass)
          const km = polySDF(x, y, ASHFANG_PEAKS);
          const kmJag = (nm - 0.5) * 6.0 + (nf - 0.5) * 3.0;
          if (km.dist + kmJag < 3.0) {
            const inPass = Math.abs(y - 236) < 12.0;
            if (inPass) {
              t = T_ROCK;
              el = Math.max(el, 150);
            } else if (km.dist + kmJag < -2.4) {
              t = (y < 165 || nf > 0.55) ? T_SNOW : T_MTN;
              el = Math.min(254, 204 + Math.round(-km.dist * 3));
            } else {
              t = T_MTN;
              el = Math.min(240, 180 + Math.round((3 - km.dist) * 5));
            }
          } else if (km.dist + kmJag < 9.0 && landH > 0.11) {
            t = T_ROCK;
            el = Math.max(el, 144);
          }

          // Northern navigable Cinder River on Khar-Vesh
          const cr = polySDF(x, y, CINDER_RIVER);
          if (cr.dist + (nf - 0.5) * 2.0 < 0 && x > 815) {
            const isCinderFord = Math.abs(x - 864) < 12.0 && Math.abs(y - 216) < 10.0;
            if (isCinderFord || cr.dist > -2.0) {
              t = T_SHALLOW;
              el = 52;
            } else {
              t = T_DEEP;
              el = 34;
            }
          }

          // Iconic Jade crystal plateaus near Ashen Gorge (matching approved W1!)
          if (ellipseDist(x, y, 628, 182, 22, 16) + (nf - 0.5) * 0.25 < 1.0) {
            t = T_JADE;
            el = Math.max(el, 128);
          }
          if (ellipseDist(x, y, 738, 198, 17, 13) + (nf - 0.5) * 0.25 < 1.0) {
            t = T_JADE;
            el = Math.max(el, 124);
          }
          if (ellipseDist(x, y, 622, 344, 20, 15) + (nf - 0.5) * 0.25 < 1.0) {
            t = T_JADE;
            el = Math.max(el, 118);
          }

          // Southern ruins & west landing ruins plaza
          if (ellipseDist(x, y, 766, 444, 22, 14) + (nf - 0.5) * 0.2 < 1.0 && t !== T_DEEP) {
            t = T_RUINS;
          }

          // Clear natural rounded basalt plateau for Fort Magma & west approach plaza
          if (ellipseDist(x, y, 760, 266, 40, 34) + (nm - 0.5) * 0.16 < 1.0) {
            t = T_BASALT;
            el = 132;
          }
          if (ellipseDist(x, y, 648, 268, 26, 20) + (nm - 0.5) * 0.22 < 1.0) {
            t = T_ASH;
            el = 122;
          }
          if (ellipseDist(x, y, 646, 342, 22, 14) + (nm - 0.5) * 0.22 < 1.0) {
            t = T_ASH;
            el = 120;
          }
          if (ellipseDist(x, y, 718, 340, 22, 18) + (nm - 0.5) * 0.18 < 1.0) {
            t = T_BASALT;
            el = 126;
          }

          // Y-forking living molten lava gorge (carved AFTER mesa so cliffs wrap cleanly!)
          const lMain = polySDF(x, y, ASHEN_LAVA_MAIN);
          const lNW = polySDF(x, y, ASHEN_LAVA_NW);
          const lFork = polySDF(x, y, ASHEN_LAVA_FORK);
          const lJag = (nm - 0.5) * 3.8 + (nf - 0.5) * 2.2;
          const lMin = Math.min(lMain.dist, lNW.dist, lFork.dist) + lJag;

          let onIsland = false;
          if (lMin < 0) {
            for (let ii = 0; ii < LAVA_ISLANDS.length; ii++) {
              const [ix, iy, rx, ry] = LAVA_ISLANDS[ii];
              if (ellipseDist(x, y, ix, iy, rx, ry) + (nf - 0.5) * 0.25 < 1.0) {
                onIsland = true;
                break;
              }
            }
          }

          // Keep bridgeheads dry around exact gorge banks
          const inWestApproach = x <= 674 && Math.abs(y - 268) < 12;
          const inEastApproach = x >= 707 && Math.abs(y - 268) < 14;
          const inLowWest = x <= 669 && Math.abs(y - 342) < 9;
          const inLowEast = x >= 693 && Math.abs(y - 342) < 10;

          if (lMin < 0 && !onIsland && !inWestApproach && !inEastApproach && !inLowWest && !inLowEast) {
            t = T_LAVA;
            el = 48;
            // Normalized distance inward for living magma ribbon/edge intensity
            lavaFlow[idx] = Math.round(clamp((-lMin / 11.0) * 255, 16, 255));
          } else if (onIsland) {
            t = T_BASALT;
            el = 72;
          } else if (lMin >= 0 && lMin < 4.5 && t !== T_DEEP && t !== T_SHALLOW) {
            t = T_SCORCH;
            el = Math.max(el, 108);
          }

          // Natural resources on Khar-Vesh
          if (t === T_JADE && rh > 0.94) r = 5; // crystal
          else if (t === T_BASALT && rh > 0.966) r = (rh > 0.985 ? 6 : 2); // coal / stone
          else if (t === T_RUST && rh > 0.965) r = 4; // iron ore
          else if (t === T_WOOD && rh > 0.96) r = 1; // wood
          else if (t === T_ASH && rh > 0.986) r = 3; // clay/earth
          else if (t === T_RUINS && rh > 0.978) r = 7; // gold
          else if (t === T_ROCK && rh > 0.96) r = 2; // stone
        }

        // West flank of Khar-Vesh near western bridgeheads starts contested/emerald (organic contour strictly west of lava)
        if (x >= 565 && x < 670 && t !== T_DEEP && t !== T_LAVA && ellipseDist(x, y, 636, 294, 62, 68) + (nm - 0.5) * 0.28 < 1.0) {
          ow = 1;
        }

        terrain[idx] = t;
        elevation[idx] = el;
        resource[idx] = r;
        owner[idx] = ow;
      }
    }

    // Place a handful of guaranteed crystal/resource clusters matching approved W1 look
    const guaranteedNodes = [
      [628, 180, 5], [631, 183, 5], [738, 198, 5], [622, 344, 5],
      [288, 178, 1], [294, 182, 1], [218, 224, 2], [220, 228, 2],
      [148, 268, 4], [154, 272, 4], [250, 366, 3], [134, 300, 7],
      [788, 326, 4], [792, 330, 6], [858, 260, 1], [768, 444, 7]
    ];
    for (let i = 0; i < guaranteedNodes.length; i++) {
      const [nx, ny, nr] = guaranteedNodes[i];
      if (nx >= 0 && ny >= 0 && nx < W && ny < H) {
        resource[ny * W + nx] = nr;
      }
    }

    return {
      seed,
      w: W,
      h: H,
      terrain,
      elevation,
      resource,
      owner,
      baseOwner: new Uint8Array(owner),
      lavaFlow,
      features: {
        sableFord: [256, 274],
        mainLavaBridge: { x0: 668, x1: 718, cy: 268 },
        chainLavaBridge: { x0: 665, x1: 700, cy: 342 },
        fortMagma: { x: 742, y: 244 },
        oldwatch: { x: 132, y: 298 },
        lavaIslands: LAVA_ISLANDS
      }
    };
  }

  /**
   * Apply sparse cellEdits array onto a world (returns new mutated arrays if cloneBase=true).
   */
  function applyCellEdits(world, cellEdits, resolveT, resolveR, resolveO) {
    if (!cellEdits || !cellEdits.length) return;
    const W = world.w, H = world.h;
    for (let i = 0; i < cellEdits.length; i++) {
      const e = cellEdits[i];
      const x = e[0], y = e[1];
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const idx = y * W + x;
      if (e[2] !== null && e[2] !== undefined) {
        const tid = resolveT ? resolveT(e[2]) : e[2];
        if (tid >= 0) {
          world.terrain[idx] = tid;
          world.lavaFlow[idx] = tid === 14 ? 180 : 0;
        }
      }
      if (e[3] !== null && e[3] !== undefined) world.elevation[idx] = e[3];
      if (e[4] !== null && e[4] !== undefined) {
        const rid = resolveR ? resolveR(e[4]) : e[4];
        if (rid >= 0) world.resource[idx] = rid;
      }
      if (e[5] !== null && e[5] !== undefined) {
        const oid = resolveO ? resolveO(e[5]) : e[5];
        if (oid >= 0) world.owner[idx] = oid;
      }
    }
  }

  /**
   * Return compact region summary for CLI/agent inspection.
   */
  function inspectRegion(world, scene, x0, y0, x1, y1) {
    const W = world.w, H = world.h;
    x0 = clamp(x0 | 0, 0, W - 1);
    y0 = clamp(y0 | 0, 0, H - 1);
    x1 = clamp(x1 | 0, x0, W - 1);
    y1 = clamp(y1 | 0, y0, H - 1);
    const tHist = {};
    const rHist = {};
    const oHist = {};
    let total = 0;
    for (let y = y0; y <= y1; y++) {
      const rowOff = y * W;
      for (let x = x0; x <= x1; x++) {
        const idx = rowOff + x;
        const tk = Cat.TERRAINS[world.terrain[idx]].key;
        tHist[tk] = (tHist[tk] || 0) + 1;
        const rid = world.resource[idx];
        if (rid > 0) {
          const rk = Cat.RESOURCES[rid].key;
          rHist[rk] = (rHist[rk] || 0) + 1;
        }
        const ok = Cat.FACTIONS[world.owner[idx]] ? Cat.FACTIONS[world.owner[idx]].key : String(world.owner[idx]);
        oHist[ok] = (oHist[ok] || 0) + 1;
        total++;
      }
    }
    const structs = (scene.structures || []).filter(s => {
      return !(s.x + (s.w || 1) <= x0 || s.x > x1 || s.y + (s.h || 1) <= y0 || s.y > y1);
    }).map(s => ({ id: s.id, type: s.type, x: s.x, y: s.y, w: s.w, h: s.h, owner: s.owner, hp: s.hp }));
    const groups = (scene.groups || []).filter(g => {
      const wp = g.waypoints && g.waypoints[0];
      return wp && wp[0] >= x0 && wp[0] <= x1 && wp[1] >= y0 && wp[1] <= y1;
    }).map(g => ({ id: g.id, owner: g.owner, count: g.count, formation: g.formation, order: g.order, start: g.waypoints[0] }));
    return {
      bounds: [x0, y0, x1, y1],
      cells: total,
      terrains: tHist,
      resources: rHist,
      owners: oHist,
      structures: structs,
      groups,
      inventory: scene.inventory || {}
    };
  }

  return {
    generateWorld,
    applyCellEdits,
    inspectRegion,
    hash2
  };
});
