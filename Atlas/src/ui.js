/**
 * src/ui.js — Nontechnical Director Studio UI controller for Ashen Gorge Atlas.
 *
 * Connects Catalog, Schema, WorldGen, ModLoader, Scenarios, Sim, Editor, and Renderer
 * in vanilla Canvas 2D + DOM (zero framework, zero fetch, zero bundler).
 * Supports mouse, keyboard, and touch gestures (pinch zoom + single-finger pan/edit).
 * Exposes window.AtlasStudio for deterministic offline film capture.
 */
(function (root) {
  'use strict';

  function boot() {
    const A = root.Atlas;
    if (!A || !A.Catalog || !A.Schema || !A.WorldGen || !A.Scenarios || !A.Sim || !A.Editor || !A.Renderer || !A.ModLoader) {
      console.error('Atlas modules missing; cannot initialize studio.');
      return;
    }
    const Cat = A.Catalog;
    const Schema = A.Schema;
    const WorldGen = A.WorldGen;
    const Scenarios = A.Scenarios;
    const Sim = A.Sim;
    const EditorMod = A.Editor;
    const RendererMod = A.Renderer;
    const ModLoader = A.ModLoader;

    const OrbitalGen = A.OrbitalGen;
    const Materials = A.Materials;
    const $ = id => document.getElementById(id);
    const appEl = $('app');
    const stageCanvas = $('stage-canvas');
    const miniCanvas = $('minimap-canvas');
    const miniCtx = miniCanvas.getContext('2d');
    const stageWrap = $('stage-wrap');

    // Runtime state
    const loadedModPacks = [];
    let modState = ModLoader.buildModState([]);
    const startScenario = Scenarios.getScenario('river_works');
    const startWorld = WorldGen.generateWorld(startScenario.seed);
    const editor = EditorMod.createEditor(startScenario, startWorld, modState);

    let renderer = null;
    let assets = {};
    let currentTime = 0;
    let playing = false;
    let speedMult = 1.0;
    let lastRafMs = 0;
    let lastFrame = null;
    let lastRenderedRev = -1;
    let autoCamera = true;
    let cleanMode = false;
    let activeTool = 'pan';
    let selectedTerrain = 3;
    let selectedResource = 1;
    let selectedOwner = 1;
    let selectedBuildType = null;
    let selectedBlueprint = null;
    let selectedGroupId = startScenario.groups[0] ? startScenario.groups[0].id : null;
    let addingWaypointMode = false;
    let hoverCell = null;
    let showLabels = true;
    let showTerritory = true;
    let showPaths = true;
    let showGrid = false;
    let showMaterials = true;
    let showLinks = true;
    let currentRealm = 'tide';
    let selectedMaterial = 'wood';
    let brushRadius = 2;
    let cam = { x: 512, y: 256, zoom: 0.16 };
    let needsRender = true;
    let mediaRecorder = null;
    let recordedChunks = [];

    function viewportSize() {
      const r = stageWrap.getBoundingClientRect();
      return { w: Math.max(320, Math.floor(r.width)), h: Math.max(200, Math.floor(r.height)) };
    }

    function fitWorld() {
      const vp = viewportSize();
      const zx = vp.w / (Cat.WORLD_W * Cat.CELL_PX);
      const zy = vp.h / (Cat.WORLD_H * Cat.CELL_PX);
      cam = { x: Cat.WORLD_W * 0.5, y: Cat.WORLD_H * 0.5, zoom: Math.min(zx, zy) * 0.98 };
      needsRender = true;
    }

    function screenToCell(sx, sy) {
      const vp = viewportSize();
      const wx = (sx - vp.w * 0.5) / cam.zoom + cam.x * Cat.CELL_PX;
      const wy = (sy - vp.h * 0.5) / cam.zoom + cam.y * Cat.CELL_PX;
      return { cx: Math.floor(wx / Cat.CELL_PX), cy: Math.floor(wy / Cat.CELL_PX), fx: wx / Cat.CELL_PX, fy: wy / Cat.CELL_PX };
    }

    function clampCam() {
      cam.zoom = Math.max(0.10, Math.min(4.2, cam.zoom));
      cam.x = Math.max(0, Math.min(Cat.WORLD_W, cam.x));
      cam.y = Math.max(0, Math.min(Cat.WORLD_H, cam.y));
    }

    function loadEmbeddedAssets(cb) {
      const map = root.ATLAS_EMBEDDED_ASSETS || {};
      const keys = Object.keys(map);
      if (!keys.length) { cb({}); return; }
      let done = 0;
      const out = {};
      keys.forEach(k => {
        const img = new Image();
        img.onload = () => { out[k] = img; if (++done === keys.length) cb(out); };
        img.onerror = () => { if (++done === keys.length) cb(out); };
        img.src = map[k];
      });
    }

    function setStatus(id, msg, kind) {
      const el = $(id);
      if (!el) return;
      el.textContent = msg;
      el.className = 'status-msg' + (kind ? ' ' + kind : '');
    }

    function syncCanvasSize() {
      const vp = viewportSize();
      if (stageCanvas.width !== vp.w || stageCanvas.height !== vp.h) {
        stageCanvas.width = vp.w;
        stageCanvas.height = vp.h;
        needsRender = true;
      }
      return vp;
    }

    function renderOnce(forceTime) {
      if (!renderer) return;
      const sc = editor.getScene();
      const world = editor.getWorld();
      const t = forceTime !== undefined ? forceTime : currentTime;
      const vp = syncCanvasSize();

      if (editor.getRev() !== lastRenderedRev) {
        renderer.setWorld(world, modState);
        Sim.resetCache();
        lastRenderedRev = editor.getRev();
      }

      lastFrame = Sim.evaluateAt(sc, world, t);
      if (autoCamera && lastFrame.camera) {
        cam.x = lastFrame.camera.x;
        cam.y = lastFrame.camera.y;
        cam.zoom = lastFrame.camera.zoom;
        clampCam();
      }

      renderer.render(lastFrame, world, sc, cam, {
        width: vp.w,
        height: vp.h,
        realm: currentRealm,
        showGrid,
        showLabels,
        showTerritory,
        showPaths,
        showMaterials,
        showLinks,
        selectedGroupId: cleanMode ? null : selectedGroupId,
        hoverCell: cleanMode ? null : hoverCell,
        brushRadius: (activeTool === 'terrain' || activeTool === 'resource' || activeTool === 'owner' || activeTool === 'material') ? brushRadius : 0,
        activeTakeName: sc.name
      });

      if (!cleanMode) {
        renderer.renderMinimap(miniCtx, miniCanvas.width, miniCanvas.height, world, lastFrame, cam, vp.w, vp.h);
        updateHud(sc, lastFrame);
      }
      needsRender = false;
    }

    function updateHud(sc, frame) {
      $('time-readout').textContent = `${frame.t.toFixed(2)} / ${sc.duration.toFixed(2)}s`;
      const sl = $('scrub-slider');
      sl.max = String(sc.duration);
      sl.value = String(frame.t);
      $('tl-take-name').textContent = sc.name;
      $('mini-coords').textContent = `${Math.round(cam.x)}, ${Math.round(cam.y)}`;
      $('mini-zoom').textContent = `${cam.zoom.toFixed(2)}x`;
      $('btn-undo').disabled = !editor.canUndo();
      $('btn-redo').disabled = !editor.canRedo();

      // Telemetry counts
      const tel = $('telemetry-box');
      const byF = (frame.counts && frame.counts.byFaction) || {};
      const fList = modState.factions;
      const net = frame.network || {};
      const matStats = (frame.materials && frame.materials.stats) || {};
      let html = `<div class="muted" style="font-weight:700">t=${frame.t.toFixed(2)}s · Breached: ${frame.counts.breachedCount || 0} · Caps: ${frame.counts.captureCount || 0}</div>`;
      if (net.totalNodes > 0 || matStats.steamCount > 0 || matStats.solidifiedCount > 0 || matStats.erodedCount > 0) {
        html += `<div class="muted" style="font-size:10px">Power: ${net.poweredCount || 0}/${net.totalNodes || 0} · Steam: ${matStats.steamCount || 0} · Solid: ${matStats.solidifiedCount || 0} · Erode: ${matStats.erodedCount || 0}</div>`;
      }
      if (sc.theme === 'orbital' && Array.isArray(frame.rooms) && frame.rooms.length) {
        const dryRooms = frame.rooms.filter(r => !r.pressurized).length;
        const lowGRooms = frame.rooms.filter(r => !r.hasGravity).length;
        html += `<div class="muted" style="font-size:10px;color:#7ed8ff">ORBITAL · ${frame.rooms.length} rooms · Depress: ${dryRooms} · Zero-G: ${lowGRooms}</div>`;
      }
      for (const f of fList) {
        if (f.id === 0) continue;
        const c = byF[f.id];
        if (!c || (c.alive === 0 && c.dead === 0 && c.structures === 0)) continue;
        html += `<div class="faction-row"><span><span class="badge" style="background:${f.core}"></span> ${f.name}</span><span>${c.alive} alive · ${c.dead || 0} dead</span></div>`;
      }
      tel.innerHTML = html;
      const ns = $('net-summary');
      if (ns) ns.textContent = `${net.poweredCount || 0}/${net.totalNodes || 0} powered`;

      // Event toasts (recent 3 important alerts)
      const toast = $('event-toast');
      const evs = (frame.events || []).filter(e => frame.t - e.t < 4.5 && e.type !== 'clash').slice(-3);
      toast.innerHTML = evs.map(e => `<div class="toast-item"><strong>${esc(e.type.toUpperCase())}</strong>: ${esc(formatEvent(e))}</div>`).join('');
    }

    function formatEvent(e) {
      if (e.msg) return e.msg;
      const pos = (e.x !== undefined && e.y !== undefined) ? ` (${Math.round(e.x)},${Math.round(e.y)})` : '';
      if (e.type === 'capture') {
        const fn = (modState.factions.find(f => f.id === e.owner) || {}).name || `Faction ${e.owner}`;
        return `${e.structId || e.structType || 'site'} captured by ${fn}${pos}`;
      }
      if (e.type === 'breach') return `${e.structId || e.structType || 'wall'} breached${pos}`;
      if (e.type === 'knockoff') return `${e.unitId || e.groupId || 'unit'} knocked off (${e.source || 'impact'})${pos}`;
      if (e.type === 'lava_sink') return `${e.unitId || e.groupId || 'unit'} sank in lava${pos}`;
      if (e.type === 'commander_down') return `${e.groupId || 'commander'} fallen${pos}`;
      if (e.type === 'blockage') return `${e.groupId || 'group'} blocked by ${e.reason || 'terrain'}${pos}`;
      if (e.type === 'route_detour') return `${e.groupId || 'group'} routing around obstacle${pos}`;
      return `${e.groupId || e.structId || 'event'}${pos}`;
    }

    function esc(s) {
      return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function rebuildTimelineMarkers() {
      const sc = editor.getScene();
      const wrap = $('key-markers');
      wrap.innerHTML = '';
      (sc.cameraKeys || []).forEach(ck => {
        const d = document.createElement('div');
        d.className = 'key-diamond';
        d.style.left = `${Math.max(0, Math.min(100, (ck.t / sc.duration) * 100))}%`;
        d.title = `${ck.t.toFixed(1)}s [${ck.cmd}] ${ck.label || ''}`;
        d.onclick = () => { currentTime = ck.t; autoCamera = true; $('chk-auto-cam').checked = true; needsRender = true; };
        wrap.appendChild(d);
      });
    }

    function populateSelectors() {
      // Scenarios
      const scSel = $('scenario-select');
      scSel.innerHTML = '';
      Scenarios.listScenarios().forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.id; opt.textContent = s.name; opt.title = s.description;
        scSel.appendChild(opt);
      });
      scSel.value = editor.getScene().id;

      // Terrain swatches
      const sw = $('terrain-swatches');
      sw.innerHTML = '';
      Cat.TERRAINS.forEach(t => {
        const ov = (modState.paletteOverrides && modState.paletteOverrides[t.key]) || t.palette;
        const b = document.createElement('button');
        b.className = 'swatch-btn' + (selectedTerrain === t.id ? ' active' : '');
        b.title = `${t.name} | speed ${t.speed}x | cover ${Math.round(t.cover * 100)}%${t.passable ? '' : ' | BLOCKED'}${t.lethal ? ' | LETHAL LAVA' : ''}`;
        b.innerHTML = `<span class="swatch-chip" style="background:${ov[1] || t.overview}"></span><span>${t.name.split(' ')[0]}</span>`;
        b.onclick = () => {
          selectedTerrain = t.id;
          selectTool('terrain');
          populateSelectors();
        };
        sw.appendChild(b);
      });

      // Material select
      const mSel = $('material-select');
      if (mSel) {
        mSel.innerHTML = Cat.WALL_MATERIALS.map(m => `<option value="${m}">${m}</option>`).join('');
        mSel.value = selectedMaterial;
      }

      // Resource select
      const rSel = $('resource-select');
      rSel.innerHTML = Cat.RESOURCES.map(r => `<option value="${r.id}">${r.name}</option>`).join('');
      rSel.value = String(selectedResource);

      // Owner selects
      const oOpts = modState.factions.map(f => `<option value="${f.id}">${f.name}</option>`).join('');
      $('owner-select').innerHTML = oOpts;
      $('owner-select').value = String(selectedOwner);
      $('build-owner-select').innerHTML = oOpts;
      $('build-owner-select').value = String(selectedOwner);

      // Modular construction kit
      const kit = $('structure-kit');
      kit.innerHTML = '';
      Cat.STRUCTURES.concat(modState.structures || []).forEach(s => {
        const b = document.createElement('button');
        b.className = 'kit-btn' + (selectedBuildType === s.id ? ' active' : '');
        const costTxt = Object.entries(s.cost || {}).map(([k, v]) => `${v}${k[0]}`).join(' ');
        b.title = `${s.name} (${s.w}x${s.h}) | HP ${s.hp} | ${s.bridgeSafe ? 'Bridge-Safe' : s.passable ? 'Walkable' : 'Blocking'} | Speed ${s.speedMult}x | Cost: ${costTxt || 'free'}`;
        b.innerHTML = `<strong>${s.name}</strong><small>${s.w}×${s.h} · HP ${s.hp}${s.range ? ' · Rng ' + s.range : ''}</small>`;
        b.onclick = () => {
          selectedBuildType = s.id; selectedBlueprint = null;
          selectTool('place');
          $('build-sel-label').textContent = s.name;
          populateSelectors();
        };
        kit.appendChild(b);
      });

      // Blueprints + custom prefabs
      const bpWrap = $('blueprint-kit');
      bpWrap.innerHTML = '';
      const allBps = Cat.BLUEPRINTS.concat(editor.getScene().customPrefabs || []);
      allBps.forEach(bp => {
        const b = document.createElement('button');
        b.className = 'kit-btn' + (selectedBlueprint === bp.id ? ' active' : '');
        b.innerHTML = `<strong>${bp.name}</strong><small>${bp.items.length} parts</small>`;
        b.onclick = () => {
          selectedBlueprint = bp.id; selectedBuildType = null;
          selectTool('blueprint');
          $('build-sel-label').textContent = 'BP: ' + bp.name;
          populateSelectors();
        };
        bpWrap.appendChild(b);
      });

      rebuildInventoryAndRecipes();
      rebuildGroupList();
      rebuildCamKeyList();
      rebuildTimelineMarkers();
      rebuildLinkList();
      const rIn = $('rules-json-input');
      if (rIn) rIn.value = JSON.stringify(editor.getScene().materialRules || [], null, 2);
    }

    function rebuildLinkList() {
      const wrap = $('link-list');
      if (!wrap) return;
      const sc = editor.getScene();
      const links = sc.links || [];
      if (!links.length) {
        wrap.innerHTML = '<div class="muted">No links in current scene.</div>';
        return;
      }
      wrap.innerHTML = '';
      links.forEach(l => {
        const active = l.active !== false;
        const row = document.createElement('div');
        row.className = 'list-item' + (active ? ' active' : '');
        row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis">${esc(l.from)} → ${esc(l.to)}</span><span style="display:flex;gap:3px"><button data-tog="${esc(l.id)}" style="padding:1px 5px">${active ? 'Cut' : 'Link'}</button><button data-del="${esc(l.id)}" class="danger" style="padding:1px 4px">×</button></span>`;
        row.onclick = e => {
          if (e.target.dataset.tog) {
            editor.applyOps([{ op: 'add_link', id: l.id, from: l.from, to: l.to, active: !active, kind: l.kind || 'wire' }]);
            rebuildLinkList(); needsRender = true;
          } else if (e.target.dataset.del) {
            editor.applyOps([{ op: 'remove_link', id: l.id }]);
            rebuildLinkList(); needsRender = true;
          }
        };
        wrap.appendChild(row);
      });
    }

    function rebuildInventoryAndRecipes() {
      const inv = editor.getScene().inventory || {};
      const allItems = Cat.ITEMS.concat(modState.items || []);
      $('inventory-list').innerHTML = allItems.map(it =>
        `<span>${esc(it.name)}</span><span class="inv-qty">${inv[it.id] || 0}</span>`
      ).join('');

      const allRecs = Cat.RECIPES.concat(modState.recipes || []);
      const rWrap = $('recipe-list');
      rWrap.innerHTML = '';
      allRecs.forEach(r => {
        const inTxt = Object.entries(r.inputs).map(([k, v]) => `${v} ${k}`).join(' + ');
        const outTxt = Object.entries(r.outputs).map(([k, v]) => `${v} ${k}`).join(', ');
        const aff = Schema.canAfford(inv, r.inputs);
        const btn = document.createElement('button');
        btn.className = 'kit-btn';
        btn.disabled = !aff.ok;
        btn.innerHTML = `<strong>${esc(r.name)} → ${esc(outTxt)}</strong><small>Cost: ${esc(inTxt)}</small>`;
        btn.onclick = () => {
          const res = editor.applyOps([{ op: 'craft', recipe: r.id, count: 1 }]);
          if (res.ok) { rebuildInventoryAndRecipes(); setStatus('json-cmd-status', `Crafted ${r.id}`, 'ok'); }
        };
        rWrap.appendChild(btn);
      });
    }

    function rebuildGroupList() {
      const sc = editor.getScene();
      const wrap = $('group-list');
      wrap.innerHTML = '';
      sc.groups.forEach(g => {
        const f = modState.factions.find(x => x.id === g.owner) || Cat.FACTIONS[0];
        const row = document.createElement('div');
        row.className = 'list-item' + (g.id === selectedGroupId ? ' active' : '');
        row.innerHTML = `<span><span class="badge" style="background:${f.core}"></span> ${esc(g.name)}</span><span class="muted">${g.count} · ${g.order}</span>`;
        row.onclick = () => { selectedGroupId = g.id; addingWaypointMode = false; rebuildGroupList(); needsRender = true; };
        wrap.appendChild(row);
      });
      rebuildGroupEditor();
    }

    function rebuildGroupEditor() {
      const sc = editor.getScene();
      const g = sc.groups.find(x => x.id === selectedGroupId);
      const box = $('group-editor');
      if (!g) {
        box.innerHTML = '<div class="section-title">Selected Group</div><div class="muted">Select or create a unit group.</div>';
        return;
      }
      box.innerHTML = `
        <div class="section-title"><span>${esc(g.id)}</span><button id="ge-del" class="danger">Remove</button></div>
        <div class="grid2">
          <label class="field">Name<input id="ge-name" type="text" value="${esc(g.name)}" /></label>
          <label class="field">Owner<select id="ge-owner">${modState.factions.filter(f => f.id > 0).map(f => `<option value="${f.id}" ${f.id === g.owner ? 'selected' : ''}>${f.name}</option>`).join('')}</select></label>
          <label class="field">Count<input id="ge-count" type="number" min="1" max="2000" value="${g.count}" /></label>
          <label class="field">Speed (c/s)<input id="ge-speed" type="number" min="0" max="60" step="0.5" value="${g.speed}" /></label>
          <label class="field">Formation<select id="ge-form">${Cat.FORMATIONS.map(x => `<option value="${x}" ${x === g.formation ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
          <label class="field">Order<select id="ge-order">${Cat.ORDERS.map(x => `<option value="${x}" ${x === g.order ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
          <label class="field">Route Mode<select id="ge-route">${Cat.ROUTE_MODES.map(x => `<option value="${x}" ${x === g.routeMode ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
          <label class="field">Transit<select id="ge-transit">${Cat.TRANSIT_MODES.map(x => `<option value="${x}" ${x === (g.transitMode || 'walk') ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
          <label class="field">Boundary<select id="ge-bmode">${Cat.BOUNDARY_MODES.map(x => `<option value="${x}" ${x === ((g.boundary && g.boundary.mode) || 'none') ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
          <label class="field">Leash R<input id="ge-bradius" type="number" min="1" max="150" value="${(g.boundary && g.boundary.radius) || 8}" /></label>
          <label class="field">Start (s)<input id="ge-start" type="number" min="0" max="600" step="0.5" value="${g.startTime || 0}" /></label>
        </div>
        <div class="row">
          <button id="ge-halt">Halt</button>
          <button id="ge-retreat">Retreat</button>
          <button id="ge-add-wp" class="${addingWaypointMode ? 'active' : ''}">${addingWaypointMode ? 'Click Map...' : '+ Waypoint'}</button>
          <button id="ge-clear-wp">Reset WP</button>
        </div>
        <div class="muted">Waypoints (${g.waypoints.length}): ${g.waypoints.map(p => `[${Math.round(p[0])},${Math.round(p[1])}]`).join(' → ')}</div>
      `;
      const patch = () => {
        const ng = Schema.clone(g);
        ng.name = $('ge-name').value;
        ng.owner = Number($('ge-owner').value);
        ng.count = Math.max(1, Math.min(2000, parseInt($('ge-count').value, 10) || 1));
        ng.speed = Math.max(0, Math.min(60, parseFloat($('ge-speed').value) || 0));
        ng.formation = $('ge-form').value;
        ng.order = $('ge-order').value;
        ng.routeMode = $('ge-route').value;
        ng.transitMode = $('ge-transit').value;
        const bm = $('ge-bmode').value;
        if (bm === 'none') ng.boundary = null;
        else if (bm === 'leash') ng.boundary = { mode: 'leash', radius: Math.max(1, parseFloat($('ge-bradius').value) || 8) };
        else {
          const wp = ng.waypoints[0] || [256, 256];
          ng.boundary = (g.boundary && g.boundary.mode === 'rect') ? g.boundary : { mode: 'rect', x0: wp[0] - 12, y0: wp[1] - 10, x1: wp[0] + 12, y1: wp[1] + 10 };
        }
        ng.startTime = Math.max(0, parseFloat($('ge-start').value) || 0);
        editor.applyOps([{ op: 'upsert_group', group: ng }]);
        rebuildGroupList();
        needsRender = true;
      };
      ['ge-name', 'ge-owner', 'ge-count', 'ge-speed', 'ge-form', 'ge-order', 'ge-route', 'ge-transit', 'ge-bmode', 'ge-bradius', 'ge-start'].forEach(id => {
        $(id).onchange = patch;
      });
      $('ge-halt').onclick = () => { $('ge-order').value = 'halt'; patch(); };
      $('ge-retreat').onclick = () => { $('ge-order').value = 'retreat'; patch(); };
      $('ge-add-wp').onclick = () => { addingWaypointMode = !addingWaypointMode; activeTool = 'waypoint'; rebuildGroupEditor(); };
      $('ge-clear-wp').onclick = () => {
        const ng = Schema.clone(g);
        ng.waypoints = [ng.waypoints[0]];
        editor.applyOps([{ op: 'upsert_group', group: ng }]);
        rebuildGroupEditor();
        needsRender = true;
      };
      $('ge-del').onclick = () => {
        editor.applyOps([{ op: 'remove_group', id: g.id }]);
        selectedGroupId = editor.getScene().groups[0] ? editor.getScene().groups[0].id : null;
        rebuildGroupList();
        needsRender = true;
      };
    }

    function rebuildCamKeyList() {
      const sc = editor.getScene();
      const wrap = $('camkey-list');
      wrap.innerHTML = '';
      (sc.cameraKeys || []).forEach(ck => {
        const row = document.createElement('div');
        row.className = 'list-item';
        row.innerHTML = `<span><strong>${ck.t.toFixed(1)}s</strong> ${ck.cmd} (${Math.round(ck.x)},${Math.round(ck.y)}) ${ck.zoom.toFixed(2)}x</span><button data-del="${ck.id}" class="danger" style="padding:1px 5px">×</button>`;
        row.onclick = (e) => {
          if (e.target.dataset.del) {
            editor.applyOps([{ op: 'remove_camera_key', id: e.target.dataset.del }]);
            rebuildCamKeyList(); rebuildTimelineMarkers(); needsRender = true;
            return;
          }
          currentTime = ck.t;
          cam = { x: ck.x, y: ck.y, zoom: ck.zoom };
          autoCamera = true;
          $('chk-auto-cam').checked = true;
          needsRender = true;
        };
        wrap.appendChild(row);
      });
    }

    function selectTool(tool) {
      activeTool = tool;
      addingWaypointMode = (tool === 'waypoint');
      document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
    }

    function switchTab(name) {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.dataset.pane === name));
    }

    function loadScenarioById(id) {
      const sc = Scenarios.getScenario(id);
      editor.loadScene(sc);
      currentTime = 0;
      autoCamera = true;
      $('chk-auto-cam').checked = true;
      selectedGroupId = sc.groups[0] ? sc.groups[0].id : null;
      Sim.resetCache();
      renderer.setWorld(editor.getWorld(), modState);
      lastRenderedRev = editor.getRev();
      populateSelectors();
      needsRender = true;
    }

    let savedPathsBeforeClean = null;
    function setCleanMode(on) {
      const next = !!on;
      if (next && !cleanMode) {
        savedPathsBeforeClean = showPaths;
        showPaths = false;
      } else if (!next && cleanMode && savedPathsBeforeClean !== null) {
        showPaths = savedPathsBeforeClean;
        savedPathsBeforeClean = null;
      }
      cleanMode = next;
      appEl.classList.toggle('clean-mode', cleanMode);
      setTimeout(() => { syncCanvasSize(); needsRender = true; }, 10);
    }

    function setRealm(name) {
      const next = (renderer && renderer.setRealm) ? renderer.setRealm(name) : (String(name || 'tide').toLowerCase());
      currentRealm = next || 'tide';
      const sel = $('realm-select');
      if (sel && sel.value !== currentRealm) sel.value = currentRealm;
      needsRender = true;
      return currentRealm;
    }

    function applyModPacks(packs) {
      modState = ModLoader.buildModState(packs);
      editor.setModState(modState);
      renderer.setModState(modState);
      Sim.resetCache();
      populateSelectors();
      $('mod-status').textContent = modState.activeIds.length
        ? `Active mods: ${modState.activeIds.join(', ')}`
        : 'Active mods: none (baseline approved Neon W1).';
      needsRender = true;
    }

    // ---------------- Pointer & Touch Handling ----------------
    let isDragging = false;
    let dragMode = 'pan';
    let lastPt = { x: 0, y: 0 };
    let pinchDist = null;
    const pointers = new Map();

    stageCanvas.addEventListener('pointerdown', e => {
      stageCanvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const pts = Array.from(pointers.values());
        pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        return;
      }
      const rect = stageCanvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cell = screenToCell(sx, sy);
      lastPt = { x: e.clientX, y: e.clientY };

      if (e.button === 1 || activeTool === 'pan') {
        isDragging = true; dragMode = 'pan';
        return;
      }
      if (activeTool === 'waypoint' && selectedGroupId) {
        const sc = editor.getScene();
        const g = sc.groups.find(x => x.id === selectedGroupId);
        if (g) {
          const ng = Schema.clone(g);
          ng.waypoints.push([Math.max(0, Math.min(Cat.WORLD_W - 1, cell.cx)), Math.max(0, Math.min(Cat.WORLD_H - 1, cell.cy))]);
          editor.applyOps([{ op: 'upsert_group', group: ng }]);
          rebuildGroupEditor();
          needsRender = true;
        }
        return;
      }
      if (activeTool === 'place' && selectedBuildType) {
        const ow = Number($('build-owner-select').value);
        const facing = Number($('build-facing').value) || 180;
        const res = editor.applyOps([{ op: 'place_structure', type: selectedBuildType, x: cell.cx, y: cell.cy, owner: ow, facing }]);
        if (!res.ok) setStatus('json-cmd-status', res.errors.map(x => x.message).join('\n'), 'err');
        else rebuildInventoryAndRecipes();
        needsRender = true;
        return;
      }
      if (activeTool === 'blueprint' && selectedBlueprint) {
        const ow = Number($('build-owner-select').value);
        const res = editor.applyOps([{ op: 'stamp_blueprint', blueprint: selectedBlueprint, x: cell.cx, y: cell.cy, owner: ow }]);
        if (!res.ok) setStatus('json-cmd-status', res.errors.map(x => x.message).join('\n'), 'err');
        needsRender = true;
        return;
      }
      if (activeTool === 'erase') {
        const sts = editor.getScene().structures;
        const hit = sts.find(s => cell.cx >= s.x && cell.cx < s.x + (s.w || 1) && cell.cy >= s.y && cell.cy < s.y + (s.h || 1));
        if (hit) { editor.applyOps([{ op: 'remove_structure', id: hit.id }]); needsRender = true; }
        return;
      }
      if (activeTool === 'harvest') {
        const res = editor.applyOps([{ op: 'harvest', x: cell.cx, y: cell.cy }]);
        if (res.ok) { rebuildInventoryAndRecipes(); setStatus('json-cmd-status', res.log.join(', '), 'ok'); }
        else setStatus('json-cmd-status', res.errors[0].message, 'err');
        needsRender = true;
        return;
      }
      if (activeTool === 'terrain' || activeTool === 'resource' || activeTool === 'owner' || activeTool === 'material') {
        isDragging = true; dragMode = 'paint';
        editor.beginStroke();
        applyPaintAt(cell.cx, cell.cy);
      }
    });

    function applyPaintAt(cx, cy) {
      if (activeTool === 'material') {
        const dirty = editor.paintMaterial(cx, cy, brushRadius, {
          mat: selectedMaterial,
          wet: parseFloat($('mat-wet').value),
          heat: parseFloat($('mat-heat').value),
          flowX: parseFloat($('mat-flow').value),
          flowY: 0
        });
        if (dirty) {
          Sim.resetCache();
          lastRenderedRev = editor.getRev();
          needsRender = true;
        }
        return;
      }
      const opts = {};
      if (activeTool === 'terrain') opts.terrain = selectedTerrain;
      if (activeTool === 'resource') opts.resource = selectedResource;
      if (activeTool === 'owner') opts.owner = selectedOwner;
      const dirty = editor.paintBrush(cx, cy, brushRadius, opts);
      if (dirty) {
        renderer.markDirtyRect(dirty.x0, dirty.y0, dirty.x1, dirty.y1);
        Sim.resetCache();
        lastRenderedRev = editor.getRev();
        needsRender = true;
      }
    }

    stageCanvas.addEventListener('pointermove', e => {
      const rect = stageCanvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cell = screenToCell(sx, sy);
      hoverCell = { x: cell.cx, y: cell.cy };

      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2 && pinchDist !== null) {
        const pts = Array.from(pointers.values());
        const nd = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        cam.zoom *= nd / Math.max(10, pinchDist);
        pinchDist = nd;
        autoCamera = false; $('chk-auto-cam').checked = false;
        clampCam(); needsRender = true;
        return;
      }

      const w = editor.getWorld();
      if (cell.cx >= 0 && cell.cy >= 0 && cell.cx < w.w && cell.cy < w.h) {
        const idx = cell.cy * w.w + cell.cx;
        const t = Cat.TERRAINS[w.terrain[idx]];
        const r = Cat.RESOURCES[w.resource[idx]];
        const o = modState.factions[w.owner[idx]] || Cat.FACTIONS[0];
        let extra = '';
        const sc = editor.getScene();
        if (lastFrame && lastFrame.materials && lastFrame.materials.overlayCells) {
          const mc = lastFrame.materials.overlayCells.find(m => m.x === cell.cx && m.y === cell.cy);
          if (mc) extra = `\nMat: ${mc.mat} | HP ${Math.round(mc.hp)}/${Math.round(mc.maxHp)} | wet ${mc.wet.toFixed(2)} | heat ${mc.heat.toFixed(2)}${mc.burning ? ' [BURN]' : ''}${mc.solidified ? ' [SOLID]' : ''}${mc.eroded ? ' [ERODE]' : ''}`;
        }
        if (sc.theme === 'orbital' && lastFrame && Array.isArray(lastFrame.rooms)) {
          const rm = lastFrame.rooms.find(rm => cell.cx >= rm.x && cell.cx < rm.x + rm.w && cell.cy >= rm.y && cell.cy < rm.y + rm.h);
          if (rm) extra += `\nRoom: ${rm.name} | ${rm.pressurized ? 'AIR OK' : 'VACUUM'} | ${rm.hasGravity ? '1G' : '0G'} | ${rm.lit ? 'LIT' : 'DARK'}`;
        }
        $('edit-cell-info').textContent = `(${cell.cx}, ${cell.cy}) · ${t.name} (elev ${w.elevation[idx]}, spd ${t.speed}x) · ${r.name} · ${o.name}${extra}`;
      }

      if (isDragging) {
        if (dragMode === 'pan') {
          const dx = e.clientX - lastPt.x;
          const dy = e.clientY - lastPt.y;
          cam.x -= dx / (cam.zoom * Cat.CELL_PX);
          cam.y -= dy / (cam.zoom * Cat.CELL_PX);
          autoCamera = false; $('chk-auto-cam').checked = false;
          clampCam();
        } else if (dragMode === 'paint') {
          applyPaintAt(cell.cx, cell.cy);
        }
        lastPt = { x: e.clientX, y: e.clientY };
        needsRender = true;
      } else if (activeTool === 'terrain' || activeTool === 'resource' || activeTool === 'owner') {
        needsRender = true;
      }
    });

    function endPointer(e) {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchDist = null;
      isDragging = false;
    }
    stageCanvas.addEventListener('pointerup', endPointer);
    stageCanvas.addEventListener('pointercancel', endPointer);

    stageCanvas.addEventListener('wheel', e => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      cam.zoom *= factor;
      autoCamera = false; $('chk-auto-cam').checked = false;
      clampCam();
      needsRender = true;
    }, { passive: false });

    // Minimap jump
    function jumpMinimap(e) {
      const r = miniCanvas.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      cam.x = nx * Cat.WORLD_W;
      cam.y = ny * Cat.WORLD_H;
      autoCamera = false; $('chk-auto-cam').checked = false;
      clampCam(); needsRender = true;
    }
    let miniDrag = false;
    miniCanvas.addEventListener('pointerdown', e => { miniDrag = true; jumpMinimap(e); });
    miniCanvas.addEventListener('pointermove', e => { if (miniDrag) jumpMinimap(e); });
    window.addEventListener('pointerup', () => { miniDrag = false; });

    // ---------------- UI Wire-up ----------------
    function wireControls() {
      document.querySelectorAll('.tab-btn').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
      document.querySelectorAll('.tool-btn').forEach(b => b.onclick = () => selectTool(b.dataset.tool));
      $('scenario-select').onchange = e => loadScenarioById(e.target.value);
      const realmSel = $('realm-select');
      if (realmSel) {
        realmSel.onchange = e => setRealm(e.target.value);
      }
      $('brush-radius').oninput = e => { brushRadius = Number(e.target.value); $('brush-val').textContent = String(brushRadius); };
      $('resource-select').onchange = e => { selectedResource = Number(e.target.value); selectTool('resource'); };
      $('owner-select').onchange = e => { selectedOwner = Number(e.target.value); $('build-owner-select').value = e.target.value; };
      $('chk-sandbox').onchange = e => { editor.applyOps([{ op: 'set_settings', settings: { sandbox: e.target.checked } }]); };
      $('chk-labels').onchange = e => { showLabels = e.target.checked; needsRender = true; };
      $('chk-territory').onchange = e => { showTerritory = e.target.checked; needsRender = true; };
      $('chk-paths').onchange = e => { showPaths = e.target.checked; needsRender = true; };
      $('chk-grid').onchange = e => { showGrid = e.target.checked; needsRender = true; };
      $('chk-materials').onchange = e => { showMaterials = e.target.checked; needsRender = true; };
      $('chk-links').onchange = e => { showLinks = e.target.checked; needsRender = true; };
      $('material-select').onchange = e => { selectedMaterial = e.target.value; selectTool('material'); };
      $('mat-wet').oninput = e => { $('mat-wet-val').textContent = Number(e.target.value).toFixed(2); };
      $('mat-heat').oninput = e => { $('mat-heat-val').textContent = Number(e.target.value).toFixed(2); };
      $('mat-flow').oninput = e => { $('mat-flow-val').textContent = Number(e.target.value).toFixed(1); };
      $('chk-auto-cam').onchange = e => { autoCamera = e.target.checked; needsRender = true; };
      $('btn-fit-world').onclick = () => { autoCamera = false; $('chk-auto-cam').checked = false; fitWorld(); };
      $('btn-place-cancel').onclick = () => { selectedBuildType = null; selectedBlueprint = null; selectTool('pan'); $('build-sel-label').textContent = 'None'; populateSelectors(); };

      // Playback
      $('btn-play').onclick = () => {
        playing = !playing;
        $('btn-play').textContent = playing ? 'Pause' : 'Play';
        lastRafMs = performance.now();
      };
      $('btn-restart').onclick = () => { currentTime = 0; needsRender = true; };
      $('btn-step-back').onclick = () => { playing = false; $('btn-play').textContent = 'Play'; currentTime = Math.max(0, currentTime - Sim.SIM_DT); needsRender = true; };
      $('btn-step-fwd').onclick = () => { playing = false; $('btn-play').textContent = 'Play'; currentTime = Math.min(editor.getScene().duration, currentTime + Sim.SIM_DT); needsRender = true; };
      $('speed-select').onchange = e => { speedMult = Number(e.target.value); };
      $('scrub-slider').oninput = e => { currentTime = Number(e.target.value); needsRender = true; };
      $('btn-cam-track-snap').onclick = () => { autoCamera = true; $('chk-auto-cam').checked = true; needsRender = true; };

      // History & Save/Load/Import/Export
      $('btn-undo').onclick = () => { if (editor.undo()) { populateSelectors(); needsRender = true; } };
      $('btn-redo').onclick = () => { if (editor.redo()) { populateSelectors(); needsRender = true; } };
      $('btn-save-local').onclick = () => {
        const r = editor.saveLocal();
        setStatus('json-cmd-status', r.ok ? 'Saved to browser localStorage.' : r.error, r.ok ? 'ok' : 'err');
      };
      $('btn-load-local').onclick = () => {
        const r = editor.loadLocal();
        if (r.ok) { populateSelectors(); needsRender = true; }
        else setStatus('json-cmd-status', r.error || r.errors.map(x => x.message).join('\n'), 'err');
      };
      $('btn-export-json').onclick = () => {
        const blob = new Blob([editor.exportJson()], { type: 'application/json;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${editor.getScene().id}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      };
      $('btn-import-json').onclick = () => $('file-import-json').click();
      $('file-import-json').onchange = e => {
        const f = e.target.files[0]; if (!f) return;
        const rd = new FileReader();
        rd.onload = () => {
          try {
            const parsed = JSON.parse(rd.result);
            const r = editor.loadScene(parsed);
            if (!r.ok) setStatus('json-cmd-status', r.errors.map(x => `${x.path}: ${x.message}`).join('\n'), 'err');
            else { currentTime = 0; populateSelectors(); needsRender = true; setStatus('json-cmd-status', `Imported "${parsed.id}".`, 'ok'); }
          } catch (err) { setStatus('json-cmd-status', 'Invalid JSON: ' + err.message, 'err'); }
        };
        rd.readAsText(f, 'utf-8');
        e.target.value = '';
      };

      // Prefab save
      $('btn-save-prefab').onclick = () => {
        const nm = ($('prefab-name').value || 'Custom').trim();
        const r = editor.saveCustomPrefab(nm, Math.round(cam.x - 16), Math.round(cam.y - 16), Math.round(cam.x + 16), Math.round(cam.y + 16));
        if (r.ok) { populateSelectors(); setStatus('json-cmd-status', `Saved prefab "${nm}" (${r.count} parts).`, 'ok'); }
        else setStatus('json-cmd-status', r.error, 'err');
      };

      // Add group
      $('btn-add-group').onclick = () => {
        const id = 'grp_' + Date.now().toString(36);
        const cx = Math.max(4, Math.min(Cat.WORLD_W - 5, Math.round(cam.x)));
        const cy = Math.max(4, Math.min(Cat.WORLD_H - 5, Math.round(cam.y)));
        const g = {
          id, name: 'New Detachment', owner: Number($('owner-select').value) || 1,
          count: 40, formation: 'column', cols: 4, spacing: 0.9, startTime: Number(currentTime.toFixed(1)),
          speed: 7.0, direction: 1, order: 'march', routeMode: 'route_around',
          waypoints: [[cx - 10, cy], [cx + 10, cy]],
          commander: { name: 'Captain', insignia: 'star', bonusAtk: 0.15, bonusMorale: 0.15, auraRadius: 6 },
          unitStats: { hp: 100, atk: 18, def: 5, morale: 1.0 }
        };
        editor.applyOps([{ op: 'upsert_group', group: g }]);
        selectedGroupId = id;
        rebuildGroupList();
        needsRender = true;
      };

      // Camera commands
      const setCamAndStopAuto = (x, y, z) => { autoCamera = false; $('chk-auto-cam').checked = false; cam = { x, y, zoom: z }; clampCam(); needsRender = true; };
      $('cam-wide').onclick = () => fitWorld();
      $('cam-river').onclick = () => {
        if (editor.getScene().id !== 'river_works') loadScenarioById('river_works');
        setCamAndStopAuto(263, 278, 1.38);
      };
      $('cam-fleet').onclick = () => {
        if (editor.getScene().theme !== 'orbital') loadScenarioById('orbital_showcase');
        const ck = (editor.getScene().cameraKeys || [])[0];
        setCamAndStopAuto(ck ? ck.x : 470, ck ? ck.y : 240, ck ? ck.zoom : 0.23);
      };
      $('cam-room').onclick = () => {
        if (editor.getScene().theme !== 'orbital') loadScenarioById('orbital_showcase');
        const ck = (editor.getScene().cameraKeys || []).find(k => k.id === 'c_reactor') || (editor.getScene().cameraKeys || [])[3];
        setCamAndStopAuto(ck ? ck.x : 448, ck ? ck.y : 258, ck ? ck.zoom : 1.75);
      };
      $('cam-vaelora').onclick = () => setCamAndStopAuto(256, 274, 0.72);
      $('cam-gorge').onclick = () => setCamAndStopAuto(690, 290, 1.50);
      $('cam-fort').onclick = () => setCamAndStopAuto(746, 268, 0.95);
      $('cam-close').onclick = () => { autoCamera = false; $('chk-auto-cam').checked = false; cam.zoom = Math.min(3.5, cam.zoom * 1.6); needsRender = true; };
      $('cam-hold').onclick = () => addCamKey('hold');
      $('btn-add-camkey').onclick = () => addCamKey('pan');

      // Orbital Generator
      $('btn-gen-orbital').onclick = () => {
        if (!OrbitalGen) return;
        const sc = OrbitalGen.generateOrbitalScene({
          seed: parseInt($('orb-seed').value, 10) || 20261299,
          scale: $('orb-scale').value,
          shipCount: parseInt($('orb-ships').value, 10) || 3,
          rooms: parseInt($('orb-rooms').value, 10) || 8,
          vacuum: $('orb-vacuum').checked,
          artificialGravity: $('orb-gravity').checked,
          powerLinked: $('orb-linked').checked,
          breachRoom: $('orb-breach').checked
        });
        editor.loadScene(sc);
        currentTime = 0; autoCamera = true; $('chk-auto-cam').checked = true;
        selectedGroupId = sc.groups[0] ? sc.groups[0].id : null;
        Sim.resetCache();
        renderer.setWorld(editor.getWorld(), modState);
        lastRenderedRev = editor.getRev();
        populateSelectors();
        setStatus('json-cmd-status', `Generated ${sc.id} (${sc.orbitalShips.length} ships, ${sc.orbitalShips[0].rooms.length} rooms).`, 'ok');
        needsRender = true;
      };

      // Impact Pulse Trigger
      $('btn-trigger-pulse').onclick = () => {
        const rad = Math.max(2, Math.min(40, parseFloat($('pulse-rad').value) || 11));
        const str = Math.max(10, Math.min(400, parseFloat($('pulse-str').value) || 130));
        const res = editor.applyOps([{ op: 'trigger_pulse', t: Number(Math.max(0.05, currentTime).toFixed(2)), x: Math.round(cam.x), y: Math.round(cam.y), radius: rad, strength: str }]);
        if (res.ok) { Sim.resetCache(); setStatus('json-cmd-status', `Triggered pulse @ (${Math.round(cam.x)},${Math.round(cam.y)})`, 'ok'); needsRender = true; }
      };

      // Safe Material Rules
      $('btn-apply-rules').onclick = () => {
        try {
          const parsed = JSON.parse($('rules-json-input').value);
          if (Materials && Materials.validateRulePack) {
            const rv = Materials.validateRulePack(parsed);
            if (!rv.ok) { setStatus('rules-status', rv.errors.map(e => `${e.path}: ${e.message}`).join('\n'), 'err'); return; }
          }
          const res = editor.applyOps([{ op: 'set_material_rules', rules: parsed }]);
          if (!res.ok) setStatus('rules-status', res.errors.map(e => e.message).join('\n'), 'err');
          else { Sim.resetCache(); setStatus('rules-status', `Applied ${parsed.length} safe rule(s).`, 'ok'); needsRender = true; }
        } catch (err) { setStatus('rules-status', 'JSON Error: ' + err.message, 'err'); }
      };
      $('btn-reset-rules').onclick = () => {
        const defRules = [
          { id: 'quench_crust_steam', when: { mat: 'lava', adjMat: 'water', minHeat: 0.4 }, then: { setMat: 'stone', emitSteam: true, emitEvent: true }, chance: 1.0 },
          { id: 'dry_timber_scorch', when: { mat: 'wood', maxWet: 0.2, minHeat: 0.55 }, then: { addHp: -14, addHeat: 0.06 }, chance: 1.0 }
        ];
        $('rules-json-input').value = JSON.stringify(defRules, null, 2);
      };

      function addCamKey(cmd) {
        const ck = {
          id: 'cam_' + Date.now().toString(36),
          t: Number(currentTime.toFixed(2)),
          cmd, x: Math.round(cam.x), y: Math.round(cam.y),
          zoom: Number(cam.zoom.toFixed(3)),
          easing: 'smooth', label: `${cmd} @ ${currentTime.toFixed(1)}s`
        };
        editor.applyOps([{ op: 'set_camera_key', key: ck }]);
        rebuildCamKeyList(); rebuildTimelineMarkers();
      }

      // Mod packs
      $('btn-toggle-sample-mod').onclick = () => {
        const idx = loadedModPacks.findIndex(p => p.id === 'frost_iron_pack');
        if (idx >= 0) loadedModPacks.splice(idx, 1);
        else if (root.ATLAS_SAMPLE_MOD) loadedModPacks.push(root.ATLAS_SAMPLE_MOD);
        applyModPacks(loadedModPacks);
      };
      $('btn-import-mod').onclick = () => $('file-import-mod').click();
      $('file-import-mod').onchange = e => {
        const f = e.target.files[0]; if (!f) return;
        const rd = new FileReader();
        rd.onload = () => {
          try {
            const pk = JSON.parse(rd.result);
            const v = ModLoader.validateModPack(pk);
            if (!v.ok) { $('mod-status').textContent = 'Mod rejected:\n' + v.errors.map(x => `${x.path}: ${x.message}`).join('\n'); $('mod-status').className = 'status-msg err'; return; }
            loadedModPacks.push(pk);
            applyModPacks(loadedModPacks);
            $('mod-status').className = 'status-msg ok';
          } catch (err) { $('mod-status').textContent = 'Invalid JSON: ' + err.message; $('mod-status').className = 'status-msg err'; }
        };
        rd.readAsText(f, 'utf-8');
        e.target.value = '';
      };

      // JSON Command Entry
      $('btn-run-json').onclick = () => {
        try {
          const parsed = JSON.parse($('json-cmd-input').value);
          const ops = Array.isArray(parsed) ? parsed : parsed.ops;
          const res = editor.applyOps(ops);
          if (!res.ok) setStatus('json-cmd-status', res.errors.map(x => `[${x.code}] ${x.path}: ${x.message}`).join('\n'), 'err');
          else {
            populateSelectors();
            needsRender = true;
            setStatus('json-cmd-status', `OK: applied ${res.applied} op(s): ${res.log.join(', ')}`, 'ok');
          }
        } catch (err) {
          setStatus('json-cmd-status', 'JSON Parse Error: ' + err.message, 'err');
        }
      };
      $('btn-clear-json').onclick = () => {
        $('json-cmd-input').value = '[\n  { "op": "place_structure", "type": "flag", "x": 688, "y": 266, "owner": "emerald" }\n]';
        setStatus('json-cmd-status', 'Ready.', '');
      };

      // Film Export (silent WebM capture from stage canvas via MediaRecorder!)
      $('btn-record-film').onclick = () => {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          mediaRecorder.stop();
          return;
        }
        if (typeof stageCanvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
          $('help-modal').classList.add('open');
          return;
        }
        try {
          const stream = stageCanvas.captureStream(30);
          recordedChunks = [];
          const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
          mediaRecorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
          mediaRecorder.ondataavailable = ev => { if (ev.data.size > 0) recordedChunks.push(ev.data); };
          mediaRecorder.onstop = () => {
            appEl.classList.remove('recording');
            setCleanMode(false);
            $('btn-record-film').textContent = 'Export Film';
            const blob = new Blob(recordedChunks, { type: mime });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${editor.getScene().id}.webm`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
          };
          currentTime = 0; autoCamera = true; playing = true;
          appEl.classList.add('recording');
          setCleanMode(true);
          mediaRecorder.start();
          $('btn-record-film').textContent = 'Stop Recording';
          lastRafMs = performance.now();
        } catch (err) {
          alert('Browser recording unavailable: ' + err.message + '. Use tools/record_proof.py for offline MP4 export.');
        }
      };

      // Clean mode & Help
      $('btn-clean-ui').onclick = () => setCleanMode(!cleanMode);
      $('clean-exit-btn').onclick = () => setCleanMode(false);
      $('btn-help').onclick = () => $('help-modal').classList.add('open');
      $('btn-close-help').onclick = () => $('help-modal').classList.remove('open');

      // Keyboard shortcuts
      window.addEventListener('keydown', e => {
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target && e.target.tagName) || '')) return;
        if (e.code === 'Space') { e.preventDefault(); $('btn-play').click(); }
        else if (e.code === 'ArrowRight') { e.preventDefault(); $('btn-step-fwd').click(); }
        else if (e.code === 'ArrowLeft') { e.preventDefault(); $('btn-step-back').click(); }
        else if (e.key === 'r' || e.key === 'R') { currentTime = 0; needsRender = true; }
        else if (e.key === 'h' || e.key === 'H') { setCleanMode(!cleanMode); }
        else if (e.key === '?') { $('help-modal').classList.toggle('open'); }
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $('btn-undo').click(); }
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); $('btn-redo').click(); }
        else if (e.key >= '1' && e.key <= '6') {
          const tabs = ['edit', 'build', 'craft', 'army', 'camera', 'mod'];
          switchTab(tabs[Number(e.key) - 1]);
        }
      });

      window.addEventListener('resize', () => { syncCanvasSize(); needsRender = true; });
    }

    function tick(nowMs) {
      if (playing) {
        const dt = Math.min(0.1, (nowMs - lastRafMs) / 1000);
        lastRafMs = nowMs;
        currentTime += dt * speedMult;
        const dur = editor.getScene().duration;
        if (currentTime >= dur) {
          currentTime = dur;
          playing = false;
          $('btn-play').textContent = 'Play';
          if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
        }
        needsRender = true;
      } else {
        lastRafMs = nowMs;
      }
      if (needsRender) renderOnce();
      requestAnimationFrame(tick);
    }

    // Boot once embedded assets are ready
    loadEmbeddedAssets(loaded => {
      assets = loaded;
      renderer = RendererMod.createRenderer(stageCanvas, assets, Cat, modState);
      if (renderer.setRealm) currentRealm = renderer.setRealm(currentRealm);
      renderer.setWorld(editor.getWorld(), modState);
      lastRenderedRev = editor.getRev();
      wireControls();
      populateSelectors();
      syncCanvasSize();
      fitWorld();
      if (startScenario.cameraKeys && startScenario.cameraKeys.length) {
        const ck0 = startScenario.cameraKeys[0];
        cam = { x: ck0.x, y: ck0.y, zoom: ck0.zoom };
      }
      renderOnce(0);
      lastRafMs = performance.now();
      requestAnimationFrame(tick);

      // Deterministic external capture / test automation handle
      root.AtlasStudio = {
        ready: true,
        loadScenario: id => { loadScenarioById(id); renderOnce(0); return editor.getScene().id; },
        setTime: t => { playing = false; currentTime = Number(t); renderOnce(currentTime); return Sim.sampleSummary(lastFrame); },
        setCamera: (x, y, z) => { autoCamera = false; $('chk-auto-cam').checked = false; cam = { x, y, zoom: z }; clampCam(); renderOnce(currentTime); },
        setAutoCamera: on => { autoCamera = !!on; $('chk-auto-cam').checked = autoCamera; renderOnce(currentTime); },
        setCleanMode: on => { setCleanMode(on); appEl.classList.toggle('recording', !!on); syncCanvasSize(); renderOnce(currentTime); },
        setShowLabels: on => { showLabels = !!on; $('chk-labels').checked = showLabels; renderOnce(currentTime); },
        setShowPaths: on => { showPaths = !!on; $('chk-paths').checked = showPaths; renderOnce(currentTime); },
        setShowTerritory: on => { showTerritory = !!on; $('chk-territory').checked = showTerritory; renderOnce(currentTime); },
        setShowMaterials: on => { showMaterials = !!on; $('chk-materials').checked = showMaterials; renderOnce(currentTime); },
        setShowLinks: on => { showLinks = !!on; $('chk-links').checked = showLinks; renderOnce(currentTime); },
        setRealm: name => { const r = setRealm(name); renderOnce(currentTime); return r; },
        getRealm: () => currentRealm,
        getCamera: () => Object.assign({}, cam),
        generateOrbital: opts => {
          const sc = OrbitalGen.generateOrbitalScene(opts || {});
          editor.loadScene(sc); currentTime = 0; autoCamera = true;
          Sim.resetCache(); renderer.setWorld(editor.getWorld(), modState);
          lastRenderedRev = editor.getRev(); populateSelectors(); renderOnce(0);
          return sc.id;
        },
        toggleLink: (id, active) => {
          const l = (editor.getScene().links || []).find(x => x.id === id);
          if (!l) return false;
          const r = editor.applyOps([{ op: 'add_link', id: l.id, from: l.from, to: l.to, active: !!active, kind: l.kind || 'wire' }]);
          if (r.ok) { Sim.resetCache(); populateSelectors(); renderOnce(currentTime); }
          return r.ok;
        },
        triggerPulse: (x, y, radius, strength) => {
          const r = editor.applyOps([{ op: 'trigger_pulse', t: Math.max(0.05, currentTime), x, y, radius, strength }]);
          if (r.ok) { Sim.resetCache(); renderOnce(currentTime); }
          return r.ok;
        },
        enableSampleMod: on => {
          loadedModPacks.length = 0;
          if (on && root.ATLAS_SAMPLE_MOD) loadedModPacks.push(root.ATLAS_SAMPLE_MOD);
          applyModPacks(loadedModPacks);
          renderOnce(currentTime);
        },
        getFrameSummary: () => lastFrame ? Sim.sampleSummary(lastFrame) : null,
        getRendererStats: () => renderer.getStats(),
        listScenarios: () => Scenarios.listScenarios(),
        applyOps: ops => { const r = editor.applyOps(ops); if (r.ok) { populateSelectors(); renderOnce(currentTime); } return r; }
      };
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof globalThis !== 'undefined' ? globalThis : this);
