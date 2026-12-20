import { useState, type CSSProperties, type PointerEvent } from 'react';
import {
  Map as MapIcon,
  ShieldCheck,
  Users,
  Download,
  Settings,
  Satellite,
  Radio,
  WifiOff,
  Ellipsis,
  MapPin,
  Route,
  Clock3,
  Mountain,
  TrendingUp,
  Pause,
  Play,
  Undo2,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  TriangleAlert,
  Timer,
  Layers,
  Plus,
  Minus,
  LocateFixed,
  MapPinPlus,
  Volume2,
  Copy,
  Crosshair,
  Check,
  Maximize,
  Minimize,
  X,
  Footprints,
  Navigation2,
  ArrowDownUp,
  Flag,
  VolumeX,
  Siren,
  AudioLines,
  CheckCheck,
  CirclePause,
  type LucideIcon,
} from 'lucide-react';
import type { Controller } from '@/lib/use-trail';
import {
  type Panel,
  type Trip,
  altitude,
  clock,
  coords,
  direction,
  duration,
  elapsed,
  elevation,
  grace,
  lengthInUnits,
  lengthLabel,
  riskNames,
  stats,
} from '@/lib/trail';

type WithController = { c: Controller };
const tabs: [Panel | 'map', string, LucideIcon][] = [
  ['map', 'Map', MapIcon],
  ['offline', 'Offline maps', Download],
  ['buddies', 'Buddies', Users],
  ['safety', 'Safety', ShieldCheck],
];
export function Brand() {
  return (
    <div className="brand">
      <svg width="43" height="37" viewBox="0 0 48 39" fill="currentColor" aria-hidden="true">
        <path d="M0 36 19 3.1a1.45 1.45 0 0 1 2.5 0l6.22 10.77-4.09 7.04-3.42-5.99L8.1 36H0Zm13.4 0 18.1-31.3a1.3 1.3 0 0 1 2.27.04L48 36h-8.25L32 18.4l-6.8 12 7.8-2.78L35.8 36H13.4Z" />
      </svg>
      <span>TrailCompass</span>
    </div>
  );
}
export function Header({ c }: WithController) {
  const { t, weak, sensors, battery } = c;
  return (
    <header className="topbar">
      <Brand />
      <nav className="nav-tabs" aria-label="Primary">
        {tabs.map(([key, label, Icon]) => {
          const active =
            c.sheet?.kind === key || (key === 'map' && !tabs.some(([p]) => p === c.sheet?.kind));
          return (
            <button
              key={key}
              onClick={() => (key === 'map' ? void c.home() : c.open(key))}
              className={active ? 'active' : ''}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={19} strokeWidth={1.95} />
              <span>{label}</span>
              {key === 'safety' && (c.overdue || t.plan.beacon) && <i className="urgent-dot" />}
            </button>
          );
        })}
      </nav>
      <div className="device-info">
        <button
          className={'gps ' + (weak || !c.online ? 'degraded' : '')}
          onClick={() => c.open('sensors')}
          title="Position and sensor status"
        >
          {!c.online ? <WifiOff size={19} /> : weak ? <Footprints size={19} /> : <Satellite size={19} />}
          <span>
            {!c.online ? (
              'Offline'
            ) : weak ? (
              'Dead reckoning'
            ) : t.simulated ? (
              <span>
                Demo<span className="gps-word"> GPS</span>
              </span>
            ) : sensors.compass ? (
              'Fused GPS'
            ) : (
              'GPS'
            )}
            {!weak && c.online && <b>±{altitude(t.location.accuracy, c.imp)}</b>}
          </span>
        </button>
        <button className="battery-level" onClick={() => c.open('sensors')} title="Battery level">
          <svg width="26" height="15" viewBox="0 0 26 15" fill="none" aria-hidden="true">
            <rect
              x=".8"
              y="1.1"
              width="21.5"
              height="12.8"
              rx="3.2"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <rect
              x="3"
              y="3.4"
              width={Math.max(battery, 0) * 0.17}
              height="8.2"
              rx="1.3"
              fill={battery < 20 ? '#ffae57' : 'currentColor'}
            />
            <path d="M24 5v5c2 0 2-5 0-5" fill="currentColor" />
          </svg>
          {battery < 0 ? '—' : battery + '%'}
        </button>
        <div className="top-divider" />
        <button
          className="gear icon-button"
          onClick={() => c.open('settings')}
          title="Settings"
          aria-label="Settings"
        >
          <Settings size={21} />
        </button>
        <button
          className={'sos-button' + (t.plan.beacon ? ' broadcasting' : '')}
          onClick={() => c.open('sos')}
        >
          <Radio strokeWidth={2.5} size={21} />
          SOS
        </button>
      </div>
    </header>
  );
}
export function Profile({ trip, imp, big = false }: { trip: Trip; imp: boolean; big?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const { profile, length } = stats(trip.track);
  const values = profile.map((row) => row[1]);
  let top = -Infinity,
    bottom = Infinity;
  for (const a of values) {
    top = Math.max(top, a);
    bottom = Math.min(bottom, a);
  }
  if (!Number.isFinite(top) || values.length < 2 || length === 0)
    return (
      <div className="empty-chart">
        {trip.ended ? 'No elevation change recorded' : 'Waiting for movement'}
      </div>
    );
  const range = Math.max(10, top - bottom),
    height = big ? 134 : 73,
    w = 300;
  const positions = profile.map(([d, alt]) => [
    4 + (d / length) * (w - 8),
    height - 8 - ((alt - bottom) / range) * (height - 17),
  ]);
  const simple = positions.filter(
    (_, i) => i % Math.max(1, Math.floor(positions.length / 400)) === 0 || i === positions.length - 1,
  );
  const path = simple.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const chosen = hover === null ? positions.length - 1 : Math.min(positions.length - 1, hover);
  const [cx, cy] = positions[chosen];
  function cursor(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect(),
      px = ((e.clientX - rect.left) * w) / rect.width;
    const n = positions.findIndex(([x]) => x >= px);
    setHover(n === -1 ? positions.length - 1 : n);
  }
  const id = big ? 'large-profile' : 'small-profile';
  return (
    <div className={'profile' + (big ? ' big' : '')}>
      <svg
        viewBox={`0 0 ${w} ${height}`}
        preserveAspectRatio="none"
        aria-label="Elevation profile"
        onPointerMove={cursor}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#30ddbc" stopOpacity=".51" />
            <stop offset="100%" stopColor="#2fe3c5" stopOpacity=".025" />
          </linearGradient>
        </defs>
        {[0.13, 0.54, 0.95].map((k) => (
          <line
            key={k}
            x1="3"
            x2={w - 4}
            y1={(height - 4) * k}
            y2={(height - 4) * k}
            stroke="#acbed8"
            strokeOpacity=".21"
            strokeDasharray="3 4"
          />
        ))}
        <path fill={`url(#${id})`} d={`${path} L${w - 4} ${height} L4 ${height} Z`} />
        <path
          d={path}
          fill="none"
          stroke="#51edc8"
          strokeWidth={big ? 1.9 : 2.15}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        <path d={`M${cx} ${cy}V${height}`} stroke="#52e6c1" strokeOpacity=".7" strokeDasharray="3 2" />
        <circle cx={cx} cy={cy} r={7} fill="#49f7d4" fillOpacity=".15" />
        <circle cx={cx} cy={cy} r={3.5} fill="#65f3d0" stroke="#e0fff5" strokeWidth="1.3" />
      </svg>
      {hover !== null && (
        <span className="chart-hint" style={{ left: `${Math.max(15, Math.min(85, cx / 3))}%` }}>
          {altitude(values[chosen], imp)}
        </span>
      )}
      <div className="profile-ticks">
        <span>0 {imp ? 'mi' : 'km'}</span>
        <span>
          {lengthInUnits(length * 0.5, imp)} {imp ? 'mi' : 'km'}
        </span>
        <span>
          {lengthInUnits(length, imp)} {imp ? 'mi' : 'km'}
        </span>
      </div>
    </div>
  );
}
function Measure({
  icon: Icon,
  label,
  value,
  unit,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  unit?: string;
}) {
  return (
    <div className="measure">
      <div>
        <Icon size={16} strokeWidth={2} />
        {label}
      </div>
      <strong>
        {value}
        {unit && <small>{unit}</small>}
      </strong>
    </div>
  );
}
export function RiskBadge({ level }: { level: number }) {
  return (
    <span className={'risk-badge risk-' + level}>
      <i />
      {riskNames[level]}
    </span>
  );
}
export function TripCard({ c }: WithController) {
  const { t, progress, now, imp } = c,
    paused = t.runningSince === null,
    returned = t.plan.checkedAt;
  const time = duration(elapsed(t, now));
  const active = !!t.plan.beacon;
  return (
    <section className={'trip-stack' + (c.collapsed ? ' collapsed' : '')} aria-label="Active trip">
      <article className="trip-card panel-surface">
        <div className={'trip-cover' + (t.simulated ? ' demo-cover' : '')}>
          <div className="card-tools">
            <span className={'record-tag' + (paused ? ' paused' : '')}>
              <i />
              {t.ended ? 'Completed' : paused ? 'Paused' : c.guide ? 'Backtracking' : 'Recording'}
            </span>
            <button
              className="icon-button trip-collapse"
              aria-label={c.collapsed ? 'Expand trip' : 'Collapse trip'}
              onClick={() => c.setCollapsed(!c.collapsed)}
            >
              {c.collapsed ? <ChevronDown size={19} /> : <ChevronUp size={19} />}
            </button>
            <button
              className="icon-button more"
              aria-label="Trip options"
              onClick={() => c.open('options')}
            >
              <Ellipsis size={23} />
            </button>
          </div>
          <button className="trip-title" onClick={() => c.open('options')}>
            <h1>{t.name}</h1>
          </button>
          <div className="region">
            <MapPin size={14} />
            {t.simulated ? 'North Cascades, WA' : c.area.location}
          </div>
        </div>
        <div className="card-info">
          <button
            className="stat-grid"
            onClick={() => c.open('elevation')}
            aria-label="View trip statistics and elevation profile"
          >
            <Measure
              label="Distance"
              icon={Route}
              value={lengthInUnits(progress.length, imp)}
              unit={imp ? 'mi' : 'km'}
            />
            <Measure label="Duration" icon={Clock3} value={time} />
            <Measure
              label="Elevation"
              icon={Mountain}
              value={!t.simulated && !c.sensors.elevationAvailable ? '—' : elevation(t.location.alt, imp)}
              unit={imp ? 'ft' : 'm'}
            />
            <Measure
              label="Ascent"
              icon={TrendingUp}
              value={elevation(progress.gain, imp)}
              unit={imp ? 'ft' : 'm'}
            />
          </button>
          <button className="profile-button" onClick={() => c.open('elevation')} title="Elevation profile">
            <Profile trip={t} imp={imp} />
          </button>
          <div className="record-actions">
            {t.ended ? (
              <button className="primary" onClick={() => c.open('start')}>
                <Plus size={19} />
                New trip
              </button>
            ) : (
              <button className="primary" onClick={c.pause}>
                {paused ? (
                  <Play size={17} fill="currentColor" />
                ) : (
                  <Pause size={17} fill="currentColor" strokeWidth={2.6} />
                )}
                {paused ? 'Resume' : 'Pause'}
              </button>
            )}
            <button className="secondary" onClick={() => c.open(t.ended ? 'trips' : 'backtrack')}>
              <Undo2 size={19} strokeWidth={2.3} />
              {t.ended ? 'Trip log' : c.guide ? 'Stop return' : 'Backtrack'}
            </button>
          </div>
        </div>
      </article>
      <article className="safety-card panel-surface">
        <button onClick={() => c.open('risk')}>
          <TriangleAlert className="risk-icon" size={19} />
          <span>Avalanche risk</span>
          <RiskBadge level={c.risk} />
          <ChevronRight size={17} />
        </button>
        <button onClick={() => c.open(active ? 'sos' : 'plan')}>
          {active ? <Siren size={19} /> : returned ? <CheckCheck size={19} /> : <Timer size={19} />}
          <span>{active ? 'SOS beacon' : returned ? 'Checked in' : 'Return by'}</span>
          <strong className={active || c.overdue ? 'danger-text' : ''}>
            {active
              ? t.plan.beacon?.state
              : returned
                ? clock(returned)
                : c.overdue
                  ? 'Overdue'
                  : t.plan.deadline
                    ? clock(t.plan.deadline)
                    : 'Set time'}
          </strong>
          <ChevronRight size={17} />
        </button>
      </article>
    </section>
  );
}
export function Compass({
  heading,
  large = false,
  known = true,
}: {
  heading: number;
  large?: boolean;
  known?: boolean;
}) {
  return (
    <div className={'compass' + (large ? ' large' : '')}>
      <svg
        viewBox="0 0 140 140"
        aria-label={known ? `${heading} degrees ${direction(heading)}` : 'No heading'}
      >
        <circle cx="70" cy="70" r="68.5" fill="#111c2a" stroke="#293646" strokeWidth="1.4" />
        <circle cx="70" cy="70" r="65" stroke="#607083" strokeOpacity=".43" strokeWidth=".85" fill="none" />
        <g>
          {Array.from({ length: 72 }, (_, i) => {
            const major = i % 9 === 0,
              medium = i % 3 === 0;
            return (
              <path
                d={`M70 8v${major ? 7 : medium ? 5 : 3}`}
                key={i}
                transform={`rotate(${i * 5} 70 70)`}
                stroke={i === 0 ? '#ff7366' : major ? '#f9fafd' : '#9cacbc'}
                strokeOpacity={medium ? 1 : 0.74}
                strokeWidth={major ? 1.9 : medium ? 1.35 : 1}
              />
            );
          })}
        </g>
        <g textAnchor="middle" fill="#f2f6fa" fontSize="12.5" fontWeight="680">
          <text x="70" y="29" fill="#ff756a">
            N
          </text>
          <text x="116" y="74.5">
            E
          </text>
          <text x="70" y="120.5">
            S
          </text>
          <text x="24" y="74.5">
            W
          </text>
        </g>
        <g
          style={{
            opacity: known ? 1 : 0,
            transform: `rotate(${heading}deg)`,
            transformOrigin: '70px 70px',
          }}
        >
          <path d="M70 23 60 71l10-4 10 4Z" fill="#ff584e" />
          <path d="M70 23v44l10 4Z" fill="#fe8173" />
          <path d="M70 117 60 71 70 66l10 5Z" fill="#e5ebf3" />
          <path d="M70 117V66l10 5Z" fill="#93a2b5" />
          <circle cx="70" cy="70" r="5.2" fill="#152330" stroke="#fff" strokeWidth="1.9" />
        </g>
      </svg>
      <span className="degree">
        {known ? (
          <>
            {String(heading).padStart(3, '0')}° <b>{direction(heading)}</b>
          </>
        ) : (
          'No heading'
        )}
      </span>
    </div>
  );
}
export function MapControls({ c }: WithController) {
  return (
    <>
      <button className="compass-button" aria-label="Compass and sensors" onClick={() => c.open('sensors')}>
        <Compass heading={c.sensors.heading} known={c.hasHeading} />
      </button>
      <div className="map-controls">
        <button
          className="panel-surface layer-control"
          aria-label="Map layers"
          title="Map layers"
          onClick={() => c.open('layers')}
        >
          <Layers size={22} />
        </button>
        <div className="panel-surface zoom-controls">
          <button aria-label="Zoom in" title="Zoom in" onClick={() => c.setCamera({ zoom: 1.55 })}>
            <Plus size={23} />
          </button>
          <button aria-label="Zoom out" title="Zoom out" onClick={() => c.setCamera({ zoom: 1 / 1.55 })}>
            <Minus size={23} />
          </button>
        </div>
        <button
          className="panel-surface locate-me"
          aria-label="Center on my position"
          title="Center on my position"
          onClick={() => c.focus()}
        >
          <LocateFixed size={23} />
        </button>
      </div>
      <button
        className="position-chip"
        title="Copy coordinates"
        onClick={() => void c.copy(`${c.t.location.lat.toFixed(6)}, ${c.t.location.lon.toFixed(6)}`)}
      >
        <Crosshair size={15} />
        <span>{coords(c.t.location, 4)}</span>
        <Copy size={14} />
      </button>
      {c.pick ? (
        <div className="tool-dock panel-surface pick-prompt">
          Tap the map to {c.pick === 'report' ? 'place the hazard' : 'set a waypoint'}
          <button className="icon-button" aria-label="Cancel" onClick={() => c.setPick(null)}>
            <X size={19} />
          </button>
        </div>
      ) : (
        <div className="tool-dock panel-surface">
          <button onClick={() => c.open('waypoint')}>
            <MapPinPlus size={20} />
            <span>
              <b>Add </b>waypoint
            </span>
          </button>
          <button onClick={() => c.open('audio')} className={c.prefs.voice ? 'audio-active' : ''}>
            {c.prefs.voice ? <AudioLines size={21} /> : <Volume2 size={21} />}
            <span>
              Audio <b>guide</b>
            </span>
          </button>
          <button onClick={() => c.open('report')}>
            <TriangleAlert size={20} />
            <span>
              Report<b> hazard</b>
            </span>
          </button>
        </div>
      )}
      {(c.t.plan.beacon || c.overdue) && (
        <button className="warning-banner" onClick={() => c.open(c.overdue ? 'safety' : 'sos')}>
          <Siren size={18} />
          {c.overdue
            ? `Check in · ${duration((c.t.plan.deadline ?? 0) + grace - c.now)}`
            : `SOS ${c.t.plan.beacon?.state}`}
          <ChevronRight size={17} />
        </button>
      )}
      {c.guide && !c.whiteout && (
        <button className="guide-banner panel-surface" onClick={() => c.setWhiteout(true)}>
          <Navigation2
            size={30}
            className="turn-icon"
            fill="currentColor"
            style={{ transform: `rotate(${c.guide.difference}deg)` }}
          />
          <span>
            {c.guide.turn}
            <small>
              {lengthLabel(c.guide.meters, c.imp)} to {c.guide.waypoint}
            </small>
          </span>
          <Maximize size={18} />
        </button>
      )}
    </>
  );
}
export function Whiteout({ c }: WithController) {
  const { guide: g } = c;
  if (!g || !c.whiteout) return null;
  return (
    <section className="whiteout">
      <header>
        <div>
          <ArrowDownUp size={19} />
          Backtrack
        </div>
        <button onClick={() => c.setWhiteout(false)} aria-label="Return to map">
          <Minimize size={24} />
        </button>
      </header>
      <div className="whiteout-body">
        <span className="eyebrow">
          {c.t.simulated ? 'Simulation · ' : ''}
          {c.weak ? 'Dead reckoning' : 'GPS'} ·{' '}
          {c.hasHeading
            ? `${String(c.sensors.heading).padStart(3, '0')}° ${direction(c.sensors.heading)}`
            : 'North up · No heading'}
        </span>
        <Navigation2
          style={{ transform: `rotate(${g.difference}deg)` } as CSSProperties}
          className="return-arrow"
          size={165}
          fill="currentColor"
        />
        <h2>{g.turn}</h2>
        <p>
          {lengthLabel(g.meters, c.imp)} to {g.waypoint}
        </p>
        <span>
          <Flag size={18} />
          {lengthLabel(g.remaining, c.imp)} to start
        </span>
        <div className="row-buttons">
          <button className="secondary" onClick={() => c.toggleVoice(!c.prefs.voice)}>
            {c.prefs.voice ? <Volume2 /> : <VolumeX />} Audio {c.prefs.voice ? 'on' : 'off'}
          </button>
          <button className="secondary" onClick={c.speakCue}>
            <AudioLines /> Repeat
          </button>
        </div>
        {c.t.simulated && (
          <button className="text-link" onClick={c.simulate}>
            Simulate next step
          </button>
        )}
      </div>
      <div className="whiteout-foot">
        <button className="secondary" onClick={() => c.open('backtrack')}>
          <CirclePause size={20} />
          Stop backtrack
        </button>
        <button className="sos-button" onClick={() => c.open('sos')}>
          <Radio /> SOS
        </button>
      </div>
    </section>
  );
}
export function Notification({ c }: WithController) {
  if (!c.notice) return null;
  return (
    <div className={'toast ' + (c.notice.kind ?? '')} role="status">
      {c.notice.kind === 'warn' ? <TriangleAlert size={19} /> : <Check size={19} />}
      {c.notice.message}
    </div>
  );
}
