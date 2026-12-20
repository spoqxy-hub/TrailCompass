import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import { db } from '@/db';
import { beacons, sessions, hazards } from '@/db/schema';
import { grace } from '../trail';

// The standalone Postgres runner is a rehearsal only. The deployed cloud workflow
// runs independently of this process and is the only automatic external sender.
export async function sweep(now = Date.now()) {
  const active = and(eq(sessions.status, 'ACTIVE'), eq(sessions.cloud, false), isNull(sessions.checkedAt));
  await db.delete(hazards).where(lte(hazards.expires, now));
  await db
    .update(sessions)
    .set({ warned: now })
    .where(and(active, isNull(sessions.warned), lte(sessions.deadline, now)));
  await db.transaction(async (tx) => {
    const due = await tx
      .update(sessions)
      .set({ escalated: now, status: 'SOS' })
      .where(and(active, lte(sessions.deadline, now - grace), isNull(sessions.escalated)))
      .returning();
    for (const s of due) {
      const payload = {
        session: s.id,
        name: s.name,
        trail: s.trail,
        at: s.updated,
        location: s.location,
        battery: s.battery,
        status: s.status,
        simulated: s.simulated,
        deadline: s.deadline,
        checkedAt: s.checkedAt,
        contacts: s.contacts,
        breadcrumbs: s.breadcrumbs,
      };
      await tx
        .insert(beacons)
        .values({
          id: `overdue-${s.id}-${s.deadline}`,
          session: s.id,
          trigger: 'overdue',
          payload,
          at: now,
          delivery: 'recorded',
        })
        .onConflictDoNothing();
    }
  });
}
let started = false;
export function startMonitor() {
  if (started) return;
  started = true;
  const run = async () => {
    try {
      const result = await db.execute(sql`select to_regclass('public.user_sessions') as ready`);
      if (result.rows[0]?.ready) await sweep();
    } catch (err) {
      console.error('Return monitor will retry', err instanceof Error ? err.name : 'StorageError');
    } finally {
      setTimeout(run, 20000).unref();
    }
  };
  setTimeout(run, 3000).unref();
}
