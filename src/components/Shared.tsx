import { Check, ChevronRight, Copy, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Controller } from '@/lib/use-trail';
import { type Point, coords } from '@/lib/trail';
export type Props = { c: Controller };
export function Row({
  icon: Icon,
  title,
  sub,
  end,
  onClick,
  danger = false,
  disabled = false,
}: {
  icon: LucideIcon;
  title: string;
  sub?: string;
  end?: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  const content = (
    <>
      <Icon size={19} />
      <div>
        <strong>{title}</strong>
        {sub && <small>{sub}</small>}
      </div>
      {end}
      {onClick && <ChevronRight size={17} />}
    </>
  );
  return onClick ? (
    <button
      className={'list-row' + (danger ? ' red' : '')}
      type="button"
      onClick={onClick}
      disabled={disabled}
    >
      {content}
    </button>
  ) : (
    <div className={'list-row' + (danger ? ' red' : '')}>{content}</div>
  );
}
export function Toggle({
  icon: Icon,
  title,
  sub,
  value,
  set,
  disabled = false,
}: {
  icon?: LucideIcon;
  title: string;
  sub?: string;
  value: boolean;
  set: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={title}
      aria-checked={value}
      role="switch"
      className="list-row switch-row"
      disabled={disabled}
      onClick={() => set(!value)}
    >
      {Icon && <Icon size={19} />}
      <div>
        <strong>{title}</strong>
        {sub && <small>{sub}</small>}
      </div>
      <span className={'switch' + (value ? ' on' : '')}>
        <i />
      </span>
    </button>
  );
}
export function Selector<T extends string>({
  options,
  value,
  set,
  label,
}: {
  options: readonly (readonly [T, string, LucideIcon?])[];
  value: T;
  set: (v: T) => void;
  label: string;
}) {
  return (
    <div className="selector" role="group" aria-label={label}>
      {options.map(([key, text, Icon]) => (
        <button
          type="button"
          key={key}
          onClick={() => set(key)}
          aria-pressed={value === key}
          className={Icon ? 'with-icon' : ''}
        >
          {Icon && <Icon size={19} />}
          {text}
        </button>
      ))}
    </div>
  );
}
export function DataGrid({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className={'data-grid' + (items.length === 3 ? ' three' : '')}>
      {items.map(([name, value]) => (
        <div key={name}>
          <small>{name}</small>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}
export function CopyLocation({ c, point }: { c: Controller; point: Point }) {
  return (
    <button
      type="button"
      className="copy-location"
      onClick={() => void c.copy(`${point.lat.toFixed(6)}, ${point.lon.toFixed(6)}`)}
      title="Copy coordinates"
    >
      <span>{coords(point)}</span>
      <Copy size={16} />
    </button>
  );
}
export function PointInput({
  c,
  type,
  point,
}: {
  c: Controller;
  type: 'waypoint' | 'report';
  point: Point;
}) {
  return (
    <div className="form-group">
      <div className="subhead">
        <span>{c.sheet?.point ? 'Selected location' : 'Current position'}</span>
        <button className="text-link" type="button" onClick={() => c.setPick(type)}>
          Choose on map
        </button>
      </div>
      <CopyLocation c={c} point={point} />
    </div>
  );
}
export function Banner({
  children,
  tone = 'info',
}: {
  children: ReactNode;
  tone?: 'info' | 'warn' | 'danger' | 'ok';
}) {
  return (
    <div className={'panel-note ' + tone}>
      {tone === 'ok' && <Check size={16} />}
      {children}
    </div>
  );
}
export function DateLine({ at }: { at: number }) {
  return (
    <>{new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</>
  );
}
