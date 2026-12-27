# Data-Only Mod Packs & Optional Trusted Extensions

Ashen Gorge Atlas supports declarative, data-only JSON mod packs (`schema: "ashen-atlas-mod/v1"`). Mod packs are **strictly validated** by `src/mod_loader.js` and `node cli.js mod-check <pack.json>`:

- **ZERO `eval()`**, **ZERO `new Function()`**, **ZERO `<script>` tags**, **ZERO prototype keys (`__proto__`, `constructor`, `prototype`)**.
- Allowed declarative top-level keys only: `schema`, `id`, `name`, `version`, `author`, `description`, `paletteOverrides`, `factions`, `spriteMatrices`, `items`, `recipes`, `particles`, `structures`.

## What a Data-Only Mod Pack Can Change

1. **`paletteOverrides`**: Override any of the 16 terrain biome color ramps (`2..8` hex/rgba colors per terrain key).
2. **`factions`**: Add or restyle faction names, pixel marker colors (`edge`, `mid`, `core`, `hi`), and territory wash `territory`.
3. **`spriteMatrices`**: Supply `2x2` to `32x32` crisp pixel-art matrices (`{ w, h, palette, rows }`) rendered onto offscreen canvases as badges/insignias/overlays.
4. **`items` & `recipes`**: Register new raw or crafted materials and crafting recipes (usable in both browser Craft tab and `cli.js apply --mod ...`).
5. **`particles`**: Tune ash/smoke color, opacity, density, speed, and volcanic ember hot/cool colors, density, and speed.

## Bundled Example

See [`packs/frost_iron_pack.json`](../packs/frost_iron_pack.json). Test it in CLI:

```bash
node cli.js mod-check packs/frost_iron_pack.json
```

Or click **Mod → Toggle Frost & Iron Pack** inside `dist/Atlas.html` to visibly transform palettes, Frostguard colors, Starsteel crafting recipe, banner insignia matrix, and embers in real time.

## Optional Trusted Local Extensions (Guidance Only)

Atlas deliberately does **not** load executable plugins automatically. If a studio builds a trusted local fork requiring custom simulation rules or Canvas shaders:
1. Keep experimental scripts in a separate git branch outside user scene/mod folders.
2. Add the script explicitly inside `JS_ORDER` in `build.py` so builds remain reproducible and auditable.
3. Preserve `Schema.validateScene` compatibility so scenes stay portable across standard offline builds.
