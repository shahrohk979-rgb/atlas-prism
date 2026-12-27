/**
 * src/orbital_gen.js — Parameterized Orbital Fleet Parade & Enterable Cutaway Interior Generator.
 *
 * Dual-environment UMD: CommonJS (Node CLI) + window.Atlas.OrbitalGen (Browser).
 * Zero DOM, zero eval, zero network. Generates valid Ashen Atlas scenes using the
 * exact same structures, walls, component networks, materials, and soldier groups
 * as terrestrial worlds — visibly distinct deep-space orbital aesthetic.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'), require('./schema.js'));
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.OrbitalGen = factory(root.Atlas.Catalog, root.Atlas.Schema);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cat, Schema) {
  'use strict';

  function mulberry32(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  const SCALE_PRESETS = {
    small:    { shipW: 156, shipH: 66,  cutW: 84,  cutH: 38, rooms: 6,  crewBase: 28, fleetSpread: 0.78 },
    standard: { shipW: 216, shipH: 92,  cutW: 116, cutH: 48, rooms: 8,  crewBase: 54, fleetSpread: 1.00 },
    massive:  { shipW: 276, shipH: 116, cutW: 152, cutH: 60, rooms: 12, crewBase: 92, fleetSpread: 1.18 }
  };

  const ROOM_TEMPLATES = [
    { kind: 'reactor',      name: 'Reactor Bay',    color: '#1b2e44', prop: 'reactor_core',  role: 'generator' },
    { kind: 'bridge',       name: 'Command Bridge', color: '#142a3a', prop: 'console_desk',  role: 'bridge' },
    { kind: 'gravity',      name: 'Gravity Core',   color: '#192f3e', prop: 'grav_emitter',  role: 'emitter' },
    { kind: 'life_support', name: 'Life Support',   color: '#14302c', prop: 'air_scrubber',  role: 'scrubber' },
    { kind: 'med_bay',      name: 'Med Bay',        color: '#16302d', prop: 'med_bay',       role: 'med' },
    { kind: 'airlock',      name: 'Airlock Bay',    color: '#2d261a', prop: 'airlock',       role: 'airlock' },
    { kind: 'cargo',        name: 'Cargo Hold',     color: '#26231d', prop: 'cargo_crate',   role: 'cargo' },
    { kind: 'quarters',     name: 'Crew Quarters',  color: '#1d2233', prop: 'console_desk',  role: 'quarters' },
    { kind: 'science',      name: 'Sensor Lab',     color: '#1b253f', prop: 'med_bay',       role: 'lab' },
    { kind: 'armory',       name: 'Bulkhead Vault', color: '#2b1e24', prop: 'cargo_crate',   role: 'vault' },
    { kind: 'engineering',  name: 'Conduit Deck',   color: '#24232d', prop: 'junction_node', role: 'eng' },
    { kind: 'hydroponics',  name: 'Bio Bay',        color: '#153122', prop: 'med_bay',       role: 'bio' }
  ];

  /**
   * Generate a complete, editable, playable orbital fleet parade + enterable cutaway scene.
   * @param {object} opts
   *   - seed: integer
   *   - scale: 'small' | 'standard' | 'massive'
   *   - shipCount: 1..5 (default 3)
   *   - rooms: 4..12
   *   - vacuum: boolean (default true outside hull / unpressurized when scrubber unpowered)
   *   - artificialGravity: boolean (default true when grav_emitter powered)
   *   - powerLinked: boolean (default true; false demonstrates unpowered counterfactual!)
   *   - breachRoom: boolean (default false; true demonstrates breached viewport vacuum hazard!)
   *   - crewCount: optional override
   */
  const DEFAULT_SEED = 20261299;
  const ESCORT_ACCENTS = ['#f2a83b', '#30e8a8', '#ff6482', '#9c78ff', '#58d6ff', '#ffd166', '#ff8f5a', '#7ef2a1'];
  const ESCORT_HULLS = ['#525b6c', '#465466', '#4a5364', '#4d5568', '#596273', '#3f4d5c'];
  const ESCORT_DETAILS = ['standard', 'reinforced', 'survey', 'patrol', 'signal', 'cargo'];

  function generateOrbitalScene(opts) {
    opts = opts || {};
    const seed = Number.isInteger(opts.seed) && opts.seed >= 0 ? opts.seed : DEFAULT_SEED;
    const rng = mulberry32(seed);
    const isDefaultSeed = seed === DEFAULT_SEED;
    const scaleKey = SCALE_PRESETS[opts.scale] ? opts.scale : 'standard';
    const preset = SCALE_PRESETS[scaleKey];
    const shipCount = clamp(parseInt(opts.shipCount, 10) || 3, 1, 5);
    const roomCount = clamp(parseInt(opts.rooms, 10) || preset.rooms, 4, 12);
    const vacuum = opts.vacuum !== false;
    const artificialGravity = opts.artificialGravity !== false;
    const powerLinked = opts.powerLinked !== false;
    const breachRoom = opts.breachRoom === true;
    const crewTotal = clamp(parseInt(opts.crewCount, 10) || preset.crewBase, 8, 240);

    const W = Cat.WORLD_W;
    const H = Cat.WORLD_H;

    const sc = Schema.makeEmptyScene({
      id: opts.id || `orbital_${scaleKey}_${seed}`,
      name: opts.name || `Orbital Fleet (${scaleKey}, ${shipCount} ships)`,
      description: `Seeded ${scaleKey} orbital fleet parade with ${shipCount} distinct silhouettes, enterable ${roomCount}-room cutaway flagship, power-linked reactor/gravity/airlock/lights, and crew patrols.`,
      seed,
      duration: Number(opts.duration) > 0 ? Number(opts.duration) : 20.0
    });

    sc.theme = 'orbital';
    sc.environment = {
      vacuum,
      gravity: artificialGravity ? 1.0 : 0.0,
      ambientTemp: 210,
      airPressure: vacuum ? 0.0 : 1.0,
      riverFlow: false,
      scale: scaleKey
    };
    sc.settings = {
      sandbox: true,
      lavaSinking: false,
      lavaSinkDuration: 0.65,
      unitSizePx: 5.5,
      captureTime: 2.0,
      showTerritoryOverview: false
    };

    // Flagship placement near world center so wide parade frames beautifully
    const fx = Math.round((W - preset.shipW) * 0.5 - 32);
    const fy = Math.round((H - preset.shipH) * 0.5 - 8);
    const cutW = preset.cutW;
    const cutH = preset.cutH;
    const cx0 = fx + Math.round((preset.shipW - cutW) * 0.46);
    const cy0 = fy + Math.round((preset.shipH - cutH) * 0.5);
    const cx1 = cx0 + cutW;
    const cy1 = cy0 + cutH;

    const structs = [];
    const components = [];
    const links = [];
    const matEdits = [];
    const rooms = [];
    let sidCounter = 1;
    let lidCounter = 1;

    function addStruct(type, x, y, w, h, owner, extra) {
      const def = Cat.STRUCTURE_BY_ID[type];
      const baseId = (extra && extra.id) || `orb_${type}_${sidCounter++}`;
      const rx = Math.round(x);
      const ry = Math.round(y);
      const rw = Math.max(1, Math.round(w !== undefined ? w : (def ? def.w : 1)));
      const rh = Math.max(1, Math.round(h !== undefined ? h : (def ? def.h : 1)));
      const extraCopy = extra ? Object.assign({}, extra) : {};
      let first = null;
      let part = 0;
      // Schema caps any single structure span at 128 cells; tile oversized
      // rectangles into adjacent legal spans while preserving first id and area.
      for (let oy = 0; oy < rh; oy += 128) {
        const ph = Math.min(128, rh - oy);
        for (let ox = 0; ox < rw; ox += 128) {
          const pw = Math.min(128, rw - ox);
          const pid = part === 0 ? baseId : `${baseId}_part${part + 1}`;
          const st = Object.assign({
            id: pid,
            type,
            owner: owner !== undefined ? owner : 4,
            hp: def ? def.hp : 300,
            maxHp: def ? def.hp : 300,
            facing: 0
          }, extraCopy);
          st.id = pid;
          st.type = type;
          st.x = rx + ox;
          st.y = ry + oy;
          st.w = pw;
          st.h = ph;
          structs.push(st);
          if (!first) first = st;
          part++;
        }
      }
      return first;
    }

    function addComp(kind, id, x, y, structId, extra) {
      const node = Object.assign({
        id,
        kind,
        x: Math.round(x),
        y: Math.round(y),
        structId: structId || id,
        on: true
      }, extra || {});
      components.push(node);
      return node;
    }

    function addLink(from, to, kind) {
      links.push({
        id: `lnk_${lidCounter++}`,
        from,
        to,
        active: powerLinked,
        kind: kind || 'conduit'
      });
    }

    // 1. Lay real walkable Deck Plating across entire cutaway interior
    const spineH = 6;
    const spineY = Math.round((cy0 + cy1 - spineH) * 0.5);
    const roomTopH = spineY - cy0;
    const roomBotY = spineY + spineH;
    const roomBotH = cy1 - roomBotY;

    addStruct('deck_floor', cx0, cy0, cutW, cutH, 4, { id: 'main_deck_floor', hp: 1200, maxHp: 1200 });

    // 2. Partition North and South bays into real connected rooms
    const northCount = Math.ceil(roomCount * 0.5);
    const southCount = roomCount - northCount;
    const orderedTemplates = ROOM_TEMPLATES.slice(0, roomCount);
    // Seeded Fisher-Yates shuffle of nonessential rooms only; the first six
    // essential templates keep their canonical ordering.
    if (!isDefaultSeed && orderedTemplates.length > 6) {
      for (let i = orderedTemplates.length - 1; i >= 6; i--) {
        const j = 6 + Math.floor(rng() * (i - 5));
        const tmp = orderedTemplates[i];
        orderedTemplates[i] = orderedTemplates[j];
        orderedTemplates[j] = tmp;
      }
    }
    // Ensure reactor, bridge, gravity, life_support, med_bay, airlock are always first 6
    const northDefs = [];
    const southDefs = [];
    for (let i = 0; i < orderedTemplates.length; i++) {
      if (i % 2 === 0 && southDefs.length < southCount) southDefs.push(orderedTemplates[i]);
      else if (northDefs.length < northCount) northDefs.push(orderedTemplates[i]);
      else southDefs.push(orderedTemplates[i]);
    }
    // Keep Bridge at fore-most north slot (bow-right) and Reactor at aft south slot!
    const bSouthIdx = southDefs.findIndex(r => r.kind === 'bridge');
    if (bSouthIdx >= 0 && northDefs.length > 0) {
      const tmp = northDefs[northDefs.length - 1];
      northDefs[northDefs.length - 1] = southDefs[bSouthIdx];
      southDefs[bSouthIdx] = tmp;
    } else {
      const bNorthIdx = northDefs.findIndex(r => r.kind === 'bridge');
      if (bNorthIdx >= 0 && bNorthIdx !== northDefs.length - 1) {
        const tmp = northDefs[northDefs.length - 1];
        northDefs[northDefs.length - 1] = northDefs[bNorthIdx];
        northDefs[bNorthIdx] = tmp;
      }
    }

    // Outer perimeter bulkheads with recessed viewports along north/south hulls
    addStruct('hull_bulkhead', cx0, cy0 - 1, cutW, 1, 4, { id: 'hull_outer_n' });
    addStruct('hull_bulkhead', cx0, cy1, cutW, 1, 4, { id: 'hull_outer_s' });
    addStruct('hull_bulkhead', cx0 - 1, cy0 - 1, 1, cutH + 2, 4, { id: 'hull_outer_w' });
    addStruct('hull_bulkhead', cx1, cy0 - 1, 1, Math.max(4, spineY - cy0 + 1), 4, { id: 'hull_outer_en' });
    addStruct('hull_bulkhead', cx1, spineY + spineH, 1, Math.max(4, cy1 - (spineY + spineH) + 1), 4, { id: 'hull_outer_es' });
    // Forward bridge wide reinforced viewport glass!
    addStruct('view_window', cx1, spineY, 1, spineH, 4, { id: 'bridge_viewport_bow' });

    // Rear engine nacelles mounted directly on aft hull
    const engYs = [cy0 + 5, spineY + 2, cy1 - 7];
    for (let ei = 0; ei < engYs.length; ei++) {
      addStruct('thruster_pod', cx0 - 4, engYs[ei], 3, 2, 4, { id: `flagship_thruster_${ei}`, facing: 180 });
    }

    let reactorCompId = null;
    const spineJunctions = [];

    // Helper to build a single room bay
    function buildBay(def, rx, ry, rw, rh, side, idx) {
      const roomId = `room_${def.kind}_${side}_${idx}`;
      const doorW = 2;
      const doorX = Math.round(rx + rw * 0.5 - 1);
      const isBridge = def.kind === 'bridge';
      const isBreached = breachRoom && def.kind === 'airlock';

      // Side partition wall (skip left outer wall)
      if (rx > cx0 + 1) {
        addStruct('hull_bulkhead', rx, ry, 1, rh, 4, { id: `div_${roomId}` });
      }
      // Corridor-facing bulkhead with powered airlock doorway!
      const wallY = side === 'north' ? (ry + rh - 1) : ry;
      const leftSegW = doorX - rx;
      const rightSegX = doorX + doorW;
      const rightSegW = (rx + rw) - rightSegX;
      if (leftSegW > 0) addStruct('hull_bulkhead', rx, wallY, leftSegW, 1, 4, { id: `cwall_l_${roomId}` });
      if (rightSegW > 0) addStruct('hull_bulkhead', rightSegX, wallY, rightSegW, 1, 4, { id: `cwall_r_${roomId}` });

      const doorStruct = addStruct('airlock', doorX, side === 'north' ? (wallY - 1) : wallY, doorW, 2, 4, {
        id: `airlock_${roomId}`,
        label: def.name
      });
      const doorComp = addComp('airlock', doorStruct.id, doorX + 1, wallY, doorStruct.id);

      // Exterior viewport window along hull wall
      const winW = clamp(Math.floor(rw * 0.45), 4, 10);
      const winX = Math.round(rx + (rw - winW) * 0.5);
      const winY = side === 'north' ? (ry - 1) : (ry + rh);
      addStruct('view_window', winX, winY, winW, 1, 4, {
        id: `win_${roomId}`,
        hp: isBreached ? 0 : 120,
        maxHp: 120
      });

      // Junction node on central spine corridor opposite doorway
      const jx = doorX;
      const jy = side === 'north' ? (spineY + 1) : (spineY + spineH - 2);
      const jId = `junc_${roomId}`;
      addStruct('junction_node', jx, jy, 1, 1, 4, { id: jId });
      addComp('relay', jId, jx, jy, jId);
      spineJunctions.push(jId);
      addLink(jId, doorComp.id, 'conduit');

      // Signal light inside room corner
      const lx = rx + 2;
      const ly = side === 'north' ? (ry + 2) : (ry + rh - 3);
      const lId = `light_${roomId}`;
      addStruct('signal_light', lx, ly, 1, 1, 4, { id: lId });
      addComp('light', lId, lx, ly, lId);
      addLink(jId, lId, 'conduit');

      // Thematic interior props & functional power nodes
      const midX = Math.round(rx + rw * 0.5);
      const midY = Math.round(ry + rh * 0.5);
      if (def.kind === 'reactor') {
        const rStruct = addStruct('reactor_core', midX - 1, midY - 1, 3, 3, 4, { id: `reactor_main`, label: 'Core A' });
        addComp('reactor', rStruct.id, midX, midY, rStruct.id, { output: 30, on: true });
        reactorCompId = rStruct.id;
        addLink(rStruct.id, jId, 'conduit');
        // Safety glass observation partition inside reactor bay
        addStruct('wall_glass', midX + 3, midY - 1, 1, 3, 4, { id: 'reactor_shield_glass' });
        matEdits.push([midX, midY, 'reactor', 700, 0.0, 0.72, 0.05, 0, 0]);
        matEdits.push([midX + 1, midY, 'metal', 800, 0.0, 0.48, 0.02, 0, 0]);
      } else if (def.kind === 'gravity') {
        const gStruct = addStruct('grav_emitter', midX - 1, midY - 1, 2, 2, 4, { id: `grav_${roomId}`, label: 'Grav Ring' });
        addComp('grav_emitter', gStruct.id, midX, midY, gStruct.id);
        addLink(jId, gStruct.id, 'conduit');
        addStruct('console_desk', rx + rw - 4, side === 'north' ? ry + 2 : ry + rh - 3, 2, 1, 4);
      } else if (def.kind === 'life_support') {
        const aStruct = addStruct('air_scrubber', midX - 1, midY - 1, 2, 2, 4, { id: `scrubber_${roomId}`, label: 'O2 Array' });
        addComp('air_scrubber', aStruct.id, midX, midY, aStruct.id);
        addLink(jId, aStruct.id, 'conduit');
        if (rw >= 12) {
          const a2 = addStruct('air_scrubber', midX + 2, midY - 1, 2, 2, 4, { id: `scrubber2_${roomId}` });
          addComp('air_scrubber', a2.id, midX + 3, midY, a2.id);
          addLink(jId, a2.id, 'conduit');
        }
      } else if (def.kind === 'bridge') {
        addStruct('console_desk', midX - 1, side === 'north' ? ry + 2 : ry + rh - 3, 2, 1, 4, { id: 'helm_main' });
        if (rw >= 12) {
          addStruct('console_desk', midX + 2, side === 'north' ? ry + 3 : ry + rh - 4, 2, 1, 4, { id: 'helm_nav' });
          addStruct('console_desk', midX - 4, side === 'north' ? ry + 3 : ry + rh - 4, 2, 1, 4, { id: 'helm_tac' });
        }
        const bl = addStruct('signal_light', rx + rw - 3, side === 'north' ? ry + 2 : ry + rh - 3, 1, 1, 4, { id: 'bridge_beacon' });
        addComp('light', bl.id, bl.x, bl.y, bl.id);
        addLink(jId, bl.id, 'conduit');
      } else if (def.kind === 'med_bay' || def.kind === 'science' || def.kind === 'hydroponics') {
        addStruct('med_bay', midX - 2, midY - 1, 2, 2, 4);
        if (rw >= 12) addStruct('med_bay', midX + 1, midY - 1, 2, 2, 4);
        addStruct('console_desk', rx + 2, midY, 2, 1, 4);
      } else if (def.kind === 'cargo' || def.kind === 'armory') {
        addStruct('cargo_crate', rx + 3, midY - 1, 1, 1, 4);
        addStruct('cargo_crate', rx + 5, midY - 1, 1, 1, 4);
        addStruct('cargo_crate', rx + 4, midY + 1, 1, 1, 4);
        if (def.kind === 'armory') {
          addStruct('wall_metal', midX + 1, midY - 1, 2, 1, 4);
        } else {
          addStruct('cargo_crate', midX + 2, midY, 1, 1, 4);
        }
      } else if (def.kind === 'airlock') {
        addStruct('console_desk', rx + 2, side === 'north' ? ry + 3 : ry + rh - 4, 2, 1, 4);
        addStruct('cargo_crate', rx + rw - 4, midY, 1, 1, 4);
        if (isBreached) {
          matEdits.push([midX, side === 'north' ? ry + 1 : ry + rh - 2, 'air', 0, 0, 0.05, 1.0, 0, side === 'north' ? -0.9 : 0.9]);
        }
      } else {
        addStruct('console_desk', midX - 1, midY, 2, 1, 4);
        addStruct('cargo_crate', rx + rw - 4, midY, 1, 1, 4);
      }

      rooms.push({
        id: roomId,
        name: def.name,
        kind: def.kind,
        x: rx,
        y: ry,
        w: rw,
        h: rh,
        color: def.color,
        lit: powerLinked,
        pressurized: !isBreached && (powerLinked || !vacuum),
        hasGravity: artificialGravity && powerLinked,
        breached: isBreached,
        doorX: doorX + 1,
        doorY: side === 'north' ? (wallY + 2) : (wallY - 1),
        centerX: midX,
        centerY: midY
      });
    }

    // Add central spine corridor as a real pressurized, lit, gravity-covered room!
    rooms.push({
      id: 'room_spine_corridor',
      name: 'Central Spine',
      kind: 'corridor',
      x: cx0,
      y: spineY,
      w: cutW,
      h: spineH,
      color: '#132030',
      lit: powerLinked,
      pressurized: powerLinked || !vacuum,
      hasGravity: artificialGravity && powerLinked,
      breached: false,
      doorX: cx0 + 2,
      doorY: spineY + 3,
      centerX: cx0 + Math.round(cutW * 0.5),
      centerY: spineY + 3
    });

    // Build North & South room rows evenly
    const nw = Math.floor(cutW / Math.max(1, northDefs.length));
    for (let i = 0; i < northDefs.length; i++) {
      const rx = cx0 + i * nw;
      const rw = i === northDefs.length - 1 ? (cx1 - rx) : nw;
      buildBay(northDefs[i], rx, cy0, rw, roomTopH, 'north', i);
    }
    const sw = Math.floor(cutW / Math.max(1, southDefs.length));
    for (let i = 0; i < southDefs.length; i++) {
      const rx = cx0 + i * sw;
      const rw = i === southDefs.length - 1 ? (cx1 - rx) : sw;
      buildBay(southDefs[i], rx, roomBotY, rw, roomBotH, 'south', i);
    }

    // Spine corridor chain links connecting Reactor -> every room junction!
    spineJunctions.sort((a, b) => {
      const na = components.find(c => c.id === a);
      const nb = components.find(c => c.id === b);
      return (na ? na.x : 0) - (nb ? nb.x : 0);
    });
    for (let i = 0; i < spineJunctions.length - 1; i++) {
      addLink(spineJunctions[i], spineJunctions[i + 1], 'conduit');
    }
    // Guarantee reactor links to spine even if layout shifted
    if (reactorCompId && spineJunctions.length && !links.some(l => l.from === reactorCompId || l.to === reactorCompId)) {
      addLink(reactorCompId, spineJunctions[0], 'conduit');
    }

    // Add glowing spine floor guide lights (seeded phase adds structural variety)
    const spineLightPhase = isDefaultSeed ? 0 : (Math.imul(seed >>> 0, 2654435761) >>> 0) % 4;
    for (let lx = cx0 + 8 + spineLightPhase; lx < cx1 - 6; lx += 16) {
      const sl = addStruct('signal_light', lx, spineY + 2, 1, 1, 4, { id: `spine_light_${lx}` });
      addComp('light', sl.id, lx, spineY + 2, sl.id);
      if (spineJunctions.length) {
        let best = spineJunctions[0], bestD = 1e9;
        for (const jid of spineJunctions) {
          const jn = components.find(c => c.id === jid);
          const d = Math.abs((jn ? jn.x : 0) - lx);
          if (d < bestD) { bestD = d; best = jid; }
        }
        addLink(best, sl.id, 'conduit');
      }
    }

    // 3. Build 3+ Distinct Fleet Parade Ship Silhouettes
    const ships = [
      {
        id: 'ship_vanguard',
        name: 'Vanguard Dreadnought',
        variant: 'dreadnought',
        x: fx,
        y: fy,
        w: preset.shipW,
        h: preset.shipH,
        cutX: cx0,
        cutY: cy0,
        cutW,
        cutH,
        heading: 0,
        cutaway: true,
        thrusterPower: powerLinked ? 1.0 : 0.25,
        accent: '#40c8ff',
        hullColor: '#485569',
        rooms
      }
    ];

    function placeEscort(ship, baseX, baseY) {
      const bx = Math.round(baseX);
      const by = Math.round(baseY);
      if (isDefaultSeed) {
        ship.x = bx;
        ship.y = by;
        return;
      }
      const maxX = Math.max(1, W - ship.w - 1);
      const maxY = Math.max(1, H - ship.h - 1);
      const ox = clamp(bx, 1, maxX);
      const oy = clamp(by, 1, maxY);
      let px = ox;
      let py = oy;
      for (let attempt = 0; attempt < 24; attempt++) {
        const cx = Math.round(clamp(ox + (rng() * 2 - 1) * 6, 1, maxX));
        const cy = Math.round(clamp(oy + (rng() * 2 - 1) * 6, 1, maxY));
        let hit = false;
        for (const s of ships) {
          if (cx < s.x + s.w + 4 && cx + ship.w + 4 > s.x && cy < s.y + s.h + 4 && cy + ship.h + 4 > s.y) {
            hit = true;
            break;
          }
        }
        if (!hit) {
          px = cx;
          py = cy;
          break;
        }
      }
      ship.x = px;
      ship.y = py;
      ship.accent = ESCORT_ACCENTS[Math.floor(rng() * ESCORT_ACCENTS.length)];
      ship.hullColor = ESCORT_HULLS[Math.floor(rng() * ESCORT_HULLS.length)];
      ship.detail = ESCORT_DETAILS[Math.floor(rng() * ESCORT_DETAILS.length)];
      ship.registry = `ATL-${String(seed % 100000).padStart(5, '0')}-${Math.floor(rng() * 900 + 100)}`;
      ship.thrusterPower = Number(clamp(ship.thrusterPower + (rng() * 0.1 - 0.05), 0.5, 1).toFixed(2));
    }

    if (shipCount >= 2) {
      const cw = Math.round(preset.shipW * 0.80);
      const ch = Math.round(preset.shipH * 0.72);
      const ship = {
        id: 'ship_aegis',
        name: 'Aegis Carrier',
        variant: 'carrier',
        x: 0,
        y: 0,
        w: cw,
        h: ch,
        heading: 0,
        cutaway: false,
        thrusterPower: 0.92,
        accent: '#f2a83b',
        hullColor: '#525b6c',
        rooms: []
      };
      placeEscort(ship, fx + preset.shipW * 0.88 + 18 * preset.fleetSpread, Math.max(36, fy - ch - 26 * preset.fleetSpread));
      ships.push(ship);
    }
    if (shipCount >= 3) {
      const rwShip = Math.round(preset.shipW * 0.68);
      const rhShip = Math.round(preset.shipH * 0.54);
      const ship = {
        id: 'ship_solstice',
        name: 'Solstice Frigate',
        variant: 'frigate',
        x: 0,
        y: 0,
        w: rwShip,
        h: rhShip,
        heading: 0,
        cutaway: false,
        thrusterPower: 0.85,
        accent: '#30e8a8',
        hullColor: '#465466',
        rooms: []
      };
      placeEscort(ship, Math.max(32, fx - rwShip * 0.72 - 12 * preset.fleetSpread), Math.min(H - rhShip - 34, fy + preset.shipH + 18 * preset.fleetSpread));
      ships.push(ship);
    }
    if (shipCount >= 4) {
      const sw4 = Math.round(preset.shipW * 0.50);
      const sh4 = Math.round(preset.shipH * 0.42);
      const ship = {
        id: 'ship_halcyon',
        name: 'Halcyon Escort',
        variant: 'frigate',
        x: 0,
        y: 0,
        w: sw4,
        h: sh4,
        heading: 0,
        cutaway: false,
        thrusterPower: 0.88,
        accent: '#ff6482',
        hullColor: '#4a5364',
        rooms: []
      };
      placeEscort(ship, Math.min(W - sw4 - 30, fx + preset.shipW * 1.05), Math.min(H - sh4 - 32, fy + preset.shipH + 22 * preset.fleetSpread));
      ships.push(ship);
    }
    if (shipCount >= 5) {
      const sw5 = Math.round(preset.shipW * 0.54);
      const sh5 = Math.round(preset.shipH * 0.48);
      const ship = {
        id: 'ship_bastion',
        name: 'Bastion Tender',
        variant: 'carrier',
        x: 0,
        y: 0,
        w: sw5,
        h: sh5,
        heading: 0,
        cutaway: false,
        thrusterPower: 0.78,
        accent: '#9c78ff',
        hullColor: '#4d5568',
        rooms: []
      };
      placeEscort(ship, Math.max(26, fx - sw5 * 0.85), Math.max(32, fy - sh5 - 16 * preset.fleetSpread));
      ships.push(ship);
    }

    // 4. Crew soldiers patrolling real corridors & rooms (obey bulkheads, airlocks, vacuum & gravity!)
    const bridgeRoom = rooms.find(r => r.kind === 'bridge') || rooms[rooms.length - 1];
    const reactorRoom = rooms.find(r => r.kind === 'reactor') || rooms[0];
    const airlockRoom = rooms.find(r => r.kind === 'airlock') || rooms[Math.min(1, rooms.length - 1)];

    const c1 = Math.max(4, Math.round(crewTotal * 0.36));
    const c2 = Math.max(3, Math.round(crewTotal * 0.32));
    const c3 = Math.max(2, crewTotal - c1 - c2);

    const groups = [
      {
        id: 'crew_spine_patrol',
        name: 'Cobalt Deck Crew',
        owner: 4,
        count: c1,
        formation: 'column',
        cols: 2,
        spacing: 1.05,
        startTime: 0.0,
        speed: 5.8,
        direction: 1,
        order: 'march',
        routeMode: 'route_around',
        transitMode: 'walk',
        boundary: { mode: 'rect', x0: cx0 + 1, y0: spineY + 1, x1: cx1 - 2, y1: spineY + spineH - 2 },
        waypoints: [
          [cx0 + 8, spineY + 3],
          [cx1 - 8, spineY + 3],
          [cx0 + 14, spineY + 3]
        ],
        commander: { name: 'Cmdr. Vance', insignia: 'star', bonusAtk: 0.25, bonusMorale: 0.25, auraRadius: 7 },
        unitStats: { hp: 100, atk: 16, def: 5, morale: 1.0 }
      },
      {
        id: 'crew_engineering',
        name: 'Amber Reactor Techs',
        owner: 3,
        count: c2,
        formation: 'scatter',
        cols: 3,
        spacing: 1.15,
        startTime: 0.2,
        speed: 4.5,
        direction: 1,
        order: 'march',
        routeMode: 'route_around',
        transitMode: 'walk',
        boundary: { mode: 'rect', x0: reactorRoom.x + 1, y0: reactorRoom.y + 1, x1: reactorRoom.x + reactorRoom.w - 2, y1: reactorRoom.y + reactorRoom.h - 2 },
        waypoints: [
          [reactorRoom.x + 3, reactorRoom.centerY],
          [reactorRoom.x + reactorRoom.w - 4, reactorRoom.centerY],
          [reactorRoom.centerX, reactorRoom.y + (reactorRoom.y > spineY ? 3 : reactorRoom.h - 4)]
        ],
        commander: { name: 'Chief Orin', insignia: 'diamond', bonusAtk: 0.15, bonusMorale: 0.25, auraRadius: 6 },
        unitStats: { hp: 90, atk: 12, def: 4, morale: 0.98 }
      },
      {
        id: 'crew_bridge_ops',
        name: 'Emerald Bridge Watch',
        owner: 1,
        count: c3,
        formation: 'line',
        cols: 4,
        spacing: 1.1,
        startTime: 0.4,
        speed: 4.2,
        direction: 1,
        order: 'march',
        routeMode: 'route_around',
        transitMode: 'walk',
        boundary: { mode: 'leash', radius: 9 },
        waypoints: [
          [bridgeRoom.x + 3, bridgeRoom.centerY],
          [bridgeRoom.x + bridgeRoom.w - 4, bridgeRoom.centerY]
        ],
        commander: { name: 'Capt. Mira', insignia: 'crown', bonusAtk: 0.2, bonusMorale: 0.3, auraRadius: 6 },
        unitStats: { hp: 95, atk: 14, def: 5, morale: 1.0 }
      }
    ];

    if (breachRoom && airlockRoom) {
      groups.push({
        id: 'crew_airlock_team',
        name: 'Damage Control',
        owner: 2,
        count: 6,
        formation: 'block',
        cols: 3,
        spacing: 1.0,
        startTime: 0.0,
        speed: 4.0,
        direction: 1,
        order: 'hold',
        routeMode: 'report_block',
        transitMode: 'walk',
        boundary: { mode: 'rect', x0: airlockRoom.x + 1, y0: airlockRoom.y + 1, x1: airlockRoom.x + airlockRoom.w - 2, y1: airlockRoom.y + airlockRoom.h - 2 },
        waypoints: [[airlockRoom.centerX, airlockRoom.centerY]],
        commander: null,
        unitStats: { hp: 80, atk: 10, def: 3, morale: 0.85 }
      });
    }

    // Add a faint fictional diagnostic pulse inside Cargo/Reactor on t=4.2s? Keep flagship intact by default;
    // user can trigger pulse interactively anytime or pass opts.demoPulse=true.
    const impactPulses = opts.demoPulse ? [{
      id: 'orb_demo_pulse',
      t: 4.2,
      x: reactorRoom.centerX + 3,
      y: reactorRoom.centerY,
      radius: 12,
      strength: 55,
      kind: 'pulse'
    }] : [];

    // Compute camera bounds so Fleet Parade frames ALL ships cleanly at 1280x720!
    let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    for (const sh of ships) {
      if (sh.x < minX) minX = sh.x;
      if (sh.y < minY) minY = sh.y;
      if (sh.x + sh.w > maxX) maxX = sh.x + sh.w;
      if (sh.y + sh.h > maxY) maxY = sh.y + sh.h;
    }
    const fleetCx = Math.round((minX + maxX) * 0.5);
    const fleetCy = Math.round((minY + maxY) * 0.5);
    const fleetSpanW = (maxX - minX) + 70;
    const fleetSpanH = (maxY - minY) + 56;
    const fleetZoom = Number(clamp(Math.min(1280 / (fleetSpanW * Cat.CELL_PX), 720 / (fleetSpanH * Cat.CELL_PX)), 0.14, 0.42).toFixed(4));

    const roomZoom = scaleKey === 'massive' ? 1.55 : (scaleKey === 'small' ? 1.95 : 1.75);
    const cutawayZoom = Number(clamp(Math.min(1280 / ((cutW + 30) * Cat.CELL_PX), 720 / ((cutH + 28) * Cat.CELL_PX)), 0.55, 1.35).toFixed(3));

    sc.orbitalShips = ships;
    sc.structures = structs;
    sc.components = components;
    sc.links = links;
    sc.materialEdits = matEdits;
    sc.materialRules = [];
    sc.impactPulses = impactPulses;
    sc.groups = groups;
    sc.cameraKeys = [
      { id: 'c_fleet',   t: 0.0,  cmd: 'wide',  x: fleetCx, y: fleetCy, zoom: fleetZoom, easing: 'smooth', label: 'Fleet Parade Wide' },
      { id: 'c_hold',    t: 3.0,  cmd: 'hold',  x: fleetCx, y: fleetCy, zoom: fleetZoom, easing: 'smooth', label: 'Hold Formation' },
      { id: 'c_cutaway', t: 6.5,  cmd: 'close', x: cx0 + Math.round(cutW * 0.5), y: cy0 + Math.round(cutH * 0.5), zoom: cutawayZoom, easing: 'easeInOut', label: 'Flagship Cutaway' },
      { id: 'c_reactor', t: 10.5, cmd: 'close', x: cx0 + Math.round(cutW * 0.44), y: spineY + 3, zoom: Number((roomZoom * 0.86).toFixed(2)), easing: 'easeInOut', label: 'Reactor & Conduit Deck' },
      { id: 'c_bridge',  t: 15.0, cmd: 'pan',   x: bridgeRoom.centerX, y: bridgeRoom.centerY + 4, zoom: roomZoom, easing: 'smooth', label: 'Command Bridge' },
      { id: 'c_out',     t: 20.0, cmd: 'wide',  x: fleetCx, y: fleetCy, zoom: fleetZoom, easing: 'smooth', label: 'Orbital Parade Out' }
    ];

    return sc;
  }

  return {
    generateOrbitalScene,
    SCALE_PRESETS
  };
});
