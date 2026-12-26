import test from 'node:test';
import assert from 'node:assert/strict';
import { cellsFor, inView, normalise, parseBox, searchPlan } from './docs/lib.js';

const nm = (a, b, c, d) => {
  const r = Math.PI / 180;
  return 3440.065 * Math.acos(Math.min(1, Math.sin(a * r) * Math.sin(c * r) + Math.cos(a * r) * Math.cos(c * r) * Math.cos((b - d) * r)));
};

test('every point of a view is within 250 nm of some cell', () => {
  for (const box of [
    { west: -80, south: 35, east: -70, north: 45 },
    { west: 170, south: -45, east: 195, north: -10 },
    { west: -5, south: -8, east: 9, north: 8 },
    { west: -30, south: 60, east: 30, north: 85 },
    { west: -180, south: -85, east: 180, north: 85 },
  ]) {
    const cells = cellsFor(box);
    assert.equal(new Set(cells.map(c => c.key)).size, cells.length, 'no repeated cells');
    for (let i = 0; i <= 20; i++) for (let j = 0; j <= 20; j++) {
      const la = box.south + ((box.north - box.south) * i) / 20, lo = box.west + ((box.east - box.west) * j) / 20;
      assert.ok(cells.some(c => nm(la, lo, c.lat, c.lon) <= 250), `${la},${lo} uncovered`);
    }
  }
});

test('views across the antimeridian', () => {
  const box = { west: 170, south: -10, east: 190, north: 10 };
  assert.ok(inView(0, -175, box)); assert.ok(inView(0, 175, box)); assert.ok(!inView(0, 0, box));
});

test('normalise handles both feed shapes, ground and missing positions', () => {
  const rows = [{ hex: 'ABC123', flight: 'UAL1  ', lat: 1, lon: 2, alt_baro: 'ground', seen_pos: 5 }, { hex: 'x' }];
  const a = normalise({ now: 1000, aircraft: rows }), b = normalise({ now: 1.7e12, ac: rows });
  assert.equal(a.length, 1);
  assert.deepEqual([a[0].hex, a[0].call, a[0].ground, a[0].alt, a[0].time], ['abc123', 'UAL1', true, 0, 995]);
  assert.equal(b[0].time, 1.7e9 - 5);
});

test('bbox parsing', () => {
  assert.equal(parseBox('1,2,3'), null); assert.equal(parseBox('a,b,c,d'), null); assert.equal(parseBox('5,0,1,9'), null);
  assert.deepEqual(parseBox('-1,-2,3,4'), { west: -1, south: -2, east: 3, north: 4 });
});

test('search understands flight numbers, registrations and hex codes', () => {
  assert.deepEqual(searchPlan('ba 117')[0], ['callsign', 'BAW117']);
  assert.deepEqual(searchPlan('UA1'), [['callsign', 'UAL1'], ['callsign', 'UA1'], ['registration', 'UA1']]);
  assert.ok(searchPlan('g-tumy').some(p => p[0] === 'registration' && p[1] === 'G-TUMY'));
  assert.ok(searchPlan('407FAF').some(p => p[0] === 'hex'));
  assert.deepEqual(searchPlan('!'), []);
});
