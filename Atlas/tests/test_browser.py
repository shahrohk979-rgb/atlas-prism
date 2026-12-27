#!/usr/bin/env python3
"""
tests/test_browser.py — Real offline browser verification on dist/Atlas.html (file://).
Verifies:
  - Opens cleanly via file:// with ZERO network requests and ZERO console/page errors
  - Canvas renders non-blank pixels across both continents (overview) and close battle
  - Scenario switcher loads all 4 scenarios cleanly
  - Toggle Frost & Iron data-only mod pack changes active canvas pixels
  - JSON batch command entry applies valid ops and rejects invalid ops without crashing
"""
import os
import sys
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST_HTML = os.path.join(ROOT, "dist", "Atlas.html")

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

        # Verify canvas non-blank & UI rendered
        sc_list = page.evaluate("() => window.AtlasStudio.listScenarios().map(s => s.id)")
        assert len(sc_list) >= 4, f"Expected >=4 scenarios, got {sc_list}"

        b_base = page.locator("#stage-canvas").screenshot()
        assert len(b_base) > 5000, f"Overview screenshot suspiciously small: {len(b_base)}"

        # Switch scenario & jump time
        for sid in sc_list:
            loaded = page.evaluate(f"() => window.AtlasStudio.loadScenario('{sid}')")
            assert loaded == sid
        summary = page.evaluate("() => window.AtlasStudio.setTime(6.0)")
        assert summary["t"] >= 5.9

        # Test mod toggle changes rendered pixels
        page.evaluate("() => { window.AtlasStudio.loadScenario('lava_bridge_battle'); window.AtlasStudio.setCamera(692, 286, 1.5); window.AtlasStudio.setTime(4.0); }")
        before_mod = page.locator("#stage-canvas").screenshot()
        page.evaluate("() => window.AtlasStudio.enableSampleMod(true)")
        after_mod = page.locator("#stage-canvas").screenshot()
        assert before_mod != after_mod, "Enabling Frost & Iron mod pack did not visually alter canvas!"

        # Test JSON Batch ops valid + invalid inside real UI
        ok_res = page.evaluate("() => window.AtlasStudio.applyOps([{op:'place_structure', id:'ui_test_flag', type:'flag', x:652, y:266, owner:'emerald'}])")
        assert ok_res["ok"] is True
        bad_res = page.evaluate("() => window.AtlasStudio.applyOps([{op:'place_structure', id:'bad', type:'bogus', x:-9, y:-9, owner:'none'}])")
        assert bad_res["ok"] is False and len(bad_res["errors"]) >= 1

        stats = page.evaluate("() => window.AtlasStudio.getRendererStats()")
        browser.close()

    assert not external_reqs, f"OFFLINE VIOLATION: external network requests made: {external_reqs}"
    assert not page_errors, f"Page errors: {page_errors}"
    assert not console_errors, f"Console errors: {console_errors}"
    print(f"PASS browser offline test: {len(sc_list)} scenarios, zero network reqs, zero errors, mod pixel diff verified, renderer stats={stats}")

if __name__ == "__main__":
    main()
