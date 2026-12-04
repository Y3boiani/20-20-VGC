import fs from 'fs/promises';
import { usualRoles, type RoleId } from './team/roles';
import path from 'path';
import { FORMATS, type VGCFormat } from './formats';
import { fetchMonth, type Dist, type Spread, type UsageData } from './usage';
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
  /** Usage change since the previous month, in share (0.05 = 5 points). */
  delta: number | null;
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
  months: string[];
  battles: number;
  source: string;
  mons: MetaMon[];
  rising: string[];
  falling: string[];
  cores: MetaCore[];
}

const CACHE_DIR = path.join(process.cwd(), '.cache', 'usage', 'months');
/** Months known not to be published yet, so a page view doesn't re-ask Smogon every time. */
const missing = new Map<string, number>();
const MISSING_TTL = 6 * 60 * 60 * 1000;

async function month(format: VGCFormat, m: string): Promise<UsageData | null> {
  const key = `${format.id}-${m}`;
  const file = path.join(CACHE_DIR, `${key}.json`);
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as UsageData;
  } catch { /* not cached */ }
  const miss = missing.get(key);
  if (miss && Date.now() - miss < MISSING_TTL) return null;
  const data = await fetchMonth(format, { month: m, file: format.id }).catch(() => null);
  if (!data) { missing.set(key, Date.now()); return null; }
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(file, JSON.stringify(data));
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
    const u = latest.mons[name];
    const set = { ...usageSpec(u, basis, gen) };
    const prevRank = prev ? prev.ranking.indexOf(name) : -1;
    return {
      name,
      types: gen.species.get(toID(set.species))?.types ?? gen.species.get(toID(name))?.types ?? [],
      rank: i + 1,
      prevRank: prevRank >= 0 ? prevRank + 1 : null,
      usage: u.usage,
      trend: points.map(p => p.data.mons[name]?.usage ?? null),
      delta: prev ? u.usage - (prev.mons[name]?.usage ?? 0) : null,
      moves: u.moves.slice(0, 10),
      items: u.items.slice(0, 6),
      abilities: u.abilities,
      spreads: u.spreads.slice(0, 5),
      teammates: u.teammates.slice(0, 8),
      set,
      speed: speedOf(set, u.items.find(([k]) => k === 'Choice Scarf')?.[1] ?? 0),
      roles: usualRoles(gen, u.moves, u.abilities),
    };
  });

  // Movers: only Pokémon with a real presence, so a 0.1% → 0.4% jump doesn't top the list.
  const movers = mons.filter(m => m.delta !== null && (m.usage >= 0.03 || (m.usage - (m.delta ?? 0)) >= 0.03));
  const rising = movers.filter(m => (m.delta ?? 0) > 0.005).sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0)).slice(0, 5).map(m => m.name);
  const falling = movers.filter(m => (m.delta ?? 0) < -0.005).sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0)).slice(0, 5).map(m => m.name);

  // Cores: P(A and B) = usage(A) × P(B | A); the teammate stats give P(B | A) directly.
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
  cores.sort((x, y) => y.together - x.together);

  return {
    format: { id: format.id, name: format.name, short: format.short },
    basedOn: { id: basis.id, short: basis.short, fallback: basis !== format },
    months,
    battles: latest.battles,
    source: latest.source,
    mons,
    rising,
    falling,
    cores: cores.slice(0, 12),
  };
}
