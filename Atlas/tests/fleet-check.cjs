'use strict';
const assert = require('assert');
const { generateOrbitalScene, SCALE_PRESETS } = require('../src/orbital_gen.js');
const Schema = require('../src/schema.js');

const scales = ['small', 'standard', 'massive'];
const essential = ['reactor', 'bridge', 'gravity', 'life_support', 'med_bay', 'airlock'];
let combos = 0;

function structSig(sc) {
  return JSON.stringify(sc.structures.map(s => [s.id, s.type, s.x, s.y, s.w, s.h]));
}

for (const scale of scales) {
  const preset = SCALE_PRESETS[scale];
  for (let rooms = 4; rooms <= 12; rooms++) {
    for (let shipCount = 1; shipCount <= 5; shipCount++) {
      combos++;
      for (const seed of [20261299, 7]) {
        const sc = generateOrbitalScene({ scale, rooms, shipCount, seed });
        const v = Schema.validateScene(sc);
        assert.ok(v.ok, `${scale} r${rooms} s${shipCount} seed${seed}: ${JSON.stringify(v.errors)}`);
        assert.strictEqual(sc.orbitalShips[0].rooms.filter(r=>r.kind!=='corridor').length, rooms);
        assert.strictEqual(sc.orbitalShips.length, shipCount);
        const rms = sc.orbitalShips[0].rooms.filter(r=>r.kind!=='corridor');
        for (const kind of essential.slice(0, Math.min(rooms, 6))) {
          assert.ok(rms.some(r => r.kind === kind), `missing essential room ${kind}`);
        }
        for (const r of rms) {
          assert.ok(sc.structures.some(s => s.id === `airlock_${r.id}`), `missing door for ${r.id}`);
        }
        for (const s of sc.structures) {
          assert.ok(s.w >= 1 && s.w <= 128 && s.h >= 1 && s.h <= 128, `illegal span ${s.id}`);
        }
        const compIds = new Set(sc.components.map(c => c.id));
        for (const l of sc.links) {
          assert.ok(compIds.has(l.from) && compIds.has(l.to), `dangling link ${l.id}`);
        }
        assert.strictEqual(sc.cameraKeys.length, 6);
        for (const ck of sc.cameraKeys) {
          assert.ok(Number.isFinite(ck.x) && Number.isFinite(ck.y), 'camera target');
        }
        // Split deck and outer hull still cover the exact cutaway dimensions.
        const deck = sc.structures.filter(s => s.id === 'main_deck_floor' || s.id.startsWith('main_deck_floor_part'));
        assert.strictEqual(deck.reduce((a, s) => a + s.w * s.h, 0), preset.cutW * preset.cutH);
        assert.ok(sc.structures.some(s => s.id === 'main_deck_floor'));
        const hullN = sc.structures.filter(s => s.id === 'hull_outer_n' || s.id.startsWith('hull_outer_n_part'));
        assert.strictEqual(hullN.reduce((a, s) => a + s.w * s.h, 0), preset.cutW);
        // Fleet ships stay inside world and do not overlap.
        for (let i = 0; i < sc.orbitalShips.length; i++) {
          const a = sc.orbitalShips[i];
          assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= 1024 && a.y + a.h <= 512);
          for (let j = i + 1; j < sc.orbitalShips.length; j++) {
            const b = sc.orbitalShips[j];
            assert.ok(!(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y), 'ship overlap');
          }
        }
      }
    }
  }
}
assert.strictEqual(combos, 135);

// Determinism and meaningful seeds (structural differences, not only metadata).
const opts = { scale: 'standard', rooms: 9, shipCount: 4, seed: 12345 };
assert.strictEqual(structSig(generateOrbitalScene(opts)), structSig(generateOrbitalScene(opts)));
assert.notStrictEqual(
  structSig(generateOrbitalScene({ scale: 'standard', rooms: 5, shipCount: 1, seed: 1 })),
  structSig(generateOrbitalScene({ scale: 'standard', rooms: 5, shipCount: 1, seed: 2 })),
  'different seeds must change structural layout even without nonessential rooms'
);
assert.notStrictEqual(
  structSig(generateOrbitalScene({ ...opts, seed: 111 })),
  structSig(generateOrbitalScene({ ...opts, seed: 222 }))
);
const d = generateOrbitalScene({ seed: 20261299, scale: 'massive', rooms: 12, shipCount: 5 });
const d1 = generateOrbitalScene({ seed: 20261299, scale: 'massive', rooms: 12, shipCount: 5 });
assert.deepStrictEqual(d, d1);
assert.ok(!d.structures.some(s => /_part/.test(s.id) && !/^(main_deck_floor|hull_outer_[ns])_part/.test(s.id)));
assert.strictEqual(d.groups.some(g => g.id === 'crew_airlock_team'), false);

console.log('fleet-check: OK (' + combos + ' combinations + seed/regression checks)');
