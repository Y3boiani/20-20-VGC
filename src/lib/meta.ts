import fs from 'fs/promises';
import { usualRoles, type RoleId } from './team/roles';
import path from 'path';
import { FORMATS, type VGCFormat } from './formats';
import { readManifest } from './refresh/compact';
import { dataStore } from './refresh/store';
import { fetchMonth, getUsage, readReplayStats, type Dist, type Spread, type UsageData } from './usage';
import { smooth, trendOf, type Trend } from './ingest/trend';
import { findCores, type Core } from './knowledge/clusters';
import { genFor, makePokemon, toID, type SetSpec } from './dex';
import { usageSpec } from './team/analysis';

/**
 * The meta snapshot behind the Meta page: usage ranking with month-by-month trends, each Pokémon's
 * common sets, speed tiers and the pairs that are most often brought together. Built from Smogon's
 * monthly 1500+ ladder stats for the format.
 */

export interface MetaSpeed {
  /** Speed with its most common spread. */
  common: number;
  /** Fastest possible: 32 Stat Points in Speed and a +Speed nature. */
  max: number;
  /** Slowest possible (for Trick Room): no Speed points and a -Speed nature. */
  min: number;
  /** Share of sets on Choice Scarf. */
  scarf: number;
}

export interface MetaMon {
  name: string;
  types: string[];
  rank: number;
  /** Rank the month before, null when it wasn't ranked. */
  prevRank: number | null;
  usage: number;
  /** Usage share per month of `Meta.months`; null where it wasn't in the stats. */
  trend: Array<number | null>;
  /** Usage change over the trend window (smoothed), in share (0.05 = 5 points). */
  delta: number | null;
  /** Slope test on the trend points, weighted by sample size. */
  direction: Trend['direction'];
  moves: Dist;
  items: Dist;
  abilities: Dist;
  spreads: Spread[];
  teammates: Dist;
  set: SetSpec;
  speed: MetaSpeed | null;
  /** Roles its usual set covers (moves on 30%+ of sets, most common ability). */
  roles: RoleId[];
}

export interface MetaCore {
  a: string;
  b: string;
  /** Share of all teams that have both. */
  together: number;
  /** Of teams with A, the share that also have B, and the other way round. */
  aWithB: number;
  bWithA: number;
}

export interface Meta {
  format: { id: string; name: string; short: string };
  /** Which regulation's numbers these are (differs when the chosen one has no stats yet). */
  basedOn: { id: string; short: string; fallback: boolean };
  /** Trend points: months ("2026-11") from Smogon, or days ("2026-12-04") from our replays. */
  months: string[];
  period: 'month' | 'day';
  battles: number;
  source: string;
  /** 'replays' when built from our own Showdown replay sample, else Smogon's monthly stats. */
  origin: 'replays' | 'smogon';
  /** When our replay data was last refreshed (ms), for "Updated 2 h ago". */
  updated?: number;
  /** Cores learned from real teams (replays only), named by the archetype rules. */
  clusters: Core[];
  mons: MetaMon[];
  rising: string[];
  falling: string[];
  cores: MetaCore[];
}

/** Older place of the month files (this machine's disk); still read when the store has none. */
const CACHE_DIR = path.join(process.cwd(), '.cache', 'usage', 'months');
/** Store folder and key of Smogon's monthly stats, kept for the Meta page's trend charts. */
export const MONTHS_PREFIX = 'cache/months';
const monthKey = (key: string) => `${MONTHS_PREFIX}/${key}.json`;
/** Months known not to be published yet, so a page view doesn't re-ask Smogon every time. */
const missing = new Map<string, number>();
const MISSING_TTL = 6 * 60 * 60 * 1000;

async function month(format: VGCFormat, m: string): Promise<UsageData | null> {
  const key = `${format.id}-${m}`;
  try {
    const text = (await dataStore().get(monthKey(key))) ?? await fs.readFile(path.join(CACHE_DIR, `${key}.json`), 'utf8');
    return JSON.parse(text) as UsageData;
  } catch { /* not cached */ }
  const miss = missing.get(key);
  if (miss && Date.now() - miss < MISSING_TTL) return null;
  const data = await fetchMonth(format, { month: m, file: format.id }).catch(() => null);
  if (!data) { missing.set(key, Date.now()); return null; }
  await dataStore().put(monthKey(key), JSON.stringify(data));
  return data;
}

/** "2026-09" .. this month, oldest first, at most `max` months. */
export function monthsSince(since: string, now = new Date(), max = 6): string[] {
  const out: string[] = [];
  let [y, m] = since.split('-').map(Number);
  const endY = now.getUTCFullYear(), endM = now.getUTCMonth() + 1;
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out.slice(-max);
}

async function series(format: VGCFormat): Promise<Array<{ month: string; data: UsageData }>> {
  const got = await Promise.all(monthsSince(format.since).map(async m => ({ month: m, data: await month(format, m) })));
  return got.filter((x): x is { month: string; data: UsageData } => !!x.data);
}

function speedOf(spec: SetSpec, scarf: number): MetaSpeed | null {
  const gen = genFor();
  const spe = (s: SetSpec) => (makePokemon(gen, s)?.rawStats as Record<string, number> | undefined)?.spe;
  const common = spe(spec);
  const max = spe({ ...spec, nature: 'Jolly', evs: { ...spec.evs, spe: 32 } });
  const min = spe({ ...spec, nature: 'Brave', evs: { ...spec.evs, spe: 0 } });
  if (!common || !max || !min) return null;
  return { common, max, min, scarf };
}

const TOP = 60;

export async function buildMeta(format: VGCFormat): Promise<Meta | null> {
  const own = await readReplayStats(format);
  if (own) {
    const usage = await getUsage(format);
    if (usage) return { ...buildFromReplays(format, usage, own), updated: (await readManifest(dataStore(), format.id)).lastRun || undefined };
  }
  return buildFromSmogon(format);
}

/** Pairs most often on the same team: P(A and B) = usage(A) × P(B | A). */
function coresOf(latest: UsageData): MetaCore[] {
  const seen = new Set<string>();
  const cores: MetaCore[] = [];
  for (const name of latest.ranking.slice(0, 40)) {
    const a = latest.mons[name];
    for (const [mate, pBgivenA] of a.teammates) {
      const b = latest.mons[mate];
      if (!b) continue;
      const k = [name, mate].sort().join('|');
      if (seen.has(k)) continue;
      seen.add(k);
      const together = a.usage * pBgivenA;
      cores.push({ a: name, b: mate, together, aWithB: pBgivenA, bWithA: b.usage > 0 ? Math.min(1, together / b.usage) : 0 });
    }
  }
  return cores.sort((x, y) => y.together - x.together).slice(0, 12);
}

/**
 * Sheets list a Mega's base ability ("Charizard-Mega-Y, Blaze"), but once it Mega Evolves it plays
 * with the forme's own ability (Drought). Show that, so the numbers match what you face.
 */
function megaAbilities(gen: ReturnType<typeof genFor>, name: string, d: Dist): Dist {
  if (!/-Mega/.test(name)) return d;
  const own = Object.values(gen.species.get(toID(name))?.abilities ?? {}) as string[];
  return own.length === 1 ? [[own[0], 1]] : d;
}

function monOf(gen: ReturnType<typeof genFor>, basis: VGCFormat, latest: UsageData, name: string, i: number, extra: Pick<MetaMon, 'prevRank' | 'trend' | 'delta' | 'direction'>): MetaMon {
  const u = latest.mons[name];
  const set = { ...usageSpec(u, basis, gen) };
  return {
    name,
    types: gen.species.get(toID(set.species))?.types ?? gen.species.get(toID(name))?.types ?? [],
    rank: i + 1,
    ...extra,
    usage: u.usage,
    moves: u.moves.slice(0, 10),
    items: u.items.slice(0, 6),
    abilities: megaAbilities(gen, name, u.abilities),
    spreads: u.spreads.slice(0, 5),
    teammates: u.teammates.slice(0, 8),
    set,
    speed: speedOf(set, u.items.find(([k]) => k === 'Choice Scarf')?.[1] ?? 0),
    roles: usualRoles(gen, u.moves, megaAbilities(gen, name, u.abilities)),
  };
}

/** Movers: a real presence and a slope at least two standard errors from flat, biggest first. */
function movers(mons: MetaMon[]) {
  const big = mons.filter(m => m.delta !== null && (m.usage >= 0.03 || m.usage - (m.delta ?? 0) >= 0.03));
  return {
    rising: big.filter(m => m.direction === 'rising').sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0)).slice(0, 5).map(m => m.name),
    falling: big.filter(m => m.direction === 'falling').sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0)).slice(0, 5).map(m => m.name),
  };
}

/** The meta from our own replay sample: daily trends, blended sets and learned cores. */
function buildFromReplays(format: VGCFormat, latest: UsageData, own: NonNullable<Awaited<ReturnType<typeof readReplayStats>>>): Meta {
  const gen = genFor();
  // Drop thin days at the edges (a partial first or last day) from the trend.
  const days = own.days.filter(d => d.teams >= 10);
  const firstHalf = own.teamList.slice(0, Math.floor(own.teamList.length / 2));
  const prevRanking = Object.entries(firstHalf.flatMap(t => t.species).reduce<Record<string, number>>((a, s) => { a[s] = (a[s] ?? 0) + 1; return a; }, {}))
    .sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const mons = latest.ranking.slice(0, TOP).map((name, i) => {
    const pts = days.map(d => ({ n: d.teams, k: d.counts[name] ?? 0 }));
    const sm = smooth(pts);
    const tr = trendOf(pts);
    const pr = prevRanking.indexOf(name);
    return monOf(gen, format, latest, name, i, {
      prevRank: pr >= 0 ? pr + 1 : null,
      trend: days.length >= 2 ? sm : [],
      // The fitted change across the window (weighted by teams per day), not first day vs last,
      // so a thin first or last day can't fake a big move.
      delta: days.length >= 2 && Number.isFinite(tr.slope) ? tr.slope * (days.length - 1) : null,
      direction: tr.direction,
    });
  });
  return {
    format: { id: format.id, name: format.name, short: format.short },
    basedOn: { id: format.id, short: format.short, fallback: false },
    months: days.map(d => d.day),
    period: 'day',
    battles: own.games,
    source: latest.source,
    origin: 'replays',
    mons,
    ...movers(mons),
    cores: coresOf(latest),
    clusters: findCores(gen, own.teamList, latest),
  };
}

async function buildFromSmogon(format: VGCFormat): Promise<Meta | null> {
  // A brand-new regulation has no stats yet: use the one before it (FORMATS is newest first).
  let basis = format;
  let points = await series(format);
  for (let i = FORMATS.indexOf(format) + 1; !points.length && i < FORMATS.length; i++) {
    basis = FORMATS[i];
    points = await series(basis);
  }
  if (!points.length) return null;

  const gen = genFor();
  const latest = points[points.length - 1].data;
  const prev = points.length > 1 ? points[points.length - 2].data : null;
  const months = points.map(p => p.month);

  const mons: MetaMon[] = latest.ranking.slice(0, TOP).map((name, i) => {
    const prevRank = prev ? prev.ranking.indexOf(name) : -1;
    // Each month's share rests on 2 × battles teams; the slope test uses that sample size.
    const pts = points.map(p => ({ n: p.data.battles * 2, k: Math.round((p.data.mons[name]?.usage ?? 0) * p.data.battles * 2) }));
    return monOf(gen, basis, latest, name, i, {
      prevRank: prevRank >= 0 ? prevRank + 1 : null,
      trend: points.map(p => p.data.mons[name]?.usage ?? null),
      delta: prev ? latest.mons[name].usage - (prev.mons[name]?.usage ?? 0) : null,
      direction: prev ? trendOf(pts.slice(-2)).direction : 'steady',
    });
  });

  return {
    format: { id: format.id, name: format.name, short: format.short },
    basedOn: { id: basis.id, short: basis.short, fallback: basis !== format },
    months,
    period: 'month',
    battles: latest.battles,
    source: latest.source,
    origin: 'smogon',
    mons,
    ...movers(mons),
    cores: coresOf(latest),
    clusters: [],
  };
}
