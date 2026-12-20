// Run with: node tests/lambda-workflow.test.mjs  (or via tsx)
// Exercises infra/lambda/rescue.mjs handler logic with real DynamoDB & PinpointSMSVoiceV2
// clients pointed at a local HTTP server. Asserts DryRun=true on every message call.
import http from 'node:http';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import fs from 'node:fs';

const responses: { messaging: Record<string, unknown>[]; ledgerPuts: number } = { messaging: [], ledgerPuts: 0 };
let currentItem: Record<string, unknown> | null = null;

const srv = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  const target = String(req.headers['x-amz-target'] || '');
  const t = target.toLowerCase();
  if (t.includes('smsvoice') || t.includes('sendtext') || t.includes('sendvoice') || t.includes('sendtextmessage') || t.includes('sendvoicemessage')) {
    const b = JSON.parse(raw);
    responses.messaging.push(b);
    res.writeHead(200, { 'Content-Type': 'application/x-amz-json-1.0' });
    res.end(JSON.stringify({ MessageId: 'dry-id-' + responses.messaging.length }));
    return;
  }
  if (t.includes('getitem')) {
    res.writeHead(200, { 'Content-Type': 'application/x-amz-json-1.0' });
    // DynamoDBDocumentClient deserializes standard DynamoDB JSON.
    const wire = currentItem ? toWire(currentItem) : {};
    res.end(JSON.stringify({ Item: wire }));
    return;
  }
  if (t.includes('putitem')) {
    const body = JSON.parse(raw);
    if (body.TableName === 'TrailCompassDeliveries') responses.ledgerPuts++;
    res.writeHead(200, { 'Content-Type': 'application/x-amz-json-1.0' }); res.end('{}'); return;
  }
  res.writeHead(200, { 'Content-Type': 'application/x-amz-json-1.0' }); res.end('{}');
});

function toWire(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'string') out[k] = { S: v };
    else if (typeof v === 'number') out[k] = { N: String(v) };
    else if (typeof v === 'boolean') out[k] = { BOOL: v };
    else if (Array.isArray(v)) {
      if (Array.isArray(v[0])) out[k] = { L: v.map(a => ({ L: (a as number[]).map(n => ({ N: String(n) })) })) };
      else out[k] = { L: (v as string[]).map(s => ({ S: String(s) })) };
    } else if (typeof v === 'object') {
      const m: Record<string, unknown> = {};
      for (const [kk, vv] of Object.entries(v as Record<string, unknown>)) {
        m[kk] = typeof vv === 'number' ? { N: String(vv) } : { S: String(vv) };
      }
      out[k] = { M: m };
    }
  }
  return out;
}

async function main() {
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  const endpoint = `http://127.0.0.1:${port}`;
  const src = fs.readFileSync('infra/lambda/rescue.mjs', 'utf8')
    .replace('new DynamoDBClient({})', 'new DynamoDBClient({ endpoint: process.env.TEST_ENDPOINT })')
    .replace('new PinpointSMSVoiceV2Client({ maxAttempts: 1 })', 'new PinpointSMSVoiceV2Client({ maxAttempts: 1, endpoint: process.env.TEST_ENDPOINT })')
    .replace('new SNSClient({})', 'new SNSClient({ endpoint: process.env.TEST_ENDPOINT })');
  fs.mkdirSync('.tmp-lambda-test', { recursive: true });
  fs.writeFileSync('.tmp-lambda-test/rescue.mjs', src);

  // Simpler and fast: run one small TSX script per scenario via node_modules/.bin/tsx (0.3s each).
  const env = {
    ...process.env, AWS_REGION: 'us-east-1', AWS_EC2_METADATA_DISABLED: 'true',
    AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE', AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    SESSIONS: 'TrailCompassUserSessions', LEDGER: 'TrailCompassDeliveries',
    WARNINGS: 'arn:aws:sns:us-east-1:123456789012:w', MODE: 'DRY_RUN', CONTACTS: '+15550100001',
    SMS_ID: '+15550109999', VOICE_ID: '+15550109999', TEST_ENDPOINT: endpoint,
  };
  const runOne = async (item: Record<string, unknown> | null, event: unknown) => {
    currentItem = item;
    const script = `import { handler } from './.tmp-lambda-test/rescue.mjs'; handler(${JSON.stringify(event)}).then(r => console.log('RESULT:' + JSON.stringify({ ok: true, r }))).catch(e => console.log('RESULT:' + JSON.stringify({ ok: false, error: e.message })));`;
    const { stdout: outRaw } = await execFileAsync('./node_modules/.bin/tsx', ['-e', script], { env, timeout: 20000 });
    const out = outRaw.trim();
    const parsed = JSON.parse(out.slice(out.lastIndexOf('RESULT:') + 7));
    if (!parsed.ok) throw new Error(parsed.error || 'Lambda failed');
    return parsed.r;
  };

  const now = Date.now();
  const baseItem = {
    PK: 'USER#u1', SK: 'SESSION#s1', status: 'ACTIVE', dispatch: true, sub: 'sub-1',
    currentLocation: { lat: 48.1, lon: -121.1, alt: 1900 }, batteryLevel: 60,
    breadcrumbs: [[-121.1, 48.1, 1900]], emergencyContacts: ['+15550100001'],
    displayName: 'Renee',
  };

  // 1. Checked-in status OK never triggers SOS messages.
  let r = await runOne({ ...baseItem, status: 'OK', deadlineEpoch: now - 2000000 },
    { op: 'alert', plan: { PK: 'USER#u1', SK: 'SESSION#s1', deadline: now - 2000000 } });
  assert.equal(r.done, true);
  assert.equal(responses.messaging.length, 0);
  console.log('PASS: status OK (checked in) stops workflow without messaging');

  // 2. Inside 15-minute grace period -> no contact messages.
  r = await runOne({ ...baseItem, deadlineEpoch: now - 60000 },
    { op: 'alert', plan: { PK: 'USER#u1', SK: 'SESSION#s1', deadline: now - 60000 } });
  assert.equal(r.done, true);
  assert.equal(responses.messaging.length, 0);
  console.log('PASS: 15-minute grace period suppresses escalation');

  // 3. Past deadline + grace -> DryRun SMS and voice to allowlisted phone.
  r = await runOne({ ...baseItem, deadlineEpoch: now - 1200000 },
    { op: 'alert', plan: { PK: 'USER#u1', SK: 'SESSION#s1', deadline: now - 1200000 } });
  assert.equal(r.dryRun, true);
  assert.equal(responses.messaging.length, 2);
  for (const m of responses.messaging) assert.equal(m.DryRun, true);
  assert.ok(String(responses.messaging[0].MessageBody).includes('48.1'));
  assert.ok(String(responses.messaging[0].MessageBody).includes('60%'));
  assert.ok(responses.ledgerPuts >= 2);
  console.log('PASS: overdue after grace sends DryRun SMS+Voice with coords & battery and records ledger');

  // 4. Unallowlisted phone is refused.
  let refused = false;
  try {
    await runOne({ ...baseItem, emergencyContacts: ['+15559999999'], deadlineEpoch: now - 1200000 },
      { op: 'alert', plan: { PK: 'USER#u1', SK: 'SESSION#s1', deadline: now - 1200000 } });
  } catch (e) { refused = String((e as Error).message).includes('No authorized recipients'); }
  assert.equal(refused, true);
  assert.equal(responses.messaging.length, 2);
  console.log('PASS: non-allowlisted numbers are never messaged');

  srv.close();
  fs.rmSync('.tmp-lambda-test', { recursive: true, force: true });
  console.log('ALL LAMBDA HANDLER SAFETY TESTS PASSED');
}

main().catch(e => { console.error(e); srv.close(); try { fs.rmSync('.tmp-lambda-test', { recursive: true, force: true }); } catch {} process.exitCode = 1; });
