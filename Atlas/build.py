#!/usr/bin/env python3
"""
build.py — Reproducible offline builder for Ashen Gorge Atlas.

Reads:
  - Approved read-only Neon W1 sprite sheets in ../neon/project/assets/
  - Modular JS/CSS/HTML sources in ./src/
  - Example data-only mod pack ./packs/frost_iron_pack.json

Produces:
  - ./dist/Atlas.html  (single self-contained offline HTML file, zero fetch(),
                        zero external CDN/network, zero bundler!)
  - ./src/index.html   (optional readable modular dev build loading ../neon assets via relative paths)
"""
import base64
import json
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
NEON_ASSETS = os.path.normpath(os.path.join(ROOT, "..", "neon", "project", "assets"))
SRC_DIR = os.path.join(ROOT, "src")
DIST_DIR = os.path.join(ROOT, "dist")
PACK_PATH = os.path.join(ROOT, "packs", "frost_iron_pack.json")

SPRITE_FILES = [
    "towers_sheet.png",
    "ballista_sheet.png",
    "anim_braziers.png",
    "anim_crystals.png",
    "anim_gears.png",
    "anim_pennants.png",
    "anim_splash.png",
    "tiles_terrain.png",
    "tiles_roads.png",
    "lava_crust.png",
]

JS_ORDER = [
    "catalog.js",
    "materials.js",
    "schema.js",
    "world_gen.js",
    "orbital_gen.js",
    "mod_loader.js",
    "scenarios.js",
    "sim.js",
    "editor.js",
    "prism_art.js",
    "prism_fx.js",
    "prism_arch.js",
    "renderer_forge.js",
    "renderer.js",
    "ui.js",
]

def load_text(p):
    with open(p, "r", encoding="utf-8") as f:
        return f.read()

def build():
    os.makedirs(DIST_DIR, exist_ok=True)
    tmpl = load_text(os.path.join(SRC_DIR, "index.template.html"))
    css = load_text(os.path.join(SRC_DIR, "ui.css"))
    sample_mod = json.loads(load_text(PACK_PATH))

    # Encode actual approved W1 PNG sprite sheets into lossless base64 data URIs
    asset_uris = {}
    total_png_bytes = 0
    for fn in SPRITE_FILES:
        fp = os.path.join(NEON_ASSETS, fn)
        if not os.path.exists(fp):
            raise FileNotFoundError(f"Missing Neon W1 asset: {fp}")
        with open(fp, "rb") as f:
            raw = f.read()
        total_png_bytes += len(raw)
        key = os.path.splitext(fn)[0]
        b64 = base64.b64encode(raw).decode("ascii")
        asset_uris[key] = f"data:image/png;base64,{b64}"

    lantern = json.loads(load_text(os.path.join(ROOT,'examples','lantern.json')))
    assets_js = (
        "<script>\n"
        "window.ATLAS_EMBEDDED_ASSETS = " + json.dumps(asset_uris) + ";\n"
        "window.ATLAS_LANTERN = " + json.dumps(lantern).replace("<", "\\u003c") + ";\n"
        "window.ATLAS_SAMPLE_MOD = " + json.dumps(sample_mod) + ";\n"
        "</script>"
    )

    js_chunks = []
    for name in JS_ORDER:
        fp = os.path.join(SRC_DIR, name)
        if not os.path.exists(fp):
            raise FileNotFoundError(f"Missing source module: {fp}")
        code = load_text(fp)
        # Safety check: prevent any accidental </script> breakout inside inline JS
        code = code.replace("</script>", "<\\/script>")
        js_chunks.append(f"<script>/* === {name} === */\n{code}\n</script>")

    html = tmpl
    html = html.replace("<!-- ATLAS_CSS -->", f"<style>\n{css}\n</style>")
    html = html.replace("<!-- ATLAS_ASSETS -->", assets_js)
    html = html.replace("<!-- ATLAS_SCRIPTS -->", "\n".join(js_chunks))

    out_dist = os.path.join(DIST_DIR, "Atlas.html")
    with open(out_dist, "w", encoding="utf-8") as f:
        f.write(html)

    # Verify zero fetch() or external URLs in runtime scripts
    for name in JS_ORDER:
        code = load_text(os.path.join(SRC_DIR, name))
        if "fetch(" in code:
            print(f"WARNING: fetch( found in {name}", file=sys.stderr)

    print(f"Built {out_dist} ({len(html):,} bytes; embedded {len(SPRITE_FILES)} W1 PNG sheets = {total_png_bytes:,} raw bytes)")

if __name__ == "__main__":
    build()
