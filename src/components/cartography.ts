import {
  type Area,
  type Pack,
  type Point,
  type Prefs,
  type XY,
  toLocal,
  fromLocal,
  factor,
  W,
  H,
  clamp,
  elevation,
  metres,
} from '@/lib/trail';
export type View = { w: number; h: number; x: number; y: number; s: number };
export function project(v: View, area: Area, p: Point): XY {
  const [u, w] = toLocal(p, area);
  return [u * v.s + v.x, w * v.s + v.y];
}
export function unproject(v: View, area: Area, x: number, y: number) {
  return fromLocal((x - v.x) / v.s, (y - v.y) / v.s, area);
}
export const zoomLevel = (s: number, a: Area) => Math.log2((s * factor(a)) / 512);
export function limit(v: View): View {
  const s = clamp(v.s, Math.max(v.w / W, v.h / H), 14);
  return { ...v, s, x: clamp(v.x, v.w - W * s, 0), y: clamp(v.y, v.h - H * s, 0) };
}
export function initialView(w: number, h: number, area: Area, p: Point, training: boolean): View {
  const phone = w < 761,
    offset = phone ? 0 : Math.min(Math.max(w * 0.094, 117), 135);
  const scale = phone
    ? Math.min((w - 74) / 502, h / 630)
    : Math.min(w < 1120 ? (w - 385) / 710 : (w - 365) / 680, h / 550);
  const s = Math.max(w / W, h / H, scale);
  let u = W / 2,
    v = H / 2;
  if (area.id === 'sahale' && training) {
    u = phone ? 655 : 680;
    v = 512;
  } else if (!training && Math.abs(p.lon - area.lon) < 0.12) [u, v] = toLocal(p, area);
  const anchor = phone ? (h - 68) * 0.536 : h * 0.465;
  return limit({ w, h, s, x: w * 0.5 + offset - u * s, y: anchor - v * s });
}
export function pathBank(pack: Pack) {
  const minor = new Path2D(),
    major = new Path2D(),
    trail = new Path2D(),
    road = new Path2D();
  const add = (p: Path2D, a: number[], i: number) => {
    p.moveTo(a[i] / 4, a[i + 1] / 4);
    for (let j = i + 2; j < a.length; j += 2) p.lineTo(a[j] / 4, a[j + 1] / 4);
  };
  for (const line of pack.vectors.contours) add(line[0] % 200 === 0 ? major : minor, line, 1);
  for (const line of pack.vectors.trails) add(trail, line, 0);
  for (const line of pack.vectors.roads) add(road, line, 0);
  return { minor, major, trail, road };
}
export function slopeLayer(pack: Pack) {
  const element = document.createElement('canvas');
  element.width = 700;
  element.height = 544;
  const ctx = element.getContext('2d')!;
  const image = ctx.createImageData(700, 544),
    data = image.data,
    d = pack.grid;
  for (let i = 701; i < d.length - 701; i++) {
    const slope =
      (Math.atan(Math.hypot(d[i + 1] - d[i - 1], d[i + 700] - d[i - 700]) / (4 * metres)) * 180) / Math.PI;
    if (slope < 25) continue;
    data.set(
      slope < 30
        ? [255, 221, 39, 100]
        : slope < 35
          ? [255, 156, 12, 138]
          : slope < 40
            ? [244, 87, 41, 152]
            : [211, 44, 86, 162],
      4 * i,
    );
  }
  ctx.putImageData(image, 0, 0);
  return element;
}
export function paint(
  canvas: HTMLCanvasElement,
  v: View,
  pack: Pack,
  bank: ReturnType<typeof pathBank>,
  slope: HTMLCanvasElement | null,
  prefs: Prefs,
) {
  const dpr = clamp(window.devicePixelRatio || 1, 1, 2.5),
    ctx = canvas.getContext('2d');
  if (!ctx || !v.w || !v.h) return;
  const { x, y, s } = v,
    V = pack.vectors;
  if (canvas.width !== Math.round(v.w * dpr) || canvas.height !== Math.round(v.h * dpr)) {
    canvas.width = Math.round(v.w * dpr);
    canvas.height = Math.round(v.h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, v.w, v.h);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  if (slope) ctx.drawImage(slope, 0, 0, W, H);
  function ink(p: Path2D, color: string, width: number, dash: number[] = []) {
    if (!ctx) return;
    ctx.setLineDash(dash.map((k) => k / s));
    ctx.strokeStyle = color;
    ctx.lineWidth = width / s;
    ctx.stroke(p);
  }
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (prefs.overlay !== 'relief') {
    ink(bank.minor, 'rgba(122,101,83,.30)', clamp(0.55 * s, 0.45, 1.05));
    ink(bank.major, 'rgba(124,99,74,.48)', clamp(0.86 * s, 0.7, 1.55));
  }
  if (prefs.routes) {
    ink(bank.trail, 'rgba(255,255,255,.52)', 2.6);
    ink(bank.trail, 'rgba(135,83,56,.83)', 1.35, [4, 4]);
    ink(bank.road, '#968f7e', 3.6);
    ink(bank.road, '#fff9e7', 2.1);
  }
  ctx.restore();
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (!prefs.labels) return;
  const mobile = v.w < 761;
  const font = '"Inter Variable", Arial, sans-serif';
  function text(
    u: number,
    w: number,
    label: string,
    style: string,
    color: string,
    angle = 0,
    halo = 3,
    offset: XY = [0, 0],
    opacity = 0.92,
  ) {
    if (!ctx) return;
    const a = x + s * u + offset[0],
      b = y + s * w + offset[1];
    const extent = label.length * 3.3;
    if (a < extent || a > v.w - extent || b < 10 || b > v.h - 10) return;
    if (
      !mobile &&
      ((a - extent < (v.w > 1320 ? 375 : v.w < 970 ? 294 : 345) && b < 600) ||
        (a + extent > v.w - 80 && Math.abs(b - v.h * 0.53) < 120))
    )
      return;
    if (!mobile && ((a + extent > v.w - 167 && b < 201) || (a - extent < 278 && b > v.h - 70))) return;
    if (mobile && ((a - extent < 110 && b < 137) || b > v.h - 82)) return;
    if (
      pack?.area.id === 'sahale' &&
      /^\d+$/.test(label) &&
      Math.abs(u - 918) * s < 90 &&
      Math.abs(w - 335) * s < 75
    )
      return;
    ctx.save();
    ctx.translate(a, b);
    ctx.rotate((Math.PI * angle) / 180);
    ctx.font = style;
    ctx.lineWidth = halo;
    ctx.strokeStyle = `rgba(255,255,253,${opacity})`;
    ctx.fillStyle = color;
    ctx.strokeText(label, 0, 0);
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }
  if (prefs.overlay !== 'relief')
    for (const [u, w, angle, level] of V.numbers) {
      if (s < 1 && level % 400 !== 0) continue;
      text(
        u,
        w,
        elevation(level, prefs.imperial).replace(',', ''),
        `500 ${s < 1.1 ? 9 : 10.5}px ${font}`,
        '#8b735d',
        angle,
        2,
        [0, 0],
        0.7,
      );
    }
  const title = `650 ${mobile ? 12 : 14}px ${font}`,
    small = `540 ${mobile ? 10 : 12}px ${font}`;
  const inkDark = '#394549',
    inkBlue = '#307599';
  function peak(u: number, w: number, name: string, ele: string) {
    if (y + s * w < 26 || y + s * w > v.h - 32) return;
    const offY = mobile ? -13 : -15;
    text(u, w, '▲', `700 13px ${font}`, inkDark, 0, 2.8, [0, offY]);
    text(u, w, name, title, inkDark, 0, 3.5, [0, 2]);
    if (ele)
      text(
        u,
        w,
        `${elevation(Number(ele), prefs.imperial)} ${prefs.imperial ? 'ft' : 'm'}`,
        small,
        inkDark,
        0,
        3,
        [0, 18],
      );
  }
  if (pack.area.id === 'sahale') {
    if (s > 0.78) {
      peak(930, 260, 'Boston Peak', '2711');
      peak(420, 814, 'Cascade Peak', '2250');
      peak(278, 789, 'Johannesburg Mtn', '2469');
      peak(493, 855, 'The Triplets', '2159');
      peak(649, 980, 'Mix-up Peak', '2204');
      peak(876, 175, 'Sharkfin Tower', '');
      peak(1268, 279, 'Horseshoe Peak', '2585');
      text(530, 352, 'Boston Basin', `italic 600 14px ${font}`, '#556862', -21, 3);
      text(345, 442, 'Cascade River', `italic 550 13px ${font}`, inkBlue, 38, 2.8);
      text(1068, 666, 'Doubtful Creek', `italic 550 13px ${font}`, inkBlue, 11, 2.8);
      text(1052, 362, 'Davenport Glacier', `italic 500 14px ${font}`, '#587590', -25, 3);
      text(579, 674, 'Cascade Pass Trail', `500 11px ${font}`, '#835941', 13, 3);
      if (s > 1.07) text(623, 409, 'Boston Creek', `italic 500 12px ${font}`, inkBlue, 0, 3);
      if (s > 1.55) text(787, 521, 'Sahale Arm', `650 13px ${font}`, inkDark, -39, 3);
    }
    text(720, 319, 'Quien Sabe Glacier', `italic 500 ${mobile ? 11 : 14}px ${font}`, '#5d7891', -16, 3);
    text(666, 721, 'Cascade Pass', title, inkDark, 0, 3.6);
    text(
      666,
      721,
      `${elevation(1643, prefs.imperial)} ${prefs.imperial ? 'ft' : 'm'}`,
      small,
      inkDark,
      0,
      3,
      [0, 16],
    );
    text(793, 635, 'Doubtful Lake', `italic 600 ${mobile ? 12 : 14}px ${font}`, inkBlue, 0, 3.3, [
      0,
      Math.min(115, 31 * s + 10),
    ]);
  } else {
    const occupied: XY[] = [];
    for (const [u, w, name, ele] of V.labels) {
      if (occupied.some(([a, b]) => Math.abs(u - a) * s < 135 && Math.abs(w - b) * s < 55)) continue;
      peak(u, w, name, ele);
      occupied.push([u, w]);
    }
  }
}
