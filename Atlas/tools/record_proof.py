#!/usr/bin/env python3
"""
tools/record_proof.py — Deterministic offline film exporter for Ashen Gorge Atlas.

Loads dist/Atlas.html via file:// in headless Chromium (Playwright), hides ALL UI chrome
(clean recording mode), steps window.AtlasStudio frame-by-frame at exact 30fps (1280x720),
streams raw PNG frames into ffmpeg (H.264, CRF 20, yuv420p, silent, faststart) to produce:
  - proof/Atlas.mp4     (20.0s, 600 frames, 1280x720, 30fps, silent showcase)
  - proof/overview.png  (clean two-continent establishing overview, labels optional)
  - proof/battle.png    (close-up action shot on Ashen Gorge lava bridges w/ falls & ballistas)
  - proof/turnover.png  (Fort Magma siege ownership turnover held wide)
  - proof/ambush.png    (Vaelora Sable Ford river crossing ambush)
  - proof/mod_frost.png (Frost & Iron data-only mod pack visual verification)
"""
import os
import subprocess
import sys
import time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST_HTML = os.path.join(ROOT, "dist", "Atlas.html")
PROOF_DIR = os.path.join(ROOT, "proof")
os.makedirs(PROOF_DIR, exist_ok=True)

W, H = 1280, 720
FPS = 30
DURATION = 20.0
TOTAL_FRAMES = int(round(DURATION * FPS))  # 600 frames

def main():
    if not os.path.exists(DIST_HTML):
        print(f"Missing {DIST_HTML}; run build.py first.", file=sys.stderr)
        sys.exit(1)

    url = "file://" + DIST_HTML
    out_mp4 = os.path.join(PROOF_DIR, "Atlas.mp4")
    frames_dir = os.path.join(PROOF_DIR, "_frames")
    os.makedirs(frames_dir, exist_ok=True)

    # Clear old frames
    for fn in os.listdir(frames_dir):
        if fn.endswith(".png"):
            os.remove(os.path.join(frames_dir, fn))

    t0 = time.time()
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--use-gl=swiftshader", "--enable-webgl"]
        )
        page = browser.new_page(viewport={"width": W, "height": H}, device_scale_factor=1)
        page.on("pageerror", lambda err: errors.append(f"PAGEERROR: {err}"))
        page.on("console", lambda msg: errors.append(f"CONSOLE_{msg.type}: {msg.text}") if msg.type == "error" else None)

        page.goto(url, wait_until="load", timeout=30000)
        page.wait_for_function("() => window.AtlasStudio && window.AtlasStudio.ready === true", timeout=20000)

        # Clean mode: zero UI chrome, zero editor waypoint lines in footage!
        page.evaluate("() => { window.AtlasStudio.loadScenario('showcase_grand'); window.AtlasStudio.setCleanMode(true); window.AtlasStudio.setShowPaths(false); window.AtlasStudio.setAutoCamera(true); window.AtlasStudio.setShowLabels(false); }")
        page.wait_for_timeout(150)

        # Capture overview.png (clean wide establishing shot, t=0.5s with continent labels ON for clarity in overview screenshot)
        page.evaluate("() => { window.AtlasStudio.setShowLabels(true); window.AtlasStudio.setShowTerritory(true); window.AtlasStudio.setTime(0.5); }")
        page.screenshot(path=os.path.join(PROOF_DIR, "overview.png"))

        # Turn labels OFF for spotless film footage (keep subtle territory tint on wide turnover)
        page.evaluate("() => { window.AtlasStudio.setShowLabels(false); window.AtlasStudio.setShowPaths(false); }")

        print(f"Rendering {TOTAL_FRAMES} frames at {W}x{H} @ {FPS}fps...")
        for i in range(TOTAL_FRAMES):
            sec = i / float(FPS)
            page.evaluate(f"() => window.AtlasStudio.setTime({sec:.6f})")
            page.screenshot(path=os.path.join(frames_dir, f"f_{i:04d}.png"))
            if i % 100 == 0 or i == TOTAL_FRAMES - 1:
                elapsed = time.time() - t0
                print(f"  frame {i+1}/{TOTAL_FRAMES} (t={sec:.2f}s) elapsed={elapsed:.1f}s", flush=True)

        # Dedicated close-up proof PNGs (clean, zero UI, zero editor lines)
        page.evaluate("() => { window.AtlasStudio.loadScenario('lava_bridge_battle'); window.AtlasStudio.setCleanMode(true); window.AtlasStudio.setShowPaths(false); window.AtlasStudio.setShowTerritory(false); window.AtlasStudio.setShowLabels(false); window.AtlasStudio.setCamera(696, 286, 1.60); window.AtlasStudio.setTime(5.6); }")
        page.screenshot(path=os.path.join(PROOF_DIR, "battle.png"))

        page.evaluate("() => { window.AtlasStudio.loadScenario('river_ambush'); window.AtlasStudio.setCleanMode(true); window.AtlasStudio.setShowPaths(false); window.AtlasStudio.setShowTerritory(false); window.AtlasStudio.setShowLabels(false); window.AtlasStudio.setCamera(260, 274, 1.65); window.AtlasStudio.setTime(6.8); }")
        page.screenshot(path=os.path.join(PROOF_DIR, "ambush.png"))

        page.evaluate("() => { window.AtlasStudio.loadScenario('citadel_turnover'); window.AtlasStudio.setCleanMode(true); window.AtlasStudio.setShowPaths(false); window.AtlasStudio.setShowTerritory(true); window.AtlasStudio.setShowLabels(true); window.AtlasStudio.setCamera(736, 268, 0.72); window.AtlasStudio.setTime(15.0); }")
        page.screenshot(path=os.path.join(PROOF_DIR, "turnover.png"))

        page.evaluate("() => { window.AtlasStudio.loadScenario('lava_bridge_battle'); window.AtlasStudio.enableSampleMod(true); window.AtlasStudio.setShowPaths(false); window.AtlasStudio.setShowTerritory(false); window.AtlasStudio.setShowLabels(false); window.AtlasStudio.setCamera(696, 286, 1.60); window.AtlasStudio.setTime(5.6); }")
        page.screenshot(path=os.path.join(PROOF_DIR, "mod_frost.png"))

        # Studio UI screenshot (showing full dark-iron director studio with working swatch chips & formatted event toasts)
        page.evaluate("() => { window.AtlasStudio.enableSampleMod(false); window.AtlasStudio.setCleanMode(false); window.AtlasStudio.loadScenario('showcase_grand'); window.AtlasStudio.setShowLabels(true); window.AtlasStudio.setShowTerritory(true); window.AtlasStudio.setTime(7.2); }")
        page.wait_for_timeout(120)
        page.screenshot(path=os.path.join(PROOF_DIR, "studio_ui.png"))

        browser.close()

    if errors:
        print("Browser errors detected:", errors, file=sys.stderr)

    # Encode MP4 via ffmpeg (silent H.264, CRF 20, yuv420p)
    cmd = [
        "ffmpeg", "-y",
        "-framerate", str(FPS),
        "-i", os.path.join(frames_dir, "f_%04d.png"),
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-an",
        out_mp4
    ]
    print("Encoding MP4:", " ".join(cmd))
    subprocess.run(cmd, check=True)

    # Remove temp frames to keep repo tidy & compact
    for fn in os.listdir(frames_dir):
        if fn.endswith(".png"):
            os.remove(os.path.join(frames_dir, fn))
    os.rmdir(frames_dir)

    sz = os.path.getsize(out_mp4)
    print(f"Done! {out_mp4} ({sz:,} bytes) in {time.time() - t0:.1f}s")

if __name__ == "__main__":
    main()
