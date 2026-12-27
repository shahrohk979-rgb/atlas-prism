/**
 * src/scenarios.js — Four genuinely different authored war-film scenarios
 * spanning BOTH continents (Vaelora & Khar-Vesh). Zero autonomous AI.
 *
 * Scenarios:
 *   1. showcase_grand     — 20s sweeping two-continent film: wide establishing view ->
 *                           Sable Ford river ambush -> Ashen Gorge lava bridge battle &
 *                           knock-offs -> Fort Magma citadel turnover held wide!
 *   2. lava_bridge_battle — Dramatic dual-bridge assault across Ashen Gorge with rotating
 *                           ballistas, fiery bolts, knock-off falls into living magma,
 *                           and splashes on both Stone & Chain Timber bridges!
 *   3. citadel_turnover   — Siege of Fort Magma held wide so breach, banner flips, and
 *                           overview territory turnover read unmistakably!
 *   4. river_ambush       — Verdant Delta / Sable Ford crossing on western Vaelora where
 *                           an Amber column crosses a shallow ford into an Emerald ambush!
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'), require('./schema.js'), require('./orbital_gen.js'), require('../examples/lantern.json'));
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.Scenarios = factory(root.Atlas.Catalog, root.Atlas.Schema, root.Atlas.OrbitalGen, root.ATLAS_LANTERN);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cat, Schema, OrbitalGen, lantern) {
  'use strict';

  /** Shared architectural set-pieces across scenarios (anchored to exact world_gen landmarks) */
  function buildAshenGorgeStructures(keepOwner) {
    const kOw = keepOwner === undefined ? 2 : keepOwner;
    return [
      // West approach cobble road & ruined Emerald gate markers
      { id: 'west_road_main',  type: 'road',          x: 626, y: 267, w: 42, h: 3, owner: 1, hp: 200, maxHp: 200, facing: 0 },
      { id: 'west_road_spur',  type: 'road',          x: 632, y: 270, w: 4,  h: 72, owner: 1, hp: 200, maxHp: 200, facing: 90 },
      { id: 'west_road_low',   type: 'road',          x: 632, y: 341, w: 33, h: 3, owner: 1, hp: 200, maxHp: 200, facing: 0 },
      { id: 'west_ruin_n',     type: 'tower_ruin',    x: 630, y: 260, w: 2,  h: 2, owner: 1, hp: 280, maxHp: 280, facing: 0 },
      { id: 'west_ruin_s',     type: 'tower_ruin',    x: 630, y: 274, w: 2,  h: 2, owner: 1, hp: 280, maxHp: 280, facing: 0 },
      { id: 'west_brazier_n',  type: 'tower_brazier', x: 660, y: 261, w: 2,  h: 2, owner: 1, hp: 340, maxHp: 340, facing: 0 },
      { id: 'west_brazier_s',  type: 'tower_brazier', x: 660, y: 273, w: 2,  h: 2, owner: 1, hp: 340, maxHp: 340, facing: 0 },
      { id: 'west_flag_main',  type: 'flag',          x: 644, y: 263, w: 1,  h: 1, owner: 1, hp: 140, maxHp: 140, facing: 0 },

      // Dual bridges spanning the molten Ashen Gorge!
      { id: 'main_stone_bridge', type: 'bridge_stone', x: 666, y: 266, w: 48, h: 5, owner: kOw, hp: 900, maxHp: 900, facing: 0 },
      { id: 'chain_wood_bridge', type: 'bridge_wood',  x: 664, y: 340, w: 36, h: 4, owner: kOw, hp: 520, maxHp: 520, facing: 0 },
      { id: 'east_road_main',    type: 'road_slate',   x: 714, y: 267, w: 30, h: 3, owner: kOw, hp: 260, maxHp: 260, facing: 0 },
      { id: 'east_road_low',     type: 'road_slate',   x: 700, y: 341, w: 36, h: 3, owner: kOw, hp: 260, maxHp: 260, facing: 0 },

      // Outpost guarding lower timber chain bridge
      { id: 'outpost_ballista', type: 'tower_outpost', x: 706, y: 332, w: 3, h: 3, owner: kOw, hp: 760, maxHp: 760, facing: 195 },
      { id: 'outpost_spire',    type: 'tower_spire',   x: 718, y: 344, w: 2, h: 2, owner: kOw, hp: 400, maxHp: 400, facing: 180 },
      { id: 'outpost_flag',     type: 'flag',          x: 703, y: 337, w: 1, h: 1, owner: kOw, hp: 140, maxHp: 140, facing: 180 },

      // Fort Magma — Crimson Citadel Courtyard & Walls
      { id: 'fm_wall_n',   type: 'wall',        x: 734, y: 242, w: 50, h: 2, owner: kOw, hp: 480, maxHp: 480, facing: 0 },
      { id: 'fm_wall_s',   type: 'wall',        x: 734, y: 292, w: 50, h: 2, owner: kOw, hp: 480, maxHp: 480, facing: 0 },
      { id: 'fm_wall_e',   type: 'wall',        x: 782, y: 244, w: 2,  h: 48, owner: kOw, hp: 480, maxHp: 480, facing: 90 },
      { id: 'fm_wall_wn',  type: 'wall',        x: 734, y: 244, w: 2,  h: 18, owner: kOw, hp: 420, maxHp: 420, facing: 180 },
      { id: 'fm_wall_ws',  type: 'wall',        x: 734, y: 274, w: 2,  h: 18, owner: kOw, hp: 420, maxHp: 420, facing: 180 },
      { id: 'fm_gate',     type: 'gate',        x: 732, y: 266, w: 3,  h: 5, owner: kOw, hp: 320, maxHp: 320, facing: 180 },
      { id: 'fm_cn_nw',    type: 'wall_corner', x: 732, y: 240, w: 3,  h: 3, owner: kOw, hp: 560, maxHp: 560, facing: 180 },
      { id: 'fm_cn_ne',    type: 'wall_corner', x: 781, y: 240, w: 3,  h: 3, owner: kOw, hp: 560, maxHp: 560, facing: 0 },
      { id: 'fm_cn_se',    type: 'wall_corner', x: 781, y: 291, w: 3,  h: 3, owner: kOw, hp: 560, maxHp: 560, facing: 90 },
      { id: 'fm_cn_sw',    type: 'wall_corner', x: 732, y: 291, w: 3,  h: 3, owner: kOw, hp: 560, maxHp: 560, facing: 180 },

      // Gatehouse Twin Ballista Towers firing down Main Stone Bridge
      { id: 'gate_bal_n',  type: 'tower_ballista', x: 726, y: 256, w: 3, h: 3, owner: kOw, hp: 480, maxHp: 480, facing: 175 },
      { id: 'gate_bal_s',  type: 'tower_ballista', x: 726, y: 276, w: 3, h: 3, owner: kOw, hp: 480, maxHp: 480, facing: 185 },
      { id: 'outer_brz_n', type: 'tower_brazier',  x: 758, y: 240, w: 2, h: 2, owner: kOw, hp: 340, maxHp: 340, facing: 270 },
      { id: 'outer_brz_s', type: 'tower_brazier',  x: 758, y: 292, w: 2, h: 2, owner: kOw, hp: 340, maxHp: 340, facing: 90 },
      { id: 'outer_bal_e', type: 'tower_ballista', x: 780, y: 266, w: 2, h: 2, owner: kOw, hp: 480, maxHp: 480, facing: 0 },

      // Grand Keep & Banners
      { id: 'fort_magma_keep', type: 'keep', x: 750, y: 258, w: 14, h: 14, owner: kOw, hp: 900, maxHp: 900, facing: 180, label: 'Fort Magma' },
      { id: 'keep_flag_w',     type: 'flag', x: 744, y: 264, w: 1,  h: 1,  owner: kOw, hp: 140, maxHp: 140, facing: 180 },
      { id: 'keep_flag_n',     type: 'flag', x: 766, y: 249, w: 1,  h: 1,  owner: kOw, hp: 140, maxHp: 140, facing: 0 },
      { id: 'courtyard_brz',   type: 'tower_brazier', x: 742, y: 276, w: 2, h: 2, owner: kOw, hp: 340, maxHp: 340, facing: 180 }
    ];
  }

  function buildVaeloraStructures() {
    return [
      // Sable Ford road network & western outpost village
      { id: 'v_road_w',      type: 'road',       x: 152, y: 272, w: 94, h: 3, owner: 1, hp: 180, maxHp: 180, facing: 0 },
      { id: 'v_road_e',      type: 'road',       x: 268, y: 272, w: 92, h: 3, owner: 1, hp: 180, maxHp: 180, facing: 0 },
      { id: 'v_road_s',      type: 'road',       x: 214, y: 275, w: 3,  h: 64, owner: 1, hp: 180, maxHp: 180, facing: 90 },
      // Oldwatch Ruins hamlet
      { id: 'oldwatch_keep', type: 'keep',       x: 124, y: 288, w: 8,  h: 8, owner: 1, hp: 1200, maxHp: 1200, facing: 0, label: 'Oldwatch' },
      { id: 'oldwatch_flag', type: 'flag',       x: 138, y: 282, w: 1,  h: 1, owner: 1, hp: 140, maxHp: 140, facing: 0 },
      { id: 'oldwatch_h1',   type: 'house',      x: 146, y: 280, w: 3,  h: 3, owner: 1, hp: 260, maxHp: 260, facing: 0 },
      { id: 'oldwatch_h2',   type: 'house',      x: 152, y: 280, w: 3,  h: 3, owner: 1, hp: 260, maxHp: 260, facing: 0 },
      // Amberwood bridgehead village east of Sable Ford
      { id: 'v_hamlet_h1',   type: 'house',      x: 286, y: 264, w: 3,  h: 3, owner: 1, hp: 260, maxHp: 260, facing: 180 },
      { id: 'v_hamlet_h2',   type: 'house',      x: 294, y: 264, w: 3,  h: 3, owner: 1, hp: 260, maxHp: 260, facing: 180 },
      { id: 'v_hamlet_h3',   type: 'house',      x: 288, y: 278, w: 3,  h: 3, owner: 1, hp: 260, maxHp: 260, facing: 180 },
      { id: 'v_ford_bal_e',  type: 'tower_ballista', x: 274, y: 262, w: 3, h: 3, owner: 1, hp: 480, maxHp: 480, facing: 180 },
      { id: 'v_ford_bal_s',  type: 'tower_ballista', x: 274, y: 280, w: 3, h: 3, owner: 1, hp: 480, maxHp: 480, facing: 180 },
      { id: 'v_ford_flag',   type: 'flag',       x: 270, y: 276, w: 1,  h: 1, owner: 1, hp: 140, maxHp: 140, facing: 180 },
      // Embarkation port watch facing Sundered Sea
      { id: 'v_port_bast',   type: 'tower_bastion', x: 364, y: 256, w: 3, h: 3, owner: 1, hp: 650, maxHp: 650, facing: 0 },
      { id: 'v_port_flag',   type: 'flag',       x: 370, y: 260, w: 1,  h: 1, owner: 1, hp: 140, maxHp: 140, facing: 0 },
      // Northern Timber Bridge over upper Sable River
      { id: 'v_north_bridge', type: 'bridge_wood', x: 232, y: 164, w: 24, h: 4, owner: 1, hp: 320, maxHp: 320, facing: 0 },
      // Southern ruins watch
      { id: 'v_delta_ruin',  type: 'tower_ruin', x: 298, y: 392, w: 2,  h: 2, owner: 1, hp: 280, maxHp: 280, facing: 180 },
      { id: 'v_delta_brz',   type: 'tower_brazier', x: 268, y: 382, w: 2, h: 2, owner: 1, hp: 340, maxHp: 340, facing: 180 }
    ];
  }

  /** Scenario 1: Two-Continent Grand Showcase (20s showcase film take!) */
  function createShowcaseGrand() {
    const sc = Schema.makeEmptyScene({
      id: 'showcase_grand',
      name: 'Two-Continent Grand Showcase',
      description: '20s film showcase: wide dual-continent overview, Sable Ford ambush on Vaelora, Ashen Gorge lava bridge battle with ballista knock-offs, and Fort Magma turnover held wide.',
      seed: 20261201,
      duration: 20.0
    });
    sc.settings.captureTime = 1.6;
    sc.settings.lavaSinkDuration = 0.65;
    sc.structures = buildVaeloraStructures().concat(buildAshenGorgeStructures(2));
    sc.groups = [
      // --- Western Continent: Sable Ford River Ambush ---
      {
        id: 'amber_raiders',
        name: 'Amber Ford Column',
        owner: 3,
        count: 64,
        formation: 'column',
        cols: 4,
        spacing: 0.9,
        startTime: 0.0,
        speed: 7.5,
        direction: 1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[234, 273], [256, 273], [276, 273]],
        commander: { name: 'Captain Vorn', insignia: 'chevron', bonusAtk: 0.2, bonusMorale: 0.15, auraRadius: 6 },
        unitStats: { hp: 85, atk: 16, def: 5, morale: 0.95 }
      },
      {
        id: 'emerald_ambush_n',
        name: 'Emerald North Flank',
        owner: 1,
        count: 52,
        formation: 'line',
        cols: 8,
        spacing: 0.95,
        startTime: 0.5,
        speed: 6.2,
        direction: 1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[262, 256], [260, 271]],
        commander: { name: 'Ranger Lyra', insignia: 'star', bonusAtk: 0.22, bonusMorale: 0.2, auraRadius: 6 },
        unitStats: { hp: 100, atk: 20, def: 7, morale: 1.0 }
      },
      {
        id: 'emerald_ambush_s',
        name: 'Emerald South Flank',
        owner: 1,
        count: 48,
        formation: 'wedge',
        cols: 6,
        spacing: 0.95,
        startTime: 0.8,
        speed: 6.0,
        direction: 1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[266, 290], [262, 276]],
        commander: { name: 'Warden Tamsin', insignia: 'shield', bonusAtk: 0.18, bonusMorale: 0.2, auraRadius: 6 },
        unitStats: { hp: 100, atk: 19, def: 7, morale: 1.0 }
      },
      // --- Eastern Continent: Ashen Gorge Lava Bridge Battle & Siege ---
      {
        id: 'emerald_main_bridge',
        name: 'Emerald Stonebridge Vanguard',
        owner: 1,
        count: 150,
        formation: 'column',
        cols: 5,
        spacing: 0.85,
        startTime: 0.0,
        speed: 9.2,
        direction: 1,
        order: 'cross_bridge',
        routeMode: 'force_direct',
        waypoints: [[642, 268], [690, 268], [734, 268], [752, 265]],
        commander: { name: 'Marshal Kael', insignia: 'crown', bonusAtk: 0.36, bonusMorale: 0.30, auraRadius: 9 },
        unitStats: { hp: 165, atk: 32, def: 9, morale: 1.0 },
        knockoffScript: [
          { t: 6.8, slot: 16, dx: 0.2, dy: -7.0 },
          { t: 7.4, slot: 24, dx: 0.1, dy: 7.0 },
          { t: 8.1, slot: 31, dx: 0.0, dy: -7.2 },
          { t: 8.9, slot: 39, dx: 0.2, dy: 7.2 },
          { t: 9.6, slot: 46, dx: 0.0, dy: -7.0 }
        ]
      },
      {
        id: 'emerald_chain_flank',
        name: 'Emerald Chainbridge Raiders',
        owner: 1,
        count: 72,
        formation: 'column',
        cols: 4,
        spacing: 0.85,
        startTime: 0.4,
        speed: 9.2,
        direction: 1,
        order: 'cross_bridge',
        routeMode: 'force_direct',
        waypoints: [[646, 342], [684, 342], [712, 340], [744, 274]],
        commander: { name: 'Captain Sera', insignia: 'diamond', bonusAtk: 0.26, bonusMorale: 0.25, auraRadius: 7 },
        unitStats: { hp: 125, atk: 24, def: 7, morale: 1.0 },
        knockoffScript: [
          { t: 7.1, slot: 10, dx: 0.1, dy: -6.5 },
          { t: 8.3, slot: 18, dx: 0.2, dy: 6.5 }
        ]
      },
      {
        id: 'crimson_bridge_guard',
        name: 'Crimson Bridge Cohort',
        owner: 2,
        count: 112,
        formation: 'block',
        cols: 5,
        spacing: 0.85,
        startTime: 0.0,
        speed: 6.0,
        direction: -1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[726, 268], [692, 268]],
        commander: { name: 'Centurion Drak', insignia: 'cross', bonusAtk: 0.18, bonusMorale: 0.15, auraRadius: 6 },
        unitStats: { hp: 82, atk: 15, def: 5, morale: 0.88 }
      },
      {
        id: 'crimson_chain_guard',
        name: 'Crimson Outpost Watch',
        owner: 2,
        count: 42,
        formation: 'block',
        cols: 4,
        spacing: 0.85,
        startTime: 0.0,
        speed: 5.5,
        direction: -1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[706, 342], [684, 342]],
        commander: { name: 'Legate Vor', insignia: 'shield', bonusAtk: 0.12, bonusMorale: 0.10, auraRadius: 5 },
        unitStats: { hp: 55, atk: 11, def: 4, morale: 0.82 }
      }
    ];
    sc.cameraKeys = [
      { id: 'c0', t: 0.0,  cmd: 'wide',  x: 512, y: 256, zoom: 0.15625, easing: 'smooth', label: 'Two Continents Wide' },
      { id: 'c1', t: 2.2,  cmd: 'hold',  x: 512, y: 256, zoom: 0.15625, easing: 'smooth', label: 'Hold Overview' },
      { id: 'c2', t: 3.6,  cmd: 'close', x: 258, y: 274, zoom: 1.45,    easing: 'easeInOut', label: 'Sable Ford Ambush' },
      { id: 'c3', t: 5.4,  cmd: 'pan',   x: 262, y: 272, zoom: 1.50,    easing: 'linear', label: 'Follow Ford Clash' },
      { id: 'c4', t: 6.4,  cmd: 'close', x: 690, y: 276, zoom: 1.65,    easing: 'easeInOut', label: 'Ashen Bridge Falls' },
      { id: 'c5', t: 10.6, cmd: 'close', x: 694, y: 288, zoom: 1.55,    easing: 'smooth', label: 'Lava Splash Close-Up' },
      { id: 'c6', t: 12.8, cmd: 'pan',   x: 742, y: 268, zoom: 1.05,    easing: 'easeInOut', label: 'Fort Magma Breach' },
      { id: 'c7', t: 16.0, cmd: 'wide',  x: 726, y: 270, zoom: 0.62,    easing: 'smooth', label: 'Citadel Turnover Wide' },
      { id: 'c8', t: 20.0, cmd: 'wide',  x: 512, y: 256, zoom: 0.16,    easing: 'smooth', label: 'Final Two-Continent Control' }
    ];
    return sc;
  }

  /** Scenario 2: Lava Bridge Battle with Falls (close kinetic Neon-style battle!) */
  function createLavaBridgeBattle() {
    const sc = Schema.makeEmptyScene({
      id: 'lava_bridge_battle',
      name: 'Ashen Gorge: Lava Bridge Battle',
      description: 'Dual-bridge assault straight into Crimson ballista fire, knock-off arcs, magma splashes, and lava-entry sinking.',
      seed: 20261202,
      duration: 18.0
    });
    sc.settings.lavaSinkDuration = 0.68;
    sc.structures = buildAshenGorgeStructures(2).concat(buildVaeloraStructures().slice(0, 6));
    sc.groups = [
      {
        id: 'em_upper_assault',
        name: 'Emerald Stonebridge Force',
        owner: 1,
        count: 150,
        formation: 'column',
        cols: 5,
        spacing: 0.85,
        startTime: 0.0,
        speed: 9.2,
        direction: 1,
        order: 'cross_bridge',
        routeMode: 'force_direct',
        waypoints: [[642, 268], [692, 268], [732, 268]],
        commander: { name: 'Warden Kael', insignia: 'crown', bonusAtk: 0.25, bonusMorale: 0.25, auraRadius: 8 },
        unitStats: { hp: 120, atk: 22, def: 6, morale: 1.0 },
        knockoffScript: [
          { t: 3.4, slot: 8,  dx: 0.8, dy: -6.4 },
          { t: 4.1, slot: 16, dx: 0.4, dy: 6.4 },
          { t: 4.9, slot: 23, dx: 0.6, dy: -6.2 },
          { t: 5.7, slot: 31, dx: 0.7, dy: 6.5 },
          { t: 6.5, slot: 40, dx: 0.2, dy: -6.0 },
          { t: 7.4, slot: 52, dx: 0.5, dy: 6.2 }
        ]
      },
      {
        id: 'em_lower_assault',
        name: 'Emerald Chainbridge Force',
        owner: 1,
        count: 72,
        formation: 'column',
        cols: 4,
        spacing: 0.85,
        startTime: 0.0,
        speed: 8.8,
        direction: 1,
        order: 'cross_bridge',
        routeMode: 'force_direct',
        waypoints: [[644, 342], [686, 342], [712, 342]],
        commander: { name: 'Capt. Sera', insignia: 'diamond', bonusAtk: 0.2, bonusMorale: 0.2, auraRadius: 6 },
        unitStats: { hp: 110, atk: 20, def: 6, morale: 1.0 },
        knockoffScript: [
          { t: 4.5, slot: 6, dx: 0.3, dy: -6.0 },
          { t: 5.9, slot: 13, dx: 0.4, dy: 6.0 }
        ]
      },
      {
        id: 'em_magma_test',
        name: 'Sinking Flank Detachment',
        owner: 1,
        count: 18,
        formation: 'wedge',
        cols: 3,
        spacing: 1.0,
        startTime: 2.0,
        speed: 7.0,
        direction: 1,
        order: 'march',
        routeMode: 'force_direct',
        waypoints: [[662, 294], [692, 302]],
        commander: null,
        unitStats: { hp: 80, atk: 12, def: 4, morale: 0.9 }
      },
      {
        id: 'cr_upper_wall',
        name: 'Crimson Bridge Defenders',
        owner: 2,
        count: 120,
        formation: 'block',
        cols: 5,
        spacing: 0.85,
        startTime: 0.0,
        speed: 5.8,
        direction: -1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[724, 268], [692, 268]],
        commander: { name: 'Centurion Drak', insignia: 'cross', bonusAtk: 0.22, bonusMorale: 0.20, auraRadius: 7 },
        unitStats: { hp: 108, atk: 20, def: 6, morale: 0.96 }
      },
      {
        id: 'cr_lower_wall',
        name: 'Crimson Outpost Guard',
        owner: 2,
        count: 48,
        formation: 'block',
        cols: 4,
        spacing: 0.85,
        startTime: 0.0,
        speed: 5.2,
        direction: -1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[706, 342], [685, 342]],
        commander: null,
        unitStats: { hp: 100, atk: 18, def: 5, morale: 0.92 }
      }
    ];
    sc.cameraKeys = [
      { id: 'c0', t: 0.0,  cmd: 'wide',  x: 696, y: 294, zoom: 1.05, easing: 'smooth', label: 'Dual Bridges Establishing' },
      { id: 'c1', t: 3.0,  cmd: 'close', x: 690, y: 274, zoom: 1.95, easing: 'easeInOut', label: 'Upper Bridge Clash & Falls' },
      { id: 'c2', t: 7.5,  cmd: 'pan',   x: 688, y: 312, zoom: 1.85, easing: 'linear', label: 'Magma Pool & Sinking Flank' },
      { id: 'c3', t: 12.0, cmd: 'close', x: 702, y: 288, zoom: 1.35, easing: 'smooth', label: 'Gatehouse Ballista Barrage' },
      { id: 'c4', t: 18.0, cmd: 'wide',  x: 708, y: 290, zoom: 0.95, easing: 'smooth', label: 'Gorge Battle Wide' }
    ];
    return sc;
  }

  /** Scenario 3: Citadel Siege Turnover Held Wide */
  function createCitadelTurnover() {
    const sc = Schema.makeEmptyScene({
      id: 'citadel_turnover',
      name: 'Siege of Fort Magma (Turnover)',
      description: 'Emerald assault breaches the gatehouse and captures Fort Magma while held wide so banner flips and territory wash clearly turn over.',
      seed: 20261203,
      duration: 20.0
    });
    sc.settings.captureTime = 1.4;
    sc.structures = buildAshenGorgeStructures(2).concat(buildVaeloraStructures().slice(0, 6));
    sc.groups = [
      {
        id: 'siege_battering',
        name: 'Emerald Siege Host',
        owner: 1,
        count: 180,
        formation: 'phalanx',
        cols: 10,
        spacing: 0.88,
        startTime: 0.0,
        speed: 11.5,
        direction: 1,
        order: 'cross_bridge',
        routeMode: 'force_direct',
        waypoints: [[706, 268], [734, 268], [752, 265], [768, 265]],
        commander: { name: 'High Marshal Kael', insignia: 'crown', bonusAtk: 0.45, bonusMorale: 0.35, auraRadius: 11 },
        unitStats: { hp: 180, atk: 38, def: 10, morale: 1.0 }
      },
      {
        id: 'siege_north_wing',
        name: 'Cobalt Allied Wing',
        owner: 4,
        count: 64,
        formation: 'wedge',
        cols: 8,
        spacing: 0.92,
        startTime: 0.6,
        speed: 10.5,
        direction: 1,
        order: 'march',
        routeMode: 'route_around',
        waypoints: [[720, 248], [748, 248], [758, 258]],
        commander: { name: 'Admiral Voss', insignia: 'star', bonusAtk: 0.25, bonusMorale: 0.25, auraRadius: 8 },
        unitStats: { hp: 130, atk: 26, def: 8, morale: 1.0 }
      },
      {
        id: 'citadel_garrison',
        name: 'Crimson Keep Garrison',
        owner: 2,
        count: 62,
        formation: 'line',
        cols: 6,
        spacing: 0.9,
        startTime: 0.0,
        speed: 4.5,
        direction: -1,
        order: 'hold',
        routeMode: 'report_block',
        waypoints: [[746, 268]],
        commander: { name: 'Warden Ash', insignia: 'shield', bonusAtk: 0.15, bonusMorale: 0.1, auraRadius: 6 },
        unitStats: { hp: 58, atk: 12, def: 4, morale: 0.8 }
      }
    ];
    sc.cameraKeys = [
      { id: 'c0', t: 0.0,  cmd: 'wide', x: 742, y: 268, zoom: 0.65, easing: 'smooth', label: 'Fort Magma Siege Wide' },
      { id: 'c1', t: 8.0,  cmd: 'hold', x: 748, y: 266, zoom: 0.72, easing: 'smooth', label: 'Hold Gate Breach & Flags' },
      { id: 'c2', t: 15.0, cmd: 'wide', x: 726, y: 268, zoom: 0.48, easing: 'easeOut', label: 'Wide Territory Flip' },
      { id: 'c3', t: 20.0, cmd: 'wide', x: 512, y: 256, zoom: 0.16, easing: 'smooth', label: 'Two-Continent Aftermath' }
    ];
    return sc;
  }

  /** Scenario 4: Verdant Delta River Crossing & Ambush (Western Continent Vaelora!) */
  function createRiverAmbush() {
    const sc = Schema.makeEmptyScene({
      id: 'river_ambush',
      name: 'Sable Ford: River Ambush',
      description: 'An Amber invasion column wades the shallow Sable Ford across Vaelora into a three-sided Emerald woodland ambush.',
      seed: 20261204,
      duration: 18.0
    });
    sc.structures = buildVaeloraStructures().concat(buildAshenGorgeStructures(2).slice(0, 12));
    sc.groups = [
      {
        id: 'amber_ford_van',
        name: 'Amber Crossing Vanguard',
        owner: 3,
        count: 96,
        formation: 'column',
        cols: 5,
        spacing: 0.88,
        startTime: 0.0,
        speed: 8.5,
        direction: 1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[224, 273], [256, 273], [282, 273]],
        commander: { name: 'Captain Vorn', insignia: 'chevron', bonusAtk: 0.22, bonusMorale: 0.18, auraRadius: 7 },
        unitStats: { hp: 96, atk: 17, def: 5, morale: 0.96 }
      },
      {
        id: 'emerald_north_pine',
        name: 'Emerald North Archers',
        owner: 1,
        count: 58,
        formation: 'line',
        cols: 10,
        spacing: 0.95,
        startTime: 1.0,
        speed: 6.5,
        direction: 1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[262, 250], [260, 270]],
        commander: { name: 'Ranger Lyra', insignia: 'star', bonusAtk: 0.26, bonusMorale: 0.22, auraRadius: 7 },
        unitStats: { hp: 105, atk: 21, def: 7, morale: 1.0 }
      },
      {
        id: 'emerald_south_marsh',
        name: 'Emerald Delta Spearmen',
        owner: 1,
        count: 58,
        formation: 'wedge',
        cols: 6,
        spacing: 0.92,
        startTime: 1.2,
        speed: 6.5,
        direction: 1,
        order: 'march',
        routeMode: 'report_block',
        waypoints: [[268, 296], [262, 276]],
        commander: { name: 'Warden Tamsin', insignia: 'shield', bonusAtk: 0.20, bonusMorale: 0.22, auraRadius: 7 },
        unitStats: { hp: 112, atk: 20, def: 8, morale: 1.0 }
      },
      {
        id: 'emerald_rear_block',
        name: 'Oldwatch Relief Column',
        owner: 1,
        count: 36,
        formation: 'block',
        cols: 6,
        spacing: 0.9,
        startTime: 4.5,
        speed: 8.2,
        direction: 1,
        order: 'march',
        routeMode: 'route_around',
        waypoints: [[176, 273], [228, 273]],
        commander: null,
        unitStats: { hp: 95, atk: 18, def: 6, morale: 0.98 }
      }
    ];
    sc.cameraKeys = [
      { id: 'c0', t: 0.0,  cmd: 'wide',  x: 244, y: 280, zoom: 0.42, easing: 'smooth', label: 'Vaelora & Sable River' },
      { id: 'c1', t: 3.0,  cmd: 'close', x: 256, y: 274, zoom: 1.45, easing: 'easeInOut', label: 'Ford Crossing Entry' },
      { id: 'c2', t: 7.5,  cmd: 'close', x: 262, y: 273, zoom: 1.85, easing: 'smooth', label: 'Three-Sided Ambush' },
      { id: 'c3', t: 13.0, cmd: 'pan',   x: 266, y: 274, zoom: 1.25, easing: 'easeOut', label: 'Ballista & Delta Overview' },
      { id: 'c4', t: 18.0, cmd: 'wide',  x: 252, y: 278, zoom: 0.60, easing: 'smooth', label: 'Sable Ford Aftermath' }
    ];
    return sc;
  }

  /** Scenario 0 (Forge Hero): River Works — Emergent Material Grid, Network Links, Walls, Wading & Boats */
  function createRiverWorks() {
    const sc = Schema.makeEmptyScene({
      id: 'river_works',
      name: '★ River Works (Materials & Links)',
      description: 'Live composable material grid: water wheel -> wire -> sluice gate & lanterns, water+lava -> basalt+steam, soil erosion, wet vs dry wood, 4 wall variants, fictional impact pulse shielding, wading ford & deep-water boat transit.',
      seed: 20261210,
      duration: 20.0
    });
    sc.theme = 'terrestrial';
    sc.environment = { vacuum: false, gravity: 1.0, ambientTemp: 294, airPressure: 1.0, riverFlow: true };

    // Paint dramatic deep-water boat channel + lava-meets-water quench pool right in view!
    const cellEdits = [];
    for (let x = 236; x <= 268; x++) {
      for (let y = 294; y <= 300; y++) {
        cellEdits.push([x, y, 'deep_water', 32, 0, null]);
      }
    }
    // Small volcanic magma fissure pool near river bank (quenches into basalt + steam!)
    for (let x = 240; x <= 245; x++) {
      for (let y = 282; y <= 286; y++) {
        cellEdits.push([x, y, 'lava', 48, 0, null]);
      }
    }
    // River channel feeding quench pool
    for (let x = 246; x <= 253; x++) {
      for (let y = 282; y <= 285; y++) {
        cellEdits.push([x, y, 'shallow_water', 52, 0, null]);
      }
    }
    // Erodible soil bank between river & eastern road
    for (let x = 259; x <= 262; x++) {
      for (let y = 278; y <= 282; y++) {
        cellEdits.push([x, y, 'sand', 58, 0, null]);
      }
    }
    sc.cellEdits = cellEdits;

    // Composable material layer cells driving emergent rules
    const materialEdits = [];
    // Flowing river pushing against wheel and erodible soil bank
    for (let y = 270; y <= 285; y++) {
      for (let x = 247; x <= 258; x++) {
        materialEdits.push([x, y, 'water', 999, 1.0, 0.05, 1.0, 0.55, 0.35]);
      }
    }
    // Lava quench edge + adjacent water -> solidified basalt + billowing steam!
    for (let y = 282; y <= 286; y++) {
      for (let x = 240; x <= 245; x++) {
        materialEdits.push([x, y, 'lava', 999, 0.0, 0.96, 0.2, 0.1, 0.0]);
      }
    }
    // Erodible wet soil cells right beside fast flow
    for (let y = 278; y <= 282; y++) {
      for (let x = 259; x <= 262; x++) {
        materialEdits.push([x, y, 'soil', 42, 0.65, 0.08, 0.75, 0.0, 0.0]);
      }
    }
    // Wet wood vs dry wood near heat source (demonstrates wetting slows ignition!)
    for (let y = 260; y <= 263; y++) {
      materialEdits.push([258, y, 'wood', 140, 0.92, 0.18, 0.65, 0, 0]);
    }
    materialEdits.push([286, 261, 'wood', 130, 0.05, 0.72, 0.65, 0, 0]);
    materialEdits.push([287, 261, 'wood', 130, 0.05, 0.65, 0.65, 0, 0]);
    materialEdits.push([286, 262, 'wood', 130, 0.08, 0.58, 0.65, 0, 0]);
    sc.materialEdits = materialEdits;

    // Safe declarative JSON rule pack (zero eval!)
    sc.materialRules = [
      {
        id: 'quench_crust_steam',
        when: { mat: 'lava', adjMat: 'water', minHeat: 0.4 },
        then: { setMat: 'stone', emitSteam: true, emitEvent: true },
        chance: 1.0
      },
      {
        id: 'dry_timber_scorch',
        when: { mat: 'wood', maxWet: 0.2, minHeat: 0.55 },
        then: { addHp: -14, addHeat: 0.06, emitEvent: false },
        chance: 1.0
      }
    ];

    // Scheduled fictional radial energy impact pulse (shielded by stone/metal, shatters glass!)
    sc.impactPulses = [
      { id: 'demo_pulse_1', t: 4.5, x: 278, y: 284, radius: 11, strength: 130, kind: 'pulse' }
    ];

    sc.structures = [
      // Roads & approaches
      { id: 'rw_road_w', type: 'road', x: 226, y: 271, w: 24, h: 3, owner: 1, hp: 220, maxHp: 220, facing: 0 },
      { id: 'rw_road_e', type: 'road', x: 263, y: 271, w: 30, h: 3, owner: 1, hp: 220, maxHp: 220, facing: 0 },
      // Timber boat docks on deep-water channel
      { id: 'rw_dock_w', type: 'boat_dock', x: 233, y: 295, w: 3, h: 4, owner: 1, hp: 280, maxHp: 280, facing: 0 },
      { id: 'rw_dock_e', type: 'boat_dock', x: 269, y: 295, w: 3, h: 4, owner: 1, hp: 280, maxHp: 280, facing: 180 },
      // Water Wheel -> Relay Pylons -> Powered Sluice Gate & Signal Lanterns
      { id: 'rw_wheel',      type: 'water_wheel',   x: 251, y: 274, w: 3, h: 3, owner: 1, hp: 260, maxHp: 260, facing: 0, label: 'Mill Wheel' },
      { id: 'rw_relay_1',    type: 'junction_node', x: 257, y: 270, w: 1, h: 1, owner: 1, hp: 140, maxHp: 140, facing: 0 },
      { id: 'rw_relay_2',    type: 'junction_node', x: 265, y: 270, w: 1, h: 1, owner: 1, hp: 140, maxHp: 140, facing: 0 },
      { id: 'rw_gate',       type: 'powered_gate',  x: 270, y: 270, w: 2, h: 4, owner: 1, hp: 460, maxHp: 460, facing: 0, label: 'Sluice Gate' },
      { id: 'rw_lantern_n',  type: 'signal_light',  x: 268, y: 267, w: 1, h: 1, owner: 1, hp: 90,  maxHp: 90,  facing: 0 },
      { id: 'rw_lantern_s',  type: 'signal_light',  x: 275, y: 269, w: 1, h: 1, owner: 1, hp: 90,  maxHp: 90,  facing: 0 },
      { id: 'rw_lantern_e',  type: 'signal_light',  x: 284, y: 270, w: 1, h: 1, owner: 1, hp: 90,  maxHp: 90,  facing: 0 },
      // Side-by-side 4 Wall Material Variants showcase (wood, stone, glass, metal)!
      { id: 'rw_wall_wood',  type: 'wall_wood',     x: 272, y: 280, w: 4, h: 1, owner: 1, hp: 160, maxHp: 160, facing: 0 },
      { id: 'rw_wall_glass', type: 'wall_glass',    x: 277, y: 280, w: 4, h: 1, owner: 1, hp: 90,  maxHp: 90,  facing: 0 },
      { id: 'rw_wall_stone', type: 'wall_stone',    x: 282, y: 280, w: 4, h: 1, owner: 1, hp: 520, maxHp: 520, facing: 0 },
      { id: 'rw_wall_metal', type: 'wall_metal',    x: 277, y: 288, w: 5, h: 1, owner: 1, hp: 820, maxHp: 820, facing: 0 },
      // Riverbank watchtower & hamlet houses for rich silhouette
      { id: 'rw_brazier',    type: 'tower_brazier', x: 286, y: 259, w: 2, h: 2, owner: 3, hp: 340, maxHp: 340, facing: 180 },
      { id: 'rw_house_n',    type: 'house',         x: 277, y: 261, w: 3, h: 3, owner: 1, hp: 260, maxHp: 260, facing: 180 },
      { id: 'rw_house_nw',   type: 'house',         x: 235, y: 262, w: 3, h: 3, owner: 1, hp: 260, maxHp: 260, facing: 0 },
      { id: 'rw_tower_ball', type: 'tower_ballista',x: 291, y: 266, w: 3, h: 3, owner: 2, hp: 480, maxHp: 480, facing: 180 },
      { id: 'rw_flag_e',     type: 'flag',          x: 282, y: 268, w: 1, h: 1, owner: 1, hp: 140, maxHp: 140, facing: 0 },
      { id: 'rw_flag_w',     type: 'flag',          x: 241, y: 268, w: 1, h: 1, owner: 1, hp: 140, maxHp: 140, facing: 0 }
    ];

    // Reusable Component Network: water_wheel -> wire -> relay -> sluice gate & lanterns
    sc.components = [
      { id: 'rw_wheel',     kind: 'water_wheel', x: 252, y: 275, structId: 'rw_wheel',     on: true, output: 12 },
      { id: 'rw_relay_1',   kind: 'relay',       x: 257, y: 270, structId: 'rw_relay_1',   on: true },
      { id: 'rw_relay_2',   kind: 'relay',       x: 265, y: 270, structId: 'rw_relay_2',   on: true },
      { id: 'rw_gate',      kind: 'gate',        x: 271, y: 272, structId: 'rw_gate',      on: true },
      { id: 'rw_lantern_n', kind: 'light',       x: 268, y: 267, structId: 'rw_lantern_n', on: true },
      { id: 'rw_lantern_s', kind: 'light',       x: 275, y: 269, structId: 'rw_lantern_s', on: true },
      { id: 'rw_lantern_e', kind: 'light',       x: 284, y: 270, structId: 'rw_lantern_e', on: true }
    ];
    sc.links = [
      { id: 'lnk_wheel_r1',  from: 'rw_wheel',   to: 'rw_relay_1',   active: true, kind: 'wire' },
      { id: 'lnk_r1_r2',     from: 'rw_relay_1', to: 'rw_relay_2',   active: true, kind: 'wire' },
      { id: 'lnk_r2_gate',   from: 'rw_relay_2', to: 'rw_gate',      active: true, kind: 'wire' },
      { id: 'lnk_r2_ln',     from: 'rw_relay_2', to: 'rw_lantern_n', active: true, kind: 'wire' },
      { id: 'lnk_r2_ls',     from: 'rw_relay_2', to: 'rw_lantern_s', active: true, kind: 'wire' },
      { id: 'lnk_ls_le',     from: 'rw_lantern_s', to: 'rw_lantern_e', active: true, kind: 'wire' }
    ];

    sc.groups = [
      // Wading column crossing shallow ford & passing through powered sluice gate!
      {
        id: 'rw_waders',
        name: 'Emerald Mill Vanguard',
        owner: 1,
        count: 30,
        formation: 'column',
        cols: 3,
        spacing: 0.9,
        startTime: 0.0,
        speed: 5.5,
        direction: 1,
        order: 'march',
        routeMode: 'report_block',
        transitMode: 'walk',
        waypoints: [[242, 272], [258, 272], [274, 272], [286, 272]],
        commander: { name: 'Warden Hale', insignia: 'shield', bonusAtk: 0.25, bonusMorale: 0.25, auraRadius: 7 },
        unitStats: { hp: 110, atk: 20, def: 6, morale: 1.0 }
      },
      // Deep-water boat patrol with V-shaped wakes!
      {
        id: 'rw_boats',
        name: 'Cobalt River Skiffs',
        owner: 4,
        count: 6,
        formation: 'column',
        cols: 1,
        spacing: 2.3,
        startTime: 0.0,
        speed: 4.8,
        direction: 1,
        order: 'march',
        routeMode: 'force_direct',
        transitMode: 'boat',
        waypoints: [[239, 297], [266, 297], [242, 297]],
        commander: { name: 'Skipper Ren', insignia: 'star', bonusAtk: 0.15, bonusMorale: 0.2, auraRadius: 6 },
        unitStats: { hp: 90, atk: 14, def: 5, morale: 1.0 }
      },
      // Garrison leashed behind stone/metal wall showcase (shielded from pulse!)
      {
        id: 'rw_shielded_guard',
        name: 'Amber Wall Guard',
        owner: 3,
        count: 16,
        formation: 'line',
        cols: 8,
        spacing: 0.9,
        startTime: 0.0,
        speed: 4.5,
        direction: -1,
        order: 'hold',
        routeMode: 'report_block',
        boundary: { mode: 'leash', radius: 7 },
        waypoints: [[280, 278]],
        commander: null,
        unitStats: { hp: 95, atk: 16, def: 6, morale: 0.95 }
      },
      // Crimson skirmishers approaching pulse zone & eastern wall
      {
        id: 'rw_raiders',
        name: 'Crimson Raiders',
        owner: 2,
        count: 20,
        formation: 'block',
        cols: 5,
        spacing: 0.95,
        startTime: 0.5,
        speed: 4.8,
        direction: -1,
        order: 'march',
        routeMode: 'route_around',
        boundary: { mode: 'rect', x0: 270, y0: 266, x1: 294, y1: 294 },
        waypoints: [[289, 278], [279, 285]],
        commander: { name: 'Capt. Korr', insignia: 'cross', bonusAtk: 0.18, bonusMorale: 0.15, auraRadius: 6 },
        unitStats: { hp: 78, atk: 15, def: 4, morale: 0.9 }
      }
    ];

    sc.cameraKeys = [
      { id: 'rw_c0', t: 0.0,  cmd: 'wide',  x: 263, y: 278, zoom: 1.38, easing: 'smooth', label: 'River Works Overview' },
      { id: 'rw_c1', t: 4.8,  cmd: 'close', x: 267, y: 279, zoom: 1.55, easing: 'easeInOut', label: 'Pulse, Walls & Steam' },
      { id: 'rw_c2', t: 10.5, cmd: 'pan',   x: 258, y: 288, zoom: 1.48, easing: 'smooth', label: 'Boat Transit & Mill' },
      { id: 'rw_c3', t: 16.0, cmd: 'wide',  x: 265, y: 276, zoom: 1.15, easing: 'smooth', label: 'Works Aftermath' },
      { id: 'rw_c4', t: 20.0, cmd: 'wide',  x: 263, y: 278, zoom: 1.38, easing: 'smooth', label: 'River Works Hold' }
    ];
    return sc;
  }

  /** Scenario 0b (Forge Hero): Orbital Fleet Parade & Enterable Cutaway */
  function createOrbitalShowcase() {
    return OrbitalGen.generateOrbitalScene({
      id: 'orbital_showcase',
      name: '★ Orbital Showcase (Fleet & Cutaway)',
      seed: 20261299,
      scale: 'standard',
      shipCount: 3,
      rooms: 8,
      vacuum: true,
      artificialGravity: true,
      powerLinked: true,
      breachRoom: false,
      demoPulse: false
    });
  }

  const BUILDERS = {
    river_works: createRiverWorks,
    orbital_showcase: createOrbitalShowcase,
    showcase_grand: createShowcaseGrand,
    lava_bridge_battle: createLavaBridgeBattle,
    citadel_turnover: createCitadelTurnover,
    river_ambush: createRiverAmbush
  };

  if (lantern) BUILDERS.lantern_reach = () => JSON.parse(JSON.stringify(lantern));

  function listScenarios() {
    return Object.keys(BUILDERS).map(id => {
      const s = BUILDERS[id]();
      return {
        id: s.id,
        name: s.name,
        description: s.description,
        duration: s.duration,
        theme: s.theme || 'terrestrial',
        groups: s.groups.length,
        structures: s.structures.length,
        cameraKeys: s.cameraKeys.length
      };
    });
  }

  function getScenario(id) {
    const fn = BUILDERS[id] || BUILDERS.river_works;
    return fn();
  }

  return {
    listScenarios,
    getScenario,
    DEFAULT_SCENARIO_ID: 'showcase_grand'
  };
});
