/**
 * src/catalog.js — Machine-readable canonical catalog of terrains, resources,
 * factions, items, crafting recipes, modular structures, blueprints, formations,
 * orders, and camera commands for Ashen Gorge Atlas.
 *
 * Dual-environment: CommonJS (Node CLI) and window.Atlas.Catalog (Browser).
 * Zero DOM dependencies, zero eval, zero network access.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.Catalog = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const WORLD_W = 1024;
  const WORLD_H = 512;
  const CELL_PX = 8; // Virtual world pixel size per cell (8192 x 4096)

  /**
   * Terrain definitions indexed by integer ID (0..15).
   * passable: land movement allowed without bridge
   * speed: movement speed multiplier
   * cover: fractional damage reduction bonus (added to def multiplier)
   * lethal: true for molten lava (triggers sinking + splash unless bridgeSafe)
   * overview: base RGB hex for macro overview LOD
   */
  const TERRAINS = [
    { id: 0,  key: 'deep_water',  name: 'Deep Water',    passable: false, speed: 0.00, cover: 0.00, lethal: false, overview: '#16354d', palette: ['#0f263a', '#16354d', '#1e4664', '#2d6386'] },
    { id: 1,  key: 'shallow_water', name: 'Shallow Ford', passable: true,  speed: 0.45, cover: -0.05, lethal: false, overview: '#2a6b82', palette: ['#20566b', '#2a6b82', '#39849b', '#69b2c2'] },
    { id: 2,  key: 'sand',        name: 'Sand / Shore',  passable: true,  speed: 0.85, cover: -0.05, lethal: false, overview: '#b39a6d', palette: ['#8d7751', '#a68e63', '#bea475', '#d5be90'] },
    { id: 3,  key: 'grass',       name: 'Grassland',     passable: true,  speed: 1.00, cover: 0.00, lethal: false, overview: '#436e3b', palette: ['#31522b', '#3e6637', '#4e7b44', '#699453'] },
    { id: 4,  key: 'woodland',    name: 'Woodland',      passable: true,  speed: 0.68, cover: 0.16, lethal: false, overview: '#264928', palette: ['#1b361e', '#244526', '#305931', '#42703f'] },
    { id: 5,  key: 'marsh',       name: 'Marsh / Delta', passable: true,  speed: 0.50, cover: -0.06, lethal: false, overview: '#365242', palette: ['#263b30', '#314a3d', '#405e4b', '#56755d'] },
    { id: 6,  key: 'ash',         name: 'Ash Plains',    passable: true,  speed: 0.92, cover: 0.00, lethal: false, overview: '#575352', palette: ['#403e3f', '#4f4b4a', '#605a56', '#726a64'] },
    { id: 7,  key: 'basalt',      name: 'Basalt Flat',   passable: true,  speed: 0.88, cover: 0.10, lethal: false, overview: '#2b2c37', palette: ['#181920', '#22232c', '#2e2e38', '#3c3a44'] },
    { id: 8,  key: 'rust',        name: 'Rust Soil',     passable: true,  speed: 0.90, cover: 0.02, lethal: false, overview: '#572826', palette: ['#381a1c', '#4a2222', '#5c2a27', '#6e342c'] },
    { id: 9,  key: 'jade',        name: 'Jade Shelf',    passable: true,  speed: 0.92, cover: 0.05, lethal: false, overview: '#285854', palette: ['#163232', '#204745', '#2c5d58', '#3a7269'] },
    { id: 10, key: 'scorch',      name: 'Scorched Slag', passable: true,  speed: 0.78, cover: -0.04, lethal: false, overview: '#3d1e18', palette: ['#181012', '#281614', '#401d15', '#8a3014'] },
    { id: 11, key: 'rock',        name: 'Highland Pass', passable: true,  speed: 0.62, cover: 0.20, lethal: false, overview: '#636873', palette: ['#41454d', '#545963', '#6b717c', '#888e99'] },
    { id: 12, key: 'mountain',    name: 'Mountain Peak', passable: false, speed: 0.00, cover: 0.40, lethal: false, overview: '#4b4e5a', palette: ['#2f313a', '#444854', '#5c616e', '#7f8491'] },
    { id: 13, key: 'snow',        name: 'Alpine Snow',   passable: true,  speed: 0.55, cover: 0.10, lethal: false, overview: '#c8d6e3', palette: ['#8fa4b8', '#adc0d1', '#c9d7e3', '#e7f0f8'] },
    { id: 14, key: 'lava',        name: 'Molten Lava',   passable: false, speed: 0.35, cover: -0.25, lethal: true,  overview: '#f06314', palette: ['#45120a', '#991f0a', '#de470d', '#faa026', '#fff094'] },
    { id: 15, key: 'ruins_floor', name: 'Ruins Plaza',   passable: true,  speed: 1.05, cover: 0.12, lethal: false, overview: '#737985', palette: ['#4d525c', '#606673', '#78808d', '#9ba4b3'] }
  ];

  const TERRAIN_BY_KEY = {};
  for (let i = 0; i < TERRAINS.length; i++) TERRAIN_BY_KEY[TERRAINS[i].key] = TERRAINS[i];

  /** Natural resource deposits on cells (0..7) */
  const RESOURCES = [
    { id: 0, key: 'none',    name: 'None',          harvestItem: null,      harvestQty: 0, color: null },
    { id: 1, key: 'wood',    name: 'Timber Grove',  harvestItem: 'wood',    harvestQty: 3, color: '#8f5d38' },
    { id: 2, key: 'stone',   name: 'Stone Quarry',  harvestItem: 'stone',   harvestQty: 3, color: '#9ca8b8' },
    { id: 3, key: 'earth',   name: 'Clay Bank',     harvestItem: 'earth',   harvestQty: 3, color: '#a87b58' },
    { id: 4, key: 'ore',     name: 'Iron Vein',     harvestItem: 'ore',     harvestQty: 2, color: '#cf7f50' },
    { id: 5, key: 'crystal', name: 'Jade Crystal',  harvestItem: 'crystal', harvestQty: 2, color: '#45ebe0' },
    { id: 6, key: 'coal',    name: 'Coal Seam',     harvestItem: 'coal',    harvestQty: 2, color: '#3b3c47' },
    { id: 7, key: 'gold',    name: 'Relic Gold',    harvestItem: 'gold',    harvestQty: 1, color: '#f5c84c' }
  ];
  const RESOURCE_BY_KEY = {};
  for (let i = 0; i < RESOURCES.length; i++) RESOURCE_BY_KEY[RESOURCES[i].key] = RESOURCES[i];

  /** Factions (0=neutral, 1..4 active) */
  const FACTIONS = [
    { id: 0, key: 'neutral', name: 'Neutral',          edge: '#161922', mid: '#566070', core: '#8d99a8', hi: '#d4dde6', territory: 'rgba(130,145,165,0.0)', pennantRow: -1 },
    { id: 1, key: 'emerald', name: 'Emerald Vanguard', edge: '#05140d', mid: '#0d8f47', core: '#1cf078', hi: '#adffcc', territory: 'rgba(28,240,120,0.22)', pennantRow: 1 },
    { id: 2, key: 'crimson', name: 'Crimson Dominion', edge: '#1a050a', mid: '#a31229', core: '#ff334f', hi: '#ffb8c2', territory: 'rgba(255,51,79,0.22)',  pennantRow: 0 },
    { id: 3, key: 'amber',   name: 'Amber Pact',       edge: '#1c1204', mid: '#b07210', core: '#ffbe2e', hi: '#fff0ad', territory: 'rgba(255,190,46,0.22)', pennantRow: 2 },
    { id: 4, key: 'cobalt',  name: 'Cobalt League',    edge: '#060f1f', mid: '#1d5eb5', core: '#40a0ff', hi: '#b8deff', territory: 'rgba(64,160,255,0.22)', pennantRow: 1 }
  ];
  const FACTION_BY_KEY = {};
  for (let i = 0; i < FACTIONS.length; i++) FACTION_BY_KEY[FACTIONS[i].key] = FACTIONS[i];

  /** Raw & crafted material items */
  const ITEMS = [
    { id: 'wood',            name: 'Timber',          kind: 'raw' },
    { id: 'stone',           name: 'Stone',           kind: 'raw' },
    { id: 'earth',           name: 'Clay / Earth',    kind: 'raw' },
    { id: 'ore',             name: 'Iron Ore',        kind: 'raw' },
    { id: 'crystal',         name: 'Jade Crystal',    kind: 'raw' },
    { id: 'coal',            name: 'Coal',            kind: 'raw' },
    { id: 'gold',            name: 'Relic Gold',      kind: 'raw' },
    { id: 'plank',           name: 'Timber Plank',    kind: 'crafted' },
    { id: 'brick',           name: 'Kiln Brick',      kind: 'crafted' },
    { id: 'dressed_stone',   name: 'Dressed Stone',   kind: 'crafted' },
    { id: 'iron_ingot',      name: 'Iron Ingot',      kind: 'crafted' },
    { id: 'mortar',          name: 'Lime Mortar',     kind: 'crafted' },
    { id: 'reinforced_beam', name: 'Reinforced Beam', kind: 'crafted' },
    { id: 'arcane_core',     name: 'Arcane Core',     kind: 'crafted' }
  ];
  const ITEM_BY_ID = {};
  for (let i = 0; i < ITEMS.length; i++) ITEM_BY_ID[ITEMS[i].id] = ITEMS[i];

  /** Crafting recipes: inputs -> outputs */
  const RECIPES = [
    { id: 'plank',           name: 'Saw Planks',       inputs: { wood: 2 },                  outputs: { plank: 2 } },
    { id: 'brick',           name: 'Fire Bricks',      inputs: { earth: 2, coal: 1 },        outputs: { brick: 2 } },
    { id: 'dressed_stone',   name: 'Dress Stone',      inputs: { stone: 2 },                 outputs: { dressed_stone: 2 } },
    { id: 'iron_ingot',      name: 'Smelt Iron',       inputs: { ore: 2, coal: 1 },          outputs: { iron_ingot: 1 } },
    { id: 'mortar',          name: 'Mix Mortar',       inputs: { stone: 1, earth: 1 },       outputs: { mortar: 2 } },
    { id: 'reinforced_beam', name: 'Reinforce Beam',   inputs: { plank: 2, iron_ingot: 1 },  outputs: { reinforced_beam: 1 } },
    { id: 'arcane_core',     name: 'Bind Arcane Core', inputs: { crystal: 2, iron_ingot: 1 },outputs: { arcane_core: 1 } }
  ];
  const RECIPE_BY_ID = {};
  for (let i = 0; i < RECIPES.length; i++) RECIPE_BY_ID[RECIPES[i].id] = RECIPES[i];

  /**
   * Modular construction kit.
   * w/h: default cell dimensions (roads & bridges can also override w,h for spans).
   * passable: whether ground units can walk across it.
   * bridgeSafe: overrides lethal lava/deep_water underneath when intact.
   * blocksFriendly/blocksEnemy: wall/gate blocking semantics.
   * captureRadius: radius in cells for ownership flip; 0 = not capturable anchor.
   */
  const STRUCTURES = [
    { id: 'road',           name: 'Cobble Road',     cat: 'paths',     w: 1, h: 1, passable: true,  speedMult: 1.35, coverBonus: 0.00, bridgeSafe: false, blocksEnemy: false, blocksProj: false, hp: 180,  cost: { stone: 1 },                                       role: 'path',     range: 0,  damage: 0,  fireRate: 0,   captureRadius: 0,  sprite: 'tiles_roads:0' },
    { id: 'road_slate',     name: 'Slate Causeway',  cat: 'paths',     w: 1, h: 1, passable: true,  speedMult: 1.45, coverBonus: 0.04, bridgeSafe: false, blocksEnemy: false, blocksProj: false, hp: 260,  cost: { dressed_stone: 1 },                               role: 'path',     range: 0,  damage: 0,  fireRate: 0,   captureRadius: 0,  sprite: 'tiles_roads:2' },
    { id: 'bridge_stone',   name: 'Stone Bridge',    cat: 'bridges',   w: 4, h: 2, passable: true,  speedMult: 1.18, coverBonus: 0.05, bridgeSafe: true,  blocksEnemy: false, blocksProj: false, hp: 600,  cost: { dressed_stone: 3, mortar: 2 },                    role: 'bridge',   range: 0,  damage: 0,  fireRate: 0,   captureRadius: 0,  sprite: 'proc:bridge_stone' },
    { id: 'bridge_wood',    name: 'Chain Timber Bridge', cat: 'bridges', w: 4, h: 2, passable: true, speedMult: 1.08, coverBonus: 0.00, bridgeSafe: true, blocksEnemy: false, blocksProj: false, hp: 320,  cost: { plank: 4, reinforced_beam: 1 },                   role: 'bridge',   range: 0,  damage: 0,  fireRate: 0,   captureRadius: 0,  sprite: 'proc:bridge_wood' },
    { id: 'wall',           name: 'Curtain Wall',    cat: 'defense',   w: 2, h: 1, passable: false, speedMult: 0.00, coverBonus: 0.35, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 420,  cost: { dressed_stone: 2, mortar: 1 },                    role: 'wall',     range: 0,  damage: 0,  fireRate: 0,   captureRadius: 0,  sprite: 'proc:wall' },
    { id: 'wall_corner',    name: 'Corner Bastion',  cat: 'defense',   w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.42, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 560,  cost: { dressed_stone: 3, brick: 2 },                     role: 'wall',     range: 0,  damage: 0,  fireRate: 0,   captureRadius: 0,  sprite: 'towers:2' },
    { id: 'gate',           name: 'Portcullis Gate', cat: 'defense',   w: 2, h: 2, passable: true,  speedMult: 0.90, coverBonus: 0.30, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 520,  cost: { dressed_stone: 2, reinforced_beam: 1 },           role: 'gate',     range: 0,  damage: 0,  fireRate: 0,   captureRadius: 6,  sprite: 'proc:gate' },
    { id: 'tower_ballista', name: 'Ballista Tower',  cat: 'towers',    w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.38, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 480,  cost: { dressed_stone: 3, reinforced_beam: 1, iron_ingot: 1 }, role: 'turret', range: 26, damage: 28, fireRate: 0.95, captureRadius: 8, sprite: 'towers:0' },
    { id: 'tower_brazier',  name: 'Brazier Tower',   cat: 'towers',    w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.25, bridgeSafe: false, blocksEnemy: true,  blocksProj: false, hp: 340,  cost: { brick: 2, coal: 2 },                              role: 'beacon',   range: 0,  damage: 0,  fireRate: 0,   captureRadius: 7,  sprite: 'towers:1' },
    { id: 'tower_bastion',  name: 'Bastion Tower',   cat: 'towers',    w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.45, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 650,  cost: { dressed_stone: 4, mortar: 2 },                    role: 'strong',   range: 0,  damage: 0,  fireRate: 0,   captureRadius: 8,  sprite: 'towers:2' },
    { id: 'tower_outpost',  name: 'Outpost Turret',  cat: 'towers',    w: 3, h: 3, passable: false, speedMult: 0.00, coverBonus: 0.42, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 760,  cost: { dressed_stone: 4, reinforced_beam: 2, iron_ingot: 2 }, role: 'turret', range: 30, damage: 34, fireRate: 1.10, captureRadius: 10, sprite: 'towers:3' },
    { id: 'tower_spire',    name: 'Crystal Spire',   cat: 'towers',    w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.28, bridgeSafe: false, blocksEnemy: true,  blocksProj: false, hp: 400,  cost: { dressed_stone: 2, arcane_core: 1 },               role: 'beacon',   range: 18, damage: 14, fireRate: 0.65, captureRadius: 9, sprite: 'towers:6' },
    { id: 'tower_ruin',     name: 'Ruined Pillar',   cat: 'civic',     w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.22, bridgeSafe: false, blocksEnemy: false, blocksProj: false, hp: 280,  cost: { stone: 2 },                                       role: 'decor',    range: 0,  damage: 0,  fireRate: 0,   captureRadius: 5,  sprite: 'towers:5' },
    { id: 'house',          name: 'Timber House',    cat: 'civic',     w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.20, bridgeSafe: false, blocksEnemy: false, blocksProj: true,  hp: 260,  cost: { plank: 3, brick: 1 },                             role: 'civic',    range: 0,  damage: 0,  fireRate: 0,   captureRadius: 4,  sprite: 'proc:house' },
    { id: 'keep',           name: 'Citadel Keep',    cat: 'stronghold',w: 6, h: 6, passable: false, speedMult: 0.00, coverBonus: 0.50, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 1600, cost: { dressed_stone: 10, brick: 6, reinforced_beam: 4, arcane_core: 1 }, role: 'keep', range: 34, damage: 42, fireRate: 1.25, captureRadius: 18, sprite: 'towers:4' },
    { id: 'flag',           name: 'War Banner',      cat: 'civic',     w: 1, h: 1, passable: true,  speedMult: 1.00, coverBonus: 0.00, bridgeSafe: false, blocksEnemy: false, blocksProj: false, hp: 140,  cost: { plank: 1, iron_ingot: 1 },                        role: 'banner',   range: 0,  damage: 0,  fireRate: 0,   captureRadius: 12, sprite: 'pennant:0' },
    // --- Wall material variants (distinct collision, cover, hardness, flammability, pulse shielding) ---
    { id: 'wall_wood',      name: 'Timber Palisade', cat: 'defense',   w: 2, h: 1, passable: false, speedMult: 0.00, coverBonus: 0.22, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 160,  cost: { plank: 2 },                                       role: 'wall',     mat: 'wood',  hardness: 0.30, shieldFactor: 0.35, flammable: true,  range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:wall_wood' },
    { id: 'wall_stone',     name: 'Ashlar Wall',     cat: 'defense',   w: 2, h: 1, passable: false, speedMult: 0.00, coverBonus: 0.42, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 520,  cost: { dressed_stone: 3, mortar: 1 },                    role: 'wall',     mat: 'stone', hardness: 0.85, shieldFactor: 0.85, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:wall_stone' },
    { id: 'wall_glass',     name: 'Reinforced Glass',cat: 'defense',   w: 2, h: 1, passable: false, speedMult: 0.00, coverBonus: 0.10, bridgeSafe: false, blocksEnemy: true,  blocksProj: false, hp: 90,   cost: { crystal: 1, iron_ingot: 1 },                      role: 'wall',     mat: 'glass', hardness: 0.20, shieldFactor: 0.15, flammable: false, transparent: true, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:wall_glass' },
    { id: 'wall_metal',     name: 'Bulkhead Steel',  cat: 'defense',   w: 2, h: 1, passable: false, speedMult: 0.00, coverBonus: 0.50, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 820,  cost: { iron_ingot: 3, reinforced_beam: 1 },              role: 'wall',     mat: 'metal', hardness: 0.95, shieldFactor: 0.95, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:wall_metal' },
    // --- River works & reusable component network structures ---
    { id: 'water_wheel',    name: 'Water Wheel',     cat: 'works',     w: 3, h: 3, passable: false, speedMult: 0.00, coverBonus: 0.20, bridgeSafe: false, blocksEnemy: false, blocksProj: false, hp: 260,  cost: { plank: 3, reinforced_beam: 1 },                   role: 'generator', mat: 'wood',  hardness: 0.40, shieldFactor: 0.30, flammable: true,  powerOut: 10, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:water_wheel' },
    { id: 'junction_node',  name: 'Relay Pylon',     cat: 'works',     w: 1, h: 1, passable: true,  speedMult: 0.95, coverBonus: 0.05, bridgeSafe: false, blocksEnemy: false, blocksProj: false, hp: 140,  cost: { iron_ingot: 1 },                                  role: 'relay',     mat: 'metal', hardness: 0.65, shieldFactor: 0.20, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:junction_node' },
    { id: 'powered_gate',   name: 'Powered Sluice',  cat: 'works',     w: 2, h: 4, passable: false, speedMult: 1.00, coverBonus: 0.35, bridgeSafe: true,  blocksEnemy: true,  blocksProj: true,  hp: 460,  cost: { iron_ingot: 2, reinforced_beam: 1 },              role: 'powered_gate', mat: 'metal', hardness: 0.85, shieldFactor: 0.85, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:powered_gate' },
    { id: 'signal_light',   name: 'Signal Lantern',  cat: 'works',     w: 1, h: 1, passable: true,  speedMult: 1.00, coverBonus: 0.00, bridgeSafe: false, blocksEnemy: false, blocksProj: false, hp: 90,   cost: { iron_ingot: 1, crystal: 1 },                      role: 'light',     mat: 'glass', hardness: 0.25, shieldFactor: 0.10, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:signal_light' },
    { id: 'boat_dock',      name: 'Timber Landing',  cat: 'works',     w: 3, h: 2, passable: true,  speedMult: 1.10, coverBonus: 0.05, bridgeSafe: true,  blocksEnemy: false, blocksProj: false, hp: 280,  cost: { plank: 3 },                                       role: 'dock',      mat: 'wood',  hardness: 0.35, shieldFactor: 0.25, flammable: true,  range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:boat_dock' },
    // --- Orbital cutaway ship interior structures (share same material/network/collision rules) ---
    { id: 'deck_floor',     name: 'Deck Plating',    cat: 'orbital',   w: 2, h: 2, passable: true,  speedMult: 1.15, coverBonus: 0.05, bridgeSafe: true,  blocksEnemy: false, blocksProj: false, hp: 500,  cost: { iron_ingot: 1 },                                  role: 'deck',      mat: 'metal', hardness: 0.80, shieldFactor: 0.10, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:deck_floor' },
    { id: 'hull_bulkhead',  name: 'Hull Bulkhead',   cat: 'orbital',   w: 2, h: 1, passable: false, speedMult: 0.00, coverBonus: 0.55, bridgeSafe: false, blocksEnemy: true,  blocksProj: true,  hp: 960,  cost: { iron_ingot: 4, reinforced_beam: 2 },              role: 'wall',      mat: 'metal', hardness: 0.96, shieldFactor: 0.96, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:hull_bulkhead' },
    { id: 'view_window',    name: 'Viewport Glass',  cat: 'orbital',   w: 2, h: 1, passable: false, speedMult: 0.00, coverBonus: 0.12, bridgeSafe: false, blocksEnemy: true,  blocksProj: false, hp: 120,  cost: { crystal: 2, iron_ingot: 1 },                      role: 'wall',      mat: 'glass', hardness: 0.25, shieldFactor: 0.20, flammable: false, transparent: true, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:view_window' },
    { id: 'airlock',        name: 'Powered Airlock', cat: 'orbital',   w: 2, h: 2, passable: true,  speedMult: 0.95, coverBonus: 0.30, bridgeSafe: true,  blocksEnemy: true,  blocksProj: true,  hp: 580,  cost: { iron_ingot: 3, reinforced_beam: 1 },              role: 'airlock',   mat: 'metal', hardness: 0.90, shieldFactor: 0.90, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:airlock' },
    { id: 'reactor_core',   name: 'Fusion Core',     cat: 'orbital',   w: 3, h: 3, passable: false, speedMult: 0.00, coverBonus: 0.30, bridgeSafe: true,  blocksEnemy: false, blocksProj: true,  hp: 720,  cost: { arcane_core: 2, iron_ingot: 4 },                  role: 'generator', mat: 'metal', hardness: 0.85, shieldFactor: 0.50, flammable: false, powerOut: 25, range: 0, damage: 0, fireRate: 0, captureRadius: 6, sprite: 'proc:reactor_core' },
    { id: 'grav_emitter',   name: 'Gravity Emitter', cat: 'orbital',   w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.20, bridgeSafe: true,  blocksEnemy: false, blocksProj: false, hp: 360,  cost: { arcane_core: 1, iron_ingot: 2 },                  role: 'emitter',   mat: 'metal', hardness: 0.70, shieldFactor: 0.30, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:grav_emitter' },
    { id: 'air_scrubber',   name: 'Air Scrubber',    cat: 'orbital',   w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.20, bridgeSafe: true,  blocksEnemy: false, blocksProj: false, hp: 320,  cost: { crystal: 2, iron_ingot: 2 },                      role: 'scrubber',  mat: 'metal', hardness: 0.65, shieldFactor: 0.30, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:air_scrubber' },
    { id: 'console_desk',   name: 'Helm Console',    cat: 'orbital',   w: 2, h: 1, passable: false, speedMult: 0.00, coverBonus: 0.18, bridgeSafe: true,  blocksEnemy: false, blocksProj: false, hp: 160,  cost: { iron_ingot: 1, crystal: 1 },                      role: 'prop',      mat: 'metal', hardness: 0.45, shieldFactor: 0.20, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:console_desk' },
    { id: 'med_bay',        name: 'Med Pod',         cat: 'orbital',   w: 2, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.18, bridgeSafe: true,  blocksEnemy: false, blocksProj: false, hp: 200,  cost: { crystal: 1, iron_ingot: 2 },                      role: 'prop',      mat: 'glass', hardness: 0.40, shieldFactor: 0.20, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:med_bay' },
    { id: 'cargo_crate',    name: 'Cargo Crate',     cat: 'orbital',   w: 1, h: 1, passable: false, speedMult: 0.00, coverBonus: 0.24, bridgeSafe: true,  blocksEnemy: false, blocksProj: true,  hp: 140,  cost: { plank: 1, iron_ingot: 1 },                        role: 'prop',      mat: 'wood',  hardness: 0.35, shieldFactor: 0.35, flammable: true,  range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:cargo_crate' },
    { id: 'thruster_pod',   name: 'Engine Nacelle',  cat: 'orbital',   w: 3, h: 2, passable: false, speedMult: 0.00, coverBonus: 0.35, bridgeSafe: true,  blocksEnemy: false, blocksProj: true,  hp: 680,  cost: { iron_ingot: 4, arcane_core: 1 },                  role: 'thruster',  mat: 'metal', hardness: 0.90, shieldFactor: 0.80, flammable: false, range: 0, damage: 0, fireRate: 0, captureRadius: 0, sprite: 'proc:thruster_pod' }
  ];
  const STRUCTURE_BY_ID = {};
  for (let i = 0; i < STRUCTURES.length; i++) STRUCTURE_BY_ID[STRUCTURES[i].id] = STRUCTURES[i];

  /** Reusable blueprint stamps (relative offsets dx, dy from anchor) */
  const BLUEPRINTS = [
    {
      id: 'watch_post',
      name: 'Watch Post',
      items: [
        { type: 'tower_ballista', dx: 0, dy: 0 },
        { type: 'tower_brazier',  dx: 2, dy: 0 },
        { type: 'flag',           dx: 1, dy: 2 },
        { type: 'road',           dx: 0, dy: 2, w: 3, h: 1 }
      ]
    },
    {
      id: 'bridge_crossing_stone',
      name: 'Stone Bridgehead',
      items: [
        { type: 'bridge_stone', dx: 0, dy: 0, w: 12, h: 2 },
        { type: 'tower_brazier', dx: -2, dy: -1 },
        { type: 'tower_brazier', dx: 12, dy: -1 },
        { type: 'flag', dx: 12, dy: 2 }
      ]
    },
    {
      id: 'gatehouse_wall',
      name: 'Gatehouse Pair',
      items: [
        { type: 'wall', dx: 0, dy: -3, w: 2, h: 3 },
        { type: 'tower_ballista', dx: 0, dy: 0 },
        { type: 'gate', dx: 0, dy: 2 },
        { type: 'tower_ballista', dx: 0, dy: 4 },
        { type: 'wall', dx: 0, dy: 6, w: 2, h: 3 }
      ]
    },
    {
      id: 'village_hamlet',
      name: 'Village Hamlet',
      items: [
        { type: 'road', dx: 0, dy: 2, w: 8, h: 1 },
        { type: 'house', dx: 0, dy: 0 },
        { type: 'house', dx: 3, dy: 0 },
        { type: 'house', dx: 1, dy: 3 },
        { type: 'house', dx: 5, dy: 3 },
        { type: 'flag', dx: 6, dy: 1 }
      ]
    },
    {
      id: 'citadel_compound',
      name: 'Citadel Compound',
      items: [
        { type: 'wall_corner', dx: 0, dy: 0 },
        { type: 'wall', dx: 2, dy: 0, w: 10, h: 1 },
        { type: 'wall_corner', dx: 12, dy: 0 },
        { type: 'wall', dx: 0, dy: 2, w: 1, h: 8 },
        { type: 'wall', dx: 13, dy: 2, w: 1, h: 8 },
        { type: 'wall_corner', dx: 0, dy: 10 },
        { type: 'wall', dx: 2, dy: 11, w: 10, h: 1 },
        { type: 'wall_corner', dx: 12, dy: 10 },
        { type: 'gate', dx: 0, dy: 5 },
        { type: 'tower_ballista', dx: 0, dy: 3 },
        { type: 'tower_ballista', dx: 0, dy: 7 },
        { type: 'keep', dx: 5, dy: 3 },
        { type: 'flag', dx: 3, dy: 5 }
      ]
    }
  ];
  const BLUEPRINT_BY_ID = {};
  for (let i = 0; i < BLUEPRINTS.length; i++) BLUEPRINT_BY_ID[BLUEPRINTS[i].id] = BLUEPRINTS[i];

  const FORMATIONS = ['column', 'block', 'line', 'wedge', 'phalanx', 'scatter'];
  const ORDERS = ['march', 'halt', 'retreat', 'hold', 'cross_bridge'];
  const ROUTE_MODES = ['report_block', 'route_around', 'force_direct'];
  const BOUNDARY_MODES = ['none', 'leash', 'rect'];
  const TRANSIT_MODES = ['walk', 'boat'];
  const WALL_MATERIALS = ['wood', 'stone', 'glass', 'metal', 'soil', 'water', 'lava', 'steam', 'air', 'hull', 'floor', 'reactor', 'wire', 'debris'];
  const CAMERA_CMDS = ['wide', 'close', 'pan', 'follow', 'hold'];
  const EASINGS = ['smooth', 'linear', 'easeIn', 'easeOut', 'easeInOut', 'hold'];
  const INSIGNIAS = ['crown', 'star', 'chevron', 'diamond', 'cross', 'shield'];

  /** Named world landmarks (canonical reference coordinates for both continents) */
  const CONTINENTS = [
    {
      id: 'vaelora',
      name: 'Vaelora',
      subtitle: 'Emerald Westlands',
      bounds: { x0: 48, y0: 42, x1: 446, y1: 472 },
      landmarks: [
        { name: 'Verdant Delta', x: 245, y: 382 },
        { name: 'Spine of Glass', x: 186, y: 175 },
        { name: 'Sable Ford', x: 256, y: 274 },
        { name: 'Oldwatch Ruins', x: 132, y: 298 },
        { name: 'Amberwood', x: 326, y: 168 }
      ]
    },
    {
      id: 'khar_vesh',
      name: 'Khar-Vesh',
      subtitle: 'Crimson Ashlands',
      bounds: { x0: 562, y0: 40, x1: 974, y1: 472 },
      landmarks: [
        { name: 'Ashen Gorge', x: 690, y: 268 },
        { name: 'Fort Magma', x: 758, y: 262 },
        { name: 'Ashfang Peaks', x: 874, y: 166 },
        { name: 'Magma Fork', x: 702, y: 368 },
        { name: 'Jade Terrace', x: 626, y: 178 }
      ]
    }
  ];

  const DEFAULT_INVENTORY = {
    wood: 120,
    stone: 140,
    earth: 90,
    ore: 60,
    crystal: 24,
    coal: 55,
    gold: 18,
    plank: 40,
    brick: 36,
    dressed_stone: 60,
    iron_ingot: 24,
    mortar: 40,
    reinforced_beam: 18,
    arcane_core: 6
  };

  return {
    VERSION: '1.0.0',
    WORLD_W,
    WORLD_H,
    CELL_PX,
    TERRAINS,
    TERRAIN_BY_KEY,
    RESOURCES,
    RESOURCE_BY_KEY,
    FACTIONS,
    FACTION_BY_KEY,
    ITEMS,
    ITEM_BY_ID,
    RECIPES,
    RECIPE_BY_ID,
    STRUCTURES,
    STRUCTURE_BY_ID,
    BLUEPRINTS,
    BLUEPRINT_BY_ID,
    FORMATIONS,
    ORDERS,
    ROUTE_MODES,
    BOUNDARY_MODES,
    TRANSIT_MODES,
    WALL_MATERIALS,
    CAMERA_CMDS,
    EASINGS,
    INSIGNIAS,
    CONTINENTS,
    DEFAULT_INVENTORY
  };
});
