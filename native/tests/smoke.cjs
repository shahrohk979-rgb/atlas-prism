#!/usr/bin/env node
'use strict';

/**
 * Short smoke test: render native/examples/short-film.json to a silent MP4 through
 * the real CLI (Skia -> PNG frames -> backpressured ffmpeg stdin), then verify the
 * container/streams with ffprobe and decode a couple of frames with ffmpeg.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const NATIVE_DIR = path.resolve(__dirname, '..');
const RENDER = path.join(NATIVE_DIR, 'render.cjs');
const REEL = path.join(NATIVE_DIR, 'examples', 'short-film.json');
const OUT_DIR = path.join(NATIVE_DIR, 'out');
const MP4 = path.join(OUT_DIR, 'smoke-short.mp4');
const VIDEO_REPORT = path.join(OUT_DIR, 'smoke-video-report.json');
const SMOKE_REPORT = path.join(OUT_DIR, 'smoke-test-report.json');

function run(bin, args, opts) {
  const r = spawnSync(bin, args, Object.assign({ encoding: 'utf8', timeout: 180000 }, opts || {}));
  if (r.error) throw r.error;
  return r;
}

async function frameStatsFromPng(pngPath) {
  const img = await loadImage(fs.readFileSync(pngPath));
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  const colors = new Set();
  let min = 255, max = 0;
  for (let i = 0; i < d.length; i += 4 * 53) {
    colors.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    if (l < min) min = l;
    if (l > max) max = l;
  }
  return { width: img.width, height: img.height, distinctColors: colors.size, lumaRange: Math.round(max - min) };
}

async function main() {
  const t0 = process.hrtime.bigint();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const p of [MP4, VIDEO_REPORT, SMOKE_REPORT]) {
    try { fs.unlinkSync(p); } catch (_e) { /* ignore */ }
  }

  const render = run(process.execPath, [
    RENDER, 'video', '--reel', REEL, '--out', MP4, '--report', VIDEO_REPORT
  ], { cwd: NATIVE_DIR });
  process.stdout.write(render.stdout || '');
  if (render.status !== 0) {
    process.stderr.write(render.stderr || '');
    throw new Error(`render.cjs video failed with exit code ${render.status}`);
  }
  assert.ok(fs.existsSync(MP4), 'MP4 output missing');
  const fileBytes = fs.statSync(MP4).size;
  assert.ok(fileBytes > 20000, `MP4 suspiciously small: ${fileBytes}`);

  const report = JSON.parse(fs.readFileSync(VIDEO_REPORT, 'utf8'));
  assert.strictEqual(report.ok, true);
  assert.strictEqual(report.kind, 'mp4');
  assert.strictEqual(report.audio, false);
  assert.strictEqual(report.totalFrames, 51);
  assert.strictEqual(report.width, 1280);
  assert.strictEqual(report.height, 720);
  assert.strictEqual(report.fps, 30);
  assert.strictEqual(report.shots.length, 4);
  assert.deepStrictEqual(report.shots.map(s => s.realm), ['star', 'tide', 'ember', 'star']);
  assert.strictEqual(report.shots[2].district, true);
  assert.strictEqual(report.shots[2].scene, 'canal_district_base');
  assert.strictEqual(report.cameraEasing.length, 1);
  assert.strictEqual(report.cameraEasing[0].easing, 'easeInOut');
  assert.ok(report.timings && report.timings.totalMs > 0, 'missing timing report');
  for (const s of report.shots) {
    assert.ok(s.timings.loadMs >= 0 && s.timings.renderMs >= 0 && s.timings.pngEncodeMs >= 0);
  }
  assert.ok(!report.engine.modules.some(m => m.file === 'ui.js'), 'ui.js must be excluded');
  assert.ok(report.engine.modules.length >= 11, 'expected engine modules in report');

  // ffprobe: silent H.264 yuv420p, exact frame count, 1280x720 @ 30 fps.
  const probe = run('ffprobe', [
    '-v', 'error', '-show_entries',
    'stream=index,codec_type,codec_name,width,height,r_frame_rate,nb_frames,pix_fmt:format=duration,size',
    '-of', 'json', MP4
  ]);
  assert.strictEqual(probe.status, 0, `ffprobe failed: ${probe.stderr}`);
  const info = JSON.parse(probe.stdout);
  const videoStreams = info.streams.filter(s => s.codec_type === 'video');
  const audioStreams = info.streams.filter(s => s.codec_type === 'audio');
  assert.strictEqual(videoStreams.length, 1, 'expected exactly one video stream');
  assert.strictEqual(audioStreams.length, 0, 'MP4 must be silent (no audio streams)');
  const vs = videoStreams[0];
  assert.strictEqual(vs.codec_name, 'h264');
  assert.strictEqual(vs.pix_fmt, 'yuv420p');
  assert.strictEqual(vs.width, 1280);
  assert.strictEqual(vs.height, 720);
  assert.strictEqual(vs.r_frame_rate, '30/1');
  assert.strictEqual(String(vs.nb_frames), '51');
  const duration = Number(info.format.duration);
  assert.ok(Math.abs(duration - 51 / 30) < 0.05, `unexpected duration ${duration}`);

  // Decode two frames from the encoded MP4 and confirm real, non-blank pixels.
  const decoded = [];
  for (const idx of [0, 30, 50]) {
    const png = path.join(OUT_DIR, `smoke-decoded-${idx}.png`);
    const r = run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', MP4,
      '-vf', `select=eq(n\\,${idx})`, '-vframes', '1', png
    ]);
    assert.strictEqual(r.status, 0, `ffmpeg decode failed: ${r.stderr}`);
    const st = await frameStatsFromPng(png);
    assert.strictEqual(st.width, 1280);
    assert.strictEqual(st.height, 720);
    assert.ok(st.distinctColors >= 20, `frame ${idx} looks blank (colors=${st.distinctColors})`);
    assert.ok(st.lumaRange >= 40, `frame ${idx} has no contrast (range=${st.lumaRange})`);
    decoded.push(Object.assign({ frame: idx }, st));
    fs.unlinkSync(png);
  }

  const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const smokeReport = {
    ok: true,
    reel: REEL,
    output: MP4,
    bytes: fileBytes,
    totalFrames: report.totalFrames,
    durationSeconds: duration,
    ffprobe: { video: vs, audioStreams: audioStreams.length },
    decodedFrames: decoded,
    renderTimings: report.timings,
    shotTimings: report.shots.map(s => ({ index: s.index, scene: s.scene, frames: s.frames, timings: s.timings })),
    smokeTestMs: Math.round(elapsedMs * 100) / 100
  };
  fs.writeFileSync(SMOKE_REPORT, JSON.stringify(smokeReport, null, 2) + '\n');
  console.log(`SMOKE OK: ${MP4} (${fileBytes} bytes, ${report.totalFrames} frames, ${duration.toFixed(2)}s, h264/yuv420p, no audio) in ${Math.round(elapsedMs)}ms`);
}

module.exports = { main };

if (require.main === module) {
  main().catch((e) => {
    console.error('SMOKE FAIL:', e && e.stack ? e.stack : e);
    process.exitCode = 1;
  });
}
