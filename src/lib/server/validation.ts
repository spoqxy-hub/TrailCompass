import { z } from 'zod';
const time = z.number().int().min(1).max(8640000000000000);
const lat = z.number().min(-90).max(90),
  lon = z.number().min(-180).max(180),
  alt = z.number().min(-11000).max(30000);
const fix = z.object({
  lat,
  lon,
  alt,
  accuracy: z.number().min(0).max(1000000),
  at: time,
  source: z.enum(['gps', 'motion', 'simulation']),
});
const hazard = z.object({
  id: z.uuid(),
  lat,
  lon,
  description: z.string().trim().min(1).max(280),
  type: z.enum(['AVALANCHE', 'ICE', 'WILDLIFE']),
  at: time,
  expires: time,
  demo: z.boolean(),
});
export const incoming = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{8,100}$/i),
    action: z.enum(['sync', 'manual', 'overdue', 'report', 'plan', 'checkin', 'finish', 'leave']),
    dispatch: z.boolean().default(false),
    hazard: hazard.optional(),
    session: z.object({
      owner: z.uuid(),
      session: z.uuid(),
      name: z.string().trim().min(1).max(40),
      trail: z.string().min(1).max(64),
      at: time,
      location: fix,
      battery: z.number().int().min(-1).max(100),
      status: z.enum(['ACTIVE', 'SOS', 'OK', 'ENDED']),
      simulated: z.boolean(),
      group: z
        .string()
        .regex(/^[A-Z0-9]{8}$/)
        .nullable(),
      deadline: time.nullable(),
      checkedAt: time.nullable(),
      contacts: z
        .array(
          z.object({ name: z.string().min(1).max(48), phone: z.string().regex(/^\+[1-9][0-9]{6,14}$/) }),
        )
        .max(5),
      breadcrumbs: z.array(z.tuple([lon, lat, alt])).max(1202),
    }),
  })
  .refine(
    ({ session, action, hazard }) =>
      Math.abs(Date.now() - session.at) < 31 * 86400000 &&
      (action === 'report') === !!hazard &&
      (!hazard ||
        (hazard.demo === session.simulated &&
          hazard.at <= Date.now() + 300000 &&
          hazard.expires - hazard.at <= 86400000)) &&
      (session.simulated || session.location.source !== 'simulation') &&
      (!session.deadline || session.deadline <= Date.now() + 31 * 86400000),
  );
export const conditions = z.object({
  elevation: alt,
  slope: z.number().min(0).max(90),
  aspect: z.number().min(0).max(360),
  snowfall: z.number().min(0).max(500),
  wind: z.number().min(0).max(400),
  forecast: z.number().int().min(1).max(5),
});
export function geohash(lat: number, lon: number) {
  const alphabet = '0123456789bcdefghjkmnpqrstuvwxyz';
  const lo = [-180, -90],
    hi = [180, 90],
    point = [lon, lat];
  let out = '',
    n = 0;
  for (let i = 0; i < 30; i++) {
    const k = i % 2,
      mid = (lo[k] + hi[k]) / 2;
    n *= 2;
    if (point[k] >= mid) {
      lo[k] = mid;
      n++;
    } else hi[k] = mid;
    if (i % 5 === 4) {
      out += alphabet[n];
      n = 0;
    }
  }
  return out;
}
