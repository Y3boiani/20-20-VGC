'use client';
import { useState } from 'react';
import type { MetaMon } from '@/lib/meta';
import { Sprite } from './ui';

export const pct = (p: number, digits = 1) => `${(p * 100).toFixed(digits)}%`;
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Nov 2026" for a month ("2026-11"), "4 Dec" for a day ("2026-12-04"). */
export const monthLabel = (m: string) => (m.length >= 10
  ? `${Number(m.slice(8, 10))} ${MONTH[Number(m.slice(5, 7)) - 1]}`
  : `${MONTH[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`);
const unit = (months: string[]) => (months[0]?.length >= 10 ? 'day' : 'month');

/** Tiny usage line for a table row; the row's own numbers carry the values. */
export function Sparkline({ values, months, width = 72, height = 22 }: { values: Array<number | null>; months: string[]; width?: number; height?: number }) {
  const pts = values.map((v, i) => (v === null ? null : { i, v })).filter((p): p is { i: number; v: number } => !!p);
  if (pts.length < 2) return <span className="text-xs text-muted" aria-hidden>·</span>;
  // A fixed minimum span (8 points of usage) so a one-point wobble doesn't read as a crash.
  const max = Math.max(...pts.map(p => p.v)), min = Math.min(...pts.map(p => p.v));
  const span = Math.max(max - min, 0.08);
  const lo = (max + min) / 2 - span / 2;
  const x = (i: number) => 3 + (i / Math.max(1, values.length - 1)) * (width - 6);
  const y = (v: number) => height - 3 - ((v - lo) / span) * (height - 6);
  const last = pts[pts.length - 1];
  const title = pts.map(p => `${monthLabel(months[p.i])}: ${pct(p.v)}`).join(', ');
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Usage by ${unit(months)}: ${title}`}>
      <title>{title}</title>
      <polyline points={pts.map(p => `${x(p.i)},${y(p.v)}`).join(' ')} fill="none" stroke="var(--color-info)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(last.i)} cy={y(last.v)} r={2.5} fill="var(--color-info)" stroke="var(--color-panel)" strokeWidth={1.5} />
    </svg>
  );
}

/** Usage over the months for one Pokémon, with a hover readout per month. */
export function TrendChart({ mon, months }: { mon: MetaMon; months: string[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 320, H = 140, L = 34, R = 10, T = 10, B = 22;
  const vals = mon.trend;
  const known = vals.filter((v): v is number => v !== null);
  if (known.length < 2) return <p className="text-sm text-muted">Only one {unit(months)} of data so far, so there is no trend yet.</p>;
  const top = Math.max(0.05, Math.ceil((Math.max(...known) * 100) / 5) * 5 / 100);
  const x = (i: number) => L + (i / Math.max(1, months.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const ticks = [0, top / 2, top];
  const segs = vals.map((v, i) => (v === null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(' ');
  const h = hover ?? vals.length - 1;
  return (
    <figure className="space-y-1">
      <div className="flex items-baseline justify-between text-sm">
        <figcaption className="font-semibold">Usage by {unit(months)}{unit(months) === 'day' ? ' (smoothed)' : ''}</figcaption>
        <span className="tabular-nums text-muted">{monthLabel(months[h])}: <strong className="text-ink">{vals[h] === null ? 'not ranked' : pct(vals[h]!)}</strong></span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${mon.name} usage by ${unit(months)}: ${vals.map((v, i) => `${monthLabel(months[i])} ${v === null ? 'not ranked' : pct(v)}`).join(', ')}`}
        onMouseLeave={() => setHover(null)}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth={1} strokeDasharray={t ? '2 3' : undefined} />
            <text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="var(--color-muted)">{Math.round(t * 100)}%</text>
          </g>
        ))}
        {/* Months: one label each. Days: just the first and last date ("2 Dec", "7 Dec"), so they don't crowd. */}
        {months.map((m, i) => (unit(months) === 'month' || i === 0 || i === months.length - 1) && (
          <text key={m} x={x(i)} y={H - 6} textAnchor={unit(months) === 'day' ? (i === 0 ? 'start' : 'end') : 'middle'} fontSize={10} fill="var(--color-muted)">
            {unit(months) === 'day' ? monthLabel(m) : MONTH[Number(m.slice(5, 7)) - 1]}
          </text>
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--color-muted)" strokeWidth={1} />}
        <polyline points={segs} fill="none" stroke="var(--color-info)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {vals.map((v, i) => v !== null && (
          <circle key={i} cx={x(i)} cy={y(v)} r={i === h ? 5 : 4} fill="var(--color-info)" stroke="var(--color-panel)" strokeWidth={2} />
        ))}
        {/* Hit areas wider than the marks: one column per month. */}
        {months.map((m, i) => (
          <rect key={m} x={x(i) - (W - L - R) / Math.max(1, months.length - 1) / 2} y={0} width={(W - L - R) / Math.max(1, months.length - 1)} height={H}
            fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
    </figure>
  );
}

/**
 * Speed tiers: each Pokémon's possible range (slowest to fastest build) with its most common speed
 * marked. Tailwind doubles everything; Trick Room flips the order so the slowest move first.
 */
export function SpeedTiers({ mons, onPick }: { mons: MetaMon[]; onPick: (name: string) => void }) {
  const [tailwind, setTailwind] = useState(false);
  const [trickRoom, setTrickRoom] = useState(false);
  const k = tailwind ? 2 : 1;
  const SCARF_MIN = 0.1;
  const rows = mons.filter(m => m.speed).slice(0, 30).map(m => ({ m, s: m.speed! }))
    .sort((a, b) => (trickRoom ? a.s.common - b.s.common : b.s.common - a.s.common));
  const hi = Math.max(...rows.map(r => Math.max(r.s.max, r.s.scarf >= SCARF_MIN ? r.s.common * 1.5 : 0))) * k;
  const at = (v: number) => `${Math.min(100, (v * k / hi) * 100)}%`;
  const toggle = (on: boolean, set: (v: boolean) => void, label: string) => (
    <button type="button" aria-pressed={on} onClick={() => set(!on)}
      className={`rounded-md border px-3 py-1.5 text-sm ${on ? 'border-accent bg-accent text-on-accent' : 'border-line bg-panel text-ink hover:border-accent'} transition-colors active:scale-[0.97]`}>{label}</button>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {toggle(tailwind, setTailwind, 'Tailwind (×2)')}
        {toggle(trickRoom, setTrickRoom, 'Trick Room order')}
        <span className="text-xs text-muted">Bar: slowest to fastest build. Dot: the most common build. Ring: with Choice Scarf, where 10%+ run it.</span>
      </div>
      <table className="w-full text-sm">
        <thead className="sr-only"><tr><th>Pokémon</th><th>Common speed</th><th>Range</th></tr></thead>
        <tbody>
          {rows.map(({ m, s }) => (
            <tr key={m.name} className="border-t border-line/60">
              <td className="w-28 py-1 pr-2 sm:w-44">
                <button type="button" className="flex items-center gap-1 text-left hover:underline" onClick={() => onPick(m.name)}>
                  <Sprite species={m.name} size={28} /><span className="truncate text-xs sm:text-sm">{m.name}</span>
                </button>
              </td>
              <td className="w-14 py-1 pr-3 text-right font-semibold tabular-nums">{Math.floor(s.common * k)}</td>
              <td className="py-1" title={`${m.name}: ${Math.floor(s.min * k)} slowest, ${Math.floor(s.common * k)} common, ${Math.floor(s.max * k)} fastest${s.scarf >= 0.05 ? `; ${pct(s.scarf, 0)} run Choice Scarf (${Math.floor(s.common * 1.5 * k)})` : ''}`}>
                <div className="relative h-4">
                  <div className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-info/30" style={{ left: at(s.min), width: `calc(${at(s.max)} - ${at(s.min)})` }} />
                  <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-panel bg-info" style={{ left: at(s.common) }} />
                  {s.scarf >= SCARF_MIN && <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-info bg-panel" style={{ left: at(s.common * 1.5) }} />}
                </div>
              </td>
              <td className="hidden w-20 py-1 pl-2 text-right text-xs text-muted tabular-nums sm:table-cell">{s.scarf >= 0.05 ? `${pct(s.scarf, 0)} Scarf` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
