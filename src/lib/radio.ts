import { useCallback, useEffect, useRef, useState } from 'react';
import { dequeue, enqueue, queued, readPeers, receipt, requestRetry, savePeers } from './offline';
import { packet, type Stored, type Buddy, type Packet, type Reply, type Notice } from './trail';

export const usesAccounts =
  !!process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID && !!process.env.NEXT_PUBLIC_COGNITO_POOL_ID;
export async function api(url: string, body: unknown, ms = 14000) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (usesAccounts) {
    const token = await (await import('./auth')).token();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(ms),
  });
}
type Update = (fn: (s: Stored) => Stored) => Stored;
export function useRadio(
  read: () => Stored,
  group: string | null,
  update: Update,
  online: boolean,
  battery: number,
  ready: boolean,
  notify: (n: Notice) => void,
) {
  const [peers, setPeers] = useState<Buddy[]>([]),
    [mesh, setMesh] = useState<Buddy[]>([]);
  const [cloud, setCloud] = useState(false),
    [scheduled, setScheduled] = useState(false);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'retrying' | 'signin' | 'rejected'>(
    'connecting',
  );
  const [waiting, setWaiting] = useState(0);
  const inflight = useRef(false),
    again = useRef(false),
    connected = useRef(online);
  const [account, setAccount] = useState('');
  const ack = useCallback(
    (id: string, state: Reply['beacon']) => {
      if (!state || read().current.plan.beacon?.id !== id) return;
      update((s) => {
        const t = s.current,
          beacon = t.plan.beacon;
        return !beacon ? s : { ...s, current: { ...t, plan: { ...t.plan, beacon: { ...beacon, state } } } };
      });
    },
    [read, update],
  );
  const flush = useCallback(async () => {
    if (!ready || !connected.current || !navigator.onLine || read().prefs.simulateOffline) return;
    if (inflight.current) {
      again.current = true;
      return;
    }
    inflight.current = true;
    try {
      do {
        again.current = false;
        const items = await queued().catch(() => []);
        const beacon = read().current.plan.beacon;
        if (beacon?.state === 'queued' && !items.some((p) => p.id === beacon.id))
          ack(beacon.id, (await receipt(beacon.id).catch(() => null)) ?? null);
        setWaiting(items.length);
        let rejected = false;
        // Deliver and acknowledge each queued action before sending a fresh position.
        for (const entry of [...items, null]) {
          if (!connected.current || read().prefs.simulateOffline) return;
          const item = entry ?? packet(read(), battery);
          const res = await api('/api/sync', item);
          if (!res.ok) {
            if (res.status === 401) {
              setStatus('signin');
              return;
            }
            if (res.status === 403 || res.status === 400) {
              setStatus('rejected');
              rejected = true;
              // A bad older report must never block a newer check-in or distress packet.
              if (entry && entry.action !== 'manual' && entry.action !== 'overdue') {
                await dequeue(entry.id);
                setWaiting((n) => Math.max(0, n - 1));
              }
              continue;
            }
            throw Error('Sync unavailable');
          }
          const reply: Reply = await res.json();
          if (entry) {
            await dequeue(item.id);
            setWaiting((n) => Math.max(n - 1, 0));
            if (reply.beacon) ack(item.id, reply.beacon);
          }
          if (item.session.session !== read().current.id || item.session.group !== read().group) continue;
          setCloud(reply.cloud);
          setScheduled(reply.workflow && !rejected);
          if (!rejected) setStatus('connected');
          if (JSON.stringify(read().nearby ?? []) !== JSON.stringify(reply.hazards))
            update((s) => ({ ...s, nearby: reply.hazards }));
          setPeers(reply.peers);
          if (item.session.group) {
            const key = item.session.group;
            void savePeers(key, reply.peers).catch(() => {});
            if (reply.cloud && process.env.NEXT_PUBLIC_APPSYNC_ENDPOINT && item.action === 'sync') {
              // Keep the direct response as a low-latency fallback while Kinesis catches up.
              void import('./auth')
                .then((m) => m.groupPositions(key))
                .then((roster) => {
                  if (read().group !== key || !roster.length) return;
                  const combined = new Map(reply.peers.map((p) => [p.id, p]));
                  for (const member of roster) {
                    if ((combined.get(member.id)?.at ?? 0) < member.at) combined.set(member.id, member);
                  }
                  const snapshot = [...combined.values()];
                  setPeers(snapshot);
                  void savePeers(key, snapshot).catch(() => {});
                })
                .catch(() => {});
            }
          }
        }
      } while (again.current);
    } catch {
      setStatus('retrying');
      if (!read().prefs.simulateOffline) void requestRetry().catch(() => {});
    } finally {
      inflight.current = false;
    }
  }, [read, ack, ready, battery, update]);
  const send = useCallback(
    async (item: Packet) => {
      try {
        await enqueue(item);
        setWaiting((n) => n + 1);
        if (connected.current && navigator.onLine && !read().prefs.simulateOffline) void flush();
        else if (!read().prefs.simulateOffline) void requestRetry().catch(() => {});
      } catch {
        notify({ message: 'Device storage failed. Packet is not safely queued.', kind: 'warn' });
      }
    },
    [read, flush, notify],
  );
  useEffect(() => {
    connected.current = online;
    if (!ready) return;
    if (usesAccounts)
      void import('./auth')
        .then((m) => m.currentAccount())
        .then(setAccount)
        .catch(() => setAccount(''));
    void queued()
      .then((xs) => setWaiting(xs.length))
      .catch(() => {});
    const first = setTimeout(flush, 0);
    const timer = setInterval(flush, group ? 6000 : 18000);
    window.addEventListener('online', flush);
    window.addEventListener('focus', flush);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener('online', flush);
      window.removeEventListener('focus', flush);
    };
  }, [online, flush, ready, group]);
  useEffect(() => {
    let alive = true;
    if (!ready) return;
    if (group)
      void readPeers(group)
        .then((ps) => {
          if (alive && ps) setPeers(ps);
        })
        .catch(() => {});
    if (!group || !('BroadcastChannel' in window)) return;
    const channel = new BroadcastChannel(`trail-mesh-${group}`);
    channel.onmessage = ({ data: b }: { data: Buddy }) => {
      if (b.id === read().current.id || !b.mesh || typeof b.lat !== 'number' || typeof b.name !== 'string')
        return;
      setMesh((prev) => [...prev.filter((p) => p.id !== b.id && Date.now() - p.at < 45000), b]);
    };
    const timer = setInterval(() => {
      const s = read(),
        t = s.current;
      if (t.ended) return;
      const loc = t.location;
      channel.postMessage({
        id: t.id,
        name: s.name,
        battery,
        status: t.plan.beacon ? 'SOS' : 'ACTIVE',
        lat: loc.lat,
        lon: loc.lon,
        alt: loc.alt,
        at: Date.now(),
        demo: t.simulated,
        mesh: true,
      } satisfies Buddy);
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
      channel.close();
    };
  }, [ready, group, read, battery]);
  const changeGroup = useCallback(
    (value: string | null) => {
      if (read().group && read().group !== value) void send(packet(read(), battery, 'leave'));
      setPeers([]);
      setMesh([]);
      update((s) => ({ ...s, nearby: [], group: value }));
      void flush();
    },
    [read, send, battery, update, flush],
  );
  return { peers, mesh, cloud, scheduled, send, waiting, flush, status, account, setAccount, changeGroup };
}
