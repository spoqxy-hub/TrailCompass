'use client';
import TrailMap from '@/components/TrailMap';
import { Header, TripCard, MapControls, Notification, Whiteout } from '@/components/Navigator';
import { Dialog } from '@/components/Dialog';
import { useTrail } from '@/lib/use-trail';

export default function TrailCompass() {
  const c = useTrail();
  return (
    <main className="app-shell">
      <Header c={c} />
      <div className={'map-screen' + (c.collapsed ? ' compact-trip' : '')}>
        <TrailMap c={c} />
        <TripCard c={c} />
        <MapControls c={c} />
      </div>
      <Whiteout c={c} />
      {c.sheet && <Dialog key={`${c.sheet.kind}-${c.sheet.id ?? ''}`} c={c} />}
      <Notification c={c} />
    </main>
  );
}
