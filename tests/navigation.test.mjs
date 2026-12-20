// node --experimental-strip-types --test tests/navigation.test.mjs
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  areas,
  advance,
  altitude,
  bearing,
  contains,
  delta,
  distance,
  duration,
  fromLocal,
  guidance,
  observeTerrain,
  reverseIndex,
  riskLevel,
  stats,
  toLocal,
  trainingAltitude,
  trainingPressure,
  usable,
} from '../src/lib/trail.ts';

const origin = fromLocal(680, 512);
const near = (a, b, epsilon = 0.001) =>
  assert.ok(Math.abs(b - a) < epsilon, `${a} not within ${epsilon} of ${b}`);

test('Web Mercator coordinates round trip on each downloaded pack', () => {
  for (const area of areas) {
    const p = fromLocal(377.16, 234.9, area),
      [x, y] = toLocal(p, area);
    near(x, 377.16);
    near(y, 234.9);
    assert.ok(contains(area, p));
    assert.ok(!contains(area, fromLocal(-3, 42, area)));
  }
});
test('magnetic heading wrap and step displacements use the shorter turn', () => {
  assert.equal(delta(355, 10), 15);
  assert.equal(delta(5, 350), -15);
  for (const heading of [0, 45, 92, 180, 250, 358]) {
    const p = advance(origin, heading, 223.5);
    near(bearing(origin, p), heading);
    near(distance(origin, p), 223.5);
  }
});
test('backtrack consumes contiguous breadcrumbs only and finishes at start', () => {
  const track = [origin, advance(origin, 90, 30), advance(origin, 90, 60), advance(origin, 90, 90)];
  assert.equal(reverseIndex({ track }, track[3], 3), 2);
  assert.equal(reverseIndex({ track }, track[0], 2), 2);
  assert.equal(reverseIndex({ track }, track[0], 0), null);
  const cue = guidance({ track, back: 2, location: track[3] }, 285, false);
  assert.equal(cue.turn, 'Turn left 15°');
  near(cue.remaining, 90);
  assert.ok(cue.cue.includes('30 meters'));
});
test('Sahale elevation samples, risk scale, and forecast expiration', () => {
  const bytes = readFileSync(new URL('../public/topo/sahale/terrain.bin', import.meta.url));
  const pack = {
    area: areas[0],
    grid: new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2),
  };
  const terrain = observeTerrain(pack, origin);
  assert.equal(terrain.elevation, 1849);
  assert.equal(terrain.slope, 27);
  const c = { ...terrain, forecast: 2, wind: 18, snowfall: 12 };
  assert.equal(riskLevel(c), 2);
  assert.equal(riskLevel({ ...c, snowfall: 42, slope: 35, forecast: 4 }), 5);
  assert.equal(riskLevel(null), 0);
  assert.equal(observeTerrain(pack, areas[1]), null);
  const source = { ...origin, issued: 5, expires: 5000, weatherTime: 3 };
  assert.ok(usable({ source }, origin, 10));
  assert.ok(!usable({ source }, origin, 5000));
  assert.ok(!usable({ source }, areas[1], 10));
});
test('short altitude jitter is not counted, and rate uses elapsed milliseconds', () => {
  const data = [0, 1, 0, 50, 100].map((alt, i) => ({ ...origin, alt, at: i * 150000 }));
  const { gain, rate, length } = stats(data);
  assert.deepEqual([gain, rate, length], [100, 600, 0]);
  near(trainingAltitude(trainingPressure(2842)), 2842);
  assert.equal(duration(6138000), '01:42:18');
  assert.equal(altitude(100, true), '328 ft');
});
