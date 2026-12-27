# Atlas PrismArt API (`src/prism_art.js`)

Portable, deterministic top-down procedural pixel-art terrain, shoreline, hazard flow, and landmark library for Atlas Forge W5 ("Kiln & Tide").

## Module & Portability Contract
- **UMD export**: `window.Atlas.PrismArt` (Browser / Skia global) and `module.exports` (Node.js).
- **Zero external / DOM / network dependencies**: pure Canvas 2D (`fillRect`, `putImageData`, `drawImage`, `save`/`restore`) + `Uint8ClampedArray`. No `document`, `window`, `ctx.filter`, `shadowBlur`, `fetch()`, `Math.random()`, or wall-clock calls.
- **Deterministic**: all cluster variations, terrain transitions, and animation loops are pure functions of `(worldX, worldY, seed, t)`.

## Art Families (`REALMS`)
Shared visual grammar across all three families: upper-left (NW) key light, two-pixel stepped offset cast shadows (`+2, +2` world px), recurring split-lozenge inlays and paired offset notches, black-plum key lines (`#120C18`), restrained jade highlights (`#6EE4D2`), quiet broad fields at map/mid scale, and soot-hugged glowing seams.

| Realm ID | Name | Distinct Palette, Silhouettes & Motion |
|---|---|---|
| `tide` | **Tide March** | Muted celadon terraces (`#254846`, `#50775D`, `#96AE70`), ochre reed fans along marshes/shores, staggered celadon-slate pavers, deep ink-teal water with interrupted scalloped foam and little stepped reflection bars, layered wind-sheared coastal pines. |
| `ember` | **Ember Rift** | Iron-red terraces vs interlocking fractured near-black basalt (`#241B29`, `#482431`, `#88382B`), angular crust tongues, soot-hugged glowing orange seams (`#EF6426`, `#FFBF55`), slow crossing molten flows with quiet hot interior and embers at lips, gnarled charred ironbark snags. |
| `star` | **Star Salt** | Cold deep midnight void (`#111427`, `#302955`), beveled silver-lilac mineral plates (`#8983AC`), split elongated crystal shards & spire groves, floating broken shelf edges with detached void chips, jade (`#6EE4D2`) split-lozenge inlays, thin slow stellar wisps in dark void. |

## Exported API

### Constants & Resolution
- `CELL_PX` (`8`): virtual world pixels per cell.
- `REALMS`: `['tide', 'ember', 'star']`.
- `REALM_META`: metadata per realm (`id`, `name`, `subtitle`, `backdropHex`, `minimapBgHex`, `keylineHex`, `highlightHex`, `swatches`).
- `resolveRealm(name) -> 'tide' | 'ember' | 'star'`: normalizes aliases (`tide_march` -> `tide`, `ember_rift`/`kiln` -> `ember`, `star_salt`/`salt`/`void` -> `star`), defaults to `'tide'`.
- `getBackdropColor(realm) -> string`: canvas / minimap backdrop hex.
- `getTerrainPalette(realm, tid) -> { overviewRGB, palHex, palRGB, keylineRGB, accentRGB }`.

### In-Game Renderer Hooks
All terrain hooks honor optional `opts.hasModOverrides`, `opts.terrainPalettes`, `opts.overriddenTids`, and `opts.magmaStops` so data-only mod packs (e.g. `packs/frost_iron_pack.json`) preserve full visual override compatibility.

1. **`computeOverviewPixel(world, x, y, realm, opts) -> [r, g, b]`**
   - Macro map LOD (`1024x512`, 1 px/cell): broad quiet terraced fields with smooth macro shading, chunky contour mountain/woodland silhouettes, dark plum coastlines, floating shelf rims, and soot-hugged hazard rifts.
2. **`bakeTerrainChunk(ctx, imgData, world, cx, cy, chunkCells, realm, opts) -> boolean`**
   - Bakes a `chunkCells x chunkCells` (`64x64` = `512x512` world px) terrain chunk.
   - Pass 1 writes sculpted surfaces (6 deterministic world-coord cluster variants per terrain, 4 value tiers, continuous interlocking basalt/mineral slabs, neighbor-aware stepped transitions, broken shelf edges, terrace cliff drops, 2px stepped offset cast shadows, staggered pavers, split-lozenge inlays, paired offset notches) into `imgData` and blits via `ctx.putImageData`.
   - Pass 2 draws grounded trees (organic clustered groves with negative space), ochre reed fans, elongated crystal shards, sculpted mountain contours, monoliths, and realm-cohesive resource deposits onto `ctx`.
3. **`renderHazardFlows(ctx, world, t, cMinX, cMinY, cMaxX, cMaxY, zoom, realm, opts) -> void`**
   - Renders `tid === 14` molten/rift flows with slow crossing diagonal currents, angular crust tongues, quiet hot interiors, and coherent lip embers.
   - Supports optional `opts.scratch.ensure(w, h)` offscreen `ImageData` buffer OR seam-free pure Canvas 2D horizontal run-length batched `fillRect` (Skia-safe, zero cell-grid hairline seams at any zoom).
4. **`renderShorelinesAndWater(ctx, world, t, cMinX, cMinY, cMaxX, cMaxY, zoom, realm, opts) -> void`**
   - Live coherent sim-time animation pass adapting density across mid vs near `zoom`: interrupted scalloped foam & stepped reflection bars (`tide`), quenched-brine ripples & volcanic fissure vents (`ember`), floating detached shelf chips, thin slow stellar wisps & jade resonance glints (`star`), plus live shimmering crystal shards (`opts.drawCrystals !== false`).
5. **`renderMacroAnimated(ctx, world, t, zoom, realm, lavaCells, opts) -> void`**
   - Quiet macro-LOD animation pass (restrained soot-hugged core pulses and sparse sea bars / void wisps).

### Direct Specimen & Swatch Hooks
- `drawTree(ctx, xPx, yPx, realm, variant, scale, zoom)`
- `drawReedFan(ctx, xPx, yPx, variant, swayDx)`
- `drawCrystalShard(ctx, xPx, yPx, realm, variant, pulse)`
- `drawLandmark(ctx, xPx, yPx, kind, realm, seed, zoom)` (`kind`: `'mountain'`, `'monolith'`, `'cairn'`, `'reed_cluster'`, `'crystal_cluster'`, or numeric resource id `1..7`)
- `renderSwatchAtlas(ctx, width, height, opts)`: renders the unified 3-realm swatch & near/mid/map LOD proof sheet using the real runtime hooks.

## Offline Verification & Self-Contained Atlases
Run `node tools/gen_prism_art.js` (zero external dependencies) to regenerate and verify:
- `art/prism_art_atlas.png` (`1280x720` side-by-side 3-realm atlas)
- `art/prism_tide_march.png`, `art/prism_ember_rift.png`, `art/prism_star_salt.png` (`768x432` per-realm real `WorldGen` chunk + macro map hero boards)
