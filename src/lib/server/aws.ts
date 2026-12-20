import { createHash } from 'node:crypto';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { DynamoDBClient, DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { SFNClient, StartExecutionCommand, DescribeStateMachineCommand } from '@aws-sdk/client-sfn';
import { IoTDataPlaneClient, PublishCommand } from '@aws-sdk/client-iot-data-plane';
import { KinesisClient, PutRecordCommand, DescribeStreamSummaryCommand } from '@aws-sdk/client-kinesis';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { SageMakerRuntimeClient, InvokeEndpointCommand } from '@aws-sdk/client-sagemaker-runtime';
import { PinpointSMSVoiceV2Client, SendTextMessageCommand, SendVoiceMessageCommand } from '@aws-sdk/client-pinpoint-sms-voice-v2';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { Conditions, Contact, Packet } from '../trail';

export type ServiceKey = 'sts' | 's3-public' | 's3' | 'dynamodb' | 'kinesis' | 'iot' | 'sfn' | 'sagemaker' | 'messaging' | 'cognito';
export type ServiceState = 'live' | 'ready' | 'unconfigured' | 'error';
export type ServiceReport = { id: ServiceKey; name: string; service: string; state: ServiceState; detail: string; meta?: string };

// Reads env dynamically so server restarts and integration tests pick up changes cleanly.
export function awsConfig() {
  const e = process.env;
  const region = e.TRAIL_AWS_REGION || e.AWS_REGION || 'us-east-1';
  const prefix = e.TRAIL_TABLE_PREFIX ?? 'TrailCompass';
  const overrideJson = (() => {
    try { return e.TRAIL_TEST_ENDPOINTS ? JSON.parse(e.TRAIL_TEST_ENDPOINTS) as Record<string, string> : {}; }
    catch { return {}; }
  })();
  const ep = (service: string, specific?: string) =>
    specific || overrideJson[service] || undefined;
  return {
    region,
    serviceRegion: e.TRAIL_AWS_SERVICE_REGION || region,
    stsFallbackRegions: (e.TRAIL_STS_FALLBACK_REGIONS || 'ap-south-1,us-east-1')
      .split(',').map(s => s.trim()).filter(Boolean),
    prefix,
    enabled: e.TRAIL_AWS_ENABLED === 'true',
    mirrorSimulated: e.TRAIL_AWS_MIRROR_SIMULATED === 'true',
    s3Bucket: e.TRAIL_S3_BUCKET || '',
    kinesisStream: e.TRAIL_KINESIS_STREAM || '',
    sfnArn: e.TRAIL_SFN_ARN || '',
    sagemakerEndpoint: e.TRAIL_SAGEMAKER_ENDPOINT || '',
    iotEndpoint: e.TRAIL_IOT_ENDPOINT || '',
    cognitoPool: e.NEXT_PUBLIC_COGNITO_POOL_ID || '',
    cognitoClient: e.NEXT_PUBLIC_COGNITO_CLIENT_ID || '',
    smsIdentity: e.TRAIL_SMS_IDENTITY || e.TRAIL_VOICE_IDENTITY || '',
    voiceIdentity: e.TRAIL_VOICE_IDENTITY || '',
    messagingMode: e.TRAIL_MESSAGING_MODE === 'LIVE' ? 'LIVE' : 'DRY_RUN',
    allowlist: (e.TRAIL_CONTACT_ALLOWLIST || '').split(',').map(s => s.trim()).filter(Boolean),
    tables: {
      trails: e.TRAIL_TRAILS_TABLE || `${prefix}Trails`,
      sessions: e.TRAIL_SESSIONS_TABLE || `${prefix}UserSessions`,
      hazards: e.TRAIL_HAZARDS_TABLE || `${prefix}HazardAlerts`,
    },
    endpoints: {
      sts: ep('sts', e.TRAIL_STS_ENDPOINT),
      s3: ep('s3', e.TRAIL_S3_API_ENDPOINT),
      ddb: ep('dynamodb', e.TRAIL_DYNAMODB_ENDPOINT),
      kinesis: ep('kinesis', e.TRAIL_KINESIS_ENDPOINT),
      sfn: ep('sfn', e.TRAIL_SFN_ENDPOINT),
      iot: ep('iot', e.TRAIL_IOT_ENDPOINT),
      sagemaker: ep('sagemaker', e.TRAIL_SAGEMAKER_API_ENDPOINT),
      messaging: ep('messaging', e.TRAIL_MESSAGING_API_ENDPOINT),
    },
  };
}

const TIMEOUT = 12000;
const opts = (ms = TIMEOUT) => ({ abortSignal: AbortSignal.timeout(ms) });
const cleanError = (e: unknown) => {
  const err = e as { name?: string; message?: string };
  const raw = (err?.message || 'AWS request failed').split('\n')[0];
  return `${err?.name && err.name !== 'Error' ? err.name + ': ' : ''}${raw}`.slice(0, 320);
};
const shortMessage = (e: unknown) => {
  const msg = cleanError(e);
  if (/Could not load credentials from any providers/i.test(msg)) {
    return 'No AWS credentials found on the server. Add AWS credentials to .env.local or attach an IAM role.';
  }
  if (/CredentialsProviderError/i.test(msg) && msg.length < 60) {
    return 'AWS credentials could not be loaded from environment variables or the AWS profile.';
  }
  return msg;
};

function clients() {
  const c = awsConfig();
  const base = { region: c.serviceRegion };
  const iotHost = c.endpoints.iot || c.iotEndpoint;
  const iotUrl = iotHost
    ? (iotHost.startsWith('https://') || iotHost.startsWith('http://') ? iotHost : `https://${iotHost}`)
    : undefined;
  const ddb = new DynamoDBClient({ ...base, endpoint: c.endpoints.ddb });
  return {
    sts: new STSClient({ region: c.region, endpoint: c.endpoints.sts }),
    s3: new S3Client({ ...base, endpoint: c.endpoints.s3, forcePathStyle: !!c.endpoints.s3 }),
    ddb,
    doc: DynamoDBDocumentClient.from(ddb),
    kinesis: new KinesisClient({
      ...base,
      endpoint: c.endpoints.kinesis,
      ...(c.endpoints.kinesis?.startsWith('http:') ? { requestHandler: new NodeHttpHandler() } : {}),
    }),
    sfn: new SFNClient({ ...base, endpoint: c.endpoints.sfn }),
    iot: new IoTDataPlaneClient({ ...base, endpoint: iotUrl }),
    sagemaker: new SageMakerRuntimeClient({ ...base, endpoint: c.endpoints.sagemaker }),
    messaging: new PinpointSMSVoiceV2Client({ ...base, endpoint: c.endpoints.messaging }),
  };
}

const PUBLIC_DEM = 'https://s3.amazonaws.com/elevation-tiles-prod';
export const publicDemUrl = (z: number, x: number, y: number) => `${PUBLIC_DEM}/terrarium/${z}/${x}/${y}.png`;

async function publicS3Status(): Promise<ServiceReport> {
  try {
    const r = await fetch(publicDemUrl(12, 662, 1443), { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(7000) });
    if (!r.ok) return { id: 's3-public', name: 'S3 elevation tiles', service: 'Amazon S3', state: 'error', detail: `Public S3 elevation bucket returned HTTP ${r.status}.` };
    return { id: 's3-public', name: 'S3 elevation tiles', service: 'Amazon S3', state: 'live',
      detail: 'Connected to the public Mapzen Terrain Tiles bucket in Amazon S3.', meta: 's3://elevation-tiles-prod/terrarium · us-east-1' };
  } catch (e) {
    return { id: 's3-public', name: 'S3 elevation tiles', service: 'Amazon S3', state: 'error', detail: `Could not reach public S3: ${(e as Error).message}`.slice(0, 260) };
  }
}

export type AwsProbeResult = {
  awsConfigured: boolean; account?: string; arn?: string; region: string; serviceRegion?: string; identityRegion?: string;
  primaryRegionError?: string; messagingMode: string; tables: ReturnType<typeof awsConfig>['tables']; services: ServiceReport[];
};
let probeCache: { at: number; value: AwsProbeResult } | null = null;

export async function probeAws(force = false): Promise<AwsProbeResult> {
  const cfg = awsConfig();
  if (!force && probeCache && Date.now() - probeCache.at < 15000) return probeCache.value;
  const s3Public = await publicS3Status();
  const cl = clients();
  const services: ServiceReport[] = [s3Public];

  let identity: { Account?: string; Arn?: string } | null = null;
  let identityError = '', identityRegion = cfg.region, primaryRegionError: string | undefined;
  const tryRegion = async (r: string) => {
    const sts = new STSClient({ region: r, endpoint: cfg.endpoints.sts || undefined });
    const id = await sts.send(new GetCallerIdentityCommand({}), opts(6500));
    return { Account: id.Account, Arn: id.Arn };
  };
  try { identity = await tryRegion(cfg.region); }
  catch (e) { primaryRegionError = shortMessage(e); identityError = primaryRegionError; }
  if (!identity) {
    for (const fallback of cfg.stsFallbackRegions.filter(r => r !== cfg.region)) {
      try { identity = await tryRegion(fallback); identityRegion = fallback; break; }
      catch (e) { identityError = shortMessage(e); }
    }
  }
  if (identity) {
    services.unshift({
      id: 'sts', name: 'GetCallerIdentity key verification', service: 'AWS Security Token Service',
      state: 'live',
      detail: `Credentials authenticated via STS in ${identityRegion}. Identity permissions still apply per service.`,
      meta: identity.Arn || identity.Account || '',
    });
  }

  if (!identity) {
    const un = (id: ServiceKey, name: string, service: string, meta?: string): ServiceReport => ({
      id, name, service, state: 'unconfigured', detail: identityError, ...(meta ? { meta } : {}),
    });
    services.push(
      un('s3', 'Trail caches', 'Amazon S3', cfg.s3Bucket ? `s3://${cfg.s3Bucket}` : undefined),
      un('dynamodb', 'Trails · Sessions · Hazards', 'Amazon DynamoDB', Object.values(cfg.tables).join(' · ')),
      un('kinesis', 'Buddy stream', 'Amazon Kinesis Data Streams', cfg.kinesisStream || undefined),
      un('iot', 'Emergency beacon (QoS 1)', 'AWS IoT Core'),
      un('sfn', 'Dead-man switch', 'AWS Step Functions'),
      un('sagemaker', 'Avalanche inference', 'Amazon SageMaker'),
      { id: 'messaging', name: 'SMS & voice alerts', service: 'AWS End User Messaging (Pinpoint v2)', state: 'unconfigured', detail: identityError },
    );
    const result: AwsProbeResult = { awsConfigured: false, region: cfg.region, serviceRegion: cfg.serviceRegion, messagingMode: cfg.messagingMode, tables: cfg.tables, services };
    probeCache = { at: Date.now(), value: result };
    return result;
  }

  const errDetail = (e: unknown) => shortMessage(e);
  services.push(await (async (): Promise<ServiceReport> => {
    if (!cfg.s3Bucket) return { id: 's3', name: 'Trail caches', service: 'Amazon S3', state: 'unconfigured', detail: 'Credentials found. Set TRAIL_S3_BUCKET to use private trail caches (or deploy infra/template.yaml).' };
    try {
      const r = await cl.s3.send(new ListObjectsV2Command({ Bucket: cfg.s3Bucket, Prefix: 'trailcompass/', MaxKeys: 100 }), opts());
      return { id: 's3', name: 'Trail caches', service: 'Amazon S3', state: 'live', detail: `${cfg.s3Bucket} · ${(r.Contents || []).length} objects in trailcompass/`, meta: r.Name || cfg.s3Bucket };
    } catch (e) { return { id: 's3', name: 'Trail caches', service: 'Amazon S3', state: 'error', detail: errDetail(e), meta: cfg.s3Bucket }; }
  })());
  services.push(await (async (): Promise<ServiceReport> => {
    try {
      const [t, st, h] = await Promise.all([
        cl.ddb.send(new DescribeTableCommand({ TableName: cfg.tables.trails }), opts(9000)),
        cl.ddb.send(new DescribeTableCommand({ TableName: cfg.tables.sessions }), opts(9000)),
        cl.ddb.send(new DescribeTableCommand({ TableName: cfg.tables.hazards }), opts(9000)),
      ]);
      const sum = [t.Table?.TableStatus, st.Table?.TableStatus, h.Table?.TableStatus].map(v => v || 'ACTIVE').join('/');
      return { id: 'dynamodb', name: 'Trails · Sessions · Hazards', service: 'Amazon DynamoDB', state: 'live', detail: `Tables reachable (${sum})`, meta: Object.values(cfg.tables).join(' · ') };
    } catch (e) {
      return { id: 'dynamodb', name: 'Trails · Sessions · Hazards', service: 'Amazon DynamoDB', state: 'error', detail: shortMessage(e), meta: Object.values(cfg.tables).join(' · ') };
    }
  })());
  services.push(await (async (): Promise<ServiceReport> => {
    if (!cfg.kinesisStream) return { id: 'kinesis', name: 'Buddy stream', service: 'Amazon Kinesis Data Streams', state: 'unconfigured', detail: 'Credentials found. Set TRAIL_KINESIS_STREAM (or deploy infra/template.yaml).' };
    try {
      const r = await cl.kinesis.send(new DescribeStreamSummaryCommand({ StreamName: cfg.kinesisStream }), opts());
      return { id: 'kinesis', name: 'Buddy stream', service: 'Amazon Kinesis Data Streams', state: 'live', detail: `${r.StreamDescriptionSummary?.StreamStatus || 'Active'} stream in Kinesis`, meta: cfg.kinesisStream };
    } catch (e) { return { id: 'kinesis', name: 'Buddy stream', service: 'Amazon Kinesis Data Streams', state: 'error', detail: errDetail(e), meta: cfg.kinesisStream }; }
  })());
  services.push({ id: 'iot', name: 'Emergency beacon (QoS 1)', service: 'AWS IoT Core', state: (cfg.endpoints.iot || cfg.iotEndpoint) ? 'ready' : 'unconfigured',
    detail: (cfg.endpoints.iot || cfg.iotEndpoint) ? 'Credentials and IoT endpoint present. Use Send test telemetry for a real QoS 1 publish.' : 'Credentials found. Set TRAIL_IOT_ENDPOINT to your IoT Data-ATS endpoint.' });
  services.push(await (async (): Promise<ServiceReport> => {
    if (!cfg.sfnArn) return { id: 'sfn', name: 'Dead-man switch', service: 'AWS Step Functions', state: 'unconfigured', detail: 'Credentials found. Set TRAIL_SFN_ARN (deploy infra/return.asl.json via SAM).' };
    try {
      const r = await cl.sfn.send(new DescribeStateMachineCommand({ stateMachineArn: cfg.sfnArn }), opts());
      return { id: 'sfn', name: 'Dead-man switch', service: 'AWS Step Functions', state: 'live', detail: `${r.name} · ${r.status || 'ACTIVE'}`, meta: cfg.sfnArn };
    } catch (e) { return { id: 'sfn', name: 'Dead-man switch', service: 'AWS Step Functions', state: 'error', detail: errDetail(e) }; }
  })());
  services.push({ id: 'sagemaker', name: 'Avalanche inference', service: 'Amazon SageMaker', state: cfg.sagemakerEndpoint ? 'ready' : 'unconfigured',
    detail: cfg.sagemakerEndpoint ? `Endpoint ${cfg.sagemakerEndpoint} configured. Run inference to invoke it.` : 'Credentials found. Deploy/provide a model endpoint and set TRAIL_SAGEMAKER_ENDPOINT.' });
  services.push({ id: 'messaging', name: 'SMS & voice alerts', service: 'AWS End User Messaging (Pinpoint v2)',
    state: cfg.allowlist.length ? 'ready' : 'unconfigured',
    detail: cfg.allowlist.length ? `${cfg.allowlist.length} approved destination(s) · test uses DryRun (no SMS is sent).` : 'Credentials found. Add allowlisted phone numbers to TRAIL_CONTACT_ALLOWLIST to test DryRun.' });

  const cognitoStatus: ServiceReport = cfg.cognitoPool
    ? { id: 'cognito', name: 'Sign-in & sync auth', service: 'Amazon Cognito + Amplify', state: 'live', detail: `Pool ${cfg.cognitoPool} configured` }
    : { id: 'cognito', name: 'Sign-in & sync auth', service: 'Amazon Cognito + Amplify', state: 'unconfigured',
        detail: 'Optional for private S3/DynamoDB from the server. Required for multi-user AppSync group reads; set NEXT_PUBLIC_COGNITO_POOL_ID.' };
  services.push(cognitoStatus);
  const result: AwsProbeResult = {
    awsConfigured: true, account: identity.Account, arn: identity.Arn, region: cfg.region,
    serviceRegion: cfg.serviceRegion, identityRegion, ...(primaryRegionError ? { primaryRegionError } : {}),
    messagingMode: cfg.messagingMode, tables: cfg.tables, services,
  };
  probeCache = { at: Date.now(), value: result };
  return result;
}


export async function subject(request: Request): Promise<string | null> {
  const cfg = awsConfig();
  if (!cfg.cognitoPool || !cfg.cognitoClient) return cfg.enabled ? null : 'local';
  const bearer = request.headers.get('authorization');
  if (!bearer?.startsWith('Bearer ')) return null;
  try {
    const v = CognitoJwtVerifier.create({ userPoolId: cfg.cognitoPool, clientId: cfg.cognitoClient, tokenUse: 'access' });
    return (await v.verify(bearer.slice(7))).sub;
  } catch { return null; }
}

export function contactsAllowed(contacts: Contact[]) {
  const cfg = awsConfig();
  const set = new Set(cfg.allowlist);
  return contacts.every(c => set.has(c.phone));
}

const stepOf = (s: { status: string; checkedAt: number | null }) =>
  s.status === 'SOS' ? 'SOS' : (s.checkedAt || s.status === 'OK') ? 'OK' : 'ACTIVE';

export function elevationGainFromGeo(coords: number[][]) {
  return Math.round(coords.reduce((sum, p, i, a) => (i ? sum + Math.max(0, p[2] - a[i - 1][2]) : 0), 0));
}
const isAltitude = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function makeGeohash6(lat: number, lon: number) {
  const alphabet = '0123456789bcdefghjkmnpqrstuvwxyz';
  const lo = [-180, -90], hi = [180, 90], point = [lon, lat];
  let out = '', n = 0;
  for (let i = 0; i < 30; i++) {
    const k = i % 2, mid = (lo[k] + hi[k]) / 2;
    n *= 2;
    if (point[k] >= mid) { lo[k] = mid; n++; } else hi[k] = mid;
    if (i % 5 === 4) { out += alphabet[n]; n = 0; }
  }
  return out;
}

// Writes the exact DynamoDB keys requested by the product specification.
export async function dryRunVoiceMessage(phone: string, body: string) {
  const cfg = awsConfig();
  const origination = cfg.smsIdentity;
  if (!origination) throw new Error('Set TRAIL_SMS_IDENTITY to a voice-enabled origination number in AWS End User Messaging. DryRun sends no calls.');
  const cl = clients();
  const dest = phone || cfg.allowlist[0] || '';
  if (!/^[+][1-9]\d{6,14}$/.test(dest)) throw new Error('Enter an E.164 phone number or configure TRAIL_CONTACT_ALLOWLIST.');
  const r = await cl.messaging.send(new SendVoiceMessageCommand({
    DestinationPhoneNumber: dest, MessageBody: body, MessageBodyTextType: 'TEXT',
    DryRun: true, OriginationIdentity: origination,
  }), opts(20000));
  return { dryRun: true, messageId: r.MessageId || 'accepted' };
}

export function buildDynamoItems(packet: Packet, identityKey: string, now = Date.now(), identitySub = 'local-user') {
  const s = packet.session, h = packet.hazard;
  const tracks = s.breadcrumbs.map(([lon, lat, alt]) => [lon, lat, isAltitude(alt) ? alt : 0]);
  const sessionItem: Record<string, unknown> = {
    PK: `USER#${s.owner}`, SK: `SESSION#${s.session}`, userId: identityKey, sub: identitySub,
    name: s.name, displayName: s.name, trailName: s.trail,
    currentLocation: { lat: s.location.lat, lon: s.location.lon, alt: s.location.alt, accuracy: s.location.accuracy },
    batteryLevel: s.battery, status: stepOf(s), dispatch: packet.dispatch && !s.simulated,
    lastCheckInTimestamp: s.checkedAt ?? null, returnDeadline: s.deadline ? new Date(s.deadline).toISOString() : null,
    deadlineEpoch: s.deadline, emergencyContacts: s.contacts.map(c => c.phone), contacts: s.contacts,
    breadcrumbs: tracks, simulated: s.simulated, updatedAt: s.at, receivedAt: now,
  };
  void s;
  const trailItem = tracks.length >= 2 ? {
    PK: `TRAIL#${s.session}`, SK: 'METADATA', name: s.trail, difficulty: 'Unrated',
    elevationGain: elevationGainFromGeo(tracks), waypoints: { type: 'LineString', coordinates: tracks },
    avalancheRating: h?.type === 'AVALANCHE' ? 3 : 1,
  } : null;
  const hazardItem = h ? {
    PK: `GEOHASH#${makeGeohash6(h.lat, h.lon)}`, SK: `HAZARD#${h.at}`,
    id: h.id, type: h.type, description: h.description,
    coordinates: { lat: h.lat, lon: h.lon },
    ttl: Math.floor(h.expires / 1000), simulated: h.demo || s.simulated,
  } : null;
  return { sessionItem, trailItem, hazardItem };
}

export type AwsMirrorOutcome = {
  dynamo: 'written' | 'skipped' | 'failed'; dynamoDetail?: string;
  trailsWritten?: boolean; hazardsWritten?: boolean;
  kinesis?: { state: 'published' | 'skipped' | 'failed'; sequenceNumber?: string; detail?: string };
  iot?: { state: 'published' | 'skipped' | 'failed'; detail?: string };
  workflow?: { state: 'started' | 'skipped' | 'failed'; executionArn?: string; detail?: string };
  s3?: { state: 'uploaded' | 'skipped' | 'failed'; key?: string; detail?: string };
  messaging?: { state: 'sent' | 'dry-run' | 'skipped' | 'failed'; detail?: string };
};

export async function mirrorToAws(packet: Packet, identityKey: string, identitySub = identityKey): Promise<AwsMirrorOutcome> {
  const cfg = awsConfig();
  const cl = clients();
  const { session: s, action } = packet;
  const outcome: AwsMirrorOutcome = { dynamo: 'skipped' };
  const items = buildDynamoItems(packet, identityKey, Date.now(), identitySub);

  try {
    await cl.doc.send(new PutCommand({
      TableName: cfg.tables.sessions, Item: items.sessionItem,
      ConditionExpression: 'attribute_not_exists(updatedAt) OR updatedAt <= :u',
      ExpressionAttributeValues: { ':u': s.at },
    }), opts());
    outcome.dynamo = 'written';
  } catch (e) {
    if ((e as Error).name === 'ConditionalCheckFailedException') {
      outcome.dynamo = 'written'; outcome.dynamoDetail = 'Existing record is newer';
    } else { outcome.dynamo = 'failed'; outcome.dynamoDetail = shortMessage(e); }
  }

  // Trails row with GeoJSON waypoints for completed or explicitly saved tracks.
  if (items.trailItem && (action === 'finish' || action === 'plan' || action === 'sync')) {
    try {
      await cl.doc.send(new PutCommand({ TableName: cfg.tables.trails, Item: items.trailItem }), opts());
      outcome.trailsWritten = true;
    } catch (e) { outcome.trailsWritten = false; }
  }

  // HazardAlerts with Unix-epoch TTL.
  if (items.hazardItem && packet.hazard && action === 'report') {
    try {
      await cl.doc.send(new PutCommand({ TableName: cfg.tables.hazards, Item: items.hazardItem }), opts());
      outcome.hazardsWritten = true;
    } catch (e) { outcome.hazardsWritten = false; }
  }

  // Kinesis Data Streams for buddy group positions.
  if (s.group && ['sync', 'finish', 'leave'].includes(action)) {
    if (cfg.kinesisStream) {
      try {
        const status = ['finish', 'leave'].includes(action) ? 'ENDED' : stepOf(s);
        const r = await cl.kinesis.send(new PutRecordCommand({
          StreamName: cfg.kinesisStream, PartitionKey: s.group,
          Data: Buffer.from(JSON.stringify({ group: s.group, owner: s.owner, name: s.name, location: s.location, battery: s.battery, status, at: s.at })),
        }), opts());
        outcome.kinesis = { state: 'published', sequenceNumber: r.SequenceNumber };
      } catch (e) { outcome.kinesis = { state: 'failed', detail: shortMessage(e) }; }
    } else outcome.kinesis = { state: 'skipped', detail: 'TRAIL_KINESIS_STREAM not set' };
  }

  // Step Functions dead-man switch for real plans (replaces deadlines via Lambda re-check).
  if (action === 'plan' && s.deadline && !s.checkedAt && s.status !== 'OK' && s.status !== 'SOS') {
    const canStart = !s.simulated && packet.dispatch && contactsAllowed(s.contacts);
    if (canStart && cfg.sfnArn) {
      try {
        const r = await cl.sfn.send(new StartExecutionCommand({
          stateMachineArn: cfg.sfnArn,
          name: `return-${s.session}-${s.deadline}`.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80),
          input: JSON.stringify({ PK: `USER#${s.owner}`, SK: `SESSION#${s.session}`, planId: packet.id, deadline: s.deadline, when: new Date(s.deadline).toISOString() }),
        }), opts());
        outcome.workflow = { state: 'started', executionArn: r.executionArn };
      } catch (e) { outcome.workflow = { state: 'failed', detail: shortMessage(e) }; }
    } else outcome.workflow = { state: 'skipped', detail: !canStart ? 'Plan is simulated, offline/rehearsal, or contacts not allowlisted' : 'TRAIL_SFN_ARN not set' };
  }

  // S3 trail GPX cache.
  if (s.breadcrumbs.length >= 2 && (action === 'finish' || action === 'plan')) {
    const bucket = cfg.s3Bucket;
    if (bucket) {
      try {
        const key = trailKey(s.owner, s.session);
        await putGpxToS3(cl.s3, bucket, key, s.trail, s.breadcrumbs);
        outcome.s3 = { state: 'uploaded', key };
      } catch (e) { outcome.s3 = { state: 'failed', detail: shortMessage(e) }; }
    } else outcome.s3 = { state: 'skipped', detail: 'TRAIL_S3_BUCKET not set' };
  }

  // Emergency beacons: IoT QoS 1 -> topic rule -> Lambda -> End User Messaging (SMS/Voice).
  const emergency = action === 'manual' || action === 'overdue';
  if (emergency) {
    const canSend = !s.simulated && packet.dispatch && contactsAllowed(s.contacts);
    const iotTarget = cfg.endpoints.iot || cfg.iotEndpoint;
    if (canSend && iotTarget) {
      try {
        await publishIot(cl.iot, `trailcompass/sos/${s.owner}`, {
          id: packet.id, PK: `USER#${s.owner}`, SK: `SESSION#${s.session}`, planId: packet.id,
          at: s.at, trigger: action, status: 'SOS', currentLocation: s.location,
          batteryLevel: s.battery, breadcrumbs: items.sessionItem.breadcrumbs, deadline: s.deadline,
        });
        outcome.iot = { state: 'published' };
      } catch (e) { outcome.iot = { state: 'failed', detail: shortMessage(e) }; }
    } else {
      outcome.iot = { state: 'skipped', detail: !canSend ? 'Simulated or unapproved for live dispatch' : 'TRAIL_IOT_ENDPOINT not set' };
    }
  }
  return outcome;
}

export const trailKey = (owner: string, session: string) => `trailcompass/tracks/${owner}/${session}.gpx`;

export function buildGpx(name: string, crumbs: [number, number, number][]) {
  const esc = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const pts = crumbs.map(([lon, lat, alt]) => `<trkpt lat="${lat}" lon="${lon}"><ele>${alt}</ele></trkpt>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="TrailCompass" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc}</name><trkseg>${pts}</trkseg></trk></gpx>`;
}

export async function putGpxToS3(s3: S3Client, bucket: string, key: string, name: string, crumbs: [number, number, number][]) {
  const body = buildGpx(name, crumbs);
  const r = await s3.send(new PutObjectCommand({
    Bucket: bucket, Key: key, Body: body, ContentType: 'application/gpx+xml',
    Metadata: { source: 'trailcompass' },
  }), opts());
  return { key, bucket, etag: r.ETag, bytes: Buffer.byteLength(body) };
}

export async function uploadTrailSnapshot(crumbs: [number, number, number][], name: string, id: string) {
  const cfg = awsConfig();
  if (!cfg.s3Bucket) throw Object.assign(new Error('Set TRAIL_S3_BUCKET to an S3 bucket you own, then restart the app.'), { code: 'NO_BUCKET' });
  const cl = clients();
  const hash = createHash('sha256').update(id).digest('hex').slice(0, 20);
  const key = `trailcompass/manual/${hash}-${Date.now()}.gpx`;
  return putGpxToS3(cl.s3, cfg.s3Bucket, key, name, crumbs);
}

export async function listS3Trails() {
  const cfg = awsConfig();
  if (!cfg.s3Bucket) throw Object.assign(new Error('Set TRAIL_S3_BUCKET to an S3 bucket you own.'), { code: 'NO_BUCKET' });
  const cl = clients();
  const r = await cl.s3.send(new ListObjectsV2Command({ Bucket: cfg.s3Bucket, Prefix: 'trailcompass/', MaxKeys: 50 }), opts());
  return (r.Contents || []).map(o => ({ key: o.Key || '', size: o.Size || 0, at: o.LastModified ? new Date(o.LastModified).toISOString() : '' })).filter(i => i.key.endsWith('.gpx'));
}

export async function readS3Trail(key: string) {
  const cfg = awsConfig();
  if (!cfg.s3Bucket || !/^trailcompass\/[a-zA-Z0-9/_\-.]+\.gpx$/.test(key)) throw new Error('Invalid trail key.');
  const cl = clients();
  const r = await cl.s3.send(new GetObjectCommand({ Bucket: cfg.s3Bucket, Key: key }), opts());
  if (!r.Body) throw new Error('Empty S3 object');
  return Buffer.from(await r.Body.transformToByteArray());
}

export async function runSageMaker(c: Conditions) {
  const cfg = awsConfig();
  if (!cfg.sagemakerEndpoint) throw new Error('Set TRAIL_SAGEMAKER_ENDPOINT to a deployed SageMaker model endpoint name.');
  const cl = clients();
  const r = await cl.sagemaker.send(new InvokeEndpointCommand({
    EndpointName: cfg.sagemakerEndpoint, Body: Buffer.from(JSON.stringify(c)), ContentType: 'application/json', Accept: 'application/json',
  }), opts(65000));
  const text = Buffer.from(r.Body || []).toString('utf8');
  let level: number | null = null;
  try {
    const parsed = JSON.parse(text) as { level?: number; score?: number; rating?: number };
    const val = parsed.level ?? parsed.score ?? parsed.rating;
    if (typeof val === 'number' && Number.isFinite(val)) level = Math.max(1, Math.min(5, Math.round(val)));
  } catch { /* non-JSON model output */ }
  return { level, raw: text.slice(0, 500), contentType: r.ContentType || 'application/json' };
}

export async function dryRunTextMessage(phone: string, body: string) {
  const cfg = awsConfig();
  const cl = clients();
  const dest = phone || cfg.allowlist[0] || '';
  if (!/^\+[1-9]\d{6,14}$/.test(dest)) throw new Error('Enter a phone in E.164 format (for example +15550100) or add one to TRAIL_CONTACT_ALLOWLIST.');
  const r = await cl.messaging.send(new SendTextMessageCommand({
    DestinationPhoneNumber: dest, MessageBody: body, MessageType: 'TRANSACTIONAL',
    DryRun: true, // Never sends a real SMS or incurs messaging charges.
    ...(cfg.smsIdentity ? { OriginationIdentity: cfg.smsIdentity } : {}),
  }), opts(20000));
  return { dryRun: true, messageId: r.MessageId || 'accepted' };
}

export async function testIotPublish(ownerHash: string) {
  const cfg = awsConfig();
  const iotTarget = cfg.endpoints.iot || cfg.iotEndpoint;
  if (!iotTarget) throw new Error('Set TRAIL_IOT_ENDPOINT to your AWS IoT Data-ATS endpoint hostname.');
  const cl = clients();
  // Non-SOS telemetry topic so a connectivity test never fires the rescue topic rule.
  await publishIot(cl.iot, `trailcompass/buddy/heartbeat`, { source: 'aws-panel', at: Date.now(), simulated: true });
  void ownerHash;
  return { topic: 'trailcompass/buddy/heartbeat', qos: 1 };
}

async function publishIot(iot: IoTDataPlaneClient, topic: string, payload: unknown) {
  await iot.send(new PublishCommand({ topic, qos: 1, contentType: 'application/json', payload: Buffer.from(JSON.stringify(payload)) }), opts());
}

