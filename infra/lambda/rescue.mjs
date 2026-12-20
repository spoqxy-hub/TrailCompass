import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
} from '@aws-sdk/lib-dynamodb';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import {
  PinpointSMSVoiceV2Client,
  SendTextMessageCommand,
  SendVoiceMessageCommand,
} from '@aws-sdk/client-pinpoint-sms-voice-v2';

const env = process.env;
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const messages = new PinpointSMSVoiceV2Client({ maxAttempts: 1 });
const push = new SNSClient({});
const allowlist = new Set(
  (env.CONTACTS ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean),
);
const id = (s) => createHash('sha256').update(s).digest('hex');

// Separate channel leases keep retries from duplicating successful SMS or voice sends.
// Provider acceptance and final carrier delivery are different states.
async function sendOnce(event, key, send) {
  const TableName = env.LEDGER,
    Key = { PK: 'ALERT#' + event, SK: key },
    now = Date.now();
  try {
    await doc.send(
      new PutCommand({
        TableName,
        Item: { ...Key, lease: now + 95000, ttl: Math.floor(now / 1000) + 60 * 86400 },
        ConditionExpression:
          'attribute_not_exists(PK) OR (attribute_not_exists(accepted) AND lease < :now)',
        ExpressionAttributeValues: { ':now': now },
      }),
    );
  } catch (e) {
    if (e.name !== 'ConditionalCheckFailedException') throw e;
    const old = await doc.send(new GetCommand({ TableName, Key, ConsistentRead: true }));
    if (old.Item?.accepted) return;
    throw Error('Another request is still pending');
  }
  let receipt;
  try {
    receipt = await send();
  } catch (e) {
    await doc.send(
      new DeleteCommand({ TableName, Key, ConditionExpression: 'attribute_not_exists(accepted)' }),
    );
    throw e;
  }
  await doc.send(
    new UpdateCommand({
      TableName,
      Key,
      UpdateExpression: 'SET accepted = :t, receipt = :id',
      ExpressionAttributeValues: { ':t': Date.now(), ':id': receipt.MessageId || 'accepted' },
    }),
  );
}
export async function handler(event) {
  const p = event.plan ?? event,
    op = event.op ?? 'alert',
    manual = event.trigger === 'manual';
  const Key = { PK: p.PK, SK: p.SK };
  const { Item: s } = await doc.send(
    new GetCommand({ TableName: env.SESSIONS, Key, ConsistentRead: true }),
  );
  const storedDeadline = Number(s && (s.deadlineEpoch || Date.parse(s.returnDeadline || '') || 0));
  if (
    !s ||
    !s.dispatch ||
    ['OK', 'CHECKED_IN', 'ENDED'].includes(s.status) ||
    (!manual && storedDeadline !== Number(p.deadline))
  )
    return { done: true };
  if (op === 'check') return { done: false };
  const eventId = manual ? p.id : `overdue-${p.SK.slice(8)}-${p.deadline}`;
  if (op === 'warn') {
    // Provision one filtered SNS mobile-push subscription per user. No coordinates on this topic.
    await sendOnce(eventId, 'REMINDER', () =>
      push.send(
        new PublishCommand({
          TopicArn: env.WARNINGS,
          Message:
            'TrailCompass: Return time reached. Check in within 15 minutes to avoid an overdue alert.',
          MessageAttributes: { account: { DataType: 'String', StringValue: s.sub } },
        }),
      ),
    );
    return { warned: true };
  }
  if (!manual && (!p.deadline || Date.now() < p.deadline + 900000)) return { done: true };
  if (manual && s.status !== 'SOS') return { done: true };
  const contacts = [...new Set(s.emergencyContacts)].filter((x) => allowlist.has(x));
  if (!contacts.length) throw Error('No authorized recipients');
  const fix = s.currentLocation,
    fmt = (lat, lon) => `${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}`;
  const recent = (s.breadcrumbs || [])
    .slice(-4)
    .map(([lon, lat]) => fmt(lat, lon))
    .join('; ');
  const posAt = fix.at || s.updatedAt || Date.now();
  const note = `TrailCompass ${manual ? 'SOS' : 'overdue check-in'} for ${s.displayName || s.name || 'TrailCompass user'}. Last position ${fmt(fix.lat, fix.lon)} at ${new Date(posAt).toISOString()}. Altitude ${Math.round(fix.alt)} m. Battery ${s.batteryLevel < 0 ? 'unknown' : s.batteryLevel + '%'}. Recent track: ${recent}. Contact local emergency services if needed.`;
  const dry = env.MODE !== 'LIVE';
  const tasks = [];
  for (const phone of contacts) {
    const common = { DestinationPhoneNumber: phone, MessageBody: note, DryRun: dry };
    tasks.push(
      sendOnce(eventId, 'SMS#' + id(phone), () =>
        messages.send(
          new SendTextMessageCommand({
            ...common,
            MessageType: 'TRANSACTIONAL',
            OriginationIdentity: env.SMS_ID,
          }),
        ),
      ),
    );
    tasks.push(
      sendOnce(eventId, 'VOICE#' + id(phone), () =>
        messages.send(
          new SendVoiceMessageCommand({
            ...common,
            MessageBodyTextType: 'TEXT',
            VoiceId: 'JOANNA',
            OriginationIdentity: env.VOICE_ID,
          }),
        ),
      ),
    );
  }
  const results = await Promise.allSettled(tasks);
  if (results.some((r) => r.status === 'rejected')) throw Error('Not all contact messages acknowledged');
  return { done: true, dryRun: dry, accepted: results.length };
}
