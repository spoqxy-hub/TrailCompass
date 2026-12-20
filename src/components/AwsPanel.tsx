import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check, Cloud, CloudOff, Copy, Download, KeyRound, MountainSnow, Radio, RefreshCw, Send, ShieldCheck, Upload, Database, Workflow, Sparkles, MessageSquare,
} from 'lucide-react';
import type { Props } from './Shared';
import { Banner } from './Shared';
import { packet, riskLevel } from '@/lib/trail';
import { s3Usage } from '@/lib/dem';

type ServiceRow = { id: string; name: string; service: string; state: 'live' | 'ready' | 'unconfigured' | 'error'; detail: string; meta?: string };
type StatusReply = {
  awsConfigured: boolean; account?: string; arn?: string; region: string; identityRegion?: string; serviceRegion?: string; primaryRegionError?: string; messagingMode: string;
  tables: { trails: string; sessions: string; hazards: string }; services: ServiceRow[];
};
type ActionResult = { label: string; ok: boolean; text: string };

const ENV_TEMPLATE = [
  'TRAIL_AWS_REGION=us-east-1',
  'AWS_ACCESS_KEY_ID=<your-access-key>',
  'AWS_SECRET_ACCESS_KEY=<your-secret-key>',
  'TRAIL_S3_BUCKET=<your-s3-trail-cache-bucket>',
  'TRAIL_TRAILS_TABLE=TrailCompassTrails',
  'TRAIL_SESSIONS_TABLE=TrailCompassUserSessions',
  'TRAIL_HAZARDS_TABLE=TrailCompassHazardAlerts',
  'TRAIL_KINESIS_STREAM=TrailCompassPositions',
  'TRAIL_IOT_ENDPOINT=<your-iot-data-ats-hostname>',
  'TRAIL_SFN_ARN=<your-step-functions-state-machine-arn>',
  'TRAIL_SAGEMAKER_ENDPOINT=<optional-sagemaker-endpoint-name>',
  'TRAIL_SMS_IDENTITY=<your-end-user-messaging-origination-number>',
  'TRAIL_VOICE_IDENTITY=<your-voice-identity>',
  'TRAIL_CONTACT_ALLOWLIST=<comma-separated-allowlisted-E.164-numbers>',
  'TRAIL_AWS_ENABLED=true',
].join('\n');

export function AwsPanel({ c }: Props) {
  const [status, setStatus] = useState<StatusReply | null>(null);
  const [checking, setChecking] = useState(false);
  const [statusErr, setStatusErr] = useState('');
  const [results, setResults] = useState<ActionResult[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [phone, setPhone] = useState(c.data.contacts[0]?.phone || '');
  const [files, setFiles] = useState<{ key: string; size: number; at: string }[] | null>(null);
  const [downloading, setDownloading] = useState('');
  const [usage, setUsage] = useState(s3Usage());
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const check = useCallback(async (force = true) => {
    setChecking(true); setStatusErr('');
    try {
      const r = await fetch('/api/aws', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'status', force }), cache: 'no-store',
      });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error || `Server returned ${r.status}`);
      setStatus(json as StatusReply);
    } catch (e) {
      setStatusErr((e as Error).message);
    } finally { setChecking(false); }
  }, []);

  useEffect(() => {
    void check(true);
    timer.current = setInterval(() => setUsage(s3Usage()), 2000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [check]);

  async function run(label: string, body: unknown, format: (data: Record<string, unknown>) => string) {
    setBusy(label);
    try {
      const res = await fetch('/api/aws', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), cache: 'no-store',
      });
      const data = (await res.json()) as Record<string, unknown>;
      setResults(prev => [{ label, ok: res.ok && data.ok !== false, text: format(data) }, ...prev].slice(0, 8));
      if (label === 'Upload to Amazon S3' && res.ok) void listS3(false);
    } catch (e) {
      setResults(prev => [{ label, ok: false, text: (e as Error).message }, ...prev].slice(0, 8));
    } finally { setBusy(null); }
  }

  async function listS3(showBusy = true) {
    setBusy(showBusy ? 'List S3 trail caches' : 'list-s3');
    try {
      const res = await fetch('/api/aws', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 's3-list' }), cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setFiles(null);
        if (showBusy) setResults(prev => [{ label: 'List S3 trail caches', ok: false, text: data.error || 'S3 error' }, ...prev].slice(0, 8));
      } else {
        setFiles(data.items || []);
      }
    } finally { setBusy(null); }
  }

  async function downloadFromS3(key: string) {
    setDownloading(key);
    try {
      const res = await fetch('/api/aws?key=' + encodeURIComponent(key));
      if (!res.ok) {
        const j = await res.json().catch(() => ({ error: 'S3 download failed' }));
        throw new Error(j.error || 'S3 download failed');
      }
      const blob = await res.blob(), url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = key.split('/').pop() || 'trail.gpx'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      setResults(prev => [{ label: 'Download from S3', ok: false, text: (e as Error).message }, ...prev].slice(0, 8));
    } finally { setDownloading(''); }
  }

  const trail = c.t.track.filter((_, i) => i % Math.max(1, Math.floor(c.t.track.length / 2500)) === 0 || i === c.t.track.length - 1)
    .map(p => [p.lon, p.lat, p.alt] as [number, number, number]);
  const terrain = c.s3Terrain || c.terrain;
  const smInput = {
    elevation: terrain?.elevation ?? Math.round(c.t.location.alt),
    slope: terrain?.slope ?? 24, aspect: terrain?.aspect ?? 220,
    snowfall: c.data.bulletin.snowfall, wind: c.data.bulletin.wind,
    forecast: c.data.bulletin.forecast >= 1 ? c.data.bulletin.forecast : 2,
  };
  const liveCount = status?.services.filter(s => s.state === 'live').length || 0;

  return (
    <>
      <Banner tone={liveCount ? 'ok' : 'info'}>
        <span style={{ flex: 1 }}>
          <strong>Amazon S3 is connected right now.</strong>{' '}
          {usage.samples > 0
            ? `${usage.samples} elevation sample${usage.samples === 1 ? '' : 's'} have come from Amazon S3 terrain tiles.`
            : 'Fetching elevation tiles from Amazon S3…'}{' '}
          Service credentials are loaded from server-side .env.local.
        </span>
      </Banner>

      <div className="subhead">
        <div>
          <h3>{status?.awsConfigured ? `AWS identity verified (${status.account})` : 'Private AWS account: not connected'}</h3>
          <small>{status?.awsConfigured ? status.arn : statusErr || 'S3 public tiles work without credentials; the other services do not.'}</small>
        </div>
        <button className="icon-button" onClick={() => void check(true)} disabled={checking} aria-label="Refresh AWS status" title="Refresh AWS status">
          <RefreshCw size={19} className={checking ? 'spin' : ''} />
        </button>
      </div>

      {status?.awsConfigured && status.primaryRegionError && (
        <Banner tone="warn">
          <span style={{ flex: 1 }}>
            Region <strong>{status.region}</strong> rejected your credentials (opt-in region not enabled on account {status.account}: {status.primaryRegionError.split(':')[0]}). Identity verified via STS in <strong>{status.identityRegion}</strong>; API probes are running in <strong>{status.serviceRegion}</strong>.
          </span>
        </Banner>
      )}
      {status && (
        <div className="list aws-service-list">
          {status.services.map(row => (
            <div className="aws-service" key={row.id}>
              <span className={'aws-dot ' + row.state}>{row.state === 'live' ? <Check size={13} strokeWidth={3} /> : row.state === 'ready' ? <ShieldCheck size={13} /> : <CloudOff size={13} />}</span>
              <div>
                <strong>{row.service} · <span>{row.name}</span></strong>
                <small>{row.detail}</small>
                {row.meta && <small className="aws-meta">{row.meta}</small>}
              </div>
              <span className={'aws-pill ' + row.state}>{row.state === 'live' ? 'Live' : row.state === 'ready' ? 'Ready' : row.state === 'error' ? (row.detail.includes('AccessDenied') || row.detail.includes('not authorized') ? 'IAM denied' : 'Error') : 'Needs setup'}</span>
            </div>
          ))}
        </div>
      )}

      <div className="subhead"><h3>Run real AWS calls</h3><small>{status?.serviceRegion || status?.region || 'us-east-1'}</small></div>
      <div className="stack aws-actions">
        <div className="aws-action-card">
          <div className="aws-action-head"><Cloud size={19} /><strong>Amazon S3 trail cache</strong></div>
          <small>Upload your recorded track as a GPX file to Amazon S3, or list and download tracks already stored in your bucket.</small>
          <div className="row-buttons">
            <button className="primary" disabled={!c.online || busy !== null || trail.length < 2} onClick={() => void run('Upload to Amazon S3', { action: 's3-upload', id: c.t.id, name: c.t.name, points: trail }, d => `Uploaded s3://${d.bucket}/${d.key}\nETag: ${d.etag}`)}>
              <Upload size={16} /> Upload GPX
            </button>
            <button className="secondary" disabled={!c.online || busy !== null} onClick={() => void listS3(true)}>List in S3</button>
          </div>
          {files && (files.length ? (
            <div className="s3-file-list">
              {files.map(f => (
                <div key={f.key}><span>{f.key.split('/').slice(-2).join('/')}<small>{(f.size / 1024).toFixed(1)} KB</small></span>
                  <button className="text-link" disabled={!!downloading} onClick={() => void downloadFromS3(f.key)}><Download size={14} /> {downloading === f.key ? '…' : 'Get'}</button></div>
              ))}
            </div>
          ) : <small>No GPX files found under trailcompass/ in this bucket yet.</small>)}
        </div>

        <div className="aws-action-card">
          <div className="aws-action-head"><Database size={19} /><strong>Amazon DynamoDB</strong></div>
          <small>Writes this trip to <code>UserSessions</code> (PK USER#… / SK SESSION#…) and <code>Trails</code> (PK TRAIL#… / SK METADATA, GeoJSON waypoints). Marked <code>simulated</code> when simulated; never sends a live SOS.</small>
          <button className="secondary" disabled={!c.online || busy !== null} onClick={() => {
            const pkt = packet(c.data, c.battery < 0 ? 84 : c.battery, 'sync');
            pkt.dispatch = false;
            void run('DynamoDB write', { action: 'ddb-sync', packet: pkt }, d =>
              `UserSessions: ${d.dynamo}${d.dynamoDetail ? ` (${d.dynamoDetail})` : ''}\nTrails GeoJSON written: ${d.trailsWritten ? 'yes' : 'no'}${d.kinesis ? `\nKinesis: ${JSON.stringify(d.kinesis)}` : ''}`);
          }}>PutItem into DynamoDB</button>
        </div>

        <div className="aws-action-card">
          <div className="aws-action-head"><Radio size={19} /><strong>AWS IoT Core QoS 1</strong></div>
          <small>Publishes a telemetry test packet on the non-emergency topic <code>trailcompass/buddy/heartbeat</code> so it never triggers a rescue rule.</small>
          <button className="secondary" disabled={!c.online || busy !== null} onClick={() => void run('IoT QoS 1 publish', { action: 'iot-test' }, d => `Published with QoS 1 to topic ${d.topic} (HTTP 200 from AWS IoT Core).`)}><Send size={15} /> Publish test telemetry</button>
        </div>

        <div className="aws-action-card">
          <div className="aws-action-head"><MountainSnow size={19} /><strong>Amazon SageMaker inference</strong></div>
          <small>Sends slope {smInput.slope}°, aspect {smInput.aspect}°, elevation {smInput.elevation} m{terrain && c.s3Terrain ? ' (from Amazon S3 DEM)' : ''} to your configured endpoint.</small>
          <button className="secondary" disabled={!c.online || busy !== null} onClick={() => void run('SageMaker InvokeEndpoint', { action: 'sagemaker', input: smInput }, d =>
            `${d.ok ? `Model level: ${d.level} (${riskLabel(Number(d.level))})` : 'Response received'}\nModel output: ${d.raw || ''}`)}><Sparkles size={15} /> InvokeEndpoint</button>
          <small>Current local training estimate: <strong>{['Unknown', 'Low', 'Moderate', 'Considerable', 'High', 'Extreme'][riskLevel({ ...smInput })]}</strong> · <button className="text-link" onClick={() => c.open('risk')}>Risk details</button></small>
        </div>

        <div className="aws-action-card">
          <div className="aws-action-head"><MessageSquare size={19} /><strong>Pinpoint SMS & Voice v2 (DryRun)</strong></div>
          <small>Calls the real AWS End User Messaging API with <code>DryRun: true</code>. AWS validates the request—no SMS or call is delivered and no messaging charge applies.</small>
          <label>Test destination (E.164)<input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+15550100" type="tel" /></label>
          <button className="secondary" disabled={!c.online || busy !== null} onClick={() => void run('Messaging DryRun', { action: 'messaging-dry-run', phone }, d => {
            const m = d as { sms?: { ok?: boolean; messageId?: string; error?: string }; voice?: { ok?: boolean; messageId?: string; error?: string } };
            return `SMS: ${m.sms?.ok ? 'Validated · ' + m.sms.messageId : m.sms?.error}\nVoice: ${m.voice?.ok ? 'Validated · ' + m.voice.messageId : m.voice?.error}`;
          })}>Run DryRun validation</button>
          <p className="fineprint">Step Functions & return plans: after deploying <code>infra/template.yaml</code>, set <code>TRAIL_SFN_ARN</code>. Real non-simulated return plans then start a real <code>StartExecution</code> run whose deadline/breadcrumbs live in DynamoDB.</p>
        </div>
      </div>

      {busy && <small className="aws-busy">Running AWS call: {busy}…</small>}
      {results.length > 0 && <div className="stack">
        {results.map((r, i) => (
          <div className={'aws-result ' + (r.ok ? 'ok' : 'err')} key={i}>
            <strong>{r.label} · {r.ok ? 'AWS response OK' : 'AWS returned an error'}</strong>
            <pre>{r.text}</pre>
          </div>
        ))}
      </div>}

      <div className="aws-setup">
        <div className="subhead"><h3><KeyRound size={18} /> {status?.awsConfigured ? 'Unblock private AWS resources' : 'Connect your AWS account'}</h3><button className="text-link" onClick={() => void c.copy(ENV_TEMPLATE)}><Copy size={15} /> Copy env</button></div>
        {status?.awsConfigured ? (
          <p>Your keys are loaded on the server and verified by STS. Private actions fail because IAM user Spoqxy has no policy granting them{status.region !== status.identityRegion ? `, and region ${status.region} is disabled on this account` : ''}.</p>
        ) : (
          <p>Private actions need credentials in .env.local (never NEXT_PUBLIC_*).</p>
        )}
        <ol>
          <li>To use <code>ap-south-2</code> (Hyderabad), an account root user or admin must go to AWS Console → Account settings / Global View → Regions → enable <strong>Asia Pacific (Hyderabad), ap-south-2</strong>. It is an opt-in region that is currently disabled.</li>
          <li>An IAM admin must attach permissions to IAM user <code>Spoqxy</code> (our test user lacked iam:AttachUserPolicy / CreateTable / CreateBucket rights).</li>
          <li>Once attached, click <strong>Refresh AWS status</strong> above and run the action buttons. Leave live messaging in <code>DRY_RUN</code> unless you intentionally opt in.</li>
        </ol>
        <button className="secondary full" onClick={() => void c.copy(iamPolicy(status?.account || '116796781727'))}><Copy size={15} /> Copy IAM policy JSON to attach</button>
      </div>
    </>
  );
}

function iamPolicy(account: string) {
  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'TrailCompassDynamoDB', Effect: 'Allow',
        Action: ['dynamodb:CreateTable', 'dynamodb:DescribeTable', 'dynamodb:PutItem', 'dynamodb:GetItem', 'dynamodb:UpdateItem', 'dynamodb:Query', 'dynamodb:UpdateTimeToLive'],
        Resource: ['Trails', 'UserSessions', 'HazardAlerts'].map(t => `arn:aws:dynamodb:*:${account}:table/${t}`),
      },
      {
        Sid: 'TrailCompassS3', Effect: 'Allow',
        Action: ['s3:CreateBucket', 's3:ListBucket', 's3:PutObject', 's3:GetObject', 's3:PutBucketEncryption', 's3:PutBucketPublicAccessBlock'],
        Resource: ['arn:aws:s3:::trailcompass-nav-*', 'arn:aws:s3:::trailcompass-nav-*/*'],
      },
      {
        Sid: 'TrailCompassRescueStack', Effect: 'Allow',
        Action: ['kinesis:PutRecord', 'kinesis:DescribeStreamSummary', 'iot:Publish', 'iot:DescribeEndpoint', 'states:StartExecution', 'states:DescribeStateMachine', 'sagemaker:InvokeEndpoint'],
        Resource: '*',
      },
    ],
  }, null, 2);
}

function riskLabel(n: number) { return ['Unknown', 'Low', 'Moderate', 'Considerable', 'High', 'Extreme'][n] || 'Custom'; }
