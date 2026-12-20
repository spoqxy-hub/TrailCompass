import {
  pgTable,
  text,
  jsonb,
  bigint,
  integer,
  doublePrecision,
  boolean,
  index,
} from 'drizzle-orm/pg-core';
import type { Fix, Contact, Snapshot, HazardType } from '@/lib/trail';

// Millisecond Unix times across the local API; DynamoDB TTL uses seconds.
const millis = (name: string) => bigint(name, { mode: 'number' });
export const trails = pgTable('trails', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  difficulty: text('difficulty').notNull(),
  elevationGain: integer('elevation_gain').notNull(),
  avalancheRating: integer('avalanche_rating').notNull(),
  waypoints: jsonb('waypoints').$type<{ type: 'LineString'; coordinates: number[][] }>().notNull(),
});
export const sessions = pgTable(
  'user_sessions',
  {
    id: text('id').primaryKey(),
    owner: text('owner_digest').notNull(),
    name: text('display_name').notNull(),
    trail: text('trail').notNull(),
    group: text('group_digest'),
    location: jsonb('current_location').$type<Fix>().notNull(),
    battery: integer('battery').notNull(),
    status: text('status').$type<Snapshot['status']>().notNull(),
    checkedAt: millis('last_check_in'),
    deadline: millis('return_deadline'),
    contacts: jsonb('contacts').$type<Contact[]>().notNull(),
    breadcrumbs: jsonb('breadcrumbs').$type<Snapshot['breadcrumbs']>().notNull(),
    updated: millis('updated_at').notNull(),
    received: millis('received_at').notNull(),
    simulated: boolean('simulated').notNull(),
    cloud: boolean('cloud').notNull(),
    warned: millis('warned_at'),
    escalated: millis('escalated_at'),
  },
  (t) => [
    index('session_group').on(t.group, t.received),
    index('session_deadline').on(t.deadline, t.status),
  ],
);
export const hazards = pgTable(
  'hazard_alerts',
  {
    id: text('id').primaryKey(),
    scope: text('scope').notNull(),
    geohash: text('geohash').notNull(),
    type: text('type').$type<HazardType>().notNull(),
    description: text('description').notNull(),
    lat: doublePrecision('lat').notNull(),
    lon: doublePrecision('lon').notNull(),
    at: millis('reported_at').notNull(),
    expires: millis('expires_at').notNull(),
    demo: boolean('demo').notNull(),
  },
  (t) => [index('hazard_scope').on(t.scope, t.expires), index('hazard_cell').on(t.geohash)],
);
export const beacons = pgTable('emergency_beacons', {
  id: text('id').primaryKey(),
  session: text('session_id').notNull(),
  trigger: text('trigger').notNull(),
  payload: jsonb('payload').$type<Omit<Snapshot, 'owner' | 'group'>>().notNull(),
  at: millis('created').notNull(),
  delivery: text('delivery').$type<'recorded' | 'pending' | 'published'>().notNull(),
});
