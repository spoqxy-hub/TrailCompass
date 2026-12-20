import { openDB, type DBSchema } from 'idb';
import { type Area, type Buddy, type Pack, type Stored, type Packet } from './trail';

interface OfflineDatabase extends DBSchema {
  state: { key: string; value: Stored };
  maps: { key: string; value: Pack };
  queue: { key: string; value: Packet };
  peers: { key: string; value: Buddy[] };
  receipts: { key: string; value: 'published' | 'recorded' };
  s3dem: { key: string; value: { id: string; values: Int16Array; saved: number } };
}
function connect() {
  return openDB<OfflineDatabase>('trailcompass', 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('state');
        db.createObjectStore('queue');
        db.createObjectStore('maps');
        db.createObjectStore('peers');
        db.createObjectStore('receipts');
      }
      if (!db.objectStoreNames.contains('s3dem')) db.createObjectStore('s3dem');
    },
  });
}
let opening: ReturnType<typeof connect> | undefined;
const storage = () => (opening ??= connect());
export const loadTrip = async () => (await storage()).get('state', 'active');
export const saveTrip = async (s: Stored) => (await storage()).put('state', s, 'active');
export const saveRegion = async (map: Pack) => (await storage()).put('maps', map, map.area.id);
export const listRegions = async () => (await (await storage()).getAll('maps')).map(p => p.area);
export const storedRegion = async (id: string) => (await storage()).get('maps', id);
export const removeRegion = async (id: string) => (await storage()).delete('maps', id);
export const readPeers = async (group: string) => (await storage()).get('peers', group);
export const savePeers = async (group: string, peers: Buddy[]) => (await storage()).put('peers', peers, group);
export const enqueue = async (packet: Packet) => (await storage()).put('queue', packet, packet.id);
export const dequeue = async (id: string) => (await storage()).delete('queue', id);
export const queued = async () =>
  (await (await storage()).getAll('queue')).sort(
    (a, b) => Number(a.action === 'report') - Number(b.action === 'report') || a.session.at - b.session.at,
  );
export const receipt = async (id: string) => (await storage()).get('receipts', id);

export async function fetchRegion(area: Area, progress?: (n: number) => void) {
  const disk = await storedRegion(area.id).catch(() => null);
  if (disk) return disk;
  if (area.custom) throw Error('This custom map is no longer available. Download it again.');
  const results = await Promise.all(
    ['relief.webp', 'features.json', 'terrain.bin'].map(async file => {
      const response = await fetch(`/topo/${area.id}/${file}`);
      if (!response.ok) throw Error('Map unavailable. Reconnect to download the area.');
      return response;
    }),
  );
  progress?.(25);
  const [image, vectors, bytes] = await Promise.all([
    results[0].blob(),
    results[1].json(),
    results[2].arrayBuffer(),
  ]);
  if (!image.type.startsWith('image/') || bytes.byteLength !== 700 * 544 * 2 || !vectors.bounds)
    throw Error('Incomplete map. Please try again.');
  progress?.(85);
  return { area, vectors, grid: new Int16Array(bytes), image } as Pack;
}
export async function registerOffline() {
  if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  const cacheShell = () => {
    const urls = performance
      .getEntriesByType('resource')
      .map(x => x.name)
      .filter(s => s.startsWith(location.origin + '/_next/static/'));
    registration.active?.postMessage({ type: 'precache', urls });
  };
  cacheShell();
  setTimeout(cacheShell, 5000);
}
export async function requestRetry() {
  if (!('serviceWorker' in navigator)) return;
  const reg = (await navigator.serviceWorker.getRegistration()) as
    | (ServiceWorkerRegistration & { sync?: { register: (name: string) => Promise<void> } })
    | undefined;
  await reg?.sync?.register('trail-outbox');
}
