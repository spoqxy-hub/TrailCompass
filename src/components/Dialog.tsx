import { useEffect, useRef } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import type { Panel } from '@/lib/trail';
import type { Props } from './Shared';
import { TripPanels } from './TripPanels';
import { MapPanels } from './MapPanels';
import { SafetyPanels } from './SafetyPanels';
import { DevicePanels } from './DevicePanels';
import { AwsPanel } from './AwsPanel';

const titles: Record<Panel, string> = {
  aws: 'AWS Cloud services',
  offline: 'Offline maps',
  custom: 'Download an area',
  buddies: 'Buddies',
  buddy: 'Buddy details',
  safety: 'Safety center',
  plan: 'Return plan',
  risk: 'Avalanche risk',
  settings: 'Settings',
  sensors: 'Compass & sensors',
  layers: 'Map layers',
  sos: 'Emergency beacon',
  waypoint: 'Add waypoint',
  pin: 'Waypoint',
  report: 'Report a hazard',
  hazard: 'Hazard details',
  hazards: 'Nearby hazards',
  options: 'Trip options',
  trips: 'Trip log',
  elevation: 'Elevation & ascent',
  finish: 'Finish trip?',
  start: 'Start a trip',
  backtrack: 'Backtrack',
  audio: 'Audio guide',
  credits: 'Map & data credits',
  position: 'Location',
  auth: 'Cloud account',
};
const parents: Partial<Record<Panel, Panel>> = {
  buddy: 'buddies',
  custom: 'offline',
  hazard: 'hazards',
  hazards: 'safety',
  plan: 'safety',
  risk: 'safety',
  trips: 'options',
  finish: 'options',
  pin: 'options',
  start: 'options',
  auth: 'settings',
};
export function Dialog({ c }: Props) {
  const sheet = c.sheet!, el = useRef<HTMLElement>(null), kind = sheet.kind;
  const close = c.close;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    el.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab' || !el.current) return;
      const nodes = Array.from(el.current.querySelectorAll<HTMLElement>(
        'input:not([disabled]),select,textarea,button:not([disabled]),a[href]',
      ));
      if (!nodes.length) return;
      if (e.shiftKey && (document.activeElement === nodes[0] || document.activeElement === el.current)) {
        e.preventDefault(); nodes.at(-1)?.focus();
      } else if (!e.shiftKey && document.activeElement === nodes.at(-1)) {
        e.preventDefault(); nodes[0].focus();
      }
    };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); prev?.focus({ preventScroll: true }); };
  }, [close]);
  const back = parents[kind];
  const title = kind === 'position'
    ? sheet.id === 'me' ? 'Your position' : sheet.id === 'start' ? 'Trip start' : 'Sahale Mountain'
    : titles[kind];
  let body = <SafetyPanels c={c} />;
  if (kind === 'aws') body = <AwsPanel c={c} />;
  else if (['options', 'trips', 'elevation', 'finish', 'start', 'backtrack', 'audio', 'position', 'waypoint', 'pin'].includes(kind)) body = <TripPanels c={c} />;
  else if (['offline', 'custom', 'layers', 'buddies', 'buddy'].includes(kind)) body = <MapPanels c={c} />;
  else if (['settings', 'sensors', 'credits', 'auth'].includes(kind)) body = <DevicePanels c={c} />;

  return (
    <div className="veil" style={c.pick ? { display: 'none' } : undefined}
      onMouseDown={e => { if (e.target === e.currentTarget) c.close(); }}>
      <section ref={el} role="dialog" aria-label={title} aria-modal="true" tabIndex={-1} className={'dialog dialog-' + kind}>
        <div className="dialog-heading">
          {back && <button aria-label="Back" className="icon-button" onClick={() => c.open(back)}><ArrowLeft size={20} /></button>}
          <h2>{title}</h2>
          <button className="icon-button close-dialog" aria-label="Close" onClick={close}><X size={20} /></button>
        </div>
        <div className="dialog-content">{body}</div>
      </section>
    </div>
  );
}
