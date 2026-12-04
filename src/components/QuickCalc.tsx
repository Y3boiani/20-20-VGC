'use client';
import { useEffect, useState } from 'react';
import type { TeamSet } from '@/lib/team/paste';
import { Sprite } from './ui';

interface Row { move: string; min: number; max: number; ko: number }
interface Calc { you: { species: string; spe: number }; foe: { species: string; spe: number; set: string }; out: Row[]; in: Row[] }

/** Damage both ways between this set and a meta Pokémon on its most common set. */
export function QuickCalc({ set, format, meta }: { set: TeamSet; format: string; meta: Array<{ name: string }> }) {
  const options = meta.slice(0, 40).map(m => m.name).filter(n => n.replace(/-Mega(-[XYZ])?$/, '') !== set.species);
  const [foe, setFoe] = useState('');
  const [calc, setCalc] = useState<Calc | null>(null);
  const [error, setError] = useState('');
  const pick = foe && options.includes(foe) ? foe : options[0] ?? '';
  const key = JSON.stringify([set, pick, format]);

  useEffect(() => {
    if (!pick || !set.moves.some(Boolean)) { setCalc(null); return; }
    let live = true;
    const t = setTimeout(() => {
      fetch('/api/calc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format, set, foe: pick }) })
        .then(r => r.json())
        .then(j => { if (!live) return; if (j.error) { setError(j.error); setCalc(null); } else { setError(''); setCalc(j); } });
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const table = (rows: Row[], who: string) => (
    <table className="w-full text-xs">
      <caption className="mb-1 text-left font-semibold">{who}</caption>
      <tbody>
        {rows.map(r => (
          <tr key={r.move} className="border-t border-line/50">
            <td className="py-1 pr-2">{r.move}</td>
            <td className="w-1/2">
              <div className="relative h-2 overflow-hidden rounded-full bg-panel2" title={`${r.min}–${r.max}%`}>
                <div className="absolute inset-y-0 left-0 rounded-full bg-info/40" style={{ width: `${Math.min(100, r.max)}%` }} />
                <div className="absolute inset-y-0 left-0 rounded-full bg-info" style={{ width: `${Math.min(100, r.min)}%` }} />
              </div>
            </td>
            <td className="whitespace-nowrap pl-2 text-right tabular-nums">{r.max ? `${r.min}–${r.max}%` : <span className="text-muted">no damage</span>}</td>
            <td className="w-14 pl-1 text-right">{r.ko >= 1 ? <span className="font-semibold text-bad">KO</span> : r.ko > 0 ? <span className="text-warn">{Math.round(r.ko * 100)}% KO</span> : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <section className="space-y-2 rounded-md border border-line bg-panel p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="heading mr-auto text-base">Quick damage calc</h3>
        <label className="sr-only" htmlFor="calc-foe">Opponent</label>
        {calc && <Sprite species={calc.foe.species} size={32} />}
        <select id="calc-foe" className="input !w-auto !py-1 text-sm" value={pick} onChange={e => setFoe(e.target.value)}>
          {options.map(o => <option key={o}>{o}</option>)}
        </select>
      </div>
      {!set.moves.some(Boolean) && <p className="text-xs text-muted">Add a move to see damage.</p>}
      {error && <p className="text-xs text-bad">{error}</p>}
      {calc && (
        <div className="space-y-3">
          <p className="text-xs text-muted">{calc.foe.species}: {calc.foe.set}. Level 50, doubles, no boosts or field effects.</p>
          {table(calc.out, `${set.species} → ${calc.foe.species}`)}
          {table(calc.in, `${calc.foe.species} → ${set.species}`)}
          <p className="text-xs">
            Speed: {calc.you.species} <span className="tabular-nums">{calc.you.spe}</span> vs <span className="tabular-nums">{calc.foe.spe}</span>
            {' '}<span className="text-muted">({calc.you.spe > calc.foe.spe ? 'you move first' : calc.you.spe < calc.foe.spe ? 'it moves first' : 'speed tie'}, before Tailwind or Trick Room)</span>
          </p>
        </div>
      )}
    </section>
  );
}
