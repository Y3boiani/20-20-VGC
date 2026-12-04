'use client';
import type { FoeRead } from '@/lib/engine/analyze';
import type { BattleView, MonView, SideID } from '@/lib/replay/types';
import { baseSpriteId } from '@/lib/sprites';
import { ItemIcon } from './ItemIcon';
import { Sprite } from './ui';

interface Row { species: string; seen: boolean; fainted: boolean; hp: number | null; item?: string; itemNote?: string; ability?: string; moves: string[] }

/**
 * Both team sheets as they stood at the start of this turn: what each side had shown so far
 * (items, abilities, moves used). Nothing from later turns, so it never gives the game away.
 */
export function TeamSheets({ me, before, preview, team, foes, players }: {
  me: SideID;
  before: BattleView;
  preview: Record<SideID, string[]>;
  team: Record<SideID, Array<{ key: string; species: string; item?: string }>>;
  foes: FoeRead[];
  players?: Record<SideID, string>;
}) {
  const foe: SideID = me === 'p1' ? 'p2' : 'p1';
  const fromView = (m: MonView | undefined, fallback: string): Omit<Row, 'item' | 'itemNote'> & { item?: string; itemNote?: string } => ({
    species: m?.species ?? fallback,
    seen: !!m?.seen,
    fainted: !!m?.fainted,
    hp: m?.seen ? m.hpPct : null,
    ability: m?.ability || undefined,
    moves: m?.moves ?? [],
    item: m?.item || m?.lostItem || undefined,
    itemNote: m?.lostItem && !m.item ? 'used up or lost' : undefined,
  });

  const mine: Row[] = team[me].map(t => {
    const r = fromView(before.sides[me].mons[t.key], t.species);
    return { ...r, seen: true, item: r.item ?? t.item };
  });
  const foeMons = Object.values(before.sides[foe].mons);
  const theirs: Row[] = preview[foe].map(sp => {
    const m = foeMons.find(x => baseSpriteId(x.baseSpecies || x.species) === baseSpriteId(sp));
    const r = fromView(m, sp);
    if (!r.item && m) {
      const guess = foes.find(f => f.mon === m.key)?.belief.items[0];
      if (guess && guess[0] !== 'none') return { ...r, item: guess[0], itemNote: `probably, ${Math.round(guess[1] * 100)}%` };
    }
    return r;
  });

  return (
    <details className="card group">
      <summary className="cursor-pointer font-medium">Team sheets <span className="font-normal text-muted">as of the start of this turn</span></summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <Sheet title={players ? `${players[me]} (you)` : 'You'} rows={mine} />
        <Sheet title={players ? players[foe] : 'Them'} rows={theirs} note="Only what they had shown by this turn. Unseen Pokémon may not have been brought." />
      </div>
    </details>
  );
}

function Sheet({ title, rows, note }: { title: string; rows: Row[]; note?: string }) {
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="heading text-lg">{title}</h3>
      <ul className="space-y-1.5">
        {rows.map((r, i) => (
          <li key={i} className={`flex items-start gap-2 rounded-md bg-panel2 p-2 text-xs ${r.fainted ? 'opacity-50' : ''} ${!r.seen ? 'opacity-70' : ''}`}>
            <Sprite species={r.species} size={40} />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="flex flex-wrap items-center gap-x-2 text-sm font-semibold">
                <span className={r.fainted ? 'line-through' : ''}>{r.species}</span>
                {r.hp !== null && !r.fainted && <span className="text-xs font-normal tabular-nums text-muted">{Math.round(r.hp)}%</span>}
                {r.fainted && <span className="text-xs font-normal text-bad">fainted</span>}
                {!r.seen && <span className="text-xs font-normal text-muted">not seen yet</span>}
              </p>
              <p className="flex flex-wrap items-center gap-x-2 text-muted">
                {r.item ? <span className={`inline-flex items-center gap-1 ${r.itemNote?.startsWith('probably') ? 'italic' : ''}`}><ItemIcon item={r.item} size={18} />{r.item}{r.itemNote && ` (${r.itemNote})`}</span> : <span>item unknown</span>}
                {r.ability && <span>· {r.ability}</span>}
              </p>
              <p>{r.moves.length ? r.moves.join(' · ') : <span className="text-muted">no moves shown yet</span>}</p>
            </div>
          </li>
        ))}
      </ul>
      {note && <p className="text-xs text-muted">{note}</p>}
    </div>
  );
}
