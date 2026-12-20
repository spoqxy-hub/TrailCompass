import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type Area,
  type Contact,
  type Fix,
  type Hazard,
  type HazardType,
  type MapTarget,
  type Notice,
  type Pack,
  type Panel,
  type Pin,
  type Point,
  type Prefs,
  type Stored,
  type Terrain,
  type Trip,
  altitude,
  areas,
  bearing,
  usable,
  contains,
  delta,
  direction,
  distance,
  elapsed,
  grace,
  guidance,
  observeTerrain,
  packet,
  reverseIndex,
  riskLevel,
  stats,
  uid,
} from './trail';
import { sampleAwsTerrain } from './dem';
import { demoBuddies, examples, fresh, training } from './training';
import {
  fetchRegion,
  listRegions,
  loadTrip,
  registerOffline,
  removeRegion,
  saveRegion,
  saveTrip,
} from './offline';
import { getLocation, permissions, positionFix, speak, useSensors } from './sensors';
import { api, useRadio } from './radio';

type Sheet = { kind: Panel; id?: string; point?: Point };
export function useTrail() {
  const [data, setData] = useState<Stored>(() => fresh(0)),
    model = useRef(data);
  const [now, setNow] = useState(0),
    [ready, setReady] = useState(false),
    [network, setNetwork] = useState(true);
  const [sheet, setSheet] = useState<Sheet | null>(null),
    [pick, setPick] = useState<'waypoint' | 'report' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null),
    noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [whiteout, setWhiteout] = useState(false),
    [collapsed, setCollapsed] = useState(false);
  const [camera, setCamera] = useState<MapTarget>({ fit: true });
  const [saved, setSaved] = useState<Area[]>([]),
    [pack, setPack] = useState<Pack | null>(null),
    [area, setArea] = useState<Area>(areas[0]);
  const [download, setDownload] = useState<{ id: string; percent: number } | null>(null),
    [locating, setLocating] = useState(false);
  const packRef = useRef<Pack | null>(null),
    memoryFailure = useRef(false);
  const [inference, setInference] = useState<{ key: string; level: number } | null>(null);
  const t = data.current,
    prefs = data.prefs,
    imp = prefs.imperial,
    online = network && !prefs.simulateOffline;
  const close = useCallback(() => {
    setSheet(null);
    setPick(null);
  }, []);
  const open = useCallback((kind: Panel, id?: string, point?: Point) => {
    setNotice((n) => (n?.kind === 'warn' ? n : null));
    setPick(null);
    setSheet({ kind, id, point });
  }, []);
  const notify = useCallback((n: Notice) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(n);
    noticeTimer.current = setTimeout(() => setNotice(null), n.kind === 'warn' ? 6500 : 3400);
  }, []);
  const warnStorage = useCallback(() => {
    if (memoryFailure.current) return;
    memoryFailure.current = true;
    notify({ message: 'Storage unavailable. Offline data may not be kept.', kind: 'warn' });
  }, [notify]);
  const update = useCallback(
    (fn: (state: Stored) => Stored) => {
      const next = fn(model.current);
      model.current = next;
      setData(next);
      if (next.owner) void saveTrip(next).catch(warnStorage);
      return next;
    },
    [warnStorage],
  );
  const change = useCallback(
    (fn: (trip: Trip) => Trip) => update((s) => ({ ...s, current: fn(s.current) })),
    [update],
  );
  const settings = useCallback(
    (values: Partial<Prefs>) => update((s) => ({ ...s, prefs: { ...s.prefs, ...values } })),
    [update],
  );
  const choose = useCallback((p: Pack | null, a: Area, target: MapTarget = { fit: true }) => {
    setPack(p);
    setArea(a);
    packRef.current = p;
    setCamera(target);
  }, []);
  const install = useCallback(async (p: Pack) => {
    await saveRegion(p);
    setSaved(await listRegions());
  }, []);
  useEffect(() => {
    let active = true;
    const wentOnline = () => setNetwork(navigator.onLine);
    wentOnline();
    window.addEventListener('online', wentOnline);
    window.addEventListener('offline', wentOnline);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    void registerOffline().catch(() => {});
    void (async () => {
      const stored = await loadTrip().catch(() => {
        warnStorage();
        return null;
      });
      const regions = await listRegions().catch(() => []);
      if (!active) return;
      const initial = stored ?? fresh(Date.now());
      setNow(Date.now());
      setSaved(regions);
      update(() => initial);
      setReady(true);
      const selected =
        regions.find((a) => a.id === initial.current.region) ??
        areas.find((a) => a.id === initial.current.region);
      if (!selected) {
        const { lat, lon } = initial.current.location;
        choose(null, {
          id: 'outside',
          lat,
          lon,
          name: 'GPS track',
          location: 'No terrain saved',
          bytes: 0,
          custom: true,
        });
        return;
      }
      setArea(selected);
      try {
        const map = await fetchRegion(selected);
        if (!active) return;
        choose(map, selected);
        if (!regions.some((r) => r.id === selected.id)) await install(map).catch(warnStorage);
      } catch {
        if (active)
          notify({ message: 'No saved terrain here. Connect to download this map.', kind: 'warn' });
      }
    })();
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('online', wentOnline);
      window.removeEventListener('offline', wentOnline);
    };
  }, [choose, install, notify, update, warnStorage]);
  const commit = useCallback(
    (fix: Fix) => {
      let complete = false;
      change((trip) => {
        if (trip.ended) return trip;
        if (trip.runningSince === null) return { ...trip, location: fix };
        if (trip.back !== null) {
          const back = reverseIndex(trip, fix, trip.back);
          complete = back === null;
          return {
            ...trip,
            location: fix,
            back,
            ...(complete ? { elapsed: elapsed(trip, Date.now()), runningSince: null } : {}),
          };
        }
        const last = trip.track[trip.track.length - 1];
        const moved = !last || distance(last, fix) >= Math.min(10, Math.max(3, fix.accuracy * 0.5));
        return { ...trip, location: fix, track: moved ? [...trip.track, fix] : trip.track };
      });
      if (complete) {
        setWhiteout(false);
        notify({ message: 'Start reached. Recording paused.' });
        if (model.current.prefs.voice) speak('You have reached your starting point.');
      }
    },
    [change, notify],
  );
  const [s3Sample, setS3Sample] = useState<{
    lat: number; lon: number;
    terrain: Terrain & { fromCache: boolean; sourceUrl: string };
  } | null>(null);
  const demKey = `${Math.round(t.location.lat * 2000)}:${Math.round(t.location.lon * 2000)}`;
  useEffect(() => {
    if (!online) {
      void sampleAwsTerrain({ lat: t.location.lat, lon: t.location.lon })
        .then(value => setS3Sample({ lat: t.location.lat, lon: t.location.lon, terrain: value })).catch(() => {});
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void sampleAwsTerrain({ lat: t.location.lat, lon: t.location.lon })
        .then(value => { if (active) setS3Sample({ lat: t.location.lat, lon: t.location.lon, terrain: value }); })
        .catch(() => {});
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [demKey, online, t.location.lat, t.location.lon]);
  const readAltitude = useCallback(
    (p: Fix) => observeTerrain(packRef.current, p)?.elevation,
    [],
  );
  const sensors = useSensors(model, ready && !t.simulated && !t.ended, commit, readAltitude);
  const battery = t.simulated ? 84 : sensors.battery,
    weak = t.simulated ? prefs.weak : sensors.poor;
  const read = useCallback(() => model.current, []);
  const radio = useRadio(read, data.group, update, online, battery, ready, notify);
  const { walk, rotate } = sensors,
    { send, cloud } = radio;
  const progress = useMemo(() => stats(t.track), [t.track]);
  const hasHeading = t.simulated || sensors.compass;
  const guide = useMemo(() => {
    const g = guidance(t, sensors.heading, imp);
    if (!g || hasHeading) return g;
    const az = Math.round(g.azimuth) % 360;
    return {
      ...g,
      turn: `Bearing ${az}° ${direction(az)}`,
      difference: g.azimuth,
      cue: `No device heading. Bearing ${az} degrees, ${elevationWords(g.meters, imp)} to ${g.waypoint}.`,
    };
  }, [t, sensors.heading, hasHeading, imp]);
  const terrain = s3Sample?.terrain || observeTerrain(pack, t.location);
  const { forecast, wind, snowfall } = data.bulletin;
  const conditions =
    terrain && forecast && usable(data.bulletin, t.location, now)
      ? { ...terrain, forecast, wind, snowfall }
      : null;
  const riskKey = JSON.stringify(conditions);
  const modeled = !!inference && inference.key === riskKey;
  const risk = modeled ? Math.max(forecast, inference.level) : riskLevel(conditions);
  useEffect(() => {
    if (!radio.cloud || !online || riskKey === 'null' || t.simulated) return;
    const timer = setTimeout(() => {
      void api('/api/risk', JSON.parse(riskKey))
        .then((r) => r.json())
        .then((r) => {
          if (r.source === 'SageMaker') setInference({ key: riskKey, level: r.level });
        })
        .catch(() => {});
    }, 1000);
    return () => clearTimeout(timer);
  }, [online, riskKey, radio.cloud, t.simulated]);
  const useMesh = !online || radio.status === 'retrying';
  const peers = [
    ...(t.simulated ? demoBuddies(now, useMesh) : []),
    ...radio.peers.filter(
      (p) =>
        now - p.at < 1800000 &&
        (!useMesh || !radio.mesh.some((m) => m.name === p.name && now - m.at < 45000)),
    ),
    ...(useMesh ? radio.mesh.filter((p) => now - p.at < 45000) : []),
  ];
  const hazards = Array.from(
    new Map(
      [...(t.simulated ? examples(t.started) : []), ...(data.nearby ?? []), ...data.reports]
        .filter((h) => h.expires > now && h.demo === t.simulated)
        .map((h) => [h.id, h]),
    ).values(),
  );
  const alert = useCallback(
    (message: string) => {
      notify({ message, kind: 'warn' });
      if (model.current.prefs.voice) speak(message);
      if ('Notification' in window && Notification.permission === 'granted') {
        navigator.serviceWorker
          ?.getRegistration()
          .then((reg) => reg?.showNotification('TrailCompass', { body: message, icon: '/icon.svg' }))
          .catch(() => {});
      }
    },
    [notify],
  );
  const alarms = useRef(new Set<string>());
  useEffect(() => {
    if (!ready || !prefs.alerts || t.ended) return;
    for (const h of hazards) {
      const m = distance(h, t.location);
      if (!h.own && m < 350 && !alarms.current.has(h.id)) {
        alarms.current.add(h.id);
        alert(`${h.type.toLowerCase()} report ${altitude(m, imp)} away. ${h.description}`);
        break;
      }
    }
    const key = `ascent-${t.id}`;
    if (progress.rate > prefs.ascentLimit && !alarms.current.has(key)) {
      alarms.current.add(key);
      alert(`Fast ascent: ${altitude(progress.rate, imp)}/h. Slow down and monitor for altitude illness.`);
    } else if (progress.rate < prefs.ascentLimit * 0.8) alarms.current.delete(key);
  }, [ready, prefs.alerts, prefs.ascentLimit, hazards, t, progress.rate, imp, alert]);
  const speakCue = useCallback(() => {
    const heading = hasHeading
      ? `Heading ${sensors.heading} degrees, ${direction(sensors.heading)}.`
      : 'Heading unavailable.';
    const msg = guide?.cue ?? `${heading} Elevation ${elevationWords(t.location.alt, imp)}.`;
    if (!speak(msg))
      notify({ message: 'No speech engine available. Text guidance remains active.', kind: 'warn' });
  }, [guide, sensors.heading, t.location.alt, hasHeading, imp, notify]);
  const spoken = useRef({ time: 0, angle: 0, target: -1 });
  useEffect(() => {
    if (!ready || !prefs.voice || t.runningSince === null || !now) return;
    const seconds = (now - spoken.current.time) / 1000;
    const deviated =
      guide &&
      Math.abs(guide.difference) > 18 &&
      Math.abs(delta(spoken.current.angle, sensors.heading)) > 12;
    if (
      seconds >= prefs.voiceInterval ||
      (seconds >= 6 && (deviated || spoken.current.target !== (t.back ?? -1)))
    ) {
      spoken.current = { time: now, angle: sensors.heading, target: t.back ?? -1 };
      speakCue();
    }
  }, [
    ready,
    now,
    prefs.voice,
    prefs.voiceInterval,
    t.runningSince,
    sensors.heading,
    guide,
    t.back,
    speakCue,
  ]);
  function toggleVoice(on: boolean) {
    settings({ voice: on });
    if (on) {
      spoken.current = { time: Date.now(), angle: sensors.heading, target: t.back ?? -1 };
      speakCue();
    } else window.speechSynthesis?.cancel();
  }
  const simulate = useCallback(() => {
    const trip = model.current.current;
    if (!trip.simulated || trip.runningSince === null) return;
    if (model.current.prefs.weak) {
      walk(12);
      return;
    }
    const next = trip.back !== null ? trip.track[trip.back] : trip.ahead[0];
    if (!next) {
      settings({ demoWalk: false });
      notify({ message: 'End of the simulated route.' });
      return;
    }
    rotate(bearing(trip.location, next));
    if (trip.back === null) change((x) => ({ ...x, ahead: x.ahead.slice(1) }));
    commit({ ...next, at: Date.now() });
  }, [walk, rotate, settings, change, commit, notify]);
  useEffect(() => {
    if (!ready || !t.simulated || !prefs.demoWalk || t.runningSince === null) return;
    const timer = setInterval(simulate, 4000);
    return () => clearInterval(timer);
  }, [ready, t.simulated, t.runningSince, prefs.demoWalk, simulate]);
  const sos = useCallback(
    (trigger: 'manual' | 'overdue') => {
      const trip = model.current.current;
      if (trip.plan.beacon) return;
      const id = trigger === 'overdue' ? `overdue-${trip.id}-${trip.plan.deadline}` : uid();
      const next = change((x) => ({
        ...x,
        plan: {
          ...x.plan,
          dispatch: !trip.simulated && (trigger === 'overdue' ? !!trip.plan.dispatch : online),
          checkedAt: null,
          beacon: { id, trigger, at: Date.now(), state: 'queued', fix: x.location },
        },
      }));
      void send(packet(next, battery, trigger, id));
      setWhiteout(false);
      open('sos');
    },
    [change, send, online, battery, open],
  );
  const deadline = t.plan.deadline;
  const overdue = !!(deadline && !t.plan.checkedAt && !t.plan.beacon && !t.ended && now >= deadline);
  useEffect(() => {
    if (!ready || !overdue || !deadline) return;
    if (now >= deadline + grace) {
      sos('overdue');
      return;
    }
    const key = 'return' + deadline;
    if (!alarms.current.has(key)) {
      alarms.current.add(key);
      alert('Return time reached. Check in within the 15-minute grace period.');
      open('safety');
    }
  }, [ready, overdue, deadline, now, sos, alert, open]);
  function setPlan(deadline: number | null, contacts: Contact[]) {
    const next = update((s) => ({
      ...s,
      contacts,
      current: {
        ...s.current,
        plan: {
          ...s.current.plan,
          dispatch: !!deadline && online && !s.current.simulated,
          deadline,
          checkedAt: null,
        },
      },
    }));
    void radio.send(packet(next, battery, 'plan'));
    open('safety');
    notify({ message: online ? 'Safety plan saved' : 'Plan queued. No server monitoring until synced.' });
  }
  function checkIn() {
    const next = change((x) => ({
      ...x,
      plan: { ...x.plan, dispatch: false, checkedAt: Date.now(), beacon: null },
    }));
    void radio.send(packet(next, battery, 'checkin'));
    close();
    notify({
      message: online ? 'Checked in on this device' : 'Check-in queued. Remote alert may still trigger.',
      kind: online ? 'ok' : 'warn',
    });
  }
  async function activate(a: Area, view: boolean) {
    if (!online && !saved.some((x) => x.id === a.id)) {
      notify({ message: 'Connect to download a new area.', kind: 'warn' });
      return;
    }
    setDownload({ id: a.id, percent: 1 });
    try {
      const m = await fetchRegion(a, (percent) => setDownload({ id: a.id, percent }));
      if (!saved.some((x) => x.id === a.id)) {
        await install(m);
        notify({ message: `${a.name} saved for offline use` });
        void navigator.storage?.persist?.().catch(() => {});
      }
      if (view) {
        choose(m, a);
        close();
      }
    } catch (e) {
      notify({ message: (e as Error).message, kind: 'warn' });
    } finally {
      setDownload(null);
    }
  }
  async function custom(center: Point, name: string, view = true) {
    if (!online) {
      notify({ message: 'A connection is required to download terrain.', kind: 'warn' });
      return;
    }
    setDownload({ id: 'custom', percent: 1 });
    try {
      const m = await (
        await import('./custom')
      ).buildArea(center, name, (percent) => setDownload({ id: 'custom', percent }));
      await install(m);
      if (view) {
        choose(m, m.area);
        close();
      }
      if (!model.current.current.simulated && contains(m.area, model.current.current.location))
        change((x) => ({ ...x, region: m.area.id }));
      notify({ message: `${name} saved for offline use` });
    } catch (e) {
      notify({ message: (e as Error).message, kind: 'warn' });
    } finally {
      setDownload(null);
    }
  }
  async function remove(a: Area) {
    try {
      await removeRegion(a.id);
      setSaved(await listRegions());
      notify({ message: 'Download removed' });
    } catch {
      warnStorage();
    }
  }
  function focus(point: Point = t.location, zoom = 2.1) {
    const follow = point === t.location;
    if (!contains(area, point)) {
      const other = [...saved, ...areas].find((a) => contains(a, point));
      if (!other) {
        choose(
          null,
          {
            id: 'outside',
            name: 'GPS track',
            location: 'No terrain saved',
            bytes: 0,
            custom: true,
            lat: point.lat,
            lon: point.lon,
          },
          { center: point, zoom, follow },
        );
      } else
        void fetchRegion(other)
          .then((m) => choose(m, other, { center: point, zoom, follow }))
          .catch(() => notify({ message: 'Download this area first.', kind: 'warn' }));
    } else setCamera({ center: point, zoom, follow });
    close();
  }
  async function home() {
    if (!contains(area, t.location)) {
      focus(t.location);
      return;
    }
    setCamera({ fit: true });
    close();
  }
  function pause() {
    const at = Date.now();
    change((x) => ({ ...x, elapsed: elapsed(x, at), runningSince: x.runningSince === null ? at : null }));
    if (t.runningSince !== null) window.speechSynthesis?.cancel();
  }
  function backtrack(start: boolean) {
    if (start && t.track.length < 2) {
      notify({ message: 'Record at least two locations before backtracking.', kind: 'warn' });
      return;
    }
    const idx = start ? reverseIndex(t, t.location, t.track.length - 1) : null;
    if (start && idx === null) {
      notify({ message: 'You’re already at the start.' });
      return;
    }
    change((x) => ({ ...x, back: idx, runningSince: x.runningSince ?? Date.now() }));
    setWhiteout(false);
    close();
    spoken.current.time = 0;
    if (!start) window.speechSynthesis?.cancel();
    if (start && !contains(area, t.location)) focus();
    notify({ message: start ? 'Backtracking along saved breadcrumbs' : 'Backtrack stopped' });
  }
  function finish() {
    if (t.plan.beacon) return;
    const at = Date.now();
    const next = change((x) => ({
      ...x,
      ended: at,
      runningSince: null,
      elapsed: elapsed(x, at),
      back: null,
      plan: { ...x.plan, checkedAt: at },
    }));
    void radio.send(packet(next, battery, 'finish'));
    window.speechSynthesis?.cancel();
    open('trips');
  }
  function replaceTrip(trip: Trip) {
    const at = Date.now(),
      old = model.current.current;
    const ended = old.ended
      ? old
      : {
          ...old,
          elapsed: elapsed(old, at),
          runningSince: null,
          ended: at,
          back: null,
          plan: { ...old.plan, checkedAt: at },
        };
    if (!old.ended) void radio.send(packet({ ...model.current, current: ended }, battery, 'finish'));
    update((s) => ({
      ...s,
      current: trip,
      archive: [ended, ...s.archive].slice(0, 40),
      prefs: { ...s.prefs, weak: false, demoWalk: false, voice: false },
      bulletin: {
        snowfall: trip.simulated ? 12 : 0,
        wind: trip.simulated ? 18 : 0,
        forecast: trip.simulated ? 2 : 0,
      },
    }));
    setCollapsed(false);
    setWhiteout(false);
    window.speechSynthesis?.cancel();
    close();
  }
  async function start(simulated: boolean, name: string) {
    if (t.plan.beacon) {
      open('sos');
      return;
    }
    setLocating(true);
    try {
      if (simulated) {
        const m = await fetchRegion(areas[0]);
        replaceTrip(training(Date.now(), uid()));
        sensors.rotate(42);
        choose(m, m.area);
        if (!saved.some((a) => a.id === m.area.id)) await install(m);
      } else {
        void permissions();
        const p = await getLocation();
        if (p.coords.accuracy > 25)
          throw Error('Initial fix is weaker than ±25 m. Move to open sky and retry.');
        const fix = positionFix(p),
          at = Date.now();
        const region = [...saved, ...areas].find((r) => contains(r, fix));
        const m = region ? await fetchRegion(region).catch(() => null) : null;
        if (p.coords.altitude == null) fix.alt = observeTerrain(m, fix)?.elevation ?? 0;
        replaceTrip({
          id: uid(),
          name: name.trim() || 'New trip',
          region: m?.area.id ?? 'outside',
          simulated: false,
          location: fix,
          elapsed: 0,
          runningSince: at,
          ended: null,
          started: at,
          track: [fix],
          ahead: [],
          back: null,
          pins: [],
          plan: { deadline: null, checkedAt: null, beacon: null },
        });
        if (m) {
          choose(m, m.area, { center: fix, zoom: 2.25, follow: true });
          await install(m);
        } else {
          choose(
            null,
            {
              id: 'outside',
              lat: fix.lat,
              lon: fix.lon,
              name: 'GPS track',
              location: 'No terrain saved',
              bytes: 0,
              custom: true,
            },
            { center: fix, zoom: 2.25, follow: true },
          );
          if (online) void custom({ lat: fix.lat, lon: fix.lon }, name.trim() || 'My position');
        }
      }
    } catch (e) {
      notify({ message: (e as Error).message, kind: 'warn' });
    } finally {
      setLocating(false);
    }
  }
  function waypoint(name: string, kind: Pin['kind'], point: Point) {
    const p = {
      lat: point.lat,
      lon: point.lon,
      alt: distance(point, t.location) < 1 ? t.location.alt : (observeTerrain(pack, point)?.elevation ?? 0),
    };
    const marker = { ...p, id: uid(), at: Date.now(), name, kind };
    change((x) => ({ ...x, pins: [...x.pins, marker] }));
    close();
    notify({ message: `${name} saved on this device` });
  }
  function report(type: HazardType, description: string, point: Point, hours: number) {
    const at = Date.now();
    const h: Hazard = {
      id: uid(),
      type,
      description,
      at,
      expires: at + hours * 3600000,
      lat: point.lat,
      lon: point.lon,
      demo: t.simulated,
      own: true,
    };
    const next = update((s) => ({ ...s, reports: [h, ...s.reports.filter((r) => r.expires > at)] }));
    void radio.send(packet(next, battery, 'report', h.id, h));
    settings({ hazards: true });
    close();
    notify({ message: online ? 'Hazard added to map' : 'Report saved. Will share when online.' });
  }
  function mapClick(point: Point, longPress = false) {
    if (pick) open(pick, undefined, point);
    else if (longPress) open('waypoint', undefined, point);
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify({ message: 'Copied to clipboard' });
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.append(el);
      el.select();
      const copied = document.execCommand('copy');
      el.remove();
      notify({ message: copied ? 'Copied to clipboard' : text });
    }
  }
  return {
    s3Terrain: s3Sample ? s3Sample.terrain : null,
    data,
    t,
    prefs,
    now,
    ready,
    online,
    network,
    imp,
    update,
    change,
    settings,
    notify,
    notice,
    close,
    open,
    pick,
    setPick,
    sheet,
    whiteout,
    setWhiteout,
    collapsed,
    setCollapsed,
    camera,
    setCamera,
    pack,
    area,
    saved,
    download,
    activate,
    custom,
    remove,
    focus,
    home,
    locating,
    start,
    finish,
    progress,
    radio,
    sensors,
    battery,
    weak,
    hasHeading,
    simulate,
    peers,
    hazards,
    terrain,
    risk,
    modeled,
    guide,
    backtrack,
    speakCue,
    toggleVoice,
    overdue,
    sos,
    setPlan,
    checkIn,
    pause,
    waypoint,
    report,
    mapClick,
    copy,
  };
}
function elevationWords(n: number, imp: boolean) {
  return `${Math.round(n * (imp ? 3.28084 : 1))} ${imp ? 'feet' : 'meters'}`;
}
export type Controller = ReturnType<typeof useTrail>;
