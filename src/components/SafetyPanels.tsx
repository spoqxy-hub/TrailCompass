import { useState } from 'react';
import {
  Bell,
  Check,
  Clock3,
  HeartPulse,
  LocateFixed,
  MapPin,
  MountainSnow,
  PawPrint,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Siren,
  Snowflake,
  Timer,
  Trash2,
  TriangleAlert,
  UserRound,
} from 'lucide-react';
import {
  type Contact,
  type Bulletin,
  type HazardType,
  usable,
  HAZARD_NAMES,
  altitude,
  bearing,
  clock,
  direction,
  distance,
  duration,
  elapsed,
  grace,
  lengthLabel,
  nextReturn,
  riskLevel,
  riskNames,
  since,
  toInput,
} from '@/lib/trail';
import { Banner, CopyLocation, DataGrid, DateLine, PointInput, Row, Selector, type Props } from './Shared';
import { api } from '@/lib/radio';
import { RiskBadge } from './Navigator';

export function SafetyPanels({ c }: Props) {
  switch (c.sheet?.kind) {
    case 'plan':
      return <Plan c={c} />;
    case 'sos':
      return <Emergency c={c} />;
    case 'report':
      return <Report c={c} />;
    case 'hazard':
    case 'hazards':
      return <HazardList c={c} />;
    case 'risk':
      return <Risk c={c} />;
    default:
      return <Safety c={c} />;
  }
}
function Safety({ c }: Props) {
  const { t, radio, now, open, overdue } = c;
  const { beacon, checkedAt, deadline } = t.plan;
  const contacts = c.data.contacts.length;
  return (
    <>
      {beacon ? (
        <button className="destructive full" onClick={() => open('sos')}>
          <Radio size={18} />
          SOS {beacon.state} · View beacon
        </button>
      ) : (
        <div className={'return-hero' + (overdue ? ' late' : '')}>
          <div className="subhead">
            <span className="eyebrow">
              {checkedAt ? 'Checked in' : overdue ? 'Grace period' : 'Return by'}
            </span>
            <ShieldCheck size={23} />
          </div>
          <h3>
            {checkedAt
              ? clock(checkedAt)
              : overdue
                ? duration(Math.max(0, (deadline ?? 0) + grace - now))
                : deadline
                  ? clock(deadline)
                  : 'Not set'}
          </h3>
          <small>
            {checkedAt ? (
              <>
                <DateLine at={checkedAt} /> · {radio.waiting ? 'Pending sync' : 'Check-in saved'}
              </>
            ) : overdue ? (
              'Time until escalation'
            ) : deadline ? (
              <>
                <DateLine at={deadline} /> ·{' '}
                {t.plan.dispatch && radio.cloud && radio.scheduled && !radio.waiting
                  ? 'Cloud plan active'
                  : t.simulated
                    ? 'Simulated plan'
                    : 'Local reminder'}
              </>
            ) : (
              'Add a deadline for a safety reminder.'
            )}
          </small>
          {!checkedAt && !t.ended && (
            <button className="primary full" onClick={c.checkIn}>
              <Check size={18} />
              Check in safe
            </button>
          )}
        </div>
      )}
      {overdue && (
        <Banner tone="danger">
          Return time passed. Check in now to prevent escalation after the grace period.
        </Banner>
      )}
      {radio.status === 'rejected' && (
        <Banner tone="danger">
          Server rejected this plan. Verify the contacts with your administrator.
        </Banner>
      )}
      {!c.online && (
        <Banner tone="warn">
          Offline. A local check-in cannot cancel an active cloud alert until it syncs.
        </Banner>
      )}
      <div className="list">
        <Row
          icon={Timer}
          title="Return plan"
          sub={
            contacts
              ? `${contacts} emergency contact${contacts > 1 ? 's' : ''}`
              : 'Set time and emergency contacts'
          }
          disabled={!!beacon || !!t.ended}
          onClick={() => open('plan')}
        />
        <Row
          icon={TriangleAlert}
          title="Avalanche risk"
          end={<RiskBadge level={c.risk} />}
          onClick={() => open('risk')}
        />
        <Row
          icon={Radio}
          title="AWS Cloud services"
          sub="S3 · DynamoDB · IoT Core · Step Functions"
          onClick={() => open('aws')}
        />
        <Row
          icon={MapPin}
          title="Nearby hazards"
          end={<span className="tiny-tag">{c.hazards.length}</span>}
          onClick={() => open('hazards')}
        />
        <Row
          icon={HeartPulse}
          title="Ascent monitor"
          end={<small>{altitude(c.progress.rate, c.imp)}/h</small>}
          onClick={() => open('elevation')}
        />
      </div>
      {!radio.cloud && (
        <Banner tone="warn">
          Test alerts only. No emergency services, SMS or voice calls are connected. In an emergency, use a
          phone or dedicated rescue beacon.
        </Banner>
      )}
      {t.simulated && !t.ended && !!deadline && !checkedAt && !beacon && (
        <button
          className="text-link"
          onClick={() => (overdue ? c.sos('overdue') : c.setPlan(c.now - 1000, c.data.contacts))}
        >
          <Timer size={15} />
          {overdue ? 'Skip grace period in simulation' : 'Simulate missed return'}
        </button>
      )}
      {!beacon && (
        <button className="secondary full danger-text" onClick={() => open('sos')}>
          <Radio size={19} />
          Emergency SOS
        </button>
      )}
    </>
  );
}
function Plan({ c }: Props) {
  const { deadline, checkedAt } = c.t.plan;
  const planned = deadline && deadline > c.now && !checkedAt ? deadline : nextReturn(c.now);
  const [when, setWhen] = useState(toInput(planned)),
    [contacts, setContacts] = useState<Contact[]>(c.data.contacts),
    [adding, setAdding] = useState(!c.data.contacts.length);
  const [name, setName] = useState(''),
    [phone, setPhone] = useState(''),
    [error, setError] = useState('');
  const at = Date.parse(when);
  const traveled = c.progress.length;
  const estimate =
    c.now + (elapsed(c.t, c.now) * (c.guide?.remaining ?? traveled)) / Math.max(traveled, 1) + 1800000;
  const live = c.radio.cloud && !c.t.simulated;
  function add() {
    const number = phone.replace(/[\s()\-.]/g, '');
    if (!name.trim() || !/^\+[1-9]\d{6,14}$/.test(number)) {
      setError('Enter a contact name and international number, including + and the country code.');
      return null;
    }
    if (contacts.some((p) => p.phone === number)) {
      setError('This phone number is already in your plan.');
      return null;
    }
    const next = [...contacts, { name: name.trim(), phone: number }];
    setContacts(next);
    setAdding(false);
    setPhone('');
    setName('');
    setError('');
    return next;
  }
  if (c.t.ended)
    return (
      <>
        <Banner>Trip completed and checked in.</Banner>
        <button className="primary full" onClick={() => c.open('start')}>
          New trip
        </button>
      </>
    );
  if (c.t.plan.beacon)
    return (
      <button className="destructive full" onClick={() => c.open('sos')}>
        View active SOS
      </button>
    );
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!Number.isFinite(at) || at < c.now || at > c.now + 30 * 86400000) {
          setError('Choose a future date and time within 30 days.');
          return;
        }
        const list = adding && (phone || name) ? add() : contacts;
        if (!list) return;
        if (live && !list.length) {
          setError('Add at least one verified contact.');
          return;
        }
        c.setPlan(at, list);
      }}
    >
      <label>
        Planned return · local time
        <input type="datetime-local" required value={when} onChange={(e) => setWhen(e.target.value)} />
      </label>
      {traveled > 20 && estimate < c.now + 30 * 86400000 && (
        <button type="button" className="text-link" onClick={() => setWhen(toInput(estimate))}>
          <Clock3 size={15} />
          Use {clock(estimate)} · same pace back + 30 min
        </button>
      )}
      <div className="timeline">
        <div>
          <Bell size={17} />
          <span>Check-in reminder</span>
          <strong>{Number.isFinite(at) ? clock(at) : '—'}</strong>
        </div>
        <div>
          <Siren size={17} />
          <span>Escalation after 15 min</span>
          <strong>{Number.isFinite(at) ? clock(at + grace) : '—'}</strong>
        </div>
      </div>
      <div className="form-group">
        <div className="subhead">
          <span>Emergency contacts</span>
          {!adding && contacts.length < 5 && (
            <button type="button" className="text-link" onClick={() => setAdding(true)}>
              <Plus size={15} />
              Add
            </button>
          )}
        </div>
        {!!contacts.length && (
          <div className="list">
            {contacts.map((p) => (
              <Row
                icon={UserRound}
                key={p.phone}
                title={p.name}
                sub={p.phone}
                end={
                  <button
                    className="icon-button"
                    type="button"
                    title={'Remove ' + p.name}
                    onClick={() => setContacts(contacts.filter((x) => x.phone !== p.phone))}
                  >
                    <Trash2 size={17} />
                  </button>
                }
              />
            ))}
          </div>
        )}
        {adding && (
          <div className="contact-entry">
            <input
              aria-label="Contact name"
              maxLength={40}
              placeholder="Contact name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              aria-label="Phone number"
              placeholder="+1 555 010 1234"
              value={phone}
              maxLength={25}
              type="tel"
              onChange={(e) => setPhone(e.target.value)}
            />
            <button type="button" className="text-link" onClick={add}>
              <Plus size={16} />
              Add contact
            </button>
          </div>
        )}
      </div>
      {error && <Banner tone="danger">{error}</Banner>}
      <Banner tone={live ? 'info' : 'warn'}>
        {live
          ? 'Only approved, consenting contacts receive SMS and voice alerts. Confirm the plan has synced before leaving.'
          : 'Test plan only. No SMS or calls will be made. Use test numbers; contacts and coordinates sync with this server.'}
      </Banner>
      <button type="submit" className="primary full">
        <ShieldCheck size={18} />
        Save return plan
      </button>
      <div className="subhead">
        {!checkedAt && (
          <button className="text-link" type="button" onClick={c.checkIn}>
            <Check size={16} />
            Check in safe
          </button>
        )}
        {deadline && !checkedAt && (
          <button className="text-link danger-text" type="button" onClick={() => c.setPlan(null, contacts)}>
            Cancel plan
          </button>
        )}
      </div>
    </form>
  );
}
function Emergency({ c }: Props) {
  const beacon = c.t.plan.beacon;
  const [resolve, setResolve] = useState(false);
  const live = (beacon ? !!c.t.plan.dispatch : c.radio.cloud) && !c.t.simulated,
    point = beacon?.fix ?? c.t.location;
  const [retrying, setRetrying] = useState(false);
  return (
    <>
      <div className="emergency-heading">
        <div>
          <Radio size={34} />
        </div>
        <h3>
          {beacon
            ? beacon.state === 'queued'
              ? 'SOS queued'
              : beacon.state === 'published'
                ? 'Broker acknowledged'
                : 'Test SOS recorded'
            : live
              ? 'Send a distress signal?'
              : 'Test emergency SOS'}
        </h3>
        {beacon && (
          <small>
            {beacon.trigger === 'overdue' ? 'Missed check-in' : 'Manual beacon'} · {clock(beacon.at)}
          </small>
        )}
      </div>
      {!live && beacon?.state !== 'published' ? (
        <Banner tone="danger">
          {c.t.simulated ? 'Simulation. These are not your GPS coordinates. ' : ''}No rescue agency or
          contact will be notified. In a real emergency, call local emergency services or use a dedicated
          satellite beacon.
        </Banner>
      ) : (
        <Banner tone="danger">
          This forwards telemetry to the configured cloud service, not directly to emergency services.
          Broker acknowledgment does not confirm rescue or contact delivery.
        </Banner>
      )}
      <div className="form-group">
        <label>{c.t.simulated ? 'Simulated position' : `Last position · ${since(point.at, c.now)}`}</label>
        <CopyLocation c={c} point={point} />
      </div>
      <DataGrid
        items={[
          ['Elevation', altitude(point.alt, c.imp)],
          ['Battery', c.battery < 0 ? 'Unknown' : `${c.battery}%`],
          ['Breadcrumbs', c.t.track.length],
        ]}
      />
      {!beacon ? (
        <>
          {!c.online && (
            <Banner tone="warn">
              No connection. Saved packets will retry automatically when the app reconnects.
            </Banner>
          )}
          {live && !c.data.contacts.length && (
            <Banner tone="warn">No contacts set. The cloud beacon will have no contact recipients.</Banner>
          )}
          <button className="destructive full sos-confirm" onClick={() => c.sos('manual')}>
            <Radio size={22} />
            {live ? 'Send SOS' : 'Send test SOS'}
          </button>
          <button className="secondary full" onClick={c.close}>
            Cancel
          </button>
        </>
      ) : (
        <>
          {beacon.state === 'queued' && (
            <>
              <Banner tone="warn">
                Awaiting server acknowledgment. Keep the app open to retry when connected.
              </Banner>
              <button
                className="secondary full"
                disabled={retrying || !c.online}
                onClick={async () => {
                  setRetrying(true);
                  await c.radio.flush();
                  setRetrying(false);
                }}
              >
                <RefreshCw size={17} />
                {c.online ? 'Retry now' : 'Waiting for connection'}
              </button>
            </>
          )}
          {resolve && (
            <Banner>
              Check-in marks this incident resolved. It does not retract a packet already queued or sent.
            </Banner>
          )}
          <button className="primary full" onClick={() => (resolve ? c.checkIn() : setResolve(true))}>
            <Check size={18} />
            {resolve ? 'Confirm I’m safe' : 'Resolve & check in'}
          </button>
        </>
      )}
    </>
  );
}
function Risk({ c }: Props) {
  const [draft, setDraft] = useState<Bulletin>(c.data.bulletin),
    terrain = c.s3Terrain || c.terrain;
  const [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  const valid = usable(draft, c.t.location, c.now),
    source = draft.source;
  function set(values: Bulletin) {
    setDraft({ ...values, source: undefined, updated: c.now });
    setError('');
  }
  async function load() {
    setError('');
    setLoading(true);
    try {
      const result = await api('/api/conditions', { lat: c.t.location.lat, lon: c.t.location.lon });
      const report = await result.json();
      if (!result.ok) throw Error(report.error || 'No current forecast.');
      setDraft(report as Bulletin);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  const modified = JSON.stringify(draft) !== JSON.stringify(c.data.bulletin);
  const level = !valid ? 0 : modified ? riskLevel(terrain ? { ...terrain, ...draft } : null) : c.risk;
  return (
    <>
      <div className="risk-scale">
        <div className="subhead">
          <h3>{riskNames[level]}</h3>
          <span>{level ? `Level ${level} of 5` : 'No estimate'}</span>
        </div>
        <div>
          {riskNames.slice(1).map((name, i) => (
            <i title={name} key={name} className={level === i + 1 ? 'selected' : ''} />
          ))}
        </div>
        <small>
          {c.t.simulated
            ? 'Training conditions'
            : c.modeled && !modified
              ? 'SageMaker model'
              : 'Local estimate'}{' '}
          · Not an official forecast
        </small>
      </div>
      {terrain ? (
        <DataGrid
          items={[
            ['Slope', `${terrain.slope}°`],
            ['Aspect', `${terrain.aspect}° ${direction(terrain.aspect)}`],
            ['Elevation', altitude(terrain.elevation, c.imp)],
          ]}
        />
      ) : (
        <Banner>Open a terrain map covering your location to calculate slope and aspect.</Banner>
      )}
      {terrain && (
        <small className="aws-meta">
          Slope, aspect and ground elevation from Amazon S3 ({c.s3Terrain ? (c.s3Terrain.fromCache ? 'cached offline' : 'live Mapzen DEM tile') : 'saved offline grid'}) ·
          simulated position coordinates are labeled separately.
        </small>
      )}
      <div className="form-group">
        <button className="secondary full" onClick={load} disabled={loading || !c.online}>
          <RefreshCw size={16} className={loading ? 'spin' : ''} />
          {loading
            ? 'Checking conditions…'
            : c.online
              ? 'Import US forecast & weather'
              : 'Connect to import conditions'}
        </button>
        {error && <Banner tone="warn">{error}</Banner>}
        {!valid ? (
          <Banner tone="warn">
            Saved conditions expired or you moved out of range. Refresh the forecast before using these
            inputs.
          </Banner>
        ) : source ? (
          <div className="log-entry">
            <h3>{source.zone}</h3>
            <strong>
              {source.warning ? 'Warning · ' : ''}
              {riskNames[draft.forecast]} · {draft.forecast}/5
            </strong>
            <small>
              {source.center} via Avalanche.org
              <br />
              Issued {new Date(source.issued).toLocaleString()}
              <br />
              Expires {new Date(source.expires).toLocaleString()}
            </small>
            <p>{source.advice}</p>
            <a href={source.url} target="_blank" rel="noreferrer">
              Read the full avalanche forecast ↗
            </a>
            <small>
              Weather model:{' '}
              <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
                Open-Meteo
              </a>{' '}
              · {new Date(source.weatherTime).toLocaleString()}
            </small>
          </div>
        ) : (
          <small>
            Uses the trip position{c.t.simulated ? ' (simulated)' : ''}. Open-Meteo receives approximate
            coordinates. Manual inputs expire after 8 hours.
          </small>
        )}
      </div>
      <div className="form-group">
        <label>
          Regional danger rating
          <select
            value={valid ? draft.forecast : 0}
            onChange={(e) => set({ ...draft, forecast: +e.target.value })}
          >
            {riskNames.map((r, i) => (
              <option key={r} value={i}>
                {i ? `${i} · ` : ''}
                {r}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field-pair">
        <label>
          New snow · 24h (cm)
          <input
            type="number"
            min={0}
            max={500}
            value={draft.snowfall}
            onChange={(e) => set({ ...draft, snowfall: Math.min(500, Math.max(0, +e.target.value)) })}
          />
        </label>
        <label>
          Wind (km/h)
          <input
            type="number"
            min={0}
            max={400}
            value={draft.wind}
            onChange={(e) => set({ ...draft, wind: Math.min(400, Math.max(0, +e.target.value)) })}
          />
        </label>
      </div>
      <Banner tone="warn">
        For training only. Local terrain, new snow, wind, and your entered regional rating cannot establish
        slope safety. Consult a current professional avalanche bulletin and avoid uncertain terrain.
      </Banner>
      <div className="row-buttons">
        <button
          className="secondary"
          onClick={() => {
            c.settings({ overlay: 'slope' });
            c.close();
          }}
        >
          Slope map
        </button>
        <button
          className="primary"
          disabled={!valid || loading}
          onClick={() => {
            c.update((d) => ({ ...d, bulletin: draft }));
            c.close();
            c.notify({ message: 'Conditions updated' });
          }}
        >
          Save conditions
        </button>
      </div>
    </>
  );
}
function Report({ c }: Props) {
  const [type, setType] = useState<HazardType>('ICE'),
    [description, setDescription] = useState(''),
    [hours, setHours] = useState('12');
  const point = c.sheet?.point ?? c.t.location;
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        c.report(type, description.trim() || `${HAZARD_NAMES[type]} reported`, point, +hours);
      }}
    >
      <Selector
        label="Hazard type"
        value={type}
        set={setType}
        options={[
          ['ICE', 'Ice', Snowflake],
          ['AVALANCHE', 'Avalanche', MountainSnow],
          ['WILDLIFE', 'Wildlife', PawPrint],
        ]}
      />
      <label>
        What did you see?
        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe the conditions and any visible signs…"
          maxLength={280}
        />
      </label>
      <PointInput c={c} type="report" point={point} />
      <div className="form-group">
        <label>Keep report visible for</label>
        <Selector
          label="Report duration"
          options={[
            ['2', '2 hr'],
            ['6', '6 hr'],
            ['12', '12 hr'],
            ['24', '24 hr'],
          ]}
          value={hours}
          set={setHours}
        />
      </div>
      <small className="fineprint">
        {c.t.simulated
          ? 'Simulation · Reports are only visible to you and your demo group.'
          : 'The description and coordinates will be visible to other TrailCompass users nearby.'}{' '}
        {!c.online && 'Your report will sync when reconnected.'}
      </small>
      <button className="primary full">
        <TriangleAlert size={17} />
        Submit report
      </button>
    </form>
  );
}
const icons = { AVALANCHE: MountainSnow, ICE: Snowflake, WILDLIFE: PawPrint };
function HazardList({ c }: Props) {
  const selected = c.hazards.find((h) => h.id === c.sheet?.id);
  const loc = c.t.location;
  if (selected) {
    const Icon = icons[selected.type];
    return (
      <>
        <div className="feature-number amber">
          <Icon size={28} />
          <div>
            <h3>{HAZARD_NAMES[selected.type]}</h3>
            <small>
              {selected.demo ? 'Simulated · ' : ''}
              {selected.own ? 'You · ' : ''}
              {since(selected.at, c.now)}
            </small>
          </div>
        </div>
        <p>{selected.description}</p>
        <DataGrid
          items={[
            ['Distance', lengthLabel(distance(selected, loc), c.imp)],
            ['Direction', direction(bearing(loc, selected))],
            ['Expires in', duration(Math.max(0, selected.expires - c.now))],
          ]}
        />
        <CopyLocation c={c} point={selected} />
        <button
          className="primary full"
          onClick={() => {
            c.settings({ hazards: true });
            c.focus(selected, 2.6);
          }}
        >
          <LocateFixed size={17} />
          Show on map
        </button>
      </>
    );
  }
  return (
    <>
      <p>Unverified field reports near your location. Expired reports are removed automatically.</p>
      {c.hazards.length ? (
        <div className="list">
          {[...c.hazards]
            .sort((a, b) => distance(a, loc) - distance(b, loc))
            .map((h) => (
              <Row
                icon={icons[h.type]}
                key={h.id}
                title={`${HAZARD_NAMES[h.type]} · ${lengthLabel(distance(h, loc), c.imp)}`}
                sub={`${h.description} · ${since(h.at, c.now)}`}
                onClick={() => c.open('hazard', h.id)}
              />
            ))}
        </div>
      ) : (
        <Banner>No recent reports. Absence of reports does not mean safe conditions.</Banner>
      )}
      <button className="primary full" onClick={() => c.open('report')}>
        <TriangleAlert size={17} />
        Report hazard
      </button>
    </>
  );
}
