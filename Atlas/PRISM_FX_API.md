# Atlas.PrismFX API (`src/prism_fx.js`)

Standalone, deterministic pixel war-film VFX library for **Atlas Forge W5 ("Kiln & Tide")**.

- **Module export**: UMD (`window.Atlas.PrismFX` in browser, `module.exports` in Node.js).
- **Portability**: Pure Canvas 2D API only (`fillRect`, `save`/`restore`, `globalAlpha`, optional clipped polygon `beginPath`/`moveTo`/`lineTo`/`closePath`/`fill` for `impact_pulse` interior wash). Zero DOM/window/document dependencies, zero `ctx.filter`, zero `shadowBlur`, zero gradients, zero `ctx.arc()`, zero `ctx.fillText()`/`ctx.font` (uses built-in portable 3×5 bitmap font for labels and `×N` badges so Skia and Chrome match bit-for-bit).
- **Determinism**: Zero `Math.random`, `Date.now`, or `performance.now`. All variation hashes from `seed` and inputs via 32-bit integer mixing (`mix32`).
- **Art grammar**: Upper-left shared light, two-pixel stepped offset shadows, black plum key lines (`#170F1C`), jade highlights (`#6EE4D2`), split lozenge inlays, paired offset notches, rare 1–2 px focal glints at peak strike only, zero circular outlines or universal radial bursts.
- **Draw bounds**: Strictly bounded per call (`144` standard FX, `240` large breach/pulse/capture/mass-death).

## Core Entry Point

```js
const { draws, phase } = Atlas.PrismFX.sample(ctx, {
  type,            // FX key (see list below)
  x, y,            // World px by default (pxSpace: true); set pxSpace: false to pass cell coords
  pxSpace: true,   // Optional, default true for sample()
  cellPx: 8,       // Optional when pxSpace is false
  age,             // Seconds; negative age or phase: 'anticipation' renders windup telegraph
  maxAge,          // Optional lifetime override (defaults per type)
  anticipationAge, // Optional negative-age window (default 0.22s)
  persistResidue,  // Optional: keep settled residue after age > maxAge
  seed,            // Number or string deterministic seed
  dirX, dirY,      // Optional direction vector (falls back deterministically from seed)
  angle,           // Optional angle in radians if dirX/dirY omitted
  surface,         // 'stone'|'wet'|'water'|'wood'|'steel'|'metal'|'hull'|'glass'|'molten'|'lava'|'soil'|'vacuum'|'salt'
  cause,           // 'melee'|'bolt'|'lava'|'pulse'|'vacuum'|'fire'|'heat'|'steel'
  intensity,       // 0.25..2.5 (default 1.0)
  count,           // Casualty/shard count (default 1; death count >= 2 selects mass death)
  zoom,            // Screen px per world px (macro LOD < 0.32 adapts step & silhouette weight)
  pxScale,         // Optional integer pixel grid scale (default auto 1 mid/close, 2 macro)
  realm,           // 'tide'|'ember'|'star'|'neutral'
  color, dark, hi, // Optional faction/override colors
  radius,          // World px radius for capture / impact_pulse
  rays,            // Optional wall-shielded ray array [{ angle, dist (px), blocked }] for impact_pulse
  alpha,           // Optional overall alpha multiplier
  inPlace          // For 'bolt': true keeps projectile centered at (x, y)
});
```

Returns `{ draws: number, phase: 'anticipation' | 'strike' | 'decay' | 'residue' | 'done' }`.

## Event & FX Types

| Type | Aliases | Asymmetric Silhouette & Timing |
|---|---|---|
| `blade` | `spark`, `melee` | Drawn-back jade notch -> paired angled sweeping wedge chips -> tangent sparks -> twin diagonal notch scar |
| `bolt` | — | Tapered asymmetric quarrel tracer, barbed iron arrowhead, paired chevron fletching notches, cooling ember tail |
| `bolt_impact` | — | Perpendicular anvil T-flare, forward punch wedge, lodged shaft stub, surface-specific spall |
| `breach` | `heavy` | Trembling fracture hairline -> heavy staggered slabs + asymmetric terraced dust fan -> fissure rubble pile |
| `hit_surface` | — | `stone` angular mineral chips, `wet` skewed crown splash + scalloped broken foam arcs, `wood` long grain splinters, `steel` kinked ricochet needles, `glass`/`salt` split lozenge shards, `molten` viscous crust globs |
| `splash_water` | — | Asymmetric directional water crown + interrupted scalloped foam strips (no concentric rings) |
| `splash_wake` | — | Paired V-chevron stepped foam ribbons behind boat |
| `splash_lava` | `lava_sink` | Soot-hugging obsidian rim + unequal molten tongues + heavy cooling droplets |
| `death_single` | `death` (`count<2`) | Knockback slash + small cause-coded chips + grounded paired-notch mark |
| `death_mass` | `casualty_cluster`, `death` (`count>=2`) | Wide soot bank + sweeping clash arcs + staggered fallen cluster + mast + carved tally pips |
| `commander_down` | — | Shattered split-lozenge standard separating apart + tall soot spire + snapped mast |
| `vapor_molten` | `steam` | S-curved rising terraced vapor plume with cool slate shadow, molten rim glow bounce, quench crust teeth |
| `electrical` | `power_change` | Jagged orthogonal Manhattan staircase arc with paired fork notches & split-lozenge cap |
| `vacuum` | — | Implosive inward-sheared corner L-brackets collapsing to void slit -> cold needle rebound -> frost-pit scar |
| `impact_pulse` | — | Stepped polygonal shockfront (uses wall-shielded `rays` with amber deflection wedges when provided, clipped octagon otherwise) |
| `capture` | — | Expanding corner-bracketed territorial stamp + diamond echo + split-lozenge center (bold at macro zoom) |
| `thruster` | — | Asymmetric stepped chevron exhaust plume + cyclic shock lozenge + slag ticks |
| `knockoff` | — | Curved trajectory notch arc + tumbling ember ticks |
| `fire` | — | Soot-rimmed flickering stepped flame |
| `debris_shard` | — | Oriented faceted shard matching `frame.materials.debris` (`mat`: wood/stone/glass/steel) |
| `death_trace` | — | Grounded battlefield residue scar matching `frame.deathTraces` + portable bitmap `XN` badge |
| `death_particle` | — | Cause-coded keyed chip for `frame.deathParticles` |

## Frame / Sim Convenience Adapters

All adapters accept real `sim.js` / `materials.js` cell-coordinate objects and multiply by `opts.cellPx || 8` automatically (or honor `opts.pxSpace === true`):

- `drawImpact(ctx, imp, opts)` — `frame.impacts[]` (`kind: 'spark' | 'bolt' | 'breach'`)
- `drawSplash(ctx, sp, opts)` — `frame.splashes[]` (`kind: 'water' | 'wake' | 'lava'`)
- `drawBolt(ctx, b, opts)` — `frame.bolts[]` (supports both `{ dirX, dirY }` and `{ vx, vy }`)
- `drawCapture(ctx, cap, opts)` — `frame.captures[]`
- `drawPulse(ctx, pulse, opts)` — `frame.materials.activePulses[]` (scales `rays[].dist` cleanly)
- `drawSteam(ctx, s, opts)` — `frame.materials.steam[]`
- `drawDebris(ctx, d, opts)` — `frame.materials.debris[]`
- `drawDeathTrace(ctx, tr, opts)` — `frame.deathTraces[]`
- `drawDeathParticle(ctx, pt, opts)` — `frame.deathParticles[]`
- `drawThruster(ctx, x, y, len, halfH, opts)` — canvas px coordinates
- `drawEvent(ctx, ev, simTime, opts)` — `frame.events[]` (`breach`, `capture`, `casualty_cluster`, `commander_down`, `knockoff`, `lava_sink`, `impact_pulse`, `power_change`, `fire`, `state_transition`)

## Independent Contact Sheet Showcase

```js
const stats = Atlas.PrismFX.drawShowcase(ctx, {
  width: 1280,
  height: 720,
  sheet: 'primary', // 'primary' (12 rows) | 'extra' (6 rows) | 'surfaces' (6 rows) | 'all' (18 rows)
  realm: undefined, // optional override: 'tide' | 'ember' | 'star' | 'neutral'
  labels: true,     // built-in 3x5 bitmap font labels
  pxScale: undefined // auto: 2 for <=6 rows, 1 otherwise
});
// -> { totalDraws, rows, cols }
```

Every cell calls the exact same `sample()` pipeline at contact ages `ANTICIPATE`, `STRIKE`, `SPREAD`, `DECAY`, `LATE`, `RESIDUE` over a shared origin crosshair grid.

## Constants

- `CELL_PX` (`8`)
- `EVENTS`, `SURFACES`, `REALMS`
- `PALETTE`
- `hashSeed(seed)`
