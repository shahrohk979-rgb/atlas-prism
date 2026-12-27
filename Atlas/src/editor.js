/**
 * src/editor.js — Pure editor state controller for Ashen Gorge Atlas.
 * Handles undo/redo snapshots, camera pan/zoom, terrain/resource/owner brushing,
 * structure placement/erasure, blueprint stamping, custom prefabs, crafting,
 * harvesting, localStorage persistence, and UTF-8 JSON import/export.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'), require('./schema.js'), require('./world_gen.js'));
  } else {
    root.Atlas = root.Atlas || {};
    root.Atlas.Editor = factory(root.Atlas.Catalog, root.Atlas.Schema, root.Atlas.WorldGen);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cat, Schema, WorldGen) {
  'use strict';

  const MAX_UNDO = 40;
  const STORAGE_KEY = 'ashen_atlas_saved_scene_v1';

  function createEditor(initialScene, initialWorld, modState) {
    let scene = Schema.clone(initialScene);
    let world = initialWorld;
    let mods = modState || null;
    const undoStack = [];
    const redoStack = [];
    let dirtyRev = 1;

    function pushUndo() {
      undoStack.push(Schema.clone(scene));
      if (undoStack.length > MAX_UNDO) undoStack.shift();
      redoStack.length = 0;
    }

    function rebuildWorldFromEdits() {
      const base = WorldGen.generateWorld(scene.seed);
      WorldGen.applyCellEdits(
        base,
        scene.cellEdits,
        t => Schema.resolveTerrainId(t),
        r => Schema.resolveResourceId(r),
        o => Schema.resolveOwnerId(o, mods ? mods.factions : [])
      );
      world = base;
      dirtyRev++;
      return world;
    }

    function getScene() { return scene; }
    function getWorld() { return world; }
    function getRev() { return dirtyRev; }
    function setModState(m) { mods = m; }

    function loadScene(newScene) {
      const v = Schema.validateScene(newScene, mods);
      if (!v.ok) return v;
      pushUndo();
      scene = Schema.clone(newScene);
      rebuildWorldFromEdits();
      return { ok: true, errors: [], warnings: v.warnings };
    }

    function applyOps(ops, recordUndo) {
      const res = Schema.applyBatchOps(scene, ops, { modPack: mods, world });
      if (!res.ok) return res;
      if (recordUndo !== false) pushUndo();
      scene = res.scene;
      // Fast incremental sync for cellEdits vs full rebuild
      let touchedCells = false;
      for (let i = 0; i < ops.length; i++) {
        const t = ops[i].op;
        if (t === 'set_cell' || t === 'paint_rect' || t === 'harvest') {
          touchedCells = true;
          break;
        }
      }
      if (touchedCells) rebuildWorldFromEdits();
      else dirtyRev++;
      return res;
    }

    function paintMaterial(cx, cy, radius, opts) {
      const r = Math.max(0, Math.min(6, radius | 0));
      const ops = [];
      for (let y = Math.max(0, (cy | 0) - r); y <= Math.min(world.h - 1, (cy | 0) + r); y++) {
        for (let x = Math.max(0, (cx | 0) - r); x <= Math.min(world.w - 1, (cx | 0) + r); x++) {
          if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r * r + 0.35) continue;
          ops.push({
            op: 'set_material',
            x, y,
            mat: opts.mat || 'wood',
            wet: opts.wet !== undefined ? opts.wet : null,
            heat: opts.heat !== undefined ? opts.heat : null,
            hp: opts.hp !== undefined ? opts.hp : null,
            perm: opts.perm !== undefined ? opts.perm : null,
            flowX: opts.flowX !== undefined ? opts.flowX : null,
            flowY: opts.flowY !== undefined ? opts.flowY : null
          });
        }
      }
      if (!ops.length) return null;
      const res = applyOps(ops, false);
      if (!res.ok) return null;
      return { x0: Math.max(0, (cx | 0) - r), y0: Math.max(0, (cy | 0) - r), x1: Math.min(world.w - 1, (cx | 0) + r), y1: Math.min(world.h - 1, (cy | 0) + r), count: ops.length };
    }

    function paintBrush(cx, cy, radius, opts) {
      const r = Math.max(0, Math.min(8, radius | 0));
      const x0 = Math.max(0, (cx | 0) - r);
      const y0 = Math.max(0, (cy | 0) - r);
      const x1 = Math.min(world.w - 1, (cx | 0) + r);
      const y1 = Math.min(world.h - 1, (cy | 0) + r);
      const edits = [];
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r * r + 0.35) continue;
          const idx = y * world.w + x;
          let tId = null, rId = null, oId = null, el = null;
          if (opts.terrain !== undefined && opts.terrain !== null) {
            tId = Schema.resolveTerrainId(opts.terrain);
            if (tId >= 0) {
              world.terrain[idx] = tId;
              world.lavaFlow[idx] = tId === 14 ? 180 : 0;
              if (tId === 12) el = Math.max(world.elevation[idx], 195);
              else if (tId === 0) el = 28;
              else if (tId === 14) el = 48;
              if (el !== null) world.elevation[idx] = el;
            }
          }
          if (opts.resource !== undefined && opts.resource !== null) {
            rId = Schema.resolveResourceId(opts.resource);
            if (rId >= 0) world.resource[idx] = rId;
          }
          if (opts.owner !== undefined && opts.owner !== null) {
            oId = Schema.resolveOwnerId(opts.owner, mods ? mods.factions : []);
            if (oId >= 0) world.owner[idx] = oId;
          }
          edits.push([x, y, tId, el, rId, oId]);
        }
      }
      if (!edits.length) return null;
      // Merge into scene.cellEdits compactly via map index
      if (!scene.cellEdits) scene.cellEdits = [];
      for (let i = 0; i < edits.length; i++) {
        const e = edits[i];
        const key = `${e[0]},${e[1]}`;
        let found = false;
        // Scan tail for drag coalescing speed
        for (let j = scene.cellEdits.length - 1; j >= Math.max(0, scene.cellEdits.length - 600); j--) {
          const prev = scene.cellEdits[j];
          if (prev[0] === e[0] && prev[1] === e[1]) {
            if (e[2] !== null) prev[2] = e[2];
            if (e[3] !== null) prev[3] = e[3];
            if (e[4] !== null) prev[4] = e[4];
            if (e[5] !== null) prev[5] = e[5];
            found = true;
            break;
          }
        }
        if (!found) scene.cellEdits.push(e);
      }
      dirtyRev++;
      return { x0, y0, x1, y1, count: edits.length };
    }

    function beginStroke() {
      pushUndo();
    }

    function undo() {
      if (!undoStack.length) return false;
      redoStack.push(Schema.clone(scene));
      scene = undoStack.pop();
      rebuildWorldFromEdits();
      return true;
    }

    function redo() {
      if (!redoStack.length) return false;
      undoStack.push(Schema.clone(scene));
      scene = redoStack.pop();
      rebuildWorldFromEdits();
      return true;
    }

    function canUndo() { return undoStack.length > 0; }
    function canRedo() { return redoStack.length > 0; }

    function saveLocal() {
      try {
        if (typeof localStorage === 'undefined') return { ok: false, error: 'localStorage unavailable' };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(scene));
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e.message || String(e) };
      }
    }

    function loadLocal() {
      try {
        if (typeof localStorage === 'undefined') return { ok: false, error: 'localStorage unavailable' };
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { ok: false, error: 'No saved scene in browser storage.' };
        const parsed = JSON.parse(raw);
        return loadScene(parsed);
      } catch (e) {
        return { ok: false, error: e.message || String(e) };
      }
    }

    function exportJson() {
      return JSON.stringify(scene, null, 2);
    }

    function saveCustomPrefab(name, x0, y0, x1, y1) {
      const items = (scene.structures || []).filter(s =>
        s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1
      ).map(s => ({
        type: s.type, dx: s.x - x0, dy: s.y - y0, w: s.w, h: s.h, facing: s.facing || 180
      }));
      if (!items.length) return { ok: false, error: 'No structures found inside region to save as prefab.' };
      const id = 'prefab_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) + '_' + Date.now().toString(36);
      pushUndo();
      scene.customPrefabs = scene.customPrefabs || [];
      scene.customPrefabs.push({ id, name, items });
      dirtyRev++;
      return { ok: true, id, count: items.length };
    }

    return {
      getScene,
      getWorld,
      getRev,
      setModState,
      loadScene,
      applyOps,
      paintBrush,
      paintMaterial,
      beginStroke,
      undo,
      redo,
      canUndo,
      canRedo,
      saveLocal,
      loadLocal,
      exportJson,
      saveCustomPrefab,
      rebuildWorldFromEdits
    };
  }

  return { createEditor };
});
