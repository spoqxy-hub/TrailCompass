import {
  type Stored,
  type Fix,
  type Hazard,
  type Buddy,
  type Trip,
  type XY,
  fromLocal,
  nextReturn,
  uid,
} from './trail';

// Recorded-looking synthetic training data. It is deliberately not a suggested route.
type Anchor = [number, number, number];
const ascent: Anchor[] = [
  [400, 686, 1156],
  [421, 676, 1165],
  [428, 664, 1196],
  [439, 660, 1218],
  [453, 662, 1205],
  [464, 655, 1193],
  [483, 653, 1220],
  [497, 638, 1278],
  [509, 634, 1342],
  [517, 621, 1329],
  [530, 617, 1368],
  [532, 607, 1325],
  [539, 603, 1314],
  [560, 611, 1278],
  [576, 607, 1340],
  [578, 598, 1352],
  [569, 582, 1430],
  [579, 570, 1453],
  [599, 570, 1423],
  [603, 562, 1418],
  [595, 548, 1443],
  [609, 539, 1512],
  [621, 536, 1572],
  [638, 543, 1533],
  [652, 542, 1544],
  [651, 529, 1598],
  [642, 522, 1637],
  [647, 513, 1669],
  [657, 513, 1659],
  [667, 519, 1673],
  [680, 512, 1690],
];
const planned: Anchor[] = [
  [680, 512, 1690],
  [698, 495, 1735],
  [716, 491, 1760],
  [727, 481, 1784],
  [727, 467, 1827],
  [742, 459, 1876],
  [753, 460, 1880],
  [766, 453, 1911],
  [769, 435, 1968],
  [786, 427, 2039],
  [796, 413, 2078],
  [814, 411, 2102],
  [841, 393, 2217],
  [837, 382, 2234],
  [849, 372, 2302],
  [860, 374, 2354],
  [875, 363, 2445],
  [881, 346, 2500],
  [902, 330, 2646],
];
function samples(points: Anchor[], start: number, ms: number) {
  const entries: Fix[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[Math.max(0, i - 1)],
      b = points[i],
      c = points[i + 1],
      d = points[Math.min(points.length - 1, i + 2)];
    const count = Math.max(3, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / 3.5));
    for (let j = 0; j < count; j++) {
      const u = j / count;
      const f = (k: number) =>
        (2 * b[k] +
          (-a[k] + c[k]) * u +
          (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u +
          (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * u * u * u) /
        2;
      const jitter = Math.sin(entries.length * 1.92);
      const x = f(0) + jitter * 0.62,
        y = f(1) - jitter * 0.74;
      const uplift = (i + u) / (points.length - 1);
      const adjustment = points === ascent ? uplift * 164 : (1 - uplift) * 164;
      entries.push({
        ...fromLocal(x, y),
        alt: Math.round(f(2) + adjustment + 4 * jitter + Math.sin(1.42 * entries.length) * 3),
        source: 'simulation',
        accuracy: 4,
        at: 0,
      });
    }
  }
  const last = points[points.length - 1];
  entries.push({
    ...fromLocal(last[0], last[1]),
    alt: last[2] + (points === ascent ? 164 : 0),
    accuracy: 4,
    source: 'simulation',
    at: 0,
  });
  return entries.map((p, i) => ({ ...p, at: Math.round(start + (ms * i) / (entries.length - 1)) }));
}
export function training(now: number, id: string): Trip {
  const elapsed = 6138000,
    track = samples(ascent, now - elapsed, elapsed);
  return {
    id,
    name: 'Sahale Traverse',
    region: 'sahale',
    simulated: true,
    started: now - elapsed,
    elapsed,
    runningSince: now,
    ended: null,
    location: track[track.length - 1],
    track,
    ahead: samples(planned, now, 4200000).slice(1),
    back: null,
    pins: [],
    plan: { deadline: nextReturn(now), checkedAt: null, beacon: null },
  };
}
export function fresh(now: number): Stored {
  return {
    owner: now ? uid() : '',
    name: 'You',
    group: null,
    contacts: [],
    current: training(now, now ? uid() : ''),
    archive: [],
    reports: [],
    bulletin: { snowfall: 12, wind: 18, forecast: 2 },
    prefs: {
      imperial: false,
      voice: false,
      voiceInterval: 30,
      stride: 0.75,
      ascentLimit: 500,
      overlay: 'winter',
      labels: true,
      buddies: true,
      hazards: true,
      routes: true,
      simulateOffline: false,
      weak: false,
      demoWalk: false,
      alerts: true,
    },
  };
}
export function examples(started: number): Hazard[] {
  return [
    {
      id: 'sample-ice',
      ...fromLocal(836, 505),
      type: 'ICE',
      description: 'Hard ice on the shaded traverse above Doubtful Lake.',
      at: started + 3400000,
      expires: started + 86400000,
      demo: true,
    },
    {
      id: 'sample-wildlife',
      ...fromLocal(235, 430),
      type: 'WILDLIFE',
      description: 'Fresh bear tracks reported along the creek.',
      at: started - 960000,
      expires: started + 43200000,
      demo: true,
    },
    {
      id: 'sample-slide',
      ...fromLocal(968, 928),
      type: 'AVALANCHE',
      description: 'Recent slide debris spotted in the gully.',
      at: started + 2200000,
      expires: started + 86400000,
      demo: true,
    },
  ];
}
export function demoBuddies(now: number, mesh: boolean): Buddy[] {
  const time = Math.floor(now / 10000),
    tick = (xy: XY, seed: number) =>
      fromLocal(xy[0] + Math.sin(time * 0.3 + seed) * 2, xy[1] + Math.cos(time * 0.3 + seed) * 2);
  return [
    {
      id: 'alex',
      name: 'Alex Morgan',
      photo: '/photos/alex.webp',
      ...tick([560, 514], 0),
      at: time * 10000 - 6000,
      battery: 78,
      alt: 1596,
      status: 'ACTIVE',
      demo: true,
      mesh,
    },
    {
      id: 'maya',
      name: 'Maya Chen',
      photo: '/photos/maya.webp',
      ...tick([750, 378], 2),
      at: time * 10000 - 3000,
      battery: 91,
      alt: 2168,
      status: 'ACTIVE',
      demo: true,
      mesh,
    },
  ];
}
