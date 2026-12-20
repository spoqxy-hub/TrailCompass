import assert from 'node:assert/strict';
import { db, pool } from '@/db';
import { sessions, beacons, hazards } from '@/db/schema';
import { eq, inArray } from 'drizzle-orm';
import { sweep } from '@/lib/server/monitor';
import { fresh } from '@/lib/training';
import { packet, grace, uid, type Packet } from '@/lib/trail';
async function run() {
  if (
    process.env.TRAIL_LOCAL_TEST !== '1' ||
    process.env.TRAIL_AWS_ENABLED === 'true' ||
    !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? 'file:///').hostname)
  )
    throw Error('Use only with an explicitly enabled local test database.');
  const now = Date.now();
  const a = fresh(now),
    b = fresh(now),
    stranger = fresh(now);
  const ids = [a.current.id, b.current.id, stranger.current.id];
  const alertId = uid();
  a.name = 'Tester A';
  b.name = 'Tester B';
  a.group = b.group = uid().slice(0, 8).toUpperCase();
  const send = async (p: Packet) => {
    const r = await fetch('http://localhost:3000/api/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(p),
    });
    if (!r.ok) throw Error(r.status + ' ' + (await r.text()));
    return r.json();
  };
  try {
    const one = await send(packet(a, 54));
    assert.equal(one.cloud, false);
    const two = await send(packet(b, 61));
    assert.equal(two.peers[0].name, 'Tester A');
    assert.ok(!JSON.stringify(two).includes(a.owner));
    assert.equal((await send(packet(stranger, 80))).peers.length, 0);
    const h = {
      id: alertId,
      ...a.current.location,
      type: 'ICE' as const,
      demo: true,
      at: now,
      expires: now + 3600000,
      description: 'Test ice',
    };
    await send(packet(a, 53, 'report', alertId, h));
    assert.equal((await send(packet(b, 60))).hazards[0].description, 'Test ice');
    assert.equal((await send(packet(stranger, 79))).hazards.length, 0);
    console.log('PASS: group positions and scoped reports');
    await send(packet(a, 51, 'leave'));
    a.group = null;
    assert.equal((await send(packet(b, 60))).peers.length, 0);
    b.current.plan.deadline = now - grace - 5000;
    a.current.plan.deadline = now - 4000;
    await send(packet(a, 50, 'plan'));
    await send(packet(b, 60, 'plan'));
    await sweep();
    await sweep();
    const [first] = await db.select().from(sessions).where(eq(sessions.id, a.current.id));
    assert.ok(first.warned);
    assert.equal(first.escalated, null);
    const [second] = await db.select().from(sessions).where(eq(sessions.id, b.current.id));
    assert.ok(second.escalated);
    assert.equal((await db.select().from(beacons).where(eq(beacons.session, b.current.id))).length, 1);
    a.current.plan.checkedAt = Date.now();
    await send(packet(a, 50, 'checkin'));
    assert.equal((await db.select().from(sessions).where(eq(sessions.id, a.current.id)))[0].status, 'OK');
    console.log('PASS: grace, server escalation, check-in');
    const msg = packet(stranger, 17, 'manual');
    msg.session.status = 'SOS';
    assert.equal((await send(msg)).beacon, 'recorded');
    assert.equal((await send(msg)).beacon, 'recorded');
    assert.equal(
      (await db.select().from(beacons).where(eq(beacons.session, stranger.current.id))).length,
      1,
    );
    console.log('PASS: manual SOS replay, no real dispatch');
  } finally {
    await db.delete(hazards).where(eq(hazards.id, alertId));
    await db.delete(beacons).where(inArray(beacons.session, ids));
    await db.delete(sessions).where(inArray(sessions.id, ids));
    await pool.end();
  }
}
run().catch((e) => {
  console.log(e);
  process.exitCode = 1;
});
