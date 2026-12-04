'use client';
import type { Board, BoardMon } from '@/lib/replay/feed';
import type { SideID } from '@/lib/replay/types';
import { Sprite } from './ui';
import { ItemIcon } from './ItemIcon';
import { baseSpriteId, spriteId } from '@/lib/sprites';

const id = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Animated, game-style sprite: theirs face you, yours from behind; static fallbacks. */
function BattleSprite({ species, back, faded }: { species: string; back: boolean; faded: boolean }) {
  const sid = spriteId(species);
  const chain = [
    `https://play.pokemonshowdown.com/sprites/${back ? 'ani-back' : 'ani'}/${sid}.gif`,
    `https://play.pokemonshowdown.com/sprites/${back ? 'gen5-back' : 'gen5'}/${sid}.png`,
    `https://play.pokemonshowdown.com/sprites/${back ? 'gen5-back' : 'gen5'}/${baseSpriteId(species)}.png`,
  ];
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img key={species + back} src={chain[0]} alt={species}
      className={`h-24 w-auto max-w-[9rem] object-contain object-bottom transition-[opacity,filter] duration-500 sm:h-28 ${faded ? 'opacity-0' : ''}`}
      style={{ imageRendering: 'pixelated' }}
      onError={e => {
        const img = e.currentTarget;
        const i = chain.indexOf(img.src);
        if (i >= 0 && i < chain.length - 1) img.src = chain[i + 1];
      }} />
  );
}

function hpColour(hp: number) {
  return hp > 50 ? 'bg-g-best' : hp > 20 ? 'bg-g-inacc' : 'bg-g-blunder';
}

const STATUS_LABEL: Record<string, string> = { brn: 'BRN', par: 'PAR', slp: 'SLP', psn: 'PSN', tox: 'TOX', frz: 'FRZ' };
const BOOST_LABEL: Record<string, string> = { atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe', accuracy: 'Acc', evasion: 'Eva' };

/** An item on a name plate: revealed, your own, or the engine's guess (faded, with its chance). */
export interface PlateItem { item: string; known: boolean; p?: number; gone?: boolean }

function PlateItemIcon({ it }: { it: PlateItem }) {
  const title = it.gone ? `${it.item} (used up or lost)` : it.known ? it.item : `Probably ${it.item} (${Math.round((it.p ?? 0) * 100)}%)`;
  return (
    <span className={`relative inline-flex ${it.known && !it.gone ? '' : 'opacity-45'}`} title={title}>
      <ItemIcon item={it.item} size={18} title={title} />
      {!it.known && <span className="absolute -right-1 -top-1 text-[9px] font-bold leading-none text-muted" aria-hidden>?</span>}
    </span>
  );
}

/** The name plate: name, item, HP bar (with an optional faded "might lose" range), status and boosts. */
function Plate({ m, range, item }: { m: BoardMon; range?: { low: number }; item?: PlateItem }) {
  const low = range ? Math.max(0, Math.min(m.hp, range.low)) : m.hp;
  return (
    <div className="w-full min-w-0 rounded-md border border-line bg-panel/90 px-2 py-1 shadow-sm sm:w-48">
      <div className="flex items-baseline justify-between gap-1">
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate text-sm font-semibold">{m.species}</span>
          {item && <PlateItemIcon it={item} />}
        </span>
        <span className="text-xs tabular-nums text-muted">{m.fainted ? 'fainted' : `${Math.round(m.hp)}%`}</span>
      </div>
      <div className="relative mt-0.5 h-2 overflow-hidden rounded-sm bg-panel2" aria-hidden>
        <div className={`absolute inset-y-0 left-0 ${hpColour(low)} transition-[width] duration-500`} style={{ width: `${low}%` }} />
        {range && m.hp > low && <div className={`absolute inset-y-0 ${hpColour(m.hp)} opacity-35`} style={{ left: `${low}%`, width: `${m.hp - low}%` }} />}
      </div>
      {(m.status || Object.keys(m.boosts).length > 0) && !m.fainted && (
        <div className="mt-0.5 flex flex-wrap gap-1 text-[10px] font-semibold">
          {m.status && STATUS_LABEL[m.status] && <span className="rounded bg-g-mistake px-1 text-on-ink">{STATUS_LABEL[m.status]}</span>}
          {Object.entries(m.boosts).map(([k, v]) => <span key={k} className={v > 0 ? 'text-good' : 'text-bad'}>{v > 0 ? '+' : ''}{v} {BOOST_LABEL[k] ?? k}</span>)}
        </div>
      )}
    </div>
  );
}

function Slot({ m, back, range, item }: { m: BoardMon | null; back: boolean; range?: { low: number }; item?: PlateItem }) {
  if (!m) return <div className="h-36 w-full sm:w-48" />;
  return (
    <div className={`flex min-w-0 flex-col items-center gap-1 ${back ? 'flex-col-reverse' : ''}`}>
      <Plate m={m} range={range} item={item} />
      <BattleSprite species={m.species} back={back} faded={m.fainted} />
    </div>
  );
}

const COND_LABEL: Record<string, string> = {
  tailwind: 'Tailwind', reflect: 'Reflect', lightscreen: 'Light Screen', auroraveil: 'Aurora Veil', safeguard: 'Safeguard',
  stealthrock: 'Stealth Rock', spikes: 'Spikes', toxicspikes: 'Toxic Spikes', stickyweb: 'Sticky Web', wideguard: 'Wide Guard', quickguard: 'Quick Guard',
};
const WEATHER_LABEL: Record<string, string> = { sunnyday: 'Sun', desolateland: 'Harsh sun', raindance: 'Rain', primordialsea: 'Heavy rain', sandstorm: 'Sandstorm', snowscape: 'Snow', snow: 'Snow', hail: 'Hail' };

function Chips({ items }: { items: string[] }) {
  if (!items.length) return null;
  return <div className="flex flex-wrap gap-1">{items.map(i => <span key={i} className="chip !bg-panel/80">{i}</span>)}</div>;
}

export interface BenchMon { species: string; hp: number | null; fainted: boolean; seen: boolean }

function Bench({ label, mons }: { label: string; mons: BenchMon[] }) {
  if (!mons.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted">{label}</span>
      {mons.map((m, i) => (
        <span key={i} className={`flex items-center gap-1 rounded border border-line bg-panel px-1 ${m.seen ? '' : 'opacity-45'} ${m.fainted ? 'line-through opacity-45' : ''}`}
          title={m.seen ? (m.fainted ? `${m.species}: fainted` : `${m.species}: ${m.hp ?? 100}%`) : `${m.species}: not seen yet`}>
          <Sprite species={m.species} size={28} />
          <span>{m.species}{m.seen && !m.fainted && m.hp !== null && m.hp < 100 ? ` ${Math.round(m.hp)}%` : ''}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * The battle from one seat: their two Pokémon at the top facing you, yours at the bottom from
 * behind, the field in between, both benches underneath.
 */
export function Battlefield({ board, me, myBench, theirBench, ranges, items, caption }: {
  board: Board; me: SideID; myBench: BenchMon[]; theirBench: BenchMon[];
  /** Optional faded "might be this low" HP per Pokémon (for the replayed alternative). */
  ranges?: Record<string, { low: number }>;
  /** Item per Pokémon key, for the name plates. */
  items?: Record<string, PlateItem>;
  caption?: string;
}) {
  const foe: SideID = me === 'p1' ? 'p2' : 'p1';
  const mon = (k: string | null) => (k ? board.mons[k] ?? null : null);
  const field = [
    board.weather && (WEATHER_LABEL[id(board.weather)] ?? board.weather),
    board.terrain && board.terrain.replace(/Terrain$/i, ' Terrain').trim(),
    board.trickRoom && 'Trick Room',
  ].filter(Boolean) as string[];
  const conds = (s: SideID) => board.conditions[s].map(c => COND_LABEL[c] ?? c);
  return (
    <figure className="space-y-2">
      {caption && <figcaption className="inline-block rounded bg-accent px-2 py-0.5 text-xs font-semibold text-on-accent">{caption}</figcaption>}
      <div className="relative overflow-hidden rounded-lg border border-line bg-gradient-to-b from-panel2 via-panel to-panel2 p-3">
        <div className="pointer-events-none absolute right-[8%] top-[30%] h-10 w-[45%] rounded-[50%] bg-ink/5" aria-hidden />
        <div className="pointer-events-none absolute bottom-[14%] left-[6%] h-12 w-[50%] rounded-[50%] bg-ink/5" aria-hidden />
        <div className="relative flex flex-col items-stretch gap-2 sm:flex-row sm:items-start sm:justify-between">
          <Chips items={conds(foe).map(c => `Their ${c}`)} />
          <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-4">
            {[0, 1].map(s => <Slot key={s} m={mon(board.active[foe][s])} back={false} range={ranges?.[board.active[foe][s] ?? '']} item={items?.[board.active[foe][s] ?? '']} />)}
          </div>
        </div>
        <div className="relative my-1 flex justify-center"><Chips items={field} /></div>
        <div className="relative flex flex-col items-stretch gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-4">
            {[0, 1].map(s => <Slot key={s} m={mon(board.active[me][s])} back range={ranges?.[board.active[me][s] ?? '']} item={items?.[board.active[me][s] ?? '']} />)}
          </div>
          <Chips items={conds(me).map(c => `Your ${c}`)} />
        </div>
      </div>
      <Bench label="Your bench:" mons={myBench} />
      <Bench label="Their team:" mons={theirBench} />
    </figure>
  );
}
