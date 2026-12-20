import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TableName = process.env.BUDDIES;
const digest = (s) => createHash('sha256').update(s).digest('hex');

// Event source mapping may replay a batch. Ignore stale positions on re-delivery.
export async function consume({ Records }) {
  for (const r of Records) {
    const b = JSON.parse(Buffer.from(r.kinesis.data, 'base64').toString());
    if (!b.group || !b.owner || !b.sub || !Number.isFinite(b.at)) continue;
    const id = digest('peer:' + b.owner).slice(0, 18);
    const { lat, lon, alt } = b.location;
    const Item = {
      PK: 'GROUP#' + b.group,
      SK: 'USER#' + id,
      id,
      sub: b.sub,
      lat,
      lon,
      alt,
      at: b.at,
      name: b.name,
      battery: b.battery,
      status: b.status,
      ttl: Math.floor(b.at / 1000) + 1800,
    };
    try {
      await db.send(
        new PutCommand({
          TableName,
          Item,
          ConditionExpression: 'attribute_not_exists(#t) OR #t < :ts',
          ExpressionAttributeNames: { '#t': 'at' },
          ExpressionAttributeValues: { ':ts': b.at },
        }),
      );
    } catch (e) {
      if (e.name !== 'ConditionalCheckFailedException') throw e;
    }
  }
}
export async function roster(event) {
  const { code } = event.arguments,
    sub = event.identity?.sub;
  if (!sub || !/^[A-Z0-9]{8}$/.test(code)) return [];
  const { Items = [] } = await db.send(
    new QueryCommand({
      TableName,
      KeyConditionExpression: 'PK = :group',
      ExpressionAttributeValues: { ':group': 'GROUP#' + digest('group:' + code) },
      ConsistentRead: true,
      Limit: 100,
    }),
  );
  const fresh = Items.filter((item) => item.ttl > Date.now() / 1000 && item.status !== 'ENDED');
  if (!fresh.some((p) => p.sub === sub)) return [];
  return fresh
    .filter((p) => p.sub !== sub)
    .map(({ id, name, lat, lon, alt, battery, status, at }) => ({
      id,
      name,
      lat,
      lon,
      alt,
      battery,
      status,
      at,
    }));
}
