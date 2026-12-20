export type Point = { lat: number; lon: number };
export type Fix = Point & {
  alt: number;
  accuracy: number;
  at: number;
  source: 'gps' | 'motion' | 'simulation';
};
export type XY = [number, number];
export type Area = Point & { id: string; name: string; location: string; bytes: number; custom?: boolean };
export type Vectors = {
  bounds: [number, number, number, number];
  contours: number[][];
  trails: number[][];
  roads: number[][];
  numbers: number[][];
  labels: [number, number, string, string, string][];
};
export type Pack = { area: Area; vectors: Vectors; grid: Int16Array; image: Blob };
export type HazardType = 'AVALANCHE' | 'WILDLIFE' | 'ICE';
export type Hazard = Point & {
  id: string;
  type: HazardType;
  description: string;
  at: number;
  expires: number;
  demo: boolean;
  own?: boolean;
};
export type Pin = Point & {
  id: string;
  name: string;
  kind: 'pin' | 'camp' | 'flag' | 'water';
  alt: number;
  at: number;
};
export type Buddy = Point & {
  id: string;
  name: string;
  battery: number;
  at: number;
  alt: number;
  photo?: string;
  status: string;
  demo: boolean;
  mesh?: boolean;
};
export type Contact = { name: string; phone: string };
export type Beacon = {
  id: string;
  trigger: 'manual' | 'overdue';
  at: number;
  state: 'queued' | 'recorded' | 'published';
  fix: Fix;
};
export type Plan = {
  dispatch?: boolean;
  deadline: number | null;
  checkedAt: number | null;
  beacon: Beacon | null;
};
export type Trip = {
  id: string;
  name: string;
  region: string;
  simulated: boolean;
  started: number;
  elapsed: number;
  runningSince: number | null;
  ended: number | null;
  location: Fix;
  track: Fix[];
  ahead: Fix[];
  back: number | null;
  pins: Pin[];
  plan: Plan;
};
export type Bulletin = {
  snowfall: number;
  forecast: number;
  wind: number;
  updated?: number;
  source?: Point & {
    zone: string;
    center: string;
    url: string;
    advice: string;
    warning: boolean;
    issued: number;
    expires: number;
    weatherTime: number;
  };
};
export function usable(b: Bulletin, p: Point, now: number) {
  if (b.source)
    return (
      b.source.issued <= now &&
      now < b.source.expires &&
      now - b.source.weatherTime < 6 * 3600000 &&
      distance(p, b.source) < 2000
    );
  return !b.updated || now - b.updated < 8 * 3600000;
}
export type Prefs = {
  imperial: boolean;
  voice: boolean;
  voiceInterval: number;
  stride: number;
  ascentLimit: number;
  overlay: 'winter' | 'relief' | 'slope';
  labels: boolean;
  buddies: boolean;
  hazards: boolean;
  routes: boolean;
  simulateOffline: boolean;
  weak: boolean;
  demoWalk: boolean;
  alerts: boolean;
};
export type Stored = {
  owner: string;
  name: string;
  group: string | null;
  contacts: Contact[];
  prefs: Prefs;
  current: Trip;
  archive: Trip[];
  reports: Hazard[];
  nearby?: Hazard[];
  bulletin: Bulletin;
};
export type Snapshot = {
  owner: string;
  session: string;
  name: string;
  trail: string;
  at: number;
  location: Fix;
  battery: number;
  status: 'ACTIVE' | 'OK' | 'SOS' | 'ENDED';
  simulated: boolean;
  group: string | null;
  deadline: number | null;
  checkedAt: number | null;
  contacts: Contact[];
  breadcrumbs: [number, number, number][];
};
export type Packet = {
  id: string;
  action: 'sync' | 'report' | 'checkin' | 'manual' | 'overdue' | 'plan' | 'finish' | 'leave';
  dispatch: boolean;
  session: Snapshot;
  hazard?: Hazard;
};
export type Reply = {
  peers: Buddy[]; hazards: Hazard[]; beacon: 'published' | 'recorded' | null;
  cloud: boolean; workflow: boolean; aws?: Record<string, unknown>;
};
export type Terrain = { slope: number; aspect: number; elevation: number };
export type Conditions = Terrain & Bulletin;
export type Notice = { message: string; kind?: 'warn' | 'ok' };
export type MapTarget = { center?: Point; zoom?: number; fit?: boolean; follow?: boolean };
export type Panel =
  | 'aws' | 'offline'
  | 'custom'
  | 'buddies'
  | 'buddy'
  | 'safety'
  | 'plan'
  | 'risk'
  | 'settings'
  | 'sensors'
  | 'layers'
  | 'sos'
  | 'waypoint'
  | 'pin'
  | 'report'
  | 'hazard'
  | 'hazards'
  | 'options'
  | 'trips'
  | 'elevation'
  | 'finish'
  | 'start'
  | 'backtrack'
  | 'audio'
  | 'credits'
  | 'position'
  | 'auth';

export const areas: Area[] = [
  {
    id: 'sahale',
    name: 'Sahale Arm',
    location: 'North Cascades, WA',
    lat: 48.479,
    lon: -121.056,
    bytes: 2349900,
  },
  {
    id: 'maple',
    name: 'Maple Pass',
    location: 'North Cascades, WA',
    lat: 48.506,
    lon: -120.775,
    bytes: 2349436,
  },
  {
    id: 'enchantment',
    name: 'The Enchantments',
    location: 'Alpine Lakes, WA',
    lat: 47.485,
    lon: -120.83,
    bytes: 2225986,
  },
];
// Standard atmosphere conversion for the training altimeter only.
export function trainingPressure(alt: number) {
  return 1013.25 * (1 - alt / 44330) ** 5.255;
}
export function trainingAltitude(hPa: number) {
  return 44330 * (1 - (hPa / 1013.25) ** (1 / 5.255));
}
export const riskNames = ['Unknown', 'Low', 'Moderate', 'Considerable', 'High', 'Extreme'];
export const HAZARD_NAMES = { ICE: 'Ice', AVALANCHE: 'Avalanche', WILDLIFE: 'Wildlife' };
export const grace = 15 * 60_000;
export const W = 1400,
  H = (W * 7) / 9,
  metres = 9000 / W;
const rad = Math.PI / 180;
const world = 40075016.6856;
const earth = 6371008.8;
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
export const wrap = (n: number) => ((n % 360) + 360) % 360;
export const delta = (a: number, b: number) => wrap(b - a + 180) - 180;
export const direction = (a: number) =>
  ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(wrap(a) / 45) % 8];
export const uid = () => crypto.randomUUID();
export function mercator(p: Point): XY {
  return [(p.lon + 180) / 360, (1 - Math.asinh(Math.tan(p.lat * rad)) / Math.PI) / 2];
}
export function fromMercator(x: number, y: number): Point {
  return { lon: x * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - y * 2))) / rad };
}
export const factor = (area: Point) => (world * Math.cos(area.lat * rad)) / metres;
export function toLocal(p: Point, area: Point = areas[0]): XY {
  const [x, y] = mercator(p),
    [cx, cy] = mercator(area),
    f = factor(area);
  return [(x - cx) * f + W / 2, (y - cy) * f + H / 2];
}
export function fromLocal(x: number, y: number, area: Point = areas[0]) {
  const [cx, cy] = mercator(area),
    f = factor(area);
  return fromMercator(cx + (x - W / 2) / f, cy + (y - H / 2) / f);
}
export function contains(area: Area, p: Point) {
  const [x, y] = toLocal(p, area);
  return x > 0 && x < W && y > 0 && y < H;
}
export function distance(a: Point, b: Point): number {
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearing(a: Point, b: Point) {
  const d = rad * (b.lon - a.lon),
    y1 = rad * a.lat,
    y2 = rad * b.lat;
  return wrap(
    Math.atan2(
      Math.sin(d) * Math.cos(y2),
      Math.cos(y1) * Math.sin(y2) - Math.sin(y1) * Math.cos(y2) * Math.cos(d),
    ) / rad,
  );
}
export function advance(p: Point, heading: number, meters: number): Point {
  const ang = heading * rad,
    lat = p.lat * rad,
    arc = meters / earth;
  const next = Math.asin(Math.sin(lat) * Math.cos(arc) + Math.cos(lat) * Math.sin(arc) * Math.cos(ang));
  return {
    lat: next / rad,
    lon:
      p.lon +
      Math.atan2(
        Math.sin(ang) * Math.sin(arc) * Math.cos(lat),
        Math.cos(arc) - Math.sin(lat) * Math.sin(next),
      ) /
        rad,
  };
}
export function observeTerrain(pack: Pack | null, point: Point): Terrain | null {
  if (!pack || !contains(pack.area, point)) return null;
  const [x, y] = toLocal(point, pack.area);
  const u = clamp(Math.floor(x / 2), 1, 698),
    v = clamp(Math.floor(y / 2), 1, 542);
  const i = v * 700 + u;
  const grid = pack.grid;
  const east = (grid[i + 1] - grid[i - 1]) / (4 * metres);
  const south = (grid[i + 700] - grid[i - 700]) / (4 * metres);
  return {
    elevation: grid[i],
    slope: Math.round(Math.atan(Math.hypot(east, south)) / rad),
    aspect: Math.round(wrap(Math.atan2(-east, south) / rad)) % 360,
  };
}
// Deliberately a training heuristic, not a stability forecast. No data -> unknown.
export function riskLevel(c: Conditions | null) {
  if (!c || c.forecast < 1) return 0;
  const terrain = c.slope >= 30 ? 0.85 : c.slope >= 25 ? 0.35 : 0;
  const windLoad = c.wind >= 30 && (c.aspect <= 115 || c.aspect >= 318) ? 0.5 : 0;
  return clamp(
    Math.floor(
      c.forecast +
        terrain +
        windLoad +
        (c.elevation > 2200 ? 0.25 : 0) +
        (c.snowfall >= 30 ? 1 : c.snowfall >= 15 ? 0.5 : 0),
    ),
    1,
    5,
  );
}
export function stats(track: Fix[]) {
  let length = 0,
    gain = 0,
    anchor = track[0]?.alt ?? 0;
  const profile: [number, number][] = [];
  for (let i = 0; i < track.length; i++) {
    if (i) length += distance(track[i - 1], track[i]);
    if (Math.abs(track[i].alt - anchor) >= 3) {
      gain += Math.max(0, track[i].alt - anchor);
      anchor = track[i].alt;
    }
    profile.push([length, track[i].alt]);
  }
  const last = track.at(-1);
  let rate = 0;
  if (last) {
    const start = track.find((p) => p.at >= last.at - 600_000) ?? last;
    if (last.at - start.at >= 60_000)
      rate = Math.round(((last.alt - start.alt) * 3600000) / (last.at - start.at));
  }
  return { length, gain, profile, rate };
}
export function elapsed(t: Trip, now: number) {
  return t.elapsed + (t.runningSince === null ? 0 : Math.max(0, now - t.runningSince));
}
export function duration(ms: number) {
  const n = Math.floor(ms / 1000);
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}
export const clock = (at: number) =>
  new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const elevation = (n: number, imp = false) =>
  Math.round(n * (imp ? 3.28084 : 1)).toLocaleString('en-US');
export const altitude = (n: number, imp = false) => `${elevation(n, imp)} ${imp ? 'ft' : 'm'}`;
export const lengthInUnits = (n: number, imp = false) => (n / (imp ? 1609.344 : 1000)).toFixed(2);
export function lengthLabel(n: number, imp = false) {
  return n < (imp ? 305 : 1000) ? altitude(n, imp) : `${lengthInUnits(n, imp)} ${imp ? 'mi' : 'km'}`;
}
export function coords(p: Point, places = 5) {
  return `${Math.abs(p.lat).toFixed(places)}° ${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(p.lon).toFixed(places)}° ${p.lon < 0 ? 'W' : 'E'}`;
}
export function since(at: number, now: number) {
  const m = Math.floor((now - at) / 60000);
  return m < 1
    ? 'Just now'
    : m < 60
      ? `${m} min ago`
      : m < 1440
        ? `${Math.floor(m / 60)} hr ago`
        : `${Math.floor(m / 1440)} d ago`;
}
export function toInput(at: number) {
  const d = new Date(at);
  return new Date(at - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
export function nextReturn(now: number) {
  const d = new Date(now);
  d.setHours(16, 30, 0, 0);
  if (+d < now + 1800000) d.setDate(d.getDate() + 1);
  return +d;
}
export function reverseIndex(t: Trip, fix: Point, cursor: number) {
  // Never shortcut through switchbacks: advance through contiguous captured samples only.
  let i = cursor;
  while (i >= 0 && distance(fix, t.track[i]) < 10) i--;
  return i < 0 ? null : i;
}
export function guidance(t: Trip, heading: number, imp: boolean) {
  if (t.back === null || !t.track[t.back]) return null;
  const target = t.track[t.back],
    azimuth = bearing(t.location, target),
    meters = distance(t.location, target);
  const difference = delta(heading, azimuth),
    angle = Math.round(Math.abs(difference));
  const turn = angle < 12 ? 'Continue straight' : `Turn ${difference < 0 ? 'left' : 'right'} ${angle}°`;
  const waypoint = t.back === 0 ? 'the start' : `waypoint ${t.back + 1}`;
  const walk = `${elevation(meters, imp)} ${imp ? 'feet' : 'meters'}`;
  return {
    target,
    azimuth,
    difference,
    turn,
    waypoint,
    meters,
    remaining: stats(t.track.slice(0, t.back + 1)).length + meters,
    cue: `${turn.replace('°', ' degrees')}. Walk ${walk} to ${waypoint}.`,
  };
}
export function packet(
  data: Stored,
  battery: number,
  action: Packet['action'] = 'sync',
  id = uid(),
  hazard?: Hazard,
): Packet {
  const t = data.current,
    plan = t.plan;
  // A bounded telemetry summary; all original samples are retained on the device.
  const maxSamples = action === 'manual' || action === 'overdue' ? 64 : action === 'sync' ? 250 : 1200;
  const spacing = Math.max(1, Math.ceil(t.track.length / maxSamples));
  return {
    id,
    action,
    hazard,
    dispatch: !t.simulated && !t.ended && !plan.checkedAt && !!plan.dispatch,
    session: {
      owner: data.owner,
      session: t.id,
      name: data.name,
      trail: t.name,
      at: Date.now(),
      location: t.location,
      battery,
      status: plan.beacon ? 'SOS' : plan.checkedAt ? 'OK' : t.ended ? 'ENDED' : 'ACTIVE',
      simulated: t.simulated,
      group: t.ended && action !== 'finish' ? null : data.group,
      deadline: plan.deadline,
      checkedAt: plan.checkedAt,
      contacts: data.contacts,
      breadcrumbs: t.track
        .filter((_, i) => i % spacing === 0 || i === t.track.length - 1)
        .map((p) => [+p.lon.toFixed(6), +p.lat.toFixed(6), Math.round(p.alt)]),
    },
  };
}
