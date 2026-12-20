import { contours } from 'd3-contour';
import {
  type Pack,
  type Vectors,
  type Point,
  fromLocal,
  mercator,
  metres,
  H,
  W,
  uid,
  clamp,
} from './trail';

// A 9 x 7 km untiled download is assembled from a bounded set of public AWS
// Terrarium tiles. Nothing leaves the device other than the requested tile indices.
export async function buildArea(center: Point, name: string, progress: (n: number) => void): Promise<Pack> {
  if (Math.abs(center.lat) > 78 || Math.abs(center.lon) > 179.7)
    throw Error('Choose a center between 78° S and 78° N away from the date line.');
  const nw = fromLocal(0, 0, center),
    se = fromLocal(W, H, center);
  const [x0, y0] = mercator(nw),
    [x1, y1] = mercator(se);
  const z = Math.min(14, Math.floor(Math.log2(5 / (x1 - x0)))),
    n = 2 ** z;
  const tx = Math.floor(x0 * n),
    ty = Math.floor(y0 * n);
  const tiles: [number, number][] = [];
  for (let x = tx; x < x1 * n; x++) for (let y = ty; y < y1 * n; y++) tiles.push([x, y]);
  const canvas = document.createElement('canvas');
  canvas.width = 256 * (Math.ceil(x1 * n) - tx);
  canvas.height = 256 * (Math.ceil(y1 * n) - ty);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  let done = 0;
  for (let i = 0; i < tiles.length; i += 4) {
    await Promise.all(
      tiles.slice(i, i + 4).map(async ([x, y]) => {
        let res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, { mode: 'cors', signal: AbortSignal.timeout(20000) });
      if (!res.ok) res = await fetch(`/api/terrain?z=${z}&x=${x}&y=${y}`, { signal: AbortSignal.timeout(20000) });
        if (!res.ok)
          throw Error('Could not download all terrain tiles. Check your connection and try again.');
        const tile = await createImageBitmap(await res.blob());
        g.drawImage(tile, (x - tx) * 256, (y - ty) * 256);
        tile.close();
        progress(Math.round((75 * ++done) / tiles.length));
      }),
    );
  }
  const source = g.getImageData(0, 0, canvas.width, canvas.height).data;
  function height(x: number, y: number) {
    const k = (clamp(y, 0, canvas.height - 1) * canvas.width + clamp(x, 0, canvas.width - 1)) * 4;
    return source[k] * 256 + source[k + 1] + source[k + 2] / 256 - 32768;
  }
  const w = 700,
    h = 544,
    grid = new Int16Array(w * h);
  let lo = 9000,
    hi = -9000;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = ((x0 + ((x1 - x0) * (i + 0.5)) / w) * n - tx) * 256 - 0.5,
        y = ((y0 + ((y1 - y0) * (j + 0.5)) / h) * n - ty) * 256 - 0.5;
      const u = Math.floor(x),
        v = Math.floor(y),
        a = x - u,
        b = y - v;
      const m = Math.round(
        (1 - b) * ((1 - a) * height(u, v) + a * height(u + 1, v)) +
          b * ((1 - a) * height(u, v + 1) + a * height(u + 1, v + 1)),
      );
      lo = Math.min(lo, m);
      hi = Math.max(hi, m);
      grid[j * w + i] = m;
    }
  progress(80);
  canvas.width = w;
  canvas.height = h;
  const pixels = g.createImageData(w, h),
    p = pixels.data;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i,
        z = grid[k];
      const x = (grid[k + (i < w - 1 ? 1 : 0)] - grid[k - (i ? 1 : 0)]) / (4 * metres),
        y = (grid[k + (j < h - 1 ? w : 0)] - grid[k - (j ? w : 0)]) / (4 * metres);
      const light = (0.85 * x + 0.61 * y + 0.87) / Math.sqrt(1 + x * x + y * y),
        shade = clamp((1.12 - light) / 1.72, 0, 1);
      const tree = clamp((lo + (hi - lo) * 0.47 - z) / 150, 0, 1);
      p[4 * k] = 252 - 125 * shade - 43 * tree;
      p[4 * k + 1] = 252 - 106 * shade - 18 * tree;
      p[4 * k + 2] = 251 - 85 * shade - 38 * tree;
      p[4 * k + 3] = 255;
    }
  g.putImageData(pixels, 0, 0);
  const image = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error('Cannot render this area.'))),
      'image/webp',
      0.93,
    ),
  );
  const v: Vectors = {
    bounds: [nw.lon, se.lat, se.lon, nw.lat],
    contours: [],
    trails: [],
    roads: [],
    labels: [],
    numbers: [],
  };
  const step = hi - lo < 500 ? 10 : 40,
    levels = [];
  for (let level = Math.ceil(lo / step) * step; level < hi; level += step) levels.push(level);
  for (const polygon of contours().size([w, h]).thresholds(levels)(Array.from(grid))) {
    for (const rings of polygon.coordinates)
      for (const line of rings) {
        let seg = [polygon.value];
        for (const [x, y] of line) {
          if (x < 0.6 || y < 0.6 || x > w - 0.6 || y > h - 0.6) {
            if (seg.length > 12) v.contours.push(seg);
            seg = [polygon.value];
            continue;
          }
          seg.push(Math.round(x * 8), Math.round(y * 8));
        }
        if (seg.length > 12) v.contours.push(seg);
        if (seg.length > 300 && polygon.value % (5 * step) === 0)
          v.numbers.push([seg[151] / 4, seg[152] / 4, 0, polygon.value]);
      }
  }
  progress(97);
  return {
    image,
    vectors: v,
    grid,
    area: {
      id: uid(),
      ...center,
      name,
      location: 'Custom terrain',
      bytes: grid.byteLength + image.size + JSON.stringify(v).length,
      custom: true,
    },
  };
}
