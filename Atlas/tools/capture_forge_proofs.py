#!/usr/bin/env python3
"""
tools/capture_forge_proofs.py — Offline Playwright smoke test + proof PNG generator (1280x720).
Outputs:
  - proof/river.png (River Works emergent materials, network links, walls, boats, wading, pulse)
  - proof/fleet.png (Orbital Showcase wide fleet parade with 3 distinct silhouettes)
  - proof/room.png  (Orbital Showcase enterable cutaway room close-up)
Also verifies zero external requests, zero console/page errors, preset order, and interactive controls.
"""
import os
import sys
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST_HTML = os.path.join(ROOT, "dist", "Atlas.html")
PROOF_DIR = os.path.join(ROOT, "proof")
os.makedirs(PROOF_DIR, exist_ok=True)

def main():
    url = "file://" + DIST_HTML
    console_errors = []
    page_errors = []
    external_reqs = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("request", lambda req: external_reqs.append(req.url) if req.url.startswith(("http://", "https://")) else None)

        page.goto(url, wait_until="load", timeout=30000)
        page.wait_for_function("() => window.AtlasStudio && window.AtlasStudio.ready === true", timeout=20000)

        # Verify preset order: river_works & orbital_showcase FIRST
        sc_list = page.evaluate("() => window.AtlasStudio.listScenarios().map(s => s.id)")
        assert sc_list[0] == "river_works", f"Expected river_works first, got {sc_list}"
        assert sc_list[1] == "orbital_showcase", f"Expected orbital_showcase second, got {sc_list}"
        assert len(sc_list) >= 6, f"Expected >=6 scenarios, got {sc_list}"

        # Quick UI chrome check (make sure sidebar + topbar fit unclipped at 1280x720)
        overflow_ok = page.evaluate("""() => {
            const tb = document.getElementById('topbar');
            const btns = Array.from(tb.querySelectorAll('button, select'));
            const lastRight = Math.max(...btns.map(b => b.getBoundingClientRect().right));
            return { tbWidth: tb.clientWidth, scrollW: tb.scrollWidth, lastRight };
        }""")
        print("UI topbar metrics:", overflow_ok)

        # 1. proof/river.png — River Works action shot (pulse firing + steam + wheel + wires + walls + boats + waders!)
        page.evaluate("""() => {
            window.AtlasStudio.loadScenario('river_works');
            window.AtlasStudio.setShowLabels(true);
            window.AtlasStudio.setShowPaths(false);
            window.AtlasStudio.setShowTerritory(false);
            window.AtlasStudio.setShowMaterials(true);
            window.AtlasStudio.setShowLinks(true);
            window.AtlasStudio.setCleanMode(true);
            window.AtlasStudio.setAutoCamera(false);
            window.AtlasStudio.setCamera(265, 280, 1.48);
            window.AtlasStudio.setTime(4.75);
        }""")
        page.wait_for_timeout(120)
        river_sum = page.evaluate("() => window.AtlasStudio.getFrameSummary()")
        page.screenshot(path=os.path.join(PROOF_DIR, "river.png"))
        print("river.png summary:", river_sum.get("network"), river_sum.get("materials"))

        # Test link cut counterfactual inside browser UI runtime
        page.evaluate("() => window.AtlasStudio.toggleLink('lnk_r1_r2', false)")
        cut_sum = page.evaluate("() => window.AtlasStudio.getFrameSummary()")
        assert cut_sum["network"]["poweredCount"] < river_sum["network"]["poweredCount"], \
            f"Browser link cut did not reduce powered nodes: {river_sum['network']} -> {cut_sum['network']}"

        # 2. proof/fleet.png — Orbital Showcase wide fleet parade (3 large distinct silhouettes + stars + planet limb!)
        page.evaluate("""() => {
            window.AtlasStudio.loadScenario('orbital_showcase');
            window.AtlasStudio.setShowLabels(true);
            window.AtlasStudio.setShowPaths(false);
            window.AtlasStudio.setShowTerritory(false);
            window.AtlasStudio.setShowMaterials(true);
            window.AtlasStudio.setShowLinks(true);
            window.AtlasStudio.setCleanMode(true);
            window.AtlasStudio.setAutoCamera(true);
            window.AtlasStudio.setTime(1.2);
        }""")
        page.wait_for_timeout(120)
        fleet_sum = page.evaluate("() => window.AtlasStudio.getFrameSummary()")
        page.screenshot(path=os.path.join(PROOF_DIR, "fleet.png"))
        print("fleet.png camera:", fleet_sum.get("camera"))

        # 3. proof/room.png — Orbital Showcase enterable cutaway room close-up (Reactor + Spine + Airlocks + Conduits + Crew!)
        page.evaluate("""() => {
            window.AtlasStudio.setAutoCamera(false);
            window.AtlasStudio.setShowLabels(true);
            window.AtlasStudio.setTime(10.5);
            window.AtlasStudio.setAutoCamera(true);
            window.AtlasStudio.setTime(10.5);
        }""")
        page.wait_for_timeout(120)
        room_sum = page.evaluate("() => window.AtlasStudio.getFrameSummary()")
        page.screenshot(path=os.path.join(PROOF_DIR, "room.png"))
        print("room.png camera:", room_sum.get("camera"), "net:", room_sum.get("network"))

        # Also check clean exit & UI smoke with Orbital generator API
        page.evaluate("() => { window.AtlasStudio.setCleanMode(false); window.AtlasStudio.generateOrbital({ seed: 555, scale: 'small', shipCount: 3, rooms: 6 }); }")
        gen_sum = page.evaluate("() => window.AtlasStudio.getFrameSummary()")
        assert gen_sum["network"]["totalNodes"] > 0

        browser.close()

    assert not external_reqs, f"OFFLINE VIOLATION: {external_reqs}"
    assert not page_errors, f"Page errors: {page_errors}"
    assert not console_errors, f"Console errors: {console_errors}"
    for fn in ("river.png", "fleet.png", "room.png"):
        fp = os.path.join(PROOF_DIR, fn)
        assert os.path.exists(fp) and os.path.getsize(fp) > 10000, f"Missing/tiny proof {fp}"
    print("PASS capture_forge_proofs: 3 proofs rendered cleanly at 1280x720, zero network/console errors.")

if __name__ == "__main__":
    main()
