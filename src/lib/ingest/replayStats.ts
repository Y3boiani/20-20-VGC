/**
 * Our own meta numbers from replays: usage, items, abilities, moves and teammates in the same
 * `UsageData` shape Smogon's stats are read into, plus day-by-day counts for trends and the list of
 * teams for clustering. Pure: it takes parsed replays and returns data.
 *
 * Usage counts every Pokémon at team preview (all six), like Smogon. Sets come from open team
 * sheets when the game has them, otherwise from what was revealed in battle; revealed moves
 * under-count (a Pokémon shows two or three of its four), so move rates from revealed-only sets
 * are rescaled to four moves per set. A player who replays the same team many times in a day
 * (ladder grinders, bots, Bo3 sets) counts once per day, so one person can't swing a trend.
 */
import type { Generation } from '../dex';
import { canonSpecies, toID } from '../dex';
import type { Dist, UsageData, UsageMon } from '../usage';
import type { FullSet, ParsedBattle, SideID } from '../replay/types';
import { megaFormeFor } from '../engine/belief';

export interface ReplayGame { battle: ParsedBattle; time: number; rating: number | null }

export interface ReplayTeam {
  /** Usage names (Mega formes where the stone was seen), sorted. */
  species: string[];
  won: boolean | null;
  rating: number | null;
  day: string;
}

export interface ReplayStats {
  format: string;
  games: number;
  teams: number;
  from: string;
  to: string;
  /** Usage in the Smogon shape (spreads empty: replays don't show Stat Points). */
  usage: UsageData;
  /** Per day: teams that day and how many had each Pokémon. */
  days: Array<{ day: string; teams: number; counts: Record<string, number> }>;
  /** Every team seen, for clustering and win rates. */
  teamList: ReplayTeam[];
  /** Pokémon whose sets came from open team sheets at least once. */
  sheetSets: number;
  /** Same player, same team, same day: counted once, the rest skipped. */
  repeats: number;
}

/** Bump when tallying changes, so the refresh job rebuilds day aggregates from raw replays. */
export const AGG_SCHEMA = 4;

export interface MonTally {
  teams: number; seen: number; sheets: number;
  items: Record<string, number>; abilities: Record<string, number>; moves: Record<string, number>; mates: Record<string, number>;
}

/** One day's raw counts. Days are independent (dedupe is per day), so any set of them can be combined. */
export interface DayAggregate {
  schema: number;
  format: string;
  day: string;
  games: number;
  teams: number;
  repeats: number;
  sheetSets: number;
  mons: Record<string, MonTally>;
  teamList: ReplayTeam[];
  /** Teams with open sheets: full sets plus which members were brought (for learning set fit). */
  sheetTeams?: SheetTeam[];
  /** Built by an older tally and its raw replays are gone, so it can't be rebuilt. Still used. */
  stale?: boolean;
}

/** A team whose full sets are known (an open sheet, or a tournament team list). */
export interface SheetTeam {
  sets: Array<{ species: string; item?: string; ability?: string; moves: string[] }>;
  /** Species brought to the game (replays only; tournament lists don't say). */
  brought: string[] | null;
  won: boolean | null;
  day: string;
  source: 'replay' | 'tournament';
}

const bump = (m: Record<string, number>, k: string, by = 1) => { if (k) m[k] = (m[k] ?? 0) + by; };
const dist = (m: Map<string, number>, total: number, limit: number): Dist =>
  [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k, v]) => [k, total ? Math.min(1, v / total) : 0] as [string, number]);

/** Usage name for one team member: the Mega forme when its stone is known, else the species. */
function usageName(gen: Generation, species: string, item?: string): string {
  return (item && megaFormeFor(gen, species, item)) || canonSpecies(species);
}

export const dayOf = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);

/** Raw counts per day for a batch of games. */
export function tallyDays(gen: Generation, formatId: string, games: ReplayGame[]): DayAggregate[] {
  const out = new Map<string, DayAggregate>();
  const seenTeams = new Set<string>();
  for (const g of [...games].sort((a, b) => a.time - b.time)) {
    const day = dayOf(g.time);
    let agg = out.get(day);
    if (!agg) { agg = { schema: AGG_SCHEMA, format: formatId, day, games: 0, teams: 0, repeats: 0, sheetSets: 0, mons: {}, teamList: [] }; out.set(day, agg); }
    agg.games++;
    const a = agg;
    const tally = (n: string) => (a.mons[n] ??= { teams: 0, seen: 0, sheets: 0, items: {}, abilities: {}, moves: {}, mates: {} });
    for (const side of ['p1', 'p2'] as SideID[]) {
      const preview = g.battle.preview[side];
      if (!preview?.length) continue;
      const sheet = g.battle.teamSheets[side];
      const revealed = Object.values(g.battle.ownSets[side]);
      // Best-known set for each preview species: the sheet, else what it showed in battle.
      const setFor = (sp: string): { set?: FullSet; fromSheet: boolean } => {
        const id = toID(sp);
        const s = sheet?.find(x => toID(x.species) === id || toID(x.species).startsWith(id));
        if (s) return { set: s, fromSheet: true };
        return { set: revealed.find(x => toID(x.species) === id || toID(x.species).startsWith(id)), fromSheet: false };
      };
      const names = preview.map(sp => usageName(gen, sp, setFor(sp).set?.item));
      const key = `${day}|${toID(g.battle.players[side] ?? '')}|${[...preview].sort().join(',')}`;
      if (seenTeams.has(key)) { a.repeats++; continue; }
      seenTeams.add(key);
      a.teams++;
      a.teamList.push({ species: [...names].sort(), won: g.battle.winner ? g.battle.winner === side : null, rating: g.rating, day });
      if (sheet?.length) {
        const brought = [...new Set(g.battle.brought[side].map(k => g.battle.ownSets[side][k]?.species).filter((s): s is string => !!s))];
        (a.sheetTeams ??= []).push({
          sets: sheet.map(s => ({ species: s.species, item: s.item, ability: s.ability, moves: s.moves.filter(Boolean) })),
          brought: brought.length ? brought : null,
          won: g.battle.winner ? g.battle.winner === side : null,
          day, source: 'replay',
        });
      }

      preview.forEach((sp, i) => {
        const t = tally(names[i]);
        t.teams++;
        for (const other of names) if (other !== names[i]) bump(t.mates, other);
        const { set, fromSheet } = setFor(sp);
        if (!set) return;
        const moves = set.moves.filter(Boolean);
        if (!fromSheet && !moves.length && !set.item && !set.ability) return; // never came in
        t.seen++;
        if (fromSheet) { t.sheets++; a.sheetSets++; }
        bump(t.items, set.item ?? '');
        bump(t.abilities, set.ability ?? '');
        // A sheet shows all four moves; a revealed set only some, so weight it up to four.
        const w = fromSheet || moves.length >= 4 ? 1 : 4 / Math.max(moves.length, 2);
        for (const m of moves) bump(t.moves, m, w);
      });
    }
  }
  return [...out.values()].sort((x, y) => x.day.localeCompare(y.day));
}

export interface CombineOptions {
  /** Each day counts 0.5^(age / halfLife) toward usage and sets; 0 means every day counts the same. */
  halfLifeDays?: number;
  /** Teams kept for clustering: this many days back from the newest. */
  teamWindowDays?: number;
}

const DAY_MS = 86_400_000;
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** Age weight for a day, measured from the newest day in the data. */
export function decayWeight(day: string, newest: string, halfLifeDays: number): number {
  if (!halfLifeDays) return 1;
  return Math.pow(0.5, Math.max(0, (dayMs(newest) - dayMs(day)) / DAY_MS) / halfLifeDays);
}

/** Stats in the Smogon shape from any set of day aggregates. */
export function combineDays(formatId: string, aggs: DayAggregate[], opt: CombineOptions = {}): ReplayStats {
  const days = [...aggs].sort((a, b) => a.day.localeCompare(b.day));
  const newest = days[days.length - 1]?.day ?? '';
  const half = opt.halfLifeDays ?? 0;
  const window = opt.teamWindowDays ?? Infinity;
  const acc = new Map<string, { teams: number; seen: number; items: Map<string, number>; abilities: Map<string, number>; moves: Map<string, number>; mates: Map<string, number> }>();
  const add = (m: Map<string, number>, o: Record<string, number>, w: number) => { for (const [k, v] of Object.entries(o)) m.set(k, (m.get(k) ?? 0) + v * w); };
  let totalW = 0;
  for (const d of days) {
    const w = decayWeight(d.day, newest, half);
    totalW += d.teams * w;
    for (const [name, t] of Object.entries(d.mons)) {
      let a = acc.get(name);
      if (!a) { a = { teams: 0, seen: 0, items: new Map(), abilities: new Map(), moves: new Map(), mates: new Map() }; acc.set(name, a); }
      a.teams += t.teams * w; a.seen += t.seen * w;
      add(a.items, t.items, w); add(a.abilities, t.abilities, w); add(a.moves, t.moves, w); add(a.mates, t.mates, w);
    }
  }
  const mons: Record<string, UsageMon> = {};
  for (const [name, t] of acc) {
    const itemSeen = [...t.items.values()].reduce((a, b) => a + b, 0);
    const abilSeen = [...t.abilities.values()].reduce((a, b) => a + b, 0);
    mons[name] = {
      name,
      usage: totalW ? t.teams / totalW : 0,
      abilities: dist(t.abilities, abilSeen, 4),
      items: dist(t.items, itemSeen, 12),
      moves: dist(t.moves, t.seen, 24),
      spreads: [],
      teammates: dist(t.mates, t.teams, 20),
    };
  }
  const ranking = Object.keys(mons).sort((a, b) => mons[b].usage - mons[a].usage);
  const games = days.reduce((a, d) => a + d.games, 0);
  const from = days[0]?.day ?? '';
  const to = newest;
  const cutoff = newest ? dayMs(newest) - (window - 1) * DAY_MS : 0;
  return {
    format: formatId,
    games,
    teams: days.reduce((a, d) => a + d.teams, 0),
    from,
    to,
    usage: { format: formatId, source: `${games} Showdown replays, ${from} to ${to}`, battles: games, mons, ranking },
    days: days.map(d => ({ day: d.day, teams: d.teams, counts: Object.fromEntries(Object.entries(d.mons).map(([n, t]) => [n, t.teams])) })),
    teamList: days.filter(d => dayMs(d.day) >= cutoff).flatMap(d => d.teamList),
    sheetSets: days.reduce((a, d) => a + d.sheetSets, 0),
    repeats: days.reduce((a, d) => a + d.repeats, 0),
  };
}

/** All games at once, every day weighted the same (the original behaviour). */
export function buildReplayStats(gen: Generation, formatId: string, games: ReplayGame[]): ReplayStats {
  return combineDays(formatId, tallyDays(gen, formatId, games));
}

/**
 * Smogon numbers and ours for the same format, blended per Pokémon. Each of our values is shrunk
 * toward Smogon's with a pseudo-count, so a Pokémon seen 5 times leans on Smogon while one seen
 * 200 times speaks for itself. Spreads always come from Smogon (replays don't show them). When
 * `prior` is another regulation's stats (the current one isn't published), usage and teammates are
 * ours alone: the other regulation's popularity says little about this one.
 */
export function blendUsage(ours: UsageData, prior: UsageData | null, priorIsSameFormat: boolean, k = 20): UsageData {
  if (!prior) return ours;
  const mons: Record<string, UsageMon> = {};
  const n = (name: string) => Math.max(0, Math.round(ours.mons[name].usage * ours.battles * 2));
  const mix = (a: Dist, b: Dist, wa: number, limit: number): Dist => {
    const m = new Map<string, number>();
    for (const [x, p] of a) m.set(x, (m.get(x) ?? 0) + wa * p);
    for (const [x, p] of b) m.set(x, (m.get(x) ?? 0) + (1 - wa) * p);
    return [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, limit);
  };
  for (const name of ours.ranking) {
    const o = ours.mons[name];
    const p = prior.mons[name];
    if (!p) { mons[name] = o; continue; }
    const w = n(name) / (n(name) + k);
    mons[name] = {
      name,
      usage: priorIsSameFormat ? w * o.usage + (1 - w) * p.usage : o.usage,
      abilities: mix(o.abilities, p.abilities, o.abilities.length ? w : 0, 4),
      items: mix(o.items, p.items, o.items.length ? w : 0, 12),
      moves: mix(o.moves, p.moves, o.moves.length ? w : 0, 24),
      spreads: p.spreads,
      teammates: priorIsSameFormat ? mix(o.teammates, p.teammates, w, 20) : o.teammates,
    };
  }
  const ranking = Object.keys(mons).sort((a, b) => mons[b].usage - mons[a].usage);
  return { format: ours.format, source: `${ours.source}${priorIsSameFormat ? `, blended with ${prior.source}` : `; sets filled out from ${prior.source}`}`, battles: ours.battles, mons, ranking };
}

/** Games at which a new regulation's own usage counts half (n / (n + k)). */
export const COLD_START_GAMES = 150;
/** Sets seen at which a Pokémon's own sets count half. */
export const COLD_START_SETS = 30;

/**
 * A new regulation's usage while its own data is thin: our games shrunk toward the previous
 * regulation's usage, by sample size. Usage weight w = n / (n + 150) for n games; each Pokémon's
 * moves, items and abilities use its own count of sets the same way. A Pokémon from the previous
 * regulation that should have appeared at least 5 times by now but never has is taken as no longer
 * legal and dropped (Champions has no legality data in the dex to ask).
 */
export function shrinkBlend(ours: UsageData, games: number, prior: UsageData, priorLabel: string, k = COLD_START_GAMES, kSets = COLD_START_SETS): UsageData & { gone: string[] } {
  const w = games / (games + k);
  const teams = games * 2;
  const mix = (a: Dist, b: Dist, wa: number, limit: number, drop: Set<string>): Dist => {
    const m = new Map<string, number>();
    for (const [x, p] of a) if (!drop.has(x)) m.set(x, (m.get(x) ?? 0) + wa * p);
    for (const [x, p] of b) if (!drop.has(x)) m.set(x, (m.get(x) ?? 0) + (1 - wa) * p);
    return [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, limit);
  };
  const gone = new Set(prior.ranking.filter(n => !ours.mons[n] && prior.mons[n].usage * teams >= 5));
  const none = new Set<string>();
  const mons: Record<string, UsageMon> = {};
  for (const name of new Set([...ours.ranking, ...prior.ranking])) {
    if (gone.has(name)) continue;
    const o = ours.mons[name];
    const p = prior.mons[name];
    if (!p) { mons[name] = { ...o!, usage: w * o!.usage, teammates: o!.teammates.filter(([x]) => !gone.has(x)) }; continue; }
    const seen = (o?.usage ?? 0) * teams;
    const ws = o ? seen / (seen + kSets) : 0;
    mons[name] = {
      name,
      usage: w * (o?.usage ?? 0) + (1 - w) * p.usage,
      abilities: mix(o?.abilities ?? [], p.abilities, o?.abilities.length ? ws : 0, 4, none),
      items: mix(o?.items ?? [], p.items, o?.items.length ? ws : 0, 12, none),
      moves: mix(o?.moves ?? [], p.moves, o?.moves.length ? ws : 0, 24, none),
      spreads: p.spreads,
      teammates: mix(o?.teammates ?? [], p.teammates, w, 20, gone),
    };
  }
  const ranking = Object.keys(mons).sort((a, b) => mons[b].usage - mons[a].usage);
  return {
    format: ours.format, battles: games, mons, ranking, gone: [...gone],
    source: `${ours.source}, shrunk toward ${priorLabel} (${Math.round(w * 100)}% new data${gone.size ? `; ${gone.size} Pokémon not seen any more dropped` : ''})`,
  };
}
