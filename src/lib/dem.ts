import { openDB, type DBSchema } from 'idb';
import { clamp, wrap, type Point, type Terrain } from './trail';

// Mapzen Terrain Tiles (terrarium encoding) hosted on Amazon S3 (elevation-tiles-prod).
// Public AWS Open Data allows unsigned HTTPS requests and CORS (*) from any origin.
export const S3_DEM_URL = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

type Tile = { values: Int16Array; fromCache: boolean; sourceUrl: string };
type CachedTile = { id: string; values: Int16Array; saved: number };
interface DemSchema extends DBSchema {
  state: { key: string; value: unknown };
  maps: { key: string; value: unknown };
  queue: { key: string; value: unknown };
  peers: { key: string; value: unknown };
  receipts: { key: string; value: unknown };
  s3dem: { key: string; value: CachedTile };
}
let opening: ReturnType<typeof openDB<DemSchema>> | undefined;
function demDb() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB unavailable'));
  opening ??= openDB<DemSchema>('trailcompass', 2, {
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
  return opening;
}

export function tileCoords(lon: number, lat: number, z = 12): [number, number, number, number, number] {
  const n = 2 ** z;
  const fx = ((lon + 180) / 360) * n;
  const fy = ((1 - Math.asinh(Math.tan((clamp(lat, -85.05, 85.05) * Math.PI) / 180)) / Math.PI) / 2) * n;
  return [clamp(Math.floor(fx), 0, n - 1), clamp(Math.floor(fy), 0, n - 1), fx, fy, z];
}

const memory = new Map<string, Int16Array>();
const usage = { liveFetches: 0, offlineReads: 0, samples: 0 };
export const s3Usage = () => ({ ...usage });
export async function getS3ElevationTile(z: number, x: number, y: number): Promise<Tile> {
  const id = `${z}/${x}/${y}`;
  const cachedMem = memory.get(id);
  if (cachedMem) return { values: cachedMem, fromCache: true, sourceUrl: S3_DEM_URL(z, x, y) };

  let cachedIdb: CachedTile | undefined;
  try { cachedIdb = await (await demDb()).get('s3dem', id); } catch { /* local cache optional */ }
  if (!navigator.onLine && cachedIdb) {
    usage.offlineReads++;
    memory.set(id, cachedIdb.values);
    return { values: cachedIdb.values, fromCache: true, sourceUrl: S3_DEM_URL(z, x, y) };
  }

  try {
    const response = await fetch(S3_DEM_URL(z, x, y), { mode: 'cors', cache: 'force-cache', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Amazon S3 returned HTTP ${response.status}`);
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas unavailable to decode S3 elevation');
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const rgba = ctx.getImageData(0, 0, 256, 256).data;
    const values = new Int16Array(256 * 256);
    for (let i = 0; i < values.length; i++) {
      values[i] = Math.round(rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768);
    }
    usage.liveFetches++;
    memory.set(id, values);
    if (memory.size > 64) memory.delete(memory.keys().next().value!);
    try { await (await demDb()).put('s3dem', { id, values, saved: Date.now() }, id); } catch { /* quota full */ }
    return { values, fromCache: false, sourceUrl: S3_DEM_URL(z, x, y) };
  } catch (err) {
    if (cachedIdb) {
      memory.set(id, cachedIdb.values);
      return { values: cachedIdb.values, fromCache: true, sourceUrl: S3_DEM_URL(z, x, y) };
    }
    throw err;
  }
}

const samplePixel = (v: Int16Array, x: number, y: number) =>
  v[clamp(Math.round(y), 0, 255) * 256 + clamp(Math.round(x), 0, 255)];

export async function sampleAwsTerrain(point: Point): Promise<Terrain & { fromCache: boolean; sourceUrl: string }> {
  const [, , fx, fy, z] = tileCoords(point.lon, point.lat, 12);
  // Also decode neighboring tiles so edge pixels can compute true slope.
  const centerX = Math.floor(fx), centerY = Math.floor(fy);
  const needed = new Set<string>();
  for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
    const nx = centerX + dx, ny = centerY + dy;
    const localX = fx - nx, localY = fy - ny;
    if (localX >= -0.01 && localX <= 1.01 && localY >= -0.01 && localY <= 1.01) needed.add(`${nx},${ny}`);
  }
  const tiles = new Map<string, Tile>();
  await Promise.all([...needed].map(async s => {
    const [x, y] = s.split(',').map(Number);
    tiles.set(s, await getS3ElevationTile(z, x, y));
  }));
  const sampleGlobal = (gx: number, gy: number) => {
    const tx = Math.floor(gx), ty = Math.floor(gy), s = `${tx},${ty}`;
    const tile = tiles.get(s) || tiles.get(`${centerX},${centerY}`)!;
    return samplePixel(tile.values, (gx - tx) * 256, (gy - ty) * 256);
  };
  const latRad = (point.lat * Math.PI) / 180;
  const metresPerPixel = (40075016.6856 * Math.cos(latRad)) / (2 ** z * 256);
  // Compute elevation by bilinear interpolation in tile pixel space.
  const u = (fx - centerX) * 256, v = (fy - centerY) * 256;
  const main = tiles.get(`${centerX},${centerY}`)!;
  const u0 = clamp(Math.floor(u), 0, 254), v0 = clamp(Math.floor(v), 0, 254), du = u - u0, dv = v - v0;
  const e00 = samplePixel(main.values, u0, v0), e10 = samplePixel(main.values, u0 + 1, v0);
  const e01 = samplePixel(main.values, u0, v0 + 1), e11 = samplePixel(main.values, u0 + 1, v0 + 1);
  const elevation = Math.round((1 - dv) * ((1 - du) * e00 + du * e10) + dv * ((1 - du) * e01 + du * e11));
  const gx = centerX + u / 256, gy = centerY + v / 256;
  const dEast = (sampleGlobal(gx + 1 / 256, gy) - sampleGlobal(gx - 1 / 256, gy)) / (2 * metresPerPixel);
  const dSouth = (sampleGlobal(gx, gy + 1 / 256) - sampleGlobal(gx, gy - 1 / 256)) / (2 * metresPerPixel);
  const slope = Math.round((Math.atan(Math.hypot(dEast, dSouth)) * 180) / Math.PI);
  const aspect = Math.round(wrap((Math.atan2(-dEast, dSouth) * 180) / Math.PI)) % 360;
  usage.samples++;
  return { elevation, slope, aspect, fromCache: main.fromCache, sourceUrl: main.sourceUrl };
}
