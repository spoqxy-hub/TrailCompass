// Run with: npx tsx tests/aws-services.test.ts
// Exercises the real AWS SDK v3 clients with SigV4 signing against a local HTTP test server.
// No real AWS resources are touched and no messages are ever delivered.
import http from 'node:http';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { uid, type Packet } from '../src/lib/trail';

type Seen = { method: string; url: string; headers: http.IncomingHttpHeaders; body: string; service: string };
const seen: Seen[] = [];

const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const ch of req) chunks.push(ch as Buffer);
  const body = Buffer.concat(chunks).toString('utf8');
  const url = new URL(req.url || '/', 'http://localhost');
  const target = String(req.headers['x-amz-target'] || '');
  const auth = String(req.headers.authorization || '');
  const s3ish = !target && (url.pathname.startsWith('/test-trail-bucket') || url.pathname === '/test-trail-bucket');
  const service = target ? target.split('_')[0] : url.pathname.includes('/topics/') ? 'iot' : url.pathname.includes('/endpoints/') ? 'sagemaker' : url.pathname.includes('/v1/sms-voice/') ? 'messaging' : url.search.includes('Action=GetCallerIdentity') || body.includes('GetCallerIdentity') ? 'sts' : s3ish ? 's3' : 'other';
  seen.push({ method: req.method || '', url: req.url || '', headers: req.headers, body, service });

  // Fail if a signed request reaches us without an AWS SigV4 Authorization header.
  if (!auth.includes('AWS4-HMAC-SHA256')) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ __type: 'MissingSignature', message: 'Missing SigV4 header' }));
    return;
  }

  const json = (obj: unknown, status = 200, extra: Record<string, string> = {}) => {
    res.writeHead(status, { 'Content-Type': target.includes('Kinesis') ? 'application/x-amz-json-1.1' : 'application/x-amz-json-1.0', ...extra });
    res.end(JSON.stringify(obj));
  };

  if (service === 'sts') {
    res.writeHead(200, { 'Content-Type': 'text/xml' });
    res.end('<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/tester</Arn><UserId>AIDATEST</UserId><Account>123456789012</Account></GetCallerIdentityResult><ResponseMetadata><RequestId>req-sts</RequestId></ResponseMetadata></GetCallerIdentityResponse>');
    return;
  }
  if (target.includes('PutItem')) return json({});
  if (target.includes('DescribeTable')) return json({ Table: { TableName: 'DemoTable', TableStatus: 'ACTIVE' } });
  if (target.includes('PutRecord')) return json({ SequenceNumber: 'seq-42', ShardId: 'shardId-000000000000' });
  if (target.includes('DescribeStreamSummary')) return json({ StreamDescriptionSummary: { StreamStatus: 'ACTIVE', RetentionPeriodHours: 24, OpenShardCount: 1, StreamModeDetails: { StreamMode: 'ON_DEMAND' }, ConsumerCount: 0, EncryptionType: 'NONE' } });
  if (target.endsWith('StartExecution')) return json({ executionArn: 'arn:aws:states:us-east-1:123456789012:execution:Demo:test-run', startDate: Date.now() / 1000 });
  if (target.endsWith('DescribeStateMachine')) return json({ stateMachineArn: body ? JSON.parse(body).stateMachineArn : 'arn:aws:states:us-east-1:123456789012:stateMachine:Demo', name: 'Demo', status: 'ACTIVE', type: 'STANDARD', creationDate: Date.now() / 1000, definition: '{}', roleArn: 'arn:aws:iam::123456789012:role/demo' });
  if (url.pathname.startsWith('/topics/')) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(); return;
  }
  if (service === 'sagemaker') {
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ level: 4 })); return;
  }
  if (service === 'messaging' || target.toLowerCase().includes('smsvoice') || target.toLowerCase().includes('sms-voice')) {
    const isVoice = url.pathname.includes('voice') || target.toLowerCase().includes('voicemessage');
    return json({ MessageId: isVoice ? 'voice-msg-9' : 'sms-msg-9' }, 200, { 'Content-Type': 'application/x-amz-json-1.0' });
  }
  if (service === 's3') {
    if (req.method === 'PUT') {
      res.writeHead(200, { ETag: '"etag-s3-123"' }); res.end(); return;
    }
    if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end('<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>test-trail-bucket</Name><Prefix>trailcompass/</Prefix><KeyCount>1</KeyCount><MaxKeys>50</MaxKeys><IsTruncated>false</IsTruncated><Contents><Key>trailcompass/manual/t1.gpx</Key><Size>240</Size></Contents></ListBucketResult>');
      return;
    }
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/gpx+xml', ETag: '"etag-s3-123"' });
      res.end('<?xml version="1.0"?><gpx version="1.1"></gpx>');
      return;
    }
  }
  res.writeHead(404); res.end('unhandled mock');
});

function packetAt(now: number, overrides: Partial<Packet> = {}, sim = true, action: Packet['action'] = 'sync'): Packet {
  const location = { lat: 48.481, lon: -121.058, alt: 1849, accuracy: 5, at: now, source: (sim ? 'simulation' : 'gps') as 'simulation' | 'gps' };
  const track = [location, { ...location, lon: -121.056, alt: 1890 }, { ...location, lon: -121.054, alt: 1924 }];
  return {
    id: uid(), action, dispatch: false,
    session: {
      owner: uid(), session: uid(), name: 'AWS Test Trip', trail: 'Trail Alpha', at: now,
      location, battery: 72, status: 'ACTIVE', simulated: sim, group: action === 'sync' ? 'ABCD1234' : null,
      deadline: null, checkedAt: null, contacts: [{ name: 'Tester', phone: '+15550100001' }],
      breadcrumbs: track.map(p => [p.lon, p.lat, p.alt]),
    },
    ...overrides,
  };
}

// Decode DynamoDB JSON Item attributes sent by DynamoDBDocumentClient over HTTP.
function fromDynamoWire(v: Record<string, unknown>): unknown {
  if ('S' in v) return v.S as string;
  if ('N' in v) return Number(v.N);
  if ('BOOL' in v) return v.BOOL as boolean;
  if ('NULL' in v) return null;
  if ('M' in v) {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v.M as Record<string, Record<string, unknown>>)) out[k] = fromDynamoWire(val);
    return out;
  }
  if ('L' in v) return (v.L as Record<string, Record<string, unknown>>[]).map(fromDynamoWire);
  return v;
}

async function main() {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${addr.port}`;
  const now = Date.now();

  Object.assign(process.env, {
    AWS_EC2_METADATA_DISABLED: 'true',
    AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
    AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    TRAIL_AWS_REGION: 'us-east-1',
    TRAIL_TABLE_PREFIX: '',
    TRAIL_AWS_ENABLED: 'false',
    TRAIL_S3_BUCKET: 'test-trail-bucket',
    TRAIL_KINESIS_STREAM: 'test-stream',
    TRAIL_IOT_ENDPOINT: base,
    TRAIL_SFN_ARN: 'arn:aws:states:us-east-1:123456789012:stateMachine:Demo',
    TRAIL_SAGEMAKER_ENDPOINT: 'test-endpoint',
    TRAIL_SMS_IDENTITY: '+15550109999',
    TRAIL_CONTACT_ALLOWLIST: '+15550100001',
    TRAIL_TEST_ENDPOINTS: JSON.stringify({ sts: base, s3: base, dynamodb: base, kinesis: base, sfn: base, iot: base, sagemaker: base, messaging: base }),
  });

  const aws = await import('../src/lib/server/aws');

  try {
    // 1. Pure key/schema check without HTTP.
    const rawItems = aws.buildDynamoItems(packetAt(now), 'id-1', now);
    assert.match(String(rawItems.sessionItem.PK), /^USER#/);
    assert.match(String(rawItems.sessionItem.SK), /^SESSION#/);
    assert.equal(rawItems.trailItem?.SK, 'METADATA');
    assert.match(String(rawItems.trailItem?.PK), /^TRAIL#/);
    assert.equal((rawItems.trailItem?.waypoints as { type: string }).type, 'LineString');

    // 2. Real service probes (STS GetCallerIdentity + DynamoDB + Kinesis + Step Functions).
    const status = await aws.probeAws(true);
    assert.equal(status.awsConfigured, true);
    assert.equal(status.account, '123456789012');
    assert.equal(status.services.find(s => s.id === 'dynamodb')?.state, 'live');
    assert.equal(status.services.find(s => s.id === 'kinesis')?.state, 'live');
    assert.equal(status.services.find(s => s.id === 'sfn')?.state, 'live');
    assert.equal(status.services.find(s => s.id === 's3')?.state, 'live');
    console.log('PASS: STS GetCallerIdentity and real AWS service status probes');

    // 3. DynamoDB UserSessions + Trails and Kinesis PutRecord.
    seen.length = 0;
    const syncPkt = packetAt(now, {}, true, 'sync');
    const mirror = await aws.mirrorToAws(syncPkt, 'device-hash', 'sub-xyz');
    assert.equal(mirror.dynamo, 'written');
    assert.equal(mirror.trailsWritten, true);
    assert.equal(mirror.kinesis?.state, 'published');
    assert.equal(mirror.kinesis?.sequenceNumber, 'seq-42');

    const puts = seen.filter(s => String(s.headers['x-amz-target']).includes('PutItem')).map(s => JSON.parse(s.body));
    assert.equal(puts.length, 2);
    const sess = puts.find(p => p.TableName === 'UserSessions');
    assert.ok(sess, 'Expected PutItem on UserSessions');
    assert.equal(sess.TableName, 'UserSessions');
    assert.ok(sess.Item.PK.S === `USER#${syncPkt.session.owner}`);
    assert.ok(sess.Item.SK.S === `SESSION#${syncPkt.session.session}`);
    const loc = fromDynamoWire(sess.Item.currentLocation);
    assert.deepEqual(loc, { lat: 48.481, lon: -121.058, alt: 1849, accuracy: 5 });
    const emContacts = fromDynamoWire(sess.Item.emergencyContacts);
    assert.deepEqual(emContacts, ['+15550100001']);
    const tr = puts.find(p => p.TableName === 'Trails')!;
    assert.equal(tr.Item.PK.S, `TRAIL#${syncPkt.session.session}`);
    assert.equal(tr.Item.SK.S, 'METADATA');
    assert.equal(tr.Item.waypoints.M.type.S, 'LineString');
    assert.ok(tr.Item.waypoints.M.coordinates.L.length === 3);
    assert.ok(tr.Item.elevationGain.N === '75');
    console.log('PASS: DynamoDB UserSessions & Trails items match requested PK/SK and attributes');

    // 4. HazardAlerts with GEOHASH#<6> and Unix epoch TTL.
    seen.length = 0;
    const hz = { id: uid(), type: 'WILDLIFE' as const, description: 'Bear tracks on ridge', at: now, expires: now + 3600000, lat: 48.482, lon: -121.05, demo: true };
    await aws.mirrorToAws(packetAt(now, { hazard: hz }, true, 'report'), 'device-hash');
    const hPut = seen.map(s => JSON.parse(s.body)).find(p => p.TableName === 'HazardAlerts');
    assert.ok(hPut);
    assert.match(hPut.Item.PK.S, /^GEOHASH#[a-z0-9]{6}$/);
    assert.equal(hPut.Item.SK.S, `HAZARD#${now}`);
    assert.equal(hPut.Item.type.S, 'WILDLIFE');
    assert.equal(Number(hPut.Item.ttl.N), Math.floor((now + 3600000) / 1000));
    console.log('PASS: DynamoDB HazardAlerts key, TTL seconds, and coordinates');

    // 5. Step Functions StartExecution for a real non-simulated plan.
    seen.length = 0;
    const deadline = now + 4 * 3600000;
    const planPkt = packetAt(now, {}, false, 'plan');
    planPkt.dispatch = true;
    planPkt.session.deadline = deadline;
    planPkt.session.simulated = false;
    planPkt.session.location = { ...planPkt.session.location, source: 'gps' };
    const planOut = await aws.mirrorToAws(planPkt, 'dev', 'sub-xyz');
    assert.equal(planOut.workflow?.state, 'started');
    const sfnCall = seen.find(s => String(s.headers['x-amz-target'] || '').endsWith('StartExecution'));
    assert.ok(sfnCall);
    const sfnBody = JSON.parse(sfnCall.body);
    assert.equal(sfnBody.stateMachineArn, process.env.TRAIL_SFN_ARN);
    const input = JSON.parse(sfnBody.input);
    assert.equal(input.deadline, deadline);
    assert.equal(new Date(input.when).toISOString(), input.when);
    console.log('PASS: Step Functions StartExecution input with ISO wait timestamp');

    // 6. Simulated SOS must never publish to the live SOS MQTT topic.
    seen.length = 0;
    await aws.mirrorToAws(packetAt(now, {}, true, 'manual'), 'dev');
    assert.ok(!seen.some(s => decodeURIComponent(s.url).includes('/topics/trailcompass/sos/')));
    console.log('PASS: simulated SOS never publishes to emergency MQTT topic');

    // 7. S3 PutObject GPX, ListObjectsV2, GetObject.
    seen.length = 0;
    const up = await aws.uploadTrailSnapshot([[ -121.058, 48.481, 1849 ], [ -121.054, 48.483, 1924 ]], 'S3 Pack Test', 'file-1');
    assert.equal(up.etag, '"etag-s3-123"');
    assert.ok(seen.find(s => s.method === 'PUT' && s.body.includes('<gpx')));
    const listed = await aws.listS3Trails();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].key, 'trailcompass/manual/t1.gpx');
    const downloaded = (await aws.readS3Trail('trailcompass/manual/t1.gpx')).toString('utf8');
    assert.ok(downloaded.includes('<gpx'));
    console.log('PASS: S3 PutObject (GPX), ListObjectsV2 and GetObject');

    // 8. SageMaker InvokeEndpoint.
    const sm = await aws.runSageMaker({ elevation: 1850, slope: 32, aspect: 210, wind: 25, snowfall: 20, forecast: 3 });
    assert.equal(sm.level, 4);
    console.log('PASS: SageMaker InvokeEndpoint parses model level');

    // 9. IoT QoS 1 publish to non-emergency test topic.
    const iot = await aws.testIotPublish('dev');
    const iotCall = seen.filter(s => s.url.includes('/topics/')).at(-1)!;
    assert.equal(new URL(iotCall.url, base).searchParams.get('qos'), '1');
    assert.equal(iot.topic, 'trailcompass/buddy/heartbeat');
    console.log('PASS: AWS IoT Core QoS 1 MQTT-over-HTTPS publish');

    // 10. Pinpoint SMS Voice v2 DryRun for both SMS and voice.
    seen.length = 0;
    const sms = await aws.dryRunTextMessage('+15550100001', 'Test');
    const voice = await aws.dryRunVoiceMessage('+15550100001', 'Voice test');
    assert.equal(sms.messageId, 'sms-msg-9');
    assert.equal(voice.messageId, 'voice-msg-9');
    assert.equal(seen.length, 2);
    for (const m of seen) assert.equal(JSON.parse(m.body).DryRun, true);
    console.log('PASS: Pinpoint SMS Voice v2 DryRun on SMS and Voice (DryRun=true enforced)');

    console.log('ALL AWS SDK INTEGRATION TESTS PASSED');
  } finally {
    server.close();
  }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
