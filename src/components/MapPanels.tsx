import { useState } from 'react';
import {
  Bluetooth,
  Check,
  ChevronRight,
  Copy,
  Download,
  HardDrive,
  LocateFixed,
  Plus,
  Route,
  Trash2,
  TriangleAlert,
  Users,
  Wifi,
  LogOut,
  Type,
} from 'lucide-react';
import {
  type Area,
  type Buddy,
  areas,
  altitude,
  bearing,
  direction,
  distance,
  lengthLabel,
  since,
} from '@/lib/trail';
import { getLocation } from '@/lib/sensors';
import { Banner, CopyLocation, DataGrid, Toggle, type Props } from './Shared';

function size(bytes: number) {
  return `${(bytes / 1000000).toFixed(1)} MB`;
}
export function MapPanels({ c }: Props) {
  const { kind } = c.sheet!;
  if (kind === 'custom') return <Custom c={c} />;
  if (kind === 'layers') return <Layers c={c} />;
  if (kind === 'buddies') return <Group c={c} />;
  if (kind === 'buddy') return <Person c={c} />;
  return <Offline c={c} />;
}
function Offline({ c }: Props) {
  const [remove, setRemove] = useState<Area | null>(null);
  const available = [...areas, ...c.saved.filter((a) => a.custom)];
  const bytes = c.saved.reduce((total, p) => total + p.bytes, 0);
  return (
    <>
      <div className="feature-number">
        <HardDrive size={25} />
        <div>
          <h3>
            {c.saved.length} {c.saved.length === 1 ? 'area' : 'areas'} saved
          </h3>
          <small>
            {size(bytes)} on this device · {c.online ? 'Connected' : 'Offline'}
          </small>
        </div>
      </div>
      <p>Save terrain, elevation contours and trails before you lose signal. Each area covers 9 × 7 km.</p>
      {remove ? (
        <div className="stack">
          <Banner tone="warn">
            Remove {remove.name} from this device? Your trip and pins stay saved. You’ll need a connection
            to download the map again.
          </Banner>
          <div className="row-buttons">
            <button className="secondary" onClick={() => setRemove(null)}>
              Keep
            </button>
            <button
              className="destructive"
              onClick={() => {
                void c.remove(remove);
                setRemove(null);
              }}
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div className="map-list">
          {available.map((a) => {
            const saved = c.saved.some((x) => x.id === a.id),
              busy = c.download?.id === a.id;
            return (
              <div className="map-row" key={a.id}>
                <div
                  className="thumb"
                  style={{ backgroundImage: `url(/photos/${a.custom ? 'maple' : a.id}.webp)` }}
                >
                  {saved && (
                    <span>
                      <Check size={13} strokeWidth={3} />
                    </span>
                  )}
                </div>
                <div className="map-desc">
                  <strong>{a.name}</strong>
                  <small>{a.location}</small>
                  <small className={saved ? 'mint' : ''}>
                    {saved ? 'Saved · ' : ''}
                    {size(a.bytes)}
                  </small>
                </div>
                {busy ? (
                  <span className="text-link">{c.download?.percent}%</span>
                ) : saved ? (
                  <div className="inline-buttons">
                    <button className="text-link" onClick={() => void c.activate(a, true)}>
                      Open
                    </button>
                    <button
                      title={'Remove ' + a.name}
                      aria-label={'Remove ' + a.name}
                      className="icon-button"
                      onClick={() => setRemove(a)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ) : (
                  <button
                    className="download-small"
                    aria-label={'Download ' + a.name}
                    title={'Download ' + a.name}
                    disabled={!!c.download || !c.online}
                    onClick={() => void c.activate(a, false)}
                  >
                    <Download size={19} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!c.online && <Banner tone="warn">You’re offline. Only saved areas can be opened.</Banner>}
      <button
        className="primary full"
        disabled={!c.online || !!c.download}
        onClick={() => c.open('custom')}
      >
        <Plus size={18} />
        Download custom area
      </button>
      <small className="fineprint">
        Storage may be cleared by the browser. Reopen the map offline to verify your download before
        departure.
      </small>
    </>
  );
}
function Custom({ c }: Props) {
  const [name, setName] = useState(''),
    [lat, setLat] = useState(c.t.location.lat.toFixed(5)),
    [lon, setLon] = useState(c.t.location.lon.toFixed(5)),
    [locating, setLocating] = useState(false);
  async function locate() {
    setLocating(true);
    try {
      const p = await getLocation();
      setLat(p.coords.latitude.toFixed(5));
      setLon(p.coords.longitude.toFixed(5));
    } catch (e) {
      c.notify({ message: (e as Error).message, kind: 'warn' });
    } finally {
      setLocating(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void c.custom({ lat: +lat, lon: +lon }, name.trim() || 'My area');
      }}
    >
      <p>
        Download elevation tiles centered on a coordinate. Relief and contour lines are generated on this
        device.
      </p>
      <label>
        Area name
        <input
          maxLength={36}
          placeholder="My area"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="field-pair">
        <label>
          Latitude
          <input
            required
            type="number"
            min="-78"
            max="78"
            step="any"
            value={lat}
            onChange={(e) => setLat(e.target.value)}
          />
        </label>
        <label>
          Longitude
          <input
            required
            type="number"
            min="-179.7"
            max="179.7"
            step="any"
            value={lon}
            onChange={(e) => setLon(e.target.value)}
          />
        </label>
      </div>
      <button type="button" className="text-link" onClick={locate} disabled={locating}>
        <LocateFixed size={17} />
        {locating ? 'Locating…' : 'Use device location'}
      </button>
      <Banner>
        Custom maps cover 63 km². They contain terrain only, without trail or waterway data. Center
        coordinates default to your current trip.
      </Banner>
      {c.download && <progress value={c.download.percent} max={100} />}
      <button className="primary full" disabled={!c.online || !!c.download || locating}>
        <Download size={18} />
        {c.download ? `Downloading · ${c.download.percent}%` : 'Download and open'}
      </button>
    </form>
  );
}
function Layers({ c }: Props) {
  const { prefs, settings } = c;
  return (
    <>
      <div className="layer-options">
        {(
          [
            ['winter', 'Winter topo'],
            ['relief', 'Relief'],
            ['slope', 'Slope angle'],
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            aria-pressed={prefs.overlay === mode}
            onClick={() => settings({ overlay: mode })}
          >
            <div className={'layer-preview ' + mode}>
              {prefs.overlay === mode && (
                <span>
                  <Check size={15} strokeWidth={3} />
                </span>
              )}
            </div>
            {label}
          </button>
        ))}
      </div>
      {prefs.overlay === 'slope' && (
        <Banner tone="warn">
          Colored slopes start at 25°. Generalized terrain may miss steep features. Slope alone does not
          determine avalanche danger.
        </Banner>
      )}
      <div className="list">
        <Toggle
          icon={Route}
          title="Trails & planned route"
          value={prefs.routes}
          set={(v) => settings({ routes: v })}
        />
        <Toggle icon={Type} title="Map labels" value={prefs.labels} set={(v) => settings({ labels: v })} />
        <Toggle icon={Users} title="Buddies" value={prefs.buddies} set={(v) => settings({ buddies: v })} />
        <Toggle
          icon={TriangleAlert}
          title="Hazard markers"
          value={prefs.hazards}
          set={(v) => settings({ hazards: v })}
        />
      </div>
      <button className="primary full" onClick={c.close}>
        Done
      </button>
    </>
  );
}
const code = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(8)),
    (n) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32],
  ).join('');
function Avatar({ b }: { b: Buddy }) {
  return (
    <div className="avatar" style={{ backgroundImage: b.photo ? `url(${b.photo})` : 'none' }}>
      {!b.photo && b.name[0].toUpperCase()}
      <i />
    </div>
  );
}
function Group({ c }: Props) {
  const [joining, setJoining] = useState(false),
    [value, setValue] = useState(''),
    [name, setName] = useState(c.data.name === 'You' ? '' : c.data.name);
  const group = c.data.group;
  function connect(key: string) {
    c.update((s) => ({ ...s, name: name.trim() || 'Hiker ' + key.slice(-2) }));
    c.radio.changeGroup(key);
    setJoining(false);
    c.notify({ message: 'Group sharing enabled' });
  }
  const mesh = !c.online || c.radio.status === 'retrying';
  return (
    <>
      <div className="subhead">
        <h3>
          {c.peers.length} {c.peers.length === 1 ? 'buddy' : 'buddies'}
        </h3>
        <span className="tiny-tag">
          {mesh ? <Bluetooth size={14} /> : <Wifi size={14} />}
          {mesh ? 'Mesh simulation' : 'Online sync'}
        </span>
      </div>
      {c.peers.length ? (
        <div className="list">
          {c.peers.map((b) => (
            <button className="person-row" key={b.id} onClick={() => c.open('buddy', b.id)}>
              <Avatar b={b} />
              <div>
                <strong>{b.name}</strong>
                <small>
                  {lengthLabel(distance(c.t.location, b), c.imp)} · {direction(bearing(c.t.location, b))} ·{' '}
                  {b.demo ? 'Demo' : since(b.at, c.now)}
                </small>
              </div>
              <span className={b.status === 'SOS' ? 'danger-text' : ''}>
                {b.status === 'SOS' ? 'SOS' : b.battery < 0 ? '—' : `${b.battery}%`}
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      ) : (
        <Banner>Invite a buddy or join their group to share locations.</Banner>
      )}
      {c.t.simulated && (
        <small className="fineprint">
          Alex and Maya are simulated buddies. Offline mesh uses local packets, not a real Bluetooth radio.
        </small>
      )}
      {group ? (
        <div className="stack">
          <div className="form-group">
            <label>Group invite code</label>
            <button className="invite-code" onClick={() => void c.copy(group)}>
              {group}
              <Copy size={19} />
            </button>
          </div>
          <p>
            You’re sharing as <strong>{c.data.name}</strong>. Anyone with this code can join. Only share it
            with people you trust.
          </p>
          <button
            className="secondary full"
            onClick={() => {
              c.radio.changeGroup(null);
              c.notify({ message: 'Group sharing stopped on this device' });
            }}
          >
            <LogOut size={17} />
            Leave group
          </button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (joining && value.length !== 8) return;
            connect(joining ? value : code());
          }}
        >
          <label>
            Your display name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={32}
              placeholder="Your name"
              required
              pattern=".*\S.*"
            />
          </label>
          {joining && (
            <label>
              Group code
              <input
                value={value}
                onChange={(e) => setValue(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                minLength={8}
                maxLength={8}
                placeholder="8 characters"
                required
              />
            </label>
          )}
          <small className="fineprint">
            By joining or creating a group you share your current position, name, status, and battery with
            members. {c.t.simulated && 'Demo locations are marked.'}
          </small>
          <div className="row-buttons">
            <button type="button" className="secondary" onClick={() => setJoining(!joining)}>
              {joining ? 'Cancel' : 'Join with code'}
            </button>
            <button className="primary">{joining ? 'Join group' : 'Create group'}</button>
          </div>
        </form>
      )}
    </>
  );
}
function Person({ c }: Props) {
  const b = c.peers.find((b) => b.id === c.sheet?.id);
  if (!b) return <Banner>Buddy is no longer available.</Banner>;
  const d = distance(c.t.location, b),
    angle = bearing(c.t.location, b);
  return (
    <>
      <div className="person-heading">
        <Avatar b={b} />
        <h3>{b.name}</h3>
        <small>
          {b.demo ? 'Simulated · ' : ''}
          {b.mesh ? 'Mesh packet' : 'Group sync'} · {since(b.at, c.now)}
        </small>
      </div>
      {b.status === 'SOS' && <Banner tone="danger">This buddy has an active SOS.</Banner>}
      <DataGrid
        items={[
          ['Distance', lengthLabel(d, c.imp)],
          ['Bearing', `${Math.round(angle)}° ${direction(angle)}`],
          ['Elevation', altitude(b.alt, c.imp)],
          ['Battery', b.battery < 0 ? 'Unavailable' : b.battery + '%'],
        ]}
      />
      <CopyLocation point={b} c={c} />
      <button
        className="primary full"
        onClick={() => {
          c.settings({ buddies: true });
          c.focus(b, 2.8);
        }}
      >
        <LocateFixed size={18} />
        Locate on map
      </button>
    </>
  );
}
