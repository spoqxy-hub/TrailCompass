import { createHash } from 'node:crypto';
import { z } from 'zod';
import { conditions, incoming } from '@/lib/server/validation';
import {
  subject, probeAws, mirrorToAws, uploadTrailSnapshot, listS3Trails, readS3Trail,
  runSageMaker, dryRunTextMessage, dryRunVoiceMessage, testIotPublish,
} from '@/lib/server/aws';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

const reqSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status'), force: z.boolean().optional() }),
  z.object({ action: z.literal('s3-upload'), id: z.string().min(4).max(80), name: z.string().min(1).max(80), points: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90), z.number().min(-11000).max(30000)])).min(2).max(12000) }),
  z.object({ action: z.literal('s3-list') }),
  z.object({ action: z.literal('ddb-sync'), packet: incoming }),
  z.object({ action: z.literal('iot-test') }),
  z.object({ action: z.literal('sagemaker'), input: conditions }),
  z.object({ action: z.literal('messaging-dry-run'), phone: z.string().max(24).optional() }),
]);

export async function GET(request: Request) {
  if (!(await subject(request))) return Response.json({ error: 'Sign in required.' }, { status: 401 });
  const key = new URL(request.url).searchParams.get('key') || '';
  try {
    const bytes = await readS3Trail(key);
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': 'application/gpx+xml', 'Content-Disposition': `attachment; filename="trail.gpx"`, 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message.slice(0, 240) }, { status: 400 });
  }
}

export async function POST(request: Request) {
  if (!(await subject(request))) return Response.json({ error: 'Sign in required.' }, { status: 401 });
  if (Number(request.headers.get('content-length') || 0) > 2_000_000) return Response.json({ error: 'Request too large.' }, { status: 413 });
  const parsed = reqSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid AWS action request.' }, { status: 400 });
  const b = parsed.data;
  try {
    switch (b.action) {
      case 'status':
        return Response.json(await probeAws(b.force === true), { headers: { 'Cache-Control': 'no-store' } });
      case 's3-upload': {
        const r = await uploadTrailSnapshot(b.points, b.name, b.id);
        return Response.json({ ok: true, ...r, uri: `s3://${r.bucket}/${r.key}` });
      }
      case 's3-list':
        return Response.json({ items: await listS3Trails() });
      case 'ddb-sync': {
        const packet = b.packet;
        const digest = createHash('sha256').update(`aws-panel:${packet.session.owner}`).digest('hex');
        const outcome = await mirrorToAws(packet as never, digest);
        return Response.json({ ok: outcome.dynamo === 'written', ...outcome });
      }
      case 'iot-test':
        return Response.json({ ok: true, ...(await testIotPublish('local')) });
      case 'sagemaker': {
        const r = await runSageMaker(b.input);
        return Response.json({ ok: r.level !== null, ...r });
      }
      case 'messaging-dry-run': {
        const result: Record<string, unknown> = {};
        try { result.sms = { ok: true, ...(await dryRunTextMessage(b.phone || '', 'TrailCompass AWS integration check (DryRun validated).')) }; }
        catch (e) { result.sms = { ok: false, error: (e as Error).message.slice(0, 240) }; }
        try { result.voice = { ok: true, ...(await dryRunVoiceMessage(b.phone || '', 'TrailCompass AWS voice integration check.')) }; }
        catch (e) { result.voice = { ok: false, error: (e as Error).message.slice(0, 240) }; }
        return Response.json(result);
      }
    }
  } catch (e) {
    const err = e as { name?: string; message?: string };
    const msg = `${err.name && err.name !== 'Error' ? err.name + ': ' : ''}${err.message || 'AWS request failed'}`.slice(0, 360);
    return Response.json({ error: msg }, { status: 502 });
  }
}
