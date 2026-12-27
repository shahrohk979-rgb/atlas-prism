#!/usr/bin/env python3
"""
tools/capture_prism_proofs.py — Capture reproducible Kiln & Tide W5 PNG proofs at 1280x720
(NO movie rendering) plus luma statistics (median luma, % area > 210).
Outputs under proof/*.png.
"""
import base64
import json
import os
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist" / "Atlas.html"
PROOF = ROOT / "proof"
PROOF.mkdir(exist_ok=True)


def luma_stats(png_path):
    im = Image.open(png_path).convert("RGB")
    px = list(im.get_flattened_data()) if hasattr(im, "get_flattened_data") else list(im.getdata())
    # Rec. 709 luma
    lum = sorted(int(0.2126 * r + 0.7152 * g + 0.0722 * b) for (r, g, b) in px[::4])
    n = len(lum)
    med = lum[n // 2]
    p90 = lum[int(n * 0.90)]
    hi_pct = sum(1 for v in lum if v > 210) * 100.0 / n
    return {"median": med, "p90": p90, "pct_gt_210": round(hi_pct, 2)}


def save_canvas_png(page, out_path, selector="#stage-canvas"):
    b64 = page.evaluate(f"""() => {{
        const c = document.querySelector('{selector}');
        return c.toDataURL('image/png').split(',')[1];
    }}""")
    out_path.write_bytes(base64.b64decode(b64))
    return luma_stats(out_path)


def main():
    errors = []
    stats = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.goto(DIST.as_uri(), wait_until="load", timeout=30000)
        page.wait_for_function("() => window.AtlasStudio && window.AtlasStudio.ready === true", timeout=20000)

        # 1. Studio UI shot (showing realm selector & clean layout at 1280x720)
        page.evaluate("""() => {
            const a = window.AtlasStudio;
            a.setCleanMode(false);
            a.setRealm('tide');
            a.loadScenario('river_works');
            a.setCamera(266, 278, 1.55);
            a.setTime(4.8);
        }""")
        page.wait_for_timeout(120)
        page.screenshot(path=str(PROOF / "studio_ui.png"))
        stats["studio_ui.png"] = luma_stats(PROOF / "studio_ui.png")

        # 2. Clean film shots from examples/prism.json + targeted hero views
        shots = [
            ("tide_wide.png",   "showcase_grand",     "tide",  1.0,  (512, 256, 0.16), False),
            ("tide_mid.png",    "river_works",        "tide",  4.8,  (266, 278, 1.55), False),
            ("tide_close.png",  "river_ambush",       "tide",  7.6,  (268, 272, 2.25), False),
            ("ember_mid.png",   "lava_bridge_battle", "ember", 4.4,  (694, 278, 1.45), False),
            ("ember_close.png", "lava_bridge_battle", "ember", 5.8,  (690, 272, 2.25), False),
            ("ember_keep.png",  "citadel_turnover",   "ember", 10.5, (748, 266, 1.05), False),
            ("star_mid.png",    "showcase_grand",     "star",  7.8,  (686, 272, 0.92), False),
            ("star_close.png",  "river_works",        "star",  5.2,  (268, 274, 2.25), False),
            ("star_orbital.png","orbital_showcase",   "star",  10.0, None,             True),
        ]

        page.evaluate("() => window.AtlasStudio.setCleanMode(true)")
        page.wait_for_timeout(100)

        for fname, scene, realm, t, cam, links in shots:
            page.evaluate("""(cfg) => {
                const a = window.AtlasStudio;
                a.setRealm(cfg.realm);
                a.loadScenario(cfg.scene);
                a.setShowLabels(false);
                a.setShowPaths(false);
                a.setShowTerritory(false);
                a.setShowMaterials(false);
                a.setShowLinks(cfg.links);
                if (cfg.cam) {
                    a.setAutoCamera(false);
                    a.setCamera(cfg.cam[0], cfg.cam[1], cfg.cam[2]);
                } else {
                    a.setAutoCamera(true);
                }
                a.setTime(cfg.t);
            }""", {"scene": scene, "realm": realm, "t": t, "cam": list(cam) if cam else None, "links": links})
            stats[fname] = save_canvas_png(page, PROOF / fname)
            print(f"captured {fname}: {stats[fname]}", flush=True)

        # 3. Standalone FX timeline contact sheets via actual Atlas.PrismFX.drawShowcase()
        for fname, sheet in [("fx_contact_sheet.png", "primary"), ("fx_surfaces_sheet.png", "surfaces")]:
            b64_fx = page.evaluate("""(sheetName) => {
                const c = document.createElement('canvas');
                c.width = 1280; c.height = 720;
                const ctx = c.getContext('2d');
                ctx.imageSmoothingEnabled = false;
                if (window.Atlas && window.Atlas.PrismFX && window.Atlas.PrismFX.drawShowcase) {
                    window.Atlas.PrismFX.drawShowcase(ctx, { width: 1280, height: 720, labels: true, sheet: sheetName });
                }
                return c.toDataURL('image/png').split(',')[1];
            }""", sheet)
            (PROOF / fname).write_bytes(base64.b64decode(b64_fx))
            stats[fname] = luma_stats(PROOF / fname)
            print(f"captured {fname}: {stats[fname]}", flush=True)

        # 4. Standalone 3-realm world swatch atlas via actual Atlas.PrismArt.renderSwatchAtlas()
        b64_sw = page.evaluate("""() => {
            const c = document.createElement('canvas');
            c.width = 1280; c.height = 720;
            const ctx = c.getContext('2d');
            ctx.imageSmoothingEnabled = false;
            if (window.Atlas && window.Atlas.PrismArt && window.Atlas.PrismArt.renderSwatchAtlas) {
                window.Atlas.PrismArt.renderSwatchAtlas(ctx, 1280, 720, {});
            }
            return c.toDataURL('image/png').split(',')[1];
        }""")
        (PROOF / "world_swatches.png").write_bytes(base64.b64decode(b64_sw))
        stats["world_swatches.png"] = luma_stats(PROOF / "world_swatches.png")
        print(f"captured world_swatches.png: {stats['world_swatches.png']}", flush=True)

        # 5. Standalone modular architecture showcase across all 3 realms via Atlas.PrismArch
        b64_arch = page.evaluate("""() => {
            const c = document.createElement('canvas');
            c.width = 1280; c.height = 720;
            const ctx = c.getContext('2d');
            ctx.imageSmoothingEnabled = false;
            const PA = window.Atlas.PrismArch;
            ctx.fillStyle = '#120D19';
            ctx.fillRect(0, 0, 1280, 720);
            const realms = ['tide', 'ember', 'star'];
            const facs = [
                { id: 1, mid: '#1B7B58', core: '#3CE09B', hi: '#B0F2D8', midRGB: [27, 123, 88] },
                { id: 2, mid: '#9D2235', core: '#E6465C', hi: '#F5AEB6', midRGB: [157, 34, 53] },
                { id: 4, mid: '#2B5FA1', core: '#5AA4EC', hi: '#B8DCF8', midRGB: [43, 95, 161] }
            ];
            for (let ri = 0; ri < 3; ri++) {
                const r = realms[ri];
                const pal = PA.getPal(r);
                const oy = 12 + ri * 234;
                ctx.fillStyle = r === 'tide' ? '#1E3436' : (r === 'ember' ? '#241B29' : '#111427');
                ctx.fillRect(16, oy, 1248, 222);
                ctx.strokeStyle = pal.jadeDk;
                ctx.lineWidth = 2;
                ctx.strokeRect(16, oy, 1248, 222);
                ctx.save();
                ctx.translate(36, oy + 14);
                ctx.scale(1.85, 1.85);
                ctx.imageSmoothingEnabled = false;
                const fac = facs[ri];
                const structs = [
                    { id: 'w1', type: 'wall', x: 0, y: 1, w: 12, h: 2, owner: fac.id, hp: 400, maxHp: 400 },
                    { id: 'w2', type: 'wall', x: 12, y: 1, w: 2, h: 8, owner: fac.id, hp: 400, maxHp: 400 },
                    { id: 'g1', type: 'gate', x: 12, y: 3, w: 3, h: 5, owner: fac.id, hp: 320, maxHp: 320 },
                    { id: 't1', type: 'tower_ballista', x: 18, y: 2, w: 3, h: 3, owner: fac.id, hp: 480, maxHp: 480, aimRad: 0.35 },
                    { id: 't2', type: 'tower_brazier', x: 23, y: 2, w: 2, h: 2, owner: fac.id, hp: 340, maxHp: 340 },
                    { id: 't3', type: 'tower_spire', x: 27, y: 2, w: 2, h: 2, owner: fac.id, hp: 400, maxHp: 400 },
                    { id: 'h1', type: 'house', x: 32, y: 2, w: 3, h: 3, owner: fac.id, hp: 260, maxHp: 260 },
                    { id: 'h2', type: 'house', x: 37, y: 2, w: 3, h: 3, owner: fac.id, hp: 260, maxHp: 260 },
                    { id: 'h3', type: 'house', x: 42, y: 2, w: 3, h: 3, owner: fac.id, hp: 260, maxHp: 260 },
                    { id: 'h4', type: 'house', x: 47, y: 2, w: 3, h: 3, owner: fac.id, hp: 260, maxHp: 260 },
                    { id: 'k1', type: 'keep', x: 54, y: 0, w: 10, h: 10, owner: fac.id, hp: 900, maxHp: 900 }
                ];
                PA.drawGround(ctx, { type: 'road_slate', x: 0, y: 7, w: 16, h: 3 }, 2.4, r, null);
                PA.drawGround(ctx, { type: 'bridge_stone', x: 18, y: 7, w: 14, h: 3 }, 2.4, r, null);
                PA.drawGround(ctx, { type: 'bridge_wood', x: 34, y: 7, w: 14, h: 3 }, 2.4, r, null);
                for (const s of structs) PA.drawElevated(ctx, s, 2.4, fac, r, structs);
                ctx.restore();
                // Ship hull plating + conduits + thruster strip cleanly separated below bridges
                ctx.save();
                ctx.translate(46, oy + 186);
                PA.drawShipThrusterPlume(ctx, 110, 6, 14, 1.0, 2.4, 1.2, ri === 1 ? 'amber' : 'cyan', r);
                ctx.fillStyle = pal.ink;
                ctx.fillRect(108, -10, 284, 30);
                ctx.fillStyle = pal.shipHull;
                ctx.fillRect(110, -8, 280, 26);
                PA.drawShipHullPanels(ctx, 110, -8, 280, 26, 28, 13 + ri * 7, r);
                PA.drawShipDeckOverlay(ctx, 412, -8, 280, 26, 2.4, r, false);
                ctx.restore();
            }
            return c.toDataURL('image/png').split(',')[1];
        }""")
        (PROOF / "arch_showcase.png").write_bytes(base64.b64decode(b64_arch))
        stats["arch_showcase.png"] = luma_stats(PROOF / "arch_showcase.png")
        print(f"captured arch_showcase.png: {stats['arch_showcase.png']}", flush=True)

        browser.close()

    (PROOF / "luma_stats.json").write_text(json.dumps(stats, indent=2))
    if errors:
        raise RuntimeError(f"Browser errors: {errors[:5]}")
    print("OK all proofs captured:", len(stats))


if __name__ == "__main__":
    main()
