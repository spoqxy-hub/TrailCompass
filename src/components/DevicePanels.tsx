import { useState } from 'react';
import {
  BellRing,
  Compass as Bearing,
  Download,
  Footprints,
  Info,
  Play,
  RefreshCw,
  Satellite,
  ShieldCheck,
  UserRound,
  Volume2,
  WifiOff,
  Wifi,
  CloudOff,
  Cloud,
} from 'lucide-react';
import { type Props, Banner, DataGrid, Row, Selector, Toggle } from './Shared';
import { Compass } from './Navigator';
import { altitude, direction, coords } from '@/lib/trail';
import { usesAccounts } from '@/lib/radio';
import { permissions } from '@/lib/sensors';

export function DevicePanels({ c }: Props) {
  if (c.sheet?.kind === 'sensors') return <Sensors c={c} />;
  if (c.sheet?.kind === 'auth') return <Auth c={c} />;
  if (c.sheet?.kind === 'credits') return <Credits />;
  return <SettingsPanel c={c} />;
}
function SettingsPanel({ c }: Props) {
  const { t, prefs, radio } = c;
  const [name, setName] = useState(c.data.name);
  const [notifications, setNotifications] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );
  const [testing, setTesting] = useState(false);
  async function sync() {
    setTesting(true);
    await radio.flush();
    setTimeout(() => setTesting(false), 500);
  }
  return (
    <>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) {
            c.update((s) => ({ ...s, name: name.trim() }));
            c.notify({ message: 'Display name updated' });
          }
        }}
      >
        <label>
          Display name
          <input value={name} required maxLength={32} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="secondary" disabled={name.trim() === c.data.name || !name.trim()}>
          Save
        </button>
      </form>
      <div className="form-group">
        <label>Units</label>
        <Selector
          label="Units"
          options={[
            ['metric', 'Metric (km, m)'],
            ['imperial', 'Imperial (mi, ft)'],
          ]}
          value={prefs.imperial ? 'imperial' : 'metric'}
          set={(v) => c.settings({ imperial: v === 'imperial' })}
        />
      </div>
      <div className="list">
        <Row
          icon={Satellite}
          title={t.simulated ? 'Use device GPS' : 'Start simulation'}
          sub={t.simulated ? 'Currently simulating Sahale Traverse' : 'Currently using your device'}
          onClick={() => c.open('start', t.simulated ? 'gps' : 'demo')}
        />
        <Row icon={Bearing} title="Compass & sensors" onClick={() => c.open('sensors')} />
        <Row
          icon={Volume2}
          title="Audio guide"
          sub={prefs.voice ? 'Enabled' : 'Off'}
          onClick={() => c.open('audio')}
        />
        <Toggle
          icon={BellRing}
          title="Ascent and hazard alerts"
          value={prefs.alerts}
          set={(v) => c.settings({ alerts: v })}
        />
        <Row
          icon={ShieldCheck}
          title="Browser notifications"
          sub={
            notifications === 'unsupported'
              ? 'Not available on this device'
              : notifications === 'granted'
                ? 'Allowed · alerts while the app is open'
                : notifications === 'denied'
                  ? 'Blocked in browser settings'
                  : 'Enable for safety reminders'
          }
          onClick={
            notifications === 'default'
              ? () => {
                  void Notification.requestPermission().then(setNotifications);
                }
              : undefined
          }
        />
      </div>
      <div className="form-group">
        <label>Connection & storage</label>
        <div className="list">
          {usesAccounts && (
            <Row
              icon={UserRound}
              title="Cloud account"
              sub={radio.account || 'Not signed in'}
              onClick={() => c.open('auth')}
            />
          )}
          <Toggle
            icon={WifiOff}
            title="Simulate offline"
            sub="Pause sync and use local mesh packets"
            value={prefs.simulateOffline}
            set={(v) => c.settings({ simulateOffline: v })}
          />
          <Row
            icon={c.online ? Wifi : CloudOff}
            title={
              !c.online
                ? 'Offline'
                : radio.status === 'connected'
                  ? 'Server connected'
                  : radio.status === 'signin'
                    ? 'Sign in to sync'
                    : radio.status === 'rejected'
                      ? 'Sync blocked'
                      : radio.status === 'retrying'
                        ? 'Retrying connection'
                        : 'Connecting…'
            }
            sub={`${radio.waiting} queued · ${radio.cloud ? 'AWS enabled' : 'Test alerts only'}`}
            end={
              <button
                onClick={sync}
                disabled={!c.online || testing}
                className="icon-button"
                title="Retry sync"
              >
                <RefreshCw size={17} className={testing ? 'spin' : ''} />
              </button>
            }
          />
          <Row
            icon={Download}
            title="Offline maps"
            sub={`${c.saved.length} saved`}
            onClick={() => c.open('offline')}
          />
          <Row icon={Cloud} title="AWS Cloud services" sub="S3 live · DynamoDB, IoT Core, Step Functions" onClick={() => c.open('aws')} />
          <Row icon={Info} title="Map & data credits" onClick={() => c.open('credits')} />
        </div>
      </div>
      <small className="fineprint">
        TrailCompass · Web prototype. Not a certified rescue, avalanche, or medical device. Carry a
        dedicated emergency communicator and independent map.
      </small>
    </>
  );
}
function Sensors({ c }: Props) {
  const { sensors: s, t, prefs, weak } = c;
  function changeSignal(value: boolean) {
    c.settings({ weak: value });
    c.change((x) => ({
      ...x,
      location: {
        ...x.location,
        accuracy: value ? 38 : 4,
        source: value ? 'motion' : 'simulation',
        at: Date.now(),
      },
    }));
  }
  return (
    <>
      <div className="sensor-compass">
        <Compass heading={s.heading} known={c.hasHeading} large />
        <div>
          <span className="tiny-tag">{t.simulated ? 'Simulation' : 'Device'}</span>
          <h3>{weak ? (s.compass || t.simulated ? 'Dead reckoning' : 'Fix lost') : 'GPS tracking'}</h3>
          <small>
            {t.simulated ? 'Simulated heading' : s.compass ? 'Device heading' : 'Waiting for heading'}
            {c.hasHeading && ` · ${direction(s.heading)}`}
          </small>
          <small>{coords(t.location, 4)}</small>
        </div>
      </div>
      <DataGrid
        items={[
          ['Accuracy', weak && !c.hasHeading ? 'No fix' : `±${altitude(t.location.accuracy, c.imp)}`],
          ['Motion steps', s.steps],
          ['Battery', c.battery < 0 ? 'Unknown' : `${c.battery}%`],
        ]}
      />
      {weak ? (
        <Banner tone="warn">
          {!s.compass && !t.simulated
            ? 'No absolute heading available. Holding last position.'
            : 'GPS accuracy exceeds 25 m or the fix was lost. Motion and compass estimates accumulate drift; do not rely on them for safety.'}
        </Banner>
      ) : (
        <p>
          Below a 25 m accuracy threshold, GPS fixes update your position. With a poor or lost fix, motion
          steps and compass heading estimate movement.
        </p>
      )}
      {t.simulated ? (
        <>
          <div className="list">
            <Toggle
              icon={Satellite}
              title="Simulate GPS loss"
              sub={weak ? 'Motion fallback active' : 'Strong signal · ±4 m'}
              value={prefs.weak}
              set={changeSignal}
            />
            <Toggle
              icon={Play}
              title="Simulate movement"
              sub="Advance every four seconds"
              value={prefs.demoWalk}
              set={(v) => c.settings({ demoWalk: v })}
              disabled={t.runningSince === null}
            />
          </div>
          <label>
            Simulated heading · {s.heading}° {direction(s.heading)}
            <input
              aria-label="Simulated heading"
              type="range"
              min="0"
              max="359"
              step="1"
              value={s.heading}
              onChange={(e) => s.rotate(+e.target.value)}
            />
          </label>
          <button className="secondary full" onClick={c.simulate} disabled={t.runningSince === null}>
            <Footprints size={18} />
            {t.runningSince === null
              ? 'Resume recording first'
              : weak
                ? 'Walk 12 steps'
                : 'Simulate next breadcrumb'}
          </button>
        </>
      ) : (
        <button
          className="secondary full"
          onClick={() =>
            void permissions().then(() =>
              c.notify({ message: 'Motion settings checked. Move your device to test.' }),
            )
          }
        >
          Request motion access
        </button>
      )}
      <label>
        Step length · {Math.round(prefs.stride * 100)} cm
        <input
          type="range"
          min=".35"
          max="1.5"
          step=".05"
          value={prefs.stride}
          onChange={(e) => c.settings({ stride: +e.target.value })}
        />
      </label>
      {t.simulated && (
        <button className="primary full" onClick={() => c.open('start')}>
          <Satellite size={17} />
          Use device GPS
        </button>
      )}
      <small className="fineprint">
        Keep your device flat and away from metal. Motion estimates are for walking, not skiing or riding.
        Browser sensor access varies.
      </small>
    </>
  );
}
function Auth({ c }: Props) {
  const [username, setUsername] = useState(''),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const auth = await import('@/lib/auth');
          if (c.radio.account) {
            await auth.logout();
            c.radio.setAccount('');
          } else {
            await auth.login(username, password);
            c.radio.setAccount(await auth.currentAccount());
          }
          c.open('settings');
          void c.radio.flush();
        } catch {
          c.notify({
            message: 'Account request failed. Check your credentials and connection.',
            kind: 'warn',
          });
        } finally {
          setBusy(false);
        }
      }}
    >
      {c.radio.account ? (
        <p>Signed in as {c.radio.account}</p>
      ) : (
        <>
          <label>
            Username
            <input
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              required
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        </>
      )}
      <button className="primary full" disabled={busy || !c.online}>
        {c.radio.account ? 'Sign out' : 'Sign in'}
      </button>
    </form>
  );
}
function Credits() {
  return (
    <>
      <p>
        Trail data and waterways ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          OpenStreetMap contributors
        </a>
        , available under the Open Database License (ODbL).
      </p>
      <p>
        Elevation via{' '}
        <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noreferrer">
          Mapzen Terrain Tiles on AWS
        </a>
        . United States 3DEP and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological
        Survey.{' '}
        <a
          href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md"
          target="_blank"
          rel="noreferrer"
        >
          Additional source credits
        </a>
        .
      </p>
      <p>
        MapLibre GL JS. Summit photograph by Marek Piwnicki via Pexels; sample portraits via Unsplash.
        Imagery is illustrative.
      </p>
      <Banner tone="warn">
        The simulated route, people, sample alerts, and weather are fictional. Contours and vegetation
        shading are generalized estimates, not field observations. This prototype does not replace a
        dedicated rescue beacon or local avalanche bulletin.
      </Banner>
    </>
  );
}
