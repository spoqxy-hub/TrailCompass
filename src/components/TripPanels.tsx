import { useState } from 'react';
import {
  AudioLines,
  Check,
  Download,
  Flag,
  LocateFixed,
  MapPin,
  MapPinPlus,
  Maximize,
  Mountain,
  Navigation2,
  Pencil,
  Play,
  Plus,
  Route,
  Satellite,
  Square,
  Tent,
  Trash2,
  TrendingUp,
  Undo2,
  Volume2,
  Droplets,
  ScanLine,
  History,
  Save,
  Compass as CompassIcon,
  TriangleAlert,
} from 'lucide-react';
import {
  altitude,
  bearing,
  clock,
  direction,
  distance,
  duration,
  trainingAltitude,
  trainingPressure,
  elapsed,
  lengthLabel,
  stats,
  type Pin,
  type Trip,
} from '@/lib/trail';
import { Profile } from './Navigator';
import {
  Banner,
  DataGrid,
  PointInput,
  CopyLocation,
  DateLine,
  Row,
  Selector,
  Toggle,
  type Props,
} from './Shared';

function exportTrip(trip: Trip) {
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const points = trip.track
    .map(
      (p) =>
        `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.alt}</ele><time>${new Date(p.at).toISOString()}</time></trkpt>`,
    )
    .join('');
  const pins = trip.pins
    .map(
      (p) => `<wpt lat="${p.lat}" lon="${p.lon}"><ele>${p.alt}</ele><name>${escape(p.name)}</name></wpt>`,
    )
    .join('');
  const name = (trip.simulated ? '[SIMULATION] ' : '') + trip.name;
  const file = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="TrailCompass" xmlns="http://www.topografix.com/GPX/1/1">${pins}<trk><name>${escape(name)}</name><trkseg>${points}</trkseg></trk></gpx>`;
  const link = document.createElement('a');
  link.download = `${name}.gpx`;
  link.href = URL.createObjectURL(new Blob([file], { type: 'application/gpx+xml' }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1200);
}
export function TripPanels({ c }: Props) {
  const { t, prefs, imp, progress, open } = c,
    kind = c.sheet!.kind;
  if (kind === 'options') return <Options c={c} />;
  if (kind === 'trips') return <Trips c={c} />;
  if (kind === 'start') return <Start c={c} />;
  if (kind === 'waypoint') return <Mark c={c} />;
  if (kind === 'backtrack') return <Backtrack c={c} />;
  if (kind === 'position' || kind === 'pin') return <Position c={c} />;
  if (kind === 'finish')
    return (
      <>
        <p>
          Save <strong>{t.name}</strong> to your trip log and check in as safe? This ends recording,
          backtracking, and the return plan.
        </p>
        <DataGrid
          items={[
            ['Distance', lengthLabel(progress.length, imp)],
            ['Time', duration(elapsed(t, c.now))],
            ['Ascent', altitude(progress.gain, imp)],
          ]}
        />
        {!c.online && (
          <Banner tone="warn">
            The check-in will be queued. A remote alert may still trigger before you reconnect.
          </Banner>
        )}
        <div className="row-buttons">
          <button className="secondary" onClick={c.close}>
            Cancel
          </button>
          <button className="primary" onClick={c.finish}>
            <Check size={17} />
            Finish & save
          </button>
        </div>
      </>
    );
  if (kind === 'audio')
    return (
      <>
        <div className="illustration">
          <AudioLines size={33} />
        </div>
        <p>
          Hear your heading and elevation as you travel. Backtrack adds spoken turns and distances to each
          saved breadcrumb.
        </p>
        <div className="list">
          <Toggle
            icon={Volume2}
            title="Spoken guidance"
            sub={prefs.voice ? 'Audio cues enabled' : 'Off · text guidance only'}
            value={prefs.voice}
            set={c.toggleVoice}
          />
        </div>
        <div className="form-group">
          <label>Repeat every</label>
          <Selector
            options={[
              ['15', '15 sec'],
              ['30', '30 sec'],
              ['60', '1 min'],
              ['120', '2 min'],
            ]}
            value={String(prefs.voiceInterval)}
            set={(n) => c.settings({ voiceInterval: +n })}
            label="Repeat interval"
          />
        </div>
        <button className="secondary full" onClick={c.speakCue}>
          <Play size={16} />
          Play current cue
        </button>
        {!t.ended && (
          <button className="primary full" onClick={() => (c.guide ? showWhiteout(c) : open('backtrack'))}>
            <Undo2 size={18} />
            {c.guide ? 'Open whiteout mode' : 'Set up backtrack'}
          </button>
        )}
        <small className="fineprint">
          Offline speech requires a local voice installed on this device. Keep this app in the foreground.
        </small>
      </>
    );
  const rate = progress.rate;
  return (
    <>
      <div className="feature-number">
        <Mountain size={28} />
        <div>
          <small>Current elevation</small>
          <h3>{altitude(t.location.alt, imp)}</h3>
        </div>
      </div>
      <Profile trip={t} imp={imp} big />
      <DataGrid
        items={[
          ['Ascent', altitude(progress.gain, imp)],
          ['Vertical rate', `${altitude(rate, imp)}/h`],
          ['Breadcrumbs', t.track.length.toString()],
        ]}
      />
      <div className="form-group">
        <div className="subhead">
          <span>Ascent alert threshold</span>
          <strong>{altitude(prefs.ascentLimit, imp)}/h</strong>
        </div>
        <input
          type="range"
          aria-label="Ascent rate alert threshold"
          min="100"
          max="1000"
          step="25"
          value={prefs.ascentLimit}
          onChange={(e) => c.settings({ ascentLimit: +e.target.value })}
        />
      </div>
      {rate > prefs.ascentLimit && (
        <Banner tone="warn">
          Rapid ascent. Slow down, monitor for symptoms, and do not climb higher if you feel unwell.
        </Banner>
      )}
      <Toggle
        icon={TrendingUp}
        title="Ascent and proximity alerts"
        value={prefs.alerts}
        set={(v) => c.settings({ alerts: v })}
      />
      {t.simulated && <TrainingAltimeter c={c} />}
      <p className="fineprint">
        Vertical rate averages up to 10 minutes of recent samples. The threshold is a personal reminder, not
        a medical safety limit.{' '}
        {t.simulated
          ? 'Statistics are simulated.'
          : 'Device altitude is used when available; otherwise terrain is sampled.'}
      </p>
    </>
  );
}
function Options({ c }: Props) {
  const { t } = c,
    [edit, setEdit] = useState(false),
    [name, setName] = useState(t.name);
  return (
    <>
      {edit ? (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) {
              c.change((x) => ({ ...x, name: name.trim() }));
              setEdit(false);
            }
          }}
        >
          <input
            aria-label="Trip name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={46}
          />
          <button className="primary">
            <Save size={17} />
            Save
          </button>
        </form>
      ) : (
        <div className="subhead heading-sub">
          <div>
            <h3>{t.name}</h3>
            <small>
              {t.simulated ? 'Simulated trip' : 'Device GPS'} · {t.track.length} breadcrumbs
            </small>
          </div>
          <button className="icon-button" title="Rename trip" onClick={() => setEdit(true)}>
            <Pencil size={18} />
          </button>
        </div>
      )}
      <div className="list">
        <Row icon={ScanLine} title="Fit route to map" onClick={c.home} />
        <Row icon={Mountain} title="Elevation & ascent" onClick={() => c.open('elevation')} />
        <Row icon={CompassIcon} title="Compass & sensors" onClick={() => c.open('sensors')} />
        <Row
          icon={Download}
          title="Export GPX"
          sub="Includes saved waypoints"
          onClick={() => exportTrip(t)}
        />
        <Row icon={History} title="Trip log" onClick={() => c.open('trips')} />
      </div>
      <div className="form-group">
        <div className="subhead">
          <span>Waypoints ({t.pins.length})</span>
          <button className="text-link" onClick={() => c.open('waypoint')}>
            <Plus size={15} /> Add
          </button>
        </div>
        {t.pins.length ? (
          <div className="list">
            {t.pins.map((p) => (
              <Row
                icon={MapPin}
                key={p.id}
                title={p.name}
                sub={lengthLabel(distance(t.location, p), c.imp) + ' away'}
                onClick={() => c.open('pin', p.id)}
              />
            ))}
          </div>
        ) : (
          <small className="fineprint">Add a waypoint or long-press the map to mark a spot.</small>
        )}
      </div>
      {t.simulated && (
        <Banner>
          Training track only. This simulated route is not a recommended path through the terrain.
        </Banner>
      )}
      {t.plan.beacon ? (
        <button className="destructive full" onClick={() => c.open('sos')}>
          View SOS
        </button>
      ) : (
        <div className="row-buttons">
          {!t.ended && (
            <button className="secondary" onClick={() => c.open('finish')}>
              <Square size={15} fill="currentColor" />
              Finish trip
            </button>
          )}
          <button className="primary" onClick={() => c.open('start')}>
            <Plus size={16} />
            New trip
          </button>
        </div>
      )}
    </>
  );
}
function Trips({ c }: Props) {
  const [deleteId, setDelete] = useState('');
  return (
    <>
      <p>Tracks and waypoints saved on this device.</p>
      {[c.t, ...c.data.archive].map((t, i) => {
        const info = stats(t.track);
        return (
          <div key={t.id} className="log-entry">
            <div className="subhead">
              <h3>{t.name}</h3>
              <span className="tiny-tag">{t.simulated ? 'Demo' : t.ended ? 'Saved' : 'Active'}</span>
            </div>
            <small>
              <DateLine at={t.started} /> · {clock(t.started)}
            </small>
            <p>
              {lengthLabel(info.length, c.imp)} · {duration(elapsed(t, c.now))} · {t.pins.length} waypoints
            </p>
            <div className="subhead">
              <button className="text-link" onClick={() => exportTrip(t)}>
                <Download size={16} />
                Export GPX
              </button>
              {i === 0 ? (
                <button className="text-link" onClick={c.home}>
                  View on map
                </button>
              ) : deleteId === t.id ? (
                <button
                  className="text-link danger-text"
                  onClick={() =>
                    c.update((s) => ({ ...s, archive: s.archive.filter((a) => a.id !== t.id) }))
                  }
                >
                  Confirm delete
                </button>
              ) : (
                <button className="icon-button" onClick={() => setDelete(t.id)} title="Remove from log">
                  <Trash2 size={17} />
                </button>
              )}
            </div>
          </div>
        );
      })}
      <button className="primary full" onClick={() => c.open('start')}>
        <Plus size={18} />
        New trip
      </button>
    </>
  );
}
function Start({ c }: Props) {
  const [mode, setMode] = useState(c.sheet?.id === 'demo' ? 'demo' : 'gps'),
    [name, setName] = useState('');
  return (
    <>
      <Selector
        label="Trip source"
        options={[
          ['gps', 'Device GPS', Satellite],
          ['demo', 'Simulation', Route],
        ]}
        value={mode}
        set={setMode}
      />
      {mode === 'gps' ? (
        <>
          <label>
            Trip name
            <input
              value={name}
              maxLength={46}
              onChange={(e) => setName(e.target.value)}
              placeholder="New trip"
            />
          </label>
          <Banner>
            Allow precise location and motion access. Recording requires a first fix within ±25 m. Keep
            TrailCompass open while traveling.
          </Banner>
          <small className="fineprint">
            Your location, device battery and route sync with this server when online
            {c.data.group ? ' and you will share your location with the current buddy group' : ''}. Terrain
            is downloaded around your first fix when connected. No emergency dispatch is guaranteed.
          </small>
        </>
      ) : (
        <Banner>
          Start the simulated Sahale Traverse again. Test GPS loss, offline sync, and emergency actions
          without sending messages.
        </Banner>
      )}
      {!c.t.ended && (
        <Banner tone="warn">
          Starting saves the current trip, checks you in and cancels its return plan. An offline check-in
          cannot stop a remote escalation until it syncs.
        </Banner>
      )}
      <button
        disabled={c.locating}
        className="primary full"
        onClick={() => void c.start(mode === 'demo', name)}
      >
        <Play size={17} fill="currentColor" />
        {c.locating ? 'Getting position…' : mode === 'demo' ? 'Start simulation' : 'Start GPS recording'}
      </button>
    </>
  );
}
function Mark({ c }: Props) {
  const point = c.sheet?.point ?? c.t.location;
  const [name, setName] = useState(''),
    [kind, setKind] = useState<Pin['kind']>('pin');
  const placeholder = `Waypoint ${c.t.pins.length + 1}`;
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        c.waypoint(name.trim() || placeholder, kind, point);
      }}
    >
      <label>
        Waypoint name
        <input
          placeholder={placeholder}
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <Selector
        label="Waypoint type"
        value={kind}
        options={[
          ['pin', 'Pin', MapPin],
          ['camp', 'Camp', Tent],
          ['flag', 'Flag', Flag],
          ['water', 'Water', Droplets],
        ]}
        set={setKind}
      />
      <PointInput c={c} point={point} type="waypoint" />
      <button className="primary full">
        <MapPinPlus size={18} />
        Save waypoint
      </button>
    </form>
  );
}
function Position({ c }: Props) {
  const { t, imp, sheet } = c,
    [confirm, setConfirm] = useState(false);
  const pin = t.pins.find((p) => p.id === sheet?.id),
    me = sheet?.id === 'me';
  const point = pin ?? (me ? t.location : (sheet?.point ?? t.location));
  const alt = 'alt' in point ? Number(point.alt) : 0;
  const angle = bearing(t.location, point);
  return (
    <>
      {pin && (
        <div className="subhead">
          <h3>{pin.name}</h3>
          <span className="tiny-tag">{pin.kind}</span>
        </div>
      )}
      {t.simulated && <Banner>Simulation · Not your real GPS position.</Banner>}
      <CopyLocation c={c} point={point} />
      <DataGrid
        items={[
          ['Elevation', altitude(alt, imp)],
          me
            ? ['Accuracy', `±${altitude(t.location.accuracy, imp)}`]
            : ['Distance', lengthLabel(distance(t.location, point), imp)],
          me
            ? [
                'Heading',
                c.hasHeading ? `${c.sensors.heading}° ${direction(c.sensors.heading)}` : 'Unavailable',
              ]
            : ['Bearing', `${Math.round(angle)}° ${direction(angle)}`],
        ]}
      />
      <div className="list">
        <Row icon={LocateFixed} title="Center on map" onClick={() => c.focus(point, 3)} />
        {!pin && (
          <Row
            icon={MapPinPlus}
            title="Add waypoint here"
            onClick={() => c.open('waypoint', undefined, point)}
          />
        )}
        <Row
          icon={TriangleAlert}
          title="Report a hazard here"
          onClick={() => c.open('report', undefined, point)}
        />
      </div>
      {pin && (
        <button
          className={confirm ? 'destructive full' : 'secondary full danger-text'}
          onClick={() => {
            if (!confirm) {
              setConfirm(true);
              return;
            }
            c.change((x) => ({ ...x, pins: x.pins.filter((p) => p.id !== pin.id) }));
            c.close();
            c.notify({ message: 'Waypoint removed' });
          }}
        >
          <Trash2 size={17} />
          {confirm ? 'Confirm removal' : 'Delete waypoint'}
        </button>
      )}
    </>
  );
}
function showWhiteout(c: Props['c']) {
  c.close();
  c.setWhiteout(true);
}
function Backtrack({ c }: Props) {
  const [voice, setVoice] = useState(c.prefs.voice),
    [whiteout, setWhiteout] = useState(false);
  if (c.guide)
    return (
      <>
        <div className="feature-number">
          <Navigation2
            size={31}
            fill="currentColor"
            style={{ transform: `rotate(${c.guide.difference}deg)` }}
          />
          <div>
            <h3>{c.guide.turn}</h3>
            <small>
              {lengthLabel(c.guide.meters, c.imp)} to {c.guide.waypoint}
            </small>
          </div>
        </div>
        <p>
          {lengthLabel(c.guide.remaining, c.imp)} remaining to your starting point. Stop backtracking to
          return to normal recording.
        </p>
        <Toggle icon={Volume2} title="Spoken guidance" value={c.prefs.voice} set={c.toggleVoice} />
        <button className="primary full" onClick={() => showWhiteout(c)}>
          <Maximize size={17} />
          Whiteout mode
        </button>
        <button className="secondary full" onClick={() => c.backtrack(false)}>
          Stop backtrack
        </button>
      </>
    );
  return (
    <>
      <div className="illustration">
        <Undo2 size={34} />
      </div>
      <p>
        Follow your recorded breadcrumbs in reverse. Your ascent track stays saved while you navigate back
        to the start.
      </p>
      <DataGrid
        items={[
          ['Return distance', lengthLabel(c.progress.length, c.imp)],
          ['Breadcrumbs', c.t.track.length],
        ]}
      />
      <div className="list">
        <Toggle
          icon={Volume2}
          title="Spoken guidance"
          sub="Announce turns and distance"
          value={voice}
          set={setVoice}
        />
        <Toggle
          icon={Maximize}
          title="Whiteout mode"
          sub="Full-screen, high-contrast direction arrow"
          value={whiteout}
          set={setWhiteout}
        />
      </div>
      <Banner tone="warn">
        {c.t.simulated ? 'Simulation only. ' : ''}Breadcrumbs are estimates. Check the terrain and
        visibility before following any heading.
      </Banner>
      <button
        className="primary full"
        disabled={c.t.track.length < 2}
        onClick={() => {
          c.settings({ voice });
          c.backtrack(true);
          if (whiteout) c.setWhiteout(true);
        }}
      >
        <Undo2 size={18} />
        Start backtrack
      </button>
    </>
  );
}

function TrainingAltimeter({ c }: Props) {
  const [pressure, set] = useState(trainingPressure(c.t.location.alt).toFixed(1));
  const alt = Math.round(trainingAltitude(+pressure));
  return (
    <form
      className="form-group"
      onSubmit={(e) => {
        e.preventDefault();
        c.change((t) => {
          if (!t.simulated || t.runningSince === null || t.back !== null) return t;
          const reading = { ...t.location, alt, at: Date.now() };
          return { ...t, location: reading, track: [...t.track, reading] };
        });
      }}
    >
      <div className="subhead">
        <span>Simulated barometer</span>
        <small>{+pressure >= 400 && +pressure <= 1080 ? altitude(alt, c.imp) : '400–1080 hPa'}</small>
      </div>
      <div className="inline-form">
        <input
          required
          type="number"
          min={400}
          max={1080}
          step="0.1"
          aria-label="Simulated pressure in hPa"
          value={pressure}
          onChange={(e) => set(e.target.value)}
        />
        <button
          className="secondary"
          disabled={c.t.runningSince === null || !!c.guide || alt === c.t.location.alt}
        >
          Apply reading
        </button>
      </div>
      <small>Pressure in hPa · Simulates a new altitude sample using a standard atmosphere.</small>
    </form>
  );
}
