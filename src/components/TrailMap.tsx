import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type CSSProperties,
} from 'react';
import type { Map as MapLibre } from 'maplibre-gl';
import {
  Flag,
  Tent,
  Droplets,
  MapPin,
  PawPrint,
  Navigation2,
  TriangleAlert,
  Info,
  Download,
  MountainSnow,
} from 'lucide-react';
import { type Controller } from '@/lib/use-trail';
import { type Point, type XY, W, H, clamp, contains, factor, metres, altitude, toLocal } from '@/lib/trail';
import {
  type View,
  initialView,
  project,
  unproject,
  zoomLevel,
  limit,
  paint,
  pathBank,
  slopeLayer,
} from './cartography';

let canUseGL: boolean | undefined;
function supportsHardwareRenderer() {
  if (canUseGL !== undefined) return canUseGL;
  const probe = document
    .createElement('canvas')
    .getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  if (!probe) return (canUseGL = false);
  const info = probe.getExtension('WEBGL_debug_renderer_info');
  const renderer = info ? String(probe.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  canUseGL =
    !/swiftshader|llvmpipe|software/i.test(renderer) && probe.getParameter(probe.MAX_TEXTURE_SIZE) >= 4200;
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  return canUseGL;
}
const blank: View = { w: 0, h: 0, s: 1, x: 0, y: 0 };
const styleAt = ([x, y]: XY): CSSProperties => ({ left: x, top: y });

export default function TrailMap({ c }: { c: Controller }) {
  const { area, pack, t, camera, prefs } = c;
  const frame = useRef<HTMLDivElement>(null),
    host = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const gl = useRef<MapLibre | null>(null),
    [showGL, setShowGL] = useState(false);
  const [v, render] = useState<View>(blank),
    view = useRef(v);
  const [url, setUrl] = useState('');
  const touch = useRef<{ px: number; py: number; x: number; y: number; time: number } | null>(null);
  const start = useRef(t),
    following = useRef(false);
  const fingers = useRef(new Map<number, XY>());
  const pinch = useRef<{ u: number; r: number; span: number; s: number } | null>(null);
  function pinchMetrics() {
    const [[a, b], [d, e]] = Array.from(fingers.current.values());
    const rect = frame.current!.getBoundingClientRect();
    return {
      x: (a + d) / 2 - rect.left,
      y: (b + e) / 2 - rect.top,
      span: Math.max(1, Math.hypot(a - d, b - e)),
    };
  }
  useLayoutEffect(() => {
    start.current = t;
  }, [t]);
  const bank = useMemo(() => (typeof Path2D !== 'undefined' && pack ? pathBank(pack) : null), [pack]);
  const slope = useMemo(
    () => (pack && prefs.overlay === 'slope' ? slopeLayer(pack) : null),
    [pack, prefs.overlay],
  );
  function draw(next: View) {
    view.current = next;
    render(next);
  }
  useLayoutEffect(() => {
    const root = frame.current!;
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = root;
      const old = view.current;
      if (!w || !h || (w === old.w && h === old.h)) return;
      const next = initialView(w, h, area, start.current.location, start.current.simulated);
      draw(next);
      if (gl.current) {
        const at = unproject(next, area, w / 2, h / 2);
        gl.current.resize();
        gl.current.jumpTo({ zoom: zoomLevel(next.s, area), center: [at.lon, at.lat] });
      }
    };
    view.current = blank;
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    return () => observer.disconnect();
  }, [area]);
  useEffect(() => {
    if (!pack || !host.current || !area || !c.ready) return;
    const image = URL.createObjectURL(pack.image);
    setUrl(image);
    let alive = true;
    const [west, south, east, north] = pack.vectors.bounds;
    if (supportsHardwareRenderer())
      void import('maplibre-gl')
        .then(({ Map }) => {
          if (!alive || !host.current) return;
          const view0 = view.current;
          const at = unproject(view0, area, view0.w / 2, view0.h / 2);
          const map = new Map({
            container: host.current,
            attributionControl: false,
            dragRotate: false,
            touchPitch: false,
            pitchWithRotate: false,
            center: [at.lon, at.lat],
            zoom: zoomLevel(view0.s, area),
            maxZoom: zoomLevel(14, area),
            maxBounds: [west, south, east, north],
            fadeDuration: 0,
            renderWorldCopies: false,
            trackResize: false,
            style: {
              version: 8,
              sources: {
                relief: {
                  type: 'image',
                  url: image,
                  coordinates: [
                    [west, north],
                    [east, north],
                    [east, south],
                    [west, south],
                  ],
                },
              },
              layers: [
                { type: 'raster', id: 'hillshade', source: 'relief', paint: { 'raster-fade-duration': 0 } },
              ],
            },
          });
          gl.current = map;
          map.touchZoomRotate.disableRotation();
          map.keyboard.disableRotation();
          const sync = () => {
            if (!alive) return;
            const { w, h } = view.current,
              pos = map.getCenter();
            const [u, r] = toLocal({ lon: pos.lng, lat: pos.lat }, area),
              s = (512 * 2 ** map.getZoom()) / factor(area);
            draw({ w, h, x: w / 2 - u * s, y: h / 2 - r * s, s });
          };
          map.on('move', sync);
          map.on('load', () => {
            sync();
            if (alive) setShowGL(true);
          });
          map.on('error', () => {
            if (alive) setShowGL(false);
          });
          map.on('webglcontextlost', () => {
            if (alive) setShowGL(false);
          });
        })
        .catch(() => {
          if (alive) setShowGL(false);
        });
    return () => {
      alive = false;
      gl.current?.remove();
      gl.current = null;
      setShowGL(false);
      setUrl('');
      URL.revokeObjectURL(image);
    };
  }, [pack, area, c.ready]);
  useEffect(() => {
    const prev = view.current,
      { w, h } = prev;
    if (!w || !h) return;
    let next: View;
    if (camera.fit || camera.center) following.current = !!camera.follow;
    if (camera.fit) next = initialView(w, h, area, start.current.location, start.current.simulated);
    else {
      const s = clamp(
        camera.center ? (camera.zoom ?? prev.s) : prev.s * (camera.zoom ?? 1),
        Math.max(w / W, h / H),
        14,
      );
      const gutter = w > 760 ? Math.min(130, w * 0.09) : 0;
      const targetX = w / 2 + gutter,
        targetY = h / 2 - (w < 761 ? 35 : 0);
      const [u, r] = camera.center
        ? toLocal(camera.center, area)
        : [(targetX - prev.x) / prev.s, (targetY - prev.y) / prev.s];
      next = limit({ w, h, x: targetX - u * s, y: targetY - r * s, s });
    }
    const center = unproject(next, area, w / 2, h / 2);
    if (gl.current)
      gl.current.easeTo({ center: [center.lon, center.lat], zoom: zoomLevel(next.s, area), duration: 320 });
    else draw(next);
  }, [camera, area]);
  useEffect(() => {
    if (!following.current || !contains(area, t.location)) return;
    const current = view.current,
      { w, h, s } = current;
    const [u, r] = toLocal(t.location, area);
    const next = limit({
      ...current,
      x: w / 2 + (w > 760 ? Math.min(130, w * 0.09) : 0) - u * s,
      y: h / 2 - (w < 761 ? 35 : 0) - r * s,
    });
    if (Math.hypot(next.x - current.x, next.y - current.y) < 1) return;
    const center = unproject(next, area, w / 2, h / 2);
    if (gl.current) gl.current.easeTo({ center: [center.lon, center.lat], duration: 210 });
    else draw(next);
  }, [t.location, area]);
  useLayoutEffect(() => {
    if (pack && bank && canvas.current) paint(canvas.current, v, pack, bank, slope, prefs);
    else canvas.current?.getContext('2d')?.clearRect(0, 0, canvas.current.width, canvas.current.height);
  }, [v, pack, bank, prefs, slope]);
  useEffect(() => {
    const el = frame.current!;
    const wheel = (e: WheelEvent) => {
      if (gl.current) return;
      e.preventDefault();
      const p = view.current,
        rect = el.getBoundingClientRect(),
        x = e.clientX - rect.left,
        y = e.clientY - rect.top;
      const s = clamp(p.s * Math.exp(-e.deltaY * 0.0018), Math.max(p.w / W, p.h / H), 14);
      draw(limit({ ...p, s, x: x - ((x - p.x) * s) / p.s, y: y - ((y - p.y) * s) / p.s }));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  function pointerStart(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    following.current = false;
    if (!gl.current) {
      e.currentTarget.setPointerCapture(e.pointerId);
      fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
      if (fingers.current.size === 2) {
        const { x, y, span } = pinchMetrics();
        pinch.current = { u: (x - v.x) / v.s, r: (y - v.y) / v.s, span, s: v.s };
        touch.current = null;
        return;
      }
    }
    if (!e.isPrimary) {
      touch.current = null;
      return;
    }
    touch.current = { px: e.clientX, py: e.clientY, x: v.x, y: v.y, time: performance.now() };
  }
  function move(e: PointerEvent) {
    if (gl.current) return;
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch.current && fingers.current.size > 1) {
      const a = pinch.current,
        { x, y, span } = pinchMetrics(),
        old = view.current;
      const s = clamp((a.s * span) / a.span, Math.max(old.w / W, old.h / H), 14);
      draw(limit({ ...old, x: x - a.u * s, y: y - a.r * s, s }));
      return;
    }
    const p = touch.current;
    if (!p) return;
    draw(limit({ ...view.current, x: p.x + e.clientX - p.px, y: p.y + e.clientY - p.py }));
  }
  function end(e: PointerEvent) {
    fingers.current.delete(e.pointerId);
    pinch.current = null;
    const p = touch.current;
    touch.current = null;
    if (!p || Math.hypot(e.clientX - p.px, e.clientY - p.py) > 7) return;
    const bounds = e.currentTarget.getBoundingClientRect();
    c.mapClick(
      unproject(view.current, area, e.clientX - bounds.left, e.clientY - bounds.top),
      performance.now() - p.time > 520 || e.button === 2,
    );
  }
  const where = (p: Point) => project(v, area, p);
  const dot = where(t.location),
    origin = t.track[0] ?? t.location,
    dest = t.ahead.at(-1);
  const trail = t.back === null ? t.track : [...t.track.slice(0, t.back + 1), t.location];
  const line = (points: Point[]) =>
    points
      .map((p) => {
        const [a, b] = where(p);
        return `${a.toFixed(1)},${b.toFixed(1)}`;
      })
      .join(' ');
  const active = contains(area, t.location),
    mobile = v.w < 761;
  const scaleMeters = (metres / v.s) * (c.imp ? 3.28084 : 1);
  const base =
    [5, 10, 20, 50, 100, 200, 300, 500, 1000, 2000, 5000]
      .filter((u) => u / scaleMeters <= (mobile ? 60 : 110))
      .at(-1) ?? 5;
  const markers = [...c.peers].filter((b) => contains(area, b));
  const clusters: (typeof markers)[] = [];
  for (const person of markers) {
    const [x, y] = where(person);
    const cluster = clusters.find(([p]) => {
      const [a, b] = where(p);
      return Math.hypot(x - a, y - b) < 46;
    });
    if (cluster) cluster.push(person);
    else clusters.push([person]);
  }
  return (
    <div
      ref={frame}
      className={'trail-map' + (c.pick ? ' choosing' : '') + (!pack && area.custom ? ' blank-terrain' : '')}
      aria-label="Topographic navigation map"
      onPointerDownCapture={pointerStart}
      onPointerMoveCapture={move}
      onPointerUpCapture={end}
      onPointerCancel={() => {
        touch.current = null;
        pinch.current = null;
        fingers.current.clear();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="relief"
        style={{
          width: W,
          height: H,
          transform: `translate(${v.x}px,${v.y}px) scale(${v.s})`,
          backgroundImage: url
            ? `url(${url})`
            : area.custom || !c.ready || !c.online
              ? 'none'
              : `url(/topo/${area.id}/relief.webp)`,
        }}
      />
      <div ref={host} className="gl-camera" style={{ opacity: showGL ? 1 : 0 }} />
      <canvas ref={canvas} className="vector-lines" />
      {!!v.w && (
        <>
          <svg className="gps-lines" width={v.w} height={v.h} aria-hidden="true">
            {prefs.routes && !!t.ahead.length && t.back === null && (
              <g className="expected-line" strokeLinejoin="round" strokeLinecap="round" fill="none">
                <polyline
                  points={line([t.location, ...t.ahead])}
                  stroke="#ffffff"
                  strokeOpacity=".85"
                  strokeWidth="7.5"
                />
                <polyline
                  points={line([t.location, ...t.ahead])}
                  stroke="#1577ef"
                  strokeWidth="4.8"
                  strokeDasharray="8 10"
                />
              </g>
            )}
            {t.back !== null && (
              <polyline
                fill="none"
                points={line(t.track)}
                stroke="#457787"
                strokeDasharray="6 6"
                strokeWidth={3}
              />
            )}
            <g fill="none" strokeLinejoin="round" strokeLinecap="round" className="recorded-line">
              <polyline points={line(trail)} stroke="#fff" strokeWidth={mobile ? 7 : 9} />
              <polyline
                points={line(trail)}
                stroke={t.back === null ? '#1479fa' : '#008869'}
                strokeWidth={mobile ? 4.6 : 6}
              />
            </g>
            {trail.length > 8 &&
              [0.23, 0.49, 0.73].map((f) => {
                const [cx, cy] = where(trail[Math.round(trail.length * f)]);
                return (
                  <circle
                    key={f}
                    cx={cx}
                    cy={cy}
                    r={mobile ? 4 : 5.4}
                    stroke={t.back === null ? '#1677f3' : '#008869'}
                    strokeWidth={3}
                    fill="#fff"
                  />
                );
              })}
          </svg>
          {t.track.length > 1 && contains(area, origin) && (
            <button
              title="Trip start"
              className="map-marker origin"
              style={styleAt(where(origin))}
              onClick={() => c.open('position', 'start', origin)}
            >
              <Tent size={21} strokeWidth={2.2} />
              <span>Start</span>
            </button>
          )}
          {dest && prefs.routes && t.back === null && contains(area, dest) && (
            <button
              title="Sahale Mountain"
              className="map-marker summit"
              style={styleAt(where(dest))}
              onClick={() => c.open('position', 'end', dest)}
            >
              <Flag size={19} fill="currentColor" />
              <span style={!mobile ? { left: Math.min(-1, v.w - where(dest)[0] - 114) } : undefined}>
                Sahale Mountain<small>{altitude(2646, c.imp)}</small>
              </span>
            </button>
          )}
          {prefs.hazards &&
            c.hazards
              .filter((h) => {
                const [x, y] = where(h);
                return (
                  contains(area, h) &&
                  (!h.id.startsWith('sample-') || (x > 19 && y > 19 && x < v.w - 19 && y < v.h - 19))
                );
              })
              .map((h) => (
                <button
                  key={h.id}
                  title={h.description}
                  aria-label={`${h.type.toLowerCase()} hazard: ${h.description}`}
                  className={
                    'map-marker alert-marker ' +
                    h.type +
                    (Math.hypot(...difference(where(h), dot)) < 40 ? ' offset-marker' : '')
                  }
                  style={styleAt(where(h))}
                  onClick={() => c.open('hazard', h.id)}
                >
                  {h.type === 'WILDLIFE' ? (
                    <PawPrint size={22} />
                  ) : (
                    <>
                      <TriangleAlert className="alert-back" size={39} fill="#fff" strokeWidth={3.4} />
                      <TriangleAlert size={35} fill="currentColor" strokeWidth={1.7} />
                    </>
                  )}
                </button>
              ))}
          {t.pins.map((p) => {
            const Icon = { pin: MapPin, flag: Flag, camp: Tent, water: Droplets }[p.kind];
            return (
              <button
                key={p.id}
                title={p.name}
                className={
                  'map-marker personal' +
                  (Math.hypot(...difference(where(p), dot)) < 38 ? ' offset-marker' : '')
                }
                style={styleAt(where(p))}
                onClick={() => c.open('pin', p.id)}
              >
                <Icon size={19} />
                <span>{p.name}</span>
              </button>
            );
          })}
          {prefs.buddies &&
            clusters.map((group) => {
              const b = group[0];
              return (
                <button
                  key={b.id}
                  className="map-marker buddy"
                  style={styleAt(where(b))}
                  aria-label={group.length > 1 ? `${group.length} buddies` : b.name}
                  onClick={() => (group.length > 1 ? c.open('buddies') : c.open('buddy', b.id))}
                >
                  {group.length > 1 ? (
                    <strong>{group.length}</strong>
                  ) : (
                    <>
                      <div
                        className="buddy-photo"
                        style={{ backgroundImage: b.photo ? `url(${b.photo})` : 'none' }}
                      >
                        {!b.photo && b.name[0]}
                      </div>
                      <i className={b.status === 'SOS' ? 'distress' : ''} />
                      <span>{b.name.split(' ')[0]}</span>
                    </>
                  )}
                </button>
              );
            })}
          {active && (
            <button
              className={'map-marker my-position' + (c.weak ? ' estimated' : '')}
              style={styleAt(dot)}
              aria-label="My position"
              onClick={() => c.open('position', 'me', t.location)}
            >
              {c.hasHeading ? (
                <div className="orientation" style={{ transform: `rotate(${c.sensors.heading}deg)` }}>
                  <i />
                  <Navigation2 size={27} fill="white" strokeWidth={2.2} />
                </div>
              ) : (
                <span className="unknown-heading" />
              )}
            </button>
          )}
          <div className="map-credits">
            <span className="scale" style={{ width: base / scaleMeters }}>
              {base} {c.imp ? 'ft' : 'm'}
            </span>
            <button onClick={() => c.open('credits')} aria-label="Map credits">
              <Info size={13} />
              <span>{area.custom ? 'USGS' : '© OpenStreetMap · USGS'}</span>
            </button>
          </div>
          {area.custom && !pack && (
            <button className="missing-terrain map-callout" onClick={() => c.open('custom')}>
              <Download size={16} />
              {c.download ? `Saving map · ${c.download.percent}%` : 'No terrain · Download area'}
            </button>
          )}
          {!active && (
            <button className="map-callout" onClick={() => c.focus()}>
              <MountainSnow size={17} /> {area.name} · Return to trip
            </button>
          )}
          {prefs.overlay === 'slope' && (
            <div className="slope-key">
              {['25–30°', '30–35°', '35–40°', '40°+'].map((n, i) => (
                <span key={i}>
                  <i />
                  {n}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
const difference = ([a, b]: XY, [x, y]: XY): XY => [a - x, b - y];
