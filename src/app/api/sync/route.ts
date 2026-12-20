import { createHash } from 'node:crypto';
import { and, desc, eq, ne, gt, lte, gte, lt, sql } from 'drizzle-orm';
import { db } from '@/db';
import { sessions, beacons, hazards, trails } from '@/db/schema';
import { distance, type Reply, type Buddy } from '@/lib/trail';
import { incoming, geohash } from '@/lib/server/validation';
import { awsConfig, contactsAllowed, mirrorToAws, subject } from '@/lib/server/aws';

export const dynamic = 'force-dynamic';
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const failure = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const user = await subject(request);
  if (!user) return failure('Sign in to sync this device', 401);
  if (Number(request.headers.get('content-length')) > 250000) return failure('Packet too large', 413);
  const parsed = incoming.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure('Invalid telemetry', 400);
  const packet = parsed.data, { session: s, hazard: h, action } = packet;
  const cfg = awsConfig();
  if (cfg.enabled && !s.simulated && packet.dispatch && !contactsAllowed(s.contacts)) {
    return failure('One or more phone numbers are not in TRAIL_CONTACT_ALLOWLIST', 403);
  }
  const owner = digest(`${user}:${s.owner}`), group = s.group ? digest(`group:${s.group}`) : null;
  const now = Date.now(), useAws = cfg.enabled && !s.simulated, dispatch = useAws && packet.dispatch;
  const scope = s.simulated ? `training:${group ?? owner}` : 'public';
  const row = {
    id: s.session, owner, group: action === 'leave' || action === 'finish' ? null : group,
    name: s.name, trail: s.trail, location: s.location, battery: s.battery, status: s.status,
    checkedAt: s.checkedAt, deadline: s.deadline, contacts: s.contacts, breadcrumbs: s.breadcrumbs,
    updated: s.at, received: now, simulated: s.simulated, cloud: dispatch,
  };
  const cell = h ? geohash(h.lat, h.lon) : '';
  let beacon: Reply['beacon'] = null, awsSummary: Reply['aws'];
  try {
    const written = await db.insert(sessions).values(row).onConflictDoUpdate({
      target: sessions.id,
      set: {
        ...row,
        warned: sql`case when ${sessions.deadline} is distinct from ${row.deadline} then null else ${sessions.warned} end`,
        escalated: sql`case when ${sessions.deadline} is distinct from ${row.deadline} then null else ${sessions.escalated} end`,
      },
      setWhere: and(eq(sessions.owner, owner), lte(sessions.updated, row.updated)),
    }).returning({ id: sessions.id });
    if (!written.length) {
      const [existing] = await db.select({ owner: sessions.owner }).from(sessions).where(eq(sessions.id, row.id));
      if (existing?.owner !== owner) return failure('Session belongs to a different device', 403);
    }
    const trail = action === 'finish' && s.breadcrumbs.length >= 2 ? {
      id: s.session, name: s.trail, difficulty: 'Unrated', avalancheRating: 0,
      elevationGain: Math.round(s.breadcrumbs.reduce((sum, p, i, a) => (i ? sum + Math.max(0, p[2] - a[i - 1][2]) : 0), 0)),
      waypoints: { type: 'LineString' as const, coordinates: s.breadcrumbs },
    } : undefined;
    if (trail) await db.insert(trails).values(trail).onConflictDoNothing();
    if (h && h.expires > now) await db.insert(hazards).values({ ...h, scope, geohash: cell }).onConflictDoNothing();

    const isEmergency = action === 'manual' || action === 'overdue';
    if (isEmergency) {
      const { owner: privateKey, group: invite, ...payload } = s;
      void privateKey; void invite;
      await db.insert(beacons).values({
        id: packet.id, session: s.session, trigger: action, payload, at: now,
        delivery: useAws ? 'pending' : 'recorded',
      }).onConflictDoNothing();
      const [stored] = await db.select({ delivery: beacons.delivery }).from(beacons).where(and(eq(beacons.id, packet.id), eq(beacons.session, s.session)));
      if (!stored) return failure('Invalid event id', 409);
      if (stored.delivery !== 'pending') beacon = stored.delivery;
    }

    // Real AWS mirror path: DynamoDB (Trails, UserSessions, HazardAlerts), Kinesis, S3 GPX,
    // Step Functions (return plans), and AWS IoT Core (QoS 1 emergency topics).
    if (useAws || (cfg.mirrorSimulated && action === 'sync')) {
      try {
        const out = await mirrorToAws(packet as never, digest(`aws-user:${user}`), user);
        awsSummary = { dynamo: out.dynamo, trails: out.trailsWritten, hazards: out.hazardsWritten, kinesis: out.kinesis?.sequenceNumber, iot: out.iot?.state, workflow: out.workflow?.state };
        if (isEmergency && out.iot?.state === 'published' && !beacon) {
          await db.update(beacons).set({ delivery: 'published' }).where(eq(beacons.id, packet.id));
          beacon = 'published';
        }
      } catch (err) {
        awsSummary = { error: (err as Error).message.slice(0, 180) };
      }
    }

    const nearby = await db.select({
      id: hazards.id, lat: hazards.lat, lon: hazards.lon, at: hazards.at, expires: hazards.expires,
      description: hazards.description, type: hazards.type, demo: hazards.demo,
    }).from(hazards).where(and(eq(hazards.scope, scope), gt(hazards.expires, now),
      gte(hazards.lat, s.location.lat - 0.2), lt(hazards.lat, s.location.lat + 0.2))).orderBy(desc(hazards.at)).limit(300);
    const peers: Buddy[] = [];
    if (group) {
      const rows = await db.select({ owner: sessions.owner, name: sessions.name, battery: sessions.battery, status: sessions.status, loc: sessions.location, at: sessions.received, demo: sessions.simulated })
        .from(sessions).where(and(eq(sessions.group, group), ne(sessions.owner, owner), gt(sessions.received, now - 1800000), ne(sessions.status, 'ENDED')))
        .orderBy(desc(sessions.received)).limit(64);
      for (const b of rows) {
        const id = digest('peer:' + b.owner).slice(0, 18);
        if (!peers.some(p => p.id === id)) peers.push({ id, name: b.name, battery: b.battery, at: b.at, demo: b.demo, status: b.status, lat: b.loc.lat, lon: b.loc.lon, alt: b.loc.alt });
      }
    }
    return Response.json({
      peers, beacon, hazards: nearby.filter(p => distance(p, s.location) < 15000),
      cloud: useAws, workflow: !!(awsSummary && typeof awsSummary === 'object' && 'workflow' in awsSummary && awsSummary.workflow === 'started') || (dispatch && !!s.deadline && !s.checkedAt),
      ...(awsSummary ? { aws: awsSummary } : {}),
    } satisfies Reply, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('Trail sync failed', e instanceof Error ? e.name : 'SyncError');
    return failure('Packet not acknowledged. Retry with the same id.', 503);
  }
}
