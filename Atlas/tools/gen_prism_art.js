#!/usr/bin/env node
/**
 * tools/gen_prism_art.js — Offline deterministic PNG swatch atlas generator & QA verifier
 * for src/prism_art.js. Zero external npm dependencies (uses Node built-in fs, path, zlib).
 *
 * Executes the real Atlas.PrismArt runtime hooks against both synthetic biome showcases
 * and the real Atlas.WorldGen 1024x512 world, emitting crisp lossless PNGs in art/:
 *   - art/prism_art_atlas.png   (1280x720 3-realm unified swatch & LOD atlas)
 *   - art/prism_tide_march.png  (768x432 Tide March near/mid/map hero sheet)
 *   - art/prism_ember_rift.png  (768x432 Ember Rift near/mid/map hero sheet)
 *   - art/prism_star_salt.png   (768x432 Star Salt near/mid/map hero sheet)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const ART_DIR = path.join(ROOT, 'art');
const PrismArt = require(path.join(ROOT, 'src', 'prism_art.js'));
const WorldGen = require(path.join(ROOT, 'src', 'world_gen.js'));

// -----------------------------------------------------------------------------
// Minimal Crisp Pixel-Art Software Canvas2D Implementation (Zero Native Deps)
// -----------------------------------------------------------------------------

function parseColor(str) {
  if (!str || typeof str !== 'string') return [0, 0, 0, 255];
  const s = str.trim();
  if (s[0] === '#') {
    if (s.length === 4) {
      return [
        parseInt(s[1] + s[1], 16),
        parseInt(s[2] + s[2], 16),
        parseInt(s[3] + s[3], 16),
        255
      ];
    }
    return [
      parseInt(s.slice(1, 3), 16) || 0,
      parseInt(s.slice(3, 5), 16) || 0,
      parseInt(s.slice(5, 7), 16) || 0,
      255
    ];
  }
  const m = s.match(/rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)/i);
  if (m) {
    return [
      Math.max(0, Math.min(255, Math.round(parseFloat(m[1])))),
      Math.max(0, Math.min(255, Math.round(parseFloat(m[2])))),
      Math.max(0, Math.min(255, Math.round(parseFloat(m[3])))),
      m[4] !== undefined ? Math.max(0, Math.min(255, Math.round(parseFloat(m[4]) * 255))) : 255
    ];
  }
  return [255, 0, 255, 255];
}

// Crisp 5x7 pixel bitmap font for clean swatch board titles (no OS font deps)
const FONT_5X7 = {
  A: ['01110','10001','10001','11111','10001','10001','10001'],
  B: ['11110','10001','10001','11110','10001','10001','11110'],
  C: ['01111','10000','10000','10000','10000','10000','01111'],
  D: ['11110','10001','10001','10001','10001','10001','11110'],
  E: ['11111','10000','10000','11110','10000','10000','11111'],
  F: ['11111','10000','10000','11110','10000','10000','10000'],
  G: ['01111','10000','10000','10111','10001','10001','01111'],
  H: ['10001','10001','10001','11111','10001','10001','10001'],
  I: ['11111','00100','00100','00100','00100','00100','11111'],
  J: ['00111','00010','00010','00010','10010','10010','01100'],
  K: ['10001','10010','10100','11000','10100','10010','10001'],
  L: ['10000','10000','10000','10000','10000','10000','11111'],
  M: ['10001','11011','10101','10101','10001','10001','10001'],
  N: ['10001','11001','10101','10011','10001','10001','10001'],
  O: ['01110','10001','10001','10001','10001','10001','01110'],
  P: ['11110','10001','10001','11110','10000','10000','10000'],
  Q: ['01110','10001','10001','10001','10101','10010','01101'],
  R: ['11110','10001','10001','11110','10100','10010','10001'],
  S: ['01111','10000','10000','01110','00001','00001','11110'],
  T: ['11111','00100','00100','00100','00100','00100','00100'],
  U: ['10001','10001','10001','10001','10001','10001','01110'],
  V: ['10001','10001','10001','10001','10001','01010','00100'],
  W: ['10001','10001','10001','10101','10101','11011','10001'],
  X: ['10001','10001','01010','00100','01010','10001','10001'],
  Y: ['10001','10001','01010','00100','00100','00100','00100'],
  Z: ['11111','00001','00010','00100','01000','10000','11111'],
  '0': ['01110','10011','10101','10101','11001','10001','01110'],
  '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','10001','00001','00110','01000','10000','11111'],
  '3': ['11110','00001','00001','01110','00001','00001','11110'],
  '4': ['00010','00110','01010','10010','11111','00010','00010'],
  '5': ['11111','10000','11110','00001','00001','10001','01110'],
  '6': ['01110','10000','11110','10001','10001','10001','01110'],
  '7': ['11111','00001','00010','00100','01000','01000','01000'],
  '8': ['01110','10001','10001','01110','10001','10001','01110'],
  '9': ['01110','10001','10001','01111','00001','00001','01110'],
  '&': ['01100','10010','10100','01000','10101','10010','01101'],
  '-': ['00000','00000','00000','11111','00000','00000','00000'],
  '/': ['00001','00010','00010','00100','01000','01000','10000'],
  ':': ['00000','00100','00100','00000','00100','00100','00000'],
  '.': ['00000','00000','00000','00000','00000','00100','00100'],
  '#': ['01010','11111','01010','01010','11111','01010','00000'],
  '(': ['00010','00100','01000','01000','01000','00100','00010'],
  ')': ['01000','00100','00010','00010','00010','00100','01000'],
  ' ': ['00000','00000','00000','00000','00000','00000','00000']
};

function createSoftCanvas(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;

  const stateStack = [];
  let state = {
    tx: 0, ty: 0, sx: 1, sy: 1,
    alpha: 1,
    fillStyle: '#000000',
    font: '10px monospace',
    clip: null // { x0, y0, x1, y1 }
  };
  let pendingRect = null;

  function blendPixel(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
    if (state.clip && (x < state.clip.x0 || y < state.clip.y0 || x >= state.clip.x1 || y >= state.clip.y1)) return;
    const p = (y * w + x) * 4;
    if (a >= 255) {
      data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
    } else {
      const af = a / 255;
      const ia = 1 - af;
      data[p] = (data[p] * ia + r * af) | 0;
      data[p + 1] = (data[p + 1] * ia + g * af) | 0;
      data[p + 2] = (data[p + 2] * ia + b * af) | 0;
      data[p + 3] = 255;
    }
  }

  const ctx = {
    imageSmoothingEnabled: false,
    get fillStyle() { return state.fillStyle; },
    set fillStyle(v) { state.fillStyle = v; },
    get globalAlpha() { return state.alpha; },
    set globalAlpha(v) { state.alpha = v; },
    get font() { return state.font; },
    set font(v) { state.font = v; },

    save() {
      stateStack.push(Object.assign({}, state, { clip: state.clip ? Object.assign({}, state.clip) : null }));
    },
    restore() {
      if (stateStack.length > 0) state = stateStack.pop();
    },
    translate(dx, dy) {
      state.tx += dx * state.sx;
      state.ty += dy * state.sy;
    },
    scale(x, y) {
      state.sx *= x;
      state.sy *= y;
    },
    beginPath() { pendingRect = null; },
    rect(x, y, rw, rh) {
      pendingRect = {
        x0: Math.round(state.tx + x * state.sx),
        y0: Math.round(state.ty + y * state.sy),
        x1: Math.round(state.tx + (x + rw) * state.sx),
        y1: Math.round(state.ty + (y + rh) * state.sy)
      };
    },
    clip() {
      if (!pendingRect) return;
      if (!state.clip) {
        state.clip = Object.assign({}, pendingRect);
      } else {
        state.clip = {
          x0: Math.max(state.clip.x0, pendingRect.x0),
          y0: Math.max(state.clip.y0, pendingRect.y0),
          x1: Math.min(state.clip.x1, pendingRect.x1),
          y1: Math.min(state.clip.y1, pendingRect.y1)
        };
      }
    },
    createImageData(iw, ih) {
      return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
    },
    putImageData(imgData, dx, dy, dirtyX, dirtyY, dirtyW, dirtyH) {
      const iw = imgData.width, ih = imgData.height;
      const sx0 = dirtyX !== undefined ? dirtyX : 0;
      const sy0 = dirtyY !== undefined ? dirtyY : 0;
      const sw = dirtyW !== undefined ? dirtyW : iw;
      const sh = dirtyH !== undefined ? dirtyH : ih;
      const sd = imgData.data;
      for (let py = 0; py < sh; py++) {
        const sy = sy0 + py;
        const ty = (dy | 0) + sy;
        if (sy < 0 || sy >= ih || ty < 0 || ty >= h) continue;
        for (let px = 0; px < sw; px++) {
          const sx = sx0 + px;
          const tx = (dx | 0) + sx;
          if (sx < 0 || sx >= iw || tx < 0 || tx >= w) continue;
          const sp = (sy * iw + sx) * 4;
          const tp = (ty * w + tx) * 4;
          data[tp] = sd[sp];
          data[tp + 1] = sd[sp + 1];
          data[tp + 2] = sd[sp + 2];
          data[tp + 3] = sd[sp + 3];
        }
      }
    },
    fillRect(x, y, rw, rh) {
      const rgba = parseColor(state.fillStyle);
      const a = Math.round(rgba[3] * state.alpha);
      if (a <= 0) return;
      const x0 = Math.floor(state.tx + x * state.sx);
      const y0 = Math.floor(state.ty + y * state.sy);
      const x1 = Math.ceil(state.tx + (x + rw) * state.sx);
      const y1 = Math.ceil(state.ty + (y + rh) * state.sy);
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          blendPixel(px, py, rgba[0], rgba[1], rgba[2], a);
        }
      }
    },
    drawImage(src, a1, a2, a3, a4, a5, a6, a7, a8) {
      let sx = 0, sy = 0, sw = src.width, sh = src.height;
      let dx = 0, dy = 0, dw = src.width, dh = src.height;
      if (a7 !== undefined) {
        sx = a1; sy = a2; sw = a3; sh = a4; dx = a5; dy = a6; dw = a7; dh = a8;
      } else if (a3 !== undefined) {
        dx = a1; dy = a2; dw = a3; dh = a4;
      } else {
        dx = a1; dy = a2;
      }
      const x0 = Math.floor(state.tx + dx * state.sx);
      const y0 = Math.floor(state.ty + dy * state.sy);
      const rw = Math.max(1, Math.round(dw * state.sx));
      const rh = Math.max(1, Math.round(dh * state.sy));
      const sd = src._data;
      const srcW = src.width, srcH = src.height;
      for (let py = 0; py < rh; py++) {
        const srcY = Math.max(0, Math.min(srcH - 1, Math.floor(sy + (py / rh) * sh)));
        for (let px = 0; px < rw; px++) {
          const srcX = Math.max(0, Math.min(srcW - 1, Math.floor(sx + (px / rw) * sw)));
          const sp = (srcY * srcW + srcX) * 4;
          const sa = Math.round(sd[sp + 3] * state.alpha);
          if (sa > 0) blendPixel(x0 + px, y0 + py, sd[sp], sd[sp + 1], sd[sp + 2], sa);
        }
      }
    },
    fillText(text, x, y) {
      const str = String(text || '').toUpperCase();
      const rgba = parseColor(state.fillStyle);
      const a = Math.round(rgba[3] * state.alpha);
      const isBig = /14px|bold/i.test(state.font);
      const scale = isBig ? 1 : 1;
      let cx = Math.round(state.tx + x * state.sx);
      const cy = Math.round(state.ty + (y - 7 * scale) * state.sy);
      for (let i = 0; i < str.length; i++) {
        const g = FONT_5X7[str[i]] || FONT_5X7[' '];
        for (let r = 0; r < 7; r++) {
          for (let c = 0; c < 5; c++) {
            if (g[r][c] === '1') {
              blendPixel(cx + c * scale, cy + r * scale, rgba[0], rgba[1], rgba[2], a);
            }
          }
        }
        cx += 6 * scale;
      }
    }
  };

  return {
    width: w,
    height: h,
    _data: data,
    getContext() { return ctx; }
  };
}

// -----------------------------------------------------------------------------
// Minimal Lossless PNG Encoder (RGBA 8-bit)
// -----------------------------------------------------------------------------

const CRC_TABLE = (function () {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, payload) {
  const tBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tBuf, payload])), 0);
  return Buffer.concat([lenBuf, tBuf, payload, crcBuf]);
}

function writePNG(filePath, canvas) {
  const w = canvas.width, h = canvas.height, d = canvas._data;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (w * 4 + 1);
    raw[rowStart] = 0; // filter None
    Buffer.from(d.buffer, d.byteOffset + y * w * 4, w * 4).copy(raw, rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 6 });
  const png = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
  fs.writeFileSync(filePath, png);
  return png.length;
}

function measureLumaStats(canvas) {
  const d = canvas._data;
  const hist = new Uint32Array(256);
  const total = canvas.width * canvas.height;
  let brightCount = 0;
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
    hist[y]++;
    if (y > 210) brightCount++;
  }
  let acc = 0, median = 0, p90 = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (median === 0 && acc >= total * 0.50) median = i;
    if (p90 === 0 && acc >= total * 0.90) p90 = i;
  }
  return { median, p90, pctOver210: (brightCount / total) * 100 };
}

// -----------------------------------------------------------------------------
// Per-Realm Real WorldGen Hero Sheet (768x432)
// -----------------------------------------------------------------------------

function renderRealmWorldBoard(realmId, world) {
  const W = 768, H = 432;
  const board = createSoftCanvas(W, H);
  const ctx = board.getContext('2d');
  const meta = PrismArt.REALM_META[realmId];

  ctx.fillStyle = '#0D0B14';
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.fillStyle = '#120C18';
  ctx.fillRect(10, 10, W - 20, 28);
  ctx.fillStyle = '#E0DCEB';
  ctx.font = 'bold 14px monospace';
  ctx.fillText(meta.name + '  -  REAL WORLDGEN CHUNKS (NEAR / MID / MAP LOD)', 18, 28);

  // Choose two real 64x64 chunks from world_gen.js with tailored crops:
  // Chunk (3, 4) = Vaelora Sable River shoreline + celadon terrace + grove
  // Chunk (10, 4) = Khar-Vesh Ashen Gorge live molten crossing + fractured basalt + scorch
  const chunks = [
    { cx: 3, cy: 4, nearX: 340, nearY: 120, midX: 310, midY: 96, label: 'COAST / RIVER / GROVE (CHUNK 3,4)' },
    { cx: 10, cy: 4, nearX: 320, nearY: 120, midX: 280, midY: 96, label: 'MOLTEN RIFT / BASALT (CHUNK 10,4)' }
  ];

  for (let i = 0; i < 2; i++) {
    const ch = chunks[i];
    const cc = createSoftCanvas(512, 512);
    const cg = cc.getContext('2d');
    const cImg = cg.createImageData(512, 512);
    PrismArt.bakeTerrainChunk(cg, cImg, world, ch.cx, ch.cy, 64, realmId, {});
    const x0 = ch.cx * 64, y0 = ch.cy * 64;
    cg.save();
    cg.translate(-x0 * 8, -y0 * 8);
    PrismArt.renderHazardFlows(cg, world, 3.2, x0, y0, x0 + 63, y0 + 63, 1.4, realmId, {});
    PrismArt.renderShorelinesAndWater(cg, world, 3.2, x0, y0, x0 + 63, y0 + 63, 1.4, realmId, {});
    cg.restore();

    const px = 10 + i * 378;
    const py = 46;
    // Left half of panel: Near 2x crop (184x220), Right half: Mid 1:1 (182x220)
    ctx.fillStyle = '#120C18';
    ctx.fillRect(px - 1, py - 1, 370, 222);
    ctx.drawImage(cc, ch.nearX, ch.nearY, 92, 110, px, py, 184, 220);
    ctx.drawImage(cc, ch.midX, ch.midY, 182, 220, px + 186, py, 182, 220);
    ctx.fillStyle = '#120C18';
    ctx.fillRect(px + 184, py, 2, 220);
    ctx.fillStyle = 'rgba(18,12,24,0.82)';
    ctx.fillRect(px, py + 204, 368, 16);
    ctx.fillStyle = '#D5D0E0';
    ctx.font = '10px monospace';
    ctx.fillText(ch.label, px + 6, py + 215);
  }

  // Bottom strip: full 1024x512 Macro Overview LOD rendered via computeOverviewPixel!
  const ovW = 368, ovH = 148;
  const ovCanvas = createSoftCanvas(world.w, world.h);
  const og = ovCanvas.getContext('2d');
  const oImg = og.createImageData(world.w, world.h);
  const od = oImg.data;
  for (let y = 0; y < world.h; y++) {
    for (let x = 0; x < world.w; x++) {
      const rgb = PrismArt.computeOverviewPixel(world, x, y, realmId);
      const p = (y * world.w + x) * 4;
      od[p] = rgb[0]; od[p + 1] = rgb[1]; od[p + 2] = rgb[2]; od[p + 3] = 255;
    }
  }
  og.putImageData(oImg, 0, 0);

  ctx.fillStyle = '#120C18';
  ctx.fillRect(9, 274, ovW + 2, ovH + 2);
  ctx.drawImage(ovCanvas, 0, 0, world.w, world.h, 10, 275, ovW, ovH);
  ctx.fillStyle = 'rgba(18,12,24,0.82)';
  ctx.fillRect(10, 407, ovW, 16);
  ctx.fillStyle = '#D5D0E0';
  ctx.fillText('MACRO MAP LOD (1024X512 FULL TWO-CONTINENT ATLAS)', 16, 418);

  // Right-bottom panel: Swatch chips + zoomed tree/landmark/motif sheet
  const sx = 388, sy = 275, sw = 370, sh = 148;
  ctx.fillStyle = '#120C18';
  ctx.fillRect(sx - 1, sy - 1, sw + 2, sh + 2);
  ctx.fillStyle = meta.backdropHex;
  ctx.fillRect(sx, sy, sw, sh);

  // 16 terrain swatch bars
  for (let tid = 0; tid < 16; tid++) {
    const pal = PrismArt.getTerrainPalette(realmId, tid);
    const bx = sx + 8 + tid * 22;
    for (let tier = 0; tier < 4; tier++) {
      const c = pal.palRGB[tier];
      ctx.fillStyle = 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
      ctx.fillRect(bx, sy + 10 + tier * 10, 18, 9);
    }
  }

  // Specimen silhouettes on ground band at 3x crisp scale
  const gPal = PrismArt.getTerrainPalette(realmId, 3);
  ctx.fillStyle = 'rgb(' + gPal.palRGB[1][0] + ',' + gPal.palRGB[1][1] + ',' + gPal.palRGB[1][2] + ')';
  ctx.fillRect(sx + 8, sy + 64, sw - 16, 74);
  ctx.save();
  ctx.translate(sx + 38, sy + 114);
  ctx.scale(3, 3);
  PrismArt.drawTree(ctx, 0, 0, realmId, 0, 1.2, 3.0);
  PrismArt.drawTree(ctx, 18, 0, realmId, 1, 1.0, 3.0);
  PrismArt.drawLandmark(ctx, 38, 0, 'monolith', realmId, 101, 3.0);
  PrismArt.drawLandmark(ctx, 60, 1, 'mountain', realmId, 202, 3.0);
  if (realmId === 'tide') {
    PrismArt.drawReedFan(ctx, 82, 2, 0, 0);
    PrismArt.drawReedFan(ctx, 90, 1, 1, 0);
  } else {
    PrismArt.drawCrystalShard(ctx, 84, 2, realmId, 0, 0.85);
  }
  PrismArt.drawLandmark(ctx, 102, 1, 7, realmId, 303, 3.0);
  ctx.restore();

  return board;
}

// -----------------------------------------------------------------------------
// Main Generation & Verification Run
// -----------------------------------------------------------------------------

function main() {
  fs.mkdirSync(ART_DIR, { recursive: true });

  // 1. Unified 1280x720 3-realm swatch atlas
  const atlas = createSoftCanvas(1280, 720);
  const atlasCtx = atlas.getContext('2d');
  PrismArt.renderSwatchAtlas(atlasCtx, 1280, 720, { t: 2.8, createCanvas: createSoftCanvas });
  const atlasPath = path.join(ART_DIR, 'prism_art_atlas.png');
  const atlasBytes = writePNG(atlasPath, atlas);
  const atlasStats = measureLumaStats(atlas);

  // Determinism verification: second render must be byte-identical
  const atlas2 = createSoftCanvas(1280, 720);
  PrismArt.renderSwatchAtlas(atlas2.getContext('2d'), 1280, 720, { t: 2.8, createCanvas: createSoftCanvas });
  let diffBytes = 0;
  for (let i = 0; i < atlas._data.length; i++) {
    if (atlas._data[i] !== atlas2._data[i]) diffBytes++;
  }
  if (diffBytes !== 0) {
    throw new Error('Determinism check FAILED: ' + diffBytes + ' differing bytes');
  }

  // 2. Per-realm hero proof sheets against the real Atlas.WorldGen world
  const world = WorldGen.generateWorld(20261201);
  const realmFiles = {
    tide: 'prism_tide_march.png',
    ember: 'prism_ember_rift.png',
    star: 'prism_star_salt.png'
  };
  const results = {};
  for (const r of PrismArt.REALMS) {
    const board = renderRealmWorldBoard(r, world);
    const fp = path.join(ART_DIR, realmFiles[r]);
    const bytes = writePNG(fp, board);
    results[r] = { file: fp, bytes, luma: measureLumaStats(board) };
  }

  // 3. Mod override verification (ensure frost_iron_pack glacial lava override visibly alters pixels)
  const modStops = [
    [16, 36, 62], [22, 61, 102], [33, 103, 168], [62, 162, 232],
    [120, 210, 248], [158, 230, 255], [240, 252, 255]
  ];
  // Find a lava cell in world
  let lavaX = 690, lavaY = 268;
  for (let i = 0; i < world.terrain.length; i++) {
    if (world.terrain[i] === 14) {
      lavaX = i % world.w;
      lavaY = (i / world.w) | 0;
      break;
    }
  }
  const baseLavaRGB = PrismArt.computeOverviewPixel(world, lavaX, lavaY, 'ember', {});
  const modLavaRGB = PrismArt.computeOverviewPixel(world, lavaX, lavaY, 'ember', {
    hasModOverrides: true,
    magmaStops: modStops
  });
  const modDelta = Math.abs(baseLavaRGB[0] - modLavaRGB[0]) + Math.abs(baseLavaRGB[2] - modLavaRGB[2]);
  if (modDelta < 20) {
    throw new Error('Mod override check FAILED: lava delta too small (' + modDelta + ')');
  }

  console.log('Generated art/prism_art_atlas.png (' + atlasBytes + ' bytes) | medianLuma=' + atlasStats.median + ' | p90=' + atlasStats.p90 + ' | >210=' + atlasStats.pctOver210.toFixed(2) + '% | determinism=PASS');
  for (const r of PrismArt.REALMS) {
    const info = results[r];
    console.log('Generated art/' + realmFiles[r] + ' (' + info.bytes + ' bytes) | medianLuma=' + info.luma.median + ' | p90=' + info.luma.p90 + ' | >210=' + info.luma.pctOver210.toFixed(2) + '%');
  }
  console.log('Mod override check PASS (lava RGB delta=' + modDelta + ')');
}

main();
