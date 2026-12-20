import { z } from 'zod';
import type { Bulletin, Point, XY } from '@/lib/trail';
import { subject } from '@/lib/server/aws';

type Zone = {
  geometry: { type: 'Polygon'; coordinates: XY[][] } | { type: 'MultiPolygon'; coordinates: XY[][][] };
  properties: {
    name: string;
    center: string;
    link: string;
    travel_advice: string;
    danger_level: number;
    start_date: string | null;
    end_date: string | null;
    off_season: boolean;
    warning?: { product?: string | null };
  };
};
function inside(point: Point, ring: XY[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x, y] = ring[i],
      [px, py] = ring[j];
    if (y > point.lat !== py > point.lat && point.lon < ((px - x) * (point.lat - y)) / (py - y) + x)
      hit = !hit;
  }
  return hit;
}
function zoneFor(point: Point, zone: Zone) {
  const g = zone.geometry;
  if (!g) return false;
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  return polygons.some(
    ([outer, ...holes]) => outer && inside(point, outer) && !holes.some((h) => inside(point, h)),
  );
}
function time(s: string | null) {
  if (!s) return NaN;
  return Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : s + 'Z');
}
async function read(url: string) {
  const r = await fetch(url, { next: { revalidate: 600 }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw Error('Provider unavailable');
  return r.json();
}
export async function POST(req: Request) {
  if (!(await subject(req)))
    return Response.json({ error: 'Sign in to retrieve forecasts.' }, { status: 401 });
  const body = z
    .object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })
    .safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: 'Invalid position.' }, { status: 400 });
  const { lat, lon } = body.data;
  try {
    const [zones, weather] = await Promise.all([
      read('https://api.avalanche.org/v2/public/products/map-layer'),
      read(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&hourly=snowfall,wind_speed_10m&past_hours=24&forecast_hours=1&timeformat=unixtime`,
      ),
    ]);
    const zone = (zones.features as Zone[]).find((z) => zoneFor(body.data, z))?.properties;
    const issued = time(zone?.start_date ?? null),
      expires = time(zone?.end_date ?? null),
      now = Date.now();
    if (
      !zone ||
      zone.off_season ||
      !(zone.danger_level >= 1 && zone.danger_level <= 5) ||
      !(issued <= now && expires > now) ||
      !/^https?:\/\//.test(zone.link)
    ) {
      return Response.json(
        { error: 'No current US danger rating at this position. Check the regional forecast directly.' },
        { status: 404 },
      );
    }
    const { time: timestamps, snowfall, wind_speed_10m: wind } = weather.hourly as Record<string, number[]>;
    const last = timestamps.length - 1;
    if (
      last < 23 ||
      !Number.isFinite(timestamps[last]) ||
      Math.abs(now - timestamps[last] * 1000) > 2 * 3600000 ||
      !Number.isFinite(wind[last]) ||
      !snowfall.slice(-24).every(Number.isFinite)
    ) {
      return Response.json(
        { error: 'Weather data is missing or out of date. No inputs changed.' },
        { status: 503 },
      );
    }
    const input: Bulletin = {
      forecast: zone.danger_level,
      snowfall: Math.round(snowfall.slice(-24).reduce((a, b) => a + b, 0) * 10) / 10,
      wind: Math.round(wind[last]),
      source: {
        lat,
        lon,
        zone: zone.name,
        center: zone.center,
        issued,
        expires,
        url: zone.link,
        advice: zone.travel_advice,
        warning: !!zone.warning?.product,
        weatherTime: timestamps[last] * 1000,
      },
    };
    return Response.json(input, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json(
      { error: 'Conditions could not be verified. Use the official forecast.' },
      { status: 503 },
    );
  }
}
