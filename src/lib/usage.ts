import fs from 'fs/promises';
import path from 'path';
import type { VGCFormat, StatsSource } from './formats';
import { genFor, itemName, moveName, abilityName, toID } from './dex';

/** Probability distribution as [display name, probability] pairs, most likely first. */
export type Dist = Array<[string, number]>;

export interface Spread {
  nature: string;
  /** EVs, or Stat Points in Champions, in hp/atk/def/spa/spd/spe order. */
  evs: [number, number, number, number, number, number];
  p: number;
}

export interface UsageMon {
  name: string;
  usage: number;
  abilities: Dist;
  items: Dist;
  /** Probability that a set of this species carries each move (sums to ~4). */
  moves: Dist;
  spreads: Spread[];
  teras: Dist;
  teammates: Dist;
}

export interface UsageData {
  format: string;
  source: string;
  battles: number;
  mons: Record<string, UsageMon>;
  /** Species ordered by usage. */
  ranking: string[];
}

const CACHE_DIR = path.join(process.cwd(), '.cache', 'usage');
const mem = new Map<string, Promise<UsageData | null>>();

export function getUsage(format: VGCFormat): Promise<UsageData | null> {
  let p = mem.get(format.id);
  if (!p) {
    p = loadUsage(format).catch(err => {
      console.error('usage load failed', format.id, err);
      mem.delete(format.id);
      return null;
    });
    mem.set(format.id, p);
  }
  return p;
}

async function loadUsage(format: VGCFormat): Promise<UsageData | null> {
  const file = path.join(CACHE_DIR, `${format.id}.json`);
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as UsageData;
  } catch { /* not cached yet */ }

  for (const src of format.stats) {
    const data = await fetchSource(format, src);
    if (data) {
      await fs.mkdir(CACHE_DIR, { recursive: true });
      await fs.writeFile(file, JSON.stringify(data));
      return data;
    }
  }
  return null;
}

const TOP = { items: 12, moves: 24, spreads: 12, abilities: 4, teras: 8, teammates: 20 };

function normalize(obj: Record<string, number>, total: number, limit: number, name: (k: string) => string): Dist {
  return Object.entries(obj)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k, v]) => [name(k), total > 0 ? v / total : 0] as [string, number])
    .filter(([k, p]) => k && p > 0.002);
}

function parseSpread(key: string, p: number): Spread | null {
  const [nature, rest] = key.split(':');
  const evs = rest?.split('/').map(Number);
  if (!nature || !evs || evs.length !== 6 || evs.some(Number.isNaN)) return null;
  return { nature, evs: evs as Spread['evs'], p };
}

async function fetchJSON(url: string): Promise<unknown | null> {
  const res = await fetch(url, { headers: { 'User-Agent': 'vgc-analyzer' } });
  if (!res.ok) return null;
  return res.json();
}

async function fetchSource(format: VGCFormat, src: StatsSource): Promise<UsageData | null> {
  const gen = genFor(format);
  if (src.kind === 'smogon') {
    // 1500 is the standard "competent ladder" cutoff Smogon publishes for every format.
    const url = `https://www.smogon.com/stats/${src.month}/chaos/${src.file}-1500.json`;
    const raw = (await fetchJSON(url)) as
      | { info: { 'number of battles': number }; data: Record<string, Record<string, Record<string, number> | number>> }
      | null;
    if (!raw?.data) return null;
    const mons: Record<string, UsageMon> = {};
    for (const [name, d] of Object.entries(raw.data)) {
      const usage = d.usage as number;
      if (usage < 0.0005) continue;
      const abilities = d['Abilities'] as Record<string, number>;
      const total = Object.values(abilities).reduce((a, b) => a + b, 0);
      mons[name] = {
        name,
        usage,
        abilities: normalize(abilities, total, TOP.abilities, k => abilityName(gen, k)),
        items: normalize(d['Items'] as Record<string, number>, total, TOP.items, k => itemName(gen, k)),
        moves: normalize(d['Moves'] as Record<string, number>, total, TOP.moves, k => (k ? moveName(gen, k) : '')),
        spreads: Object.entries(d['Spreads'] as Record<string, number>)
          .sort((a, b) => b[1] - a[1]).slice(0, TOP.spreads)
          .map(([k, v]) => parseSpread(k, v / total)).filter((s): s is Spread => !!s),
        teras: normalize((d['Tera Types'] as Record<string, number>) ?? {}, total, TOP.teras, k => (k === 'nothing' ? '' : cap(k))),
        teammates: normalize(d['Teammates'] as Record<string, number>, total, TOP.teammates, k => k),
      };
    }
    return finish(format.id, `Smogon ${src.month} ${src.file} (1500+)`, raw.info['number of battles'], mons);
  }

  const url = `https://pkmn.github.io/smogon/data/stats/${src.file}.json`;
  const raw = (await fetchJSON(url)) as
    | { battles: number; pokemon: Record<string, { usage: { weighted: number }; abilities: Record<string, number>; items: Record<string, number>; moves: Record<string, number>; spreads: Record<string, number>; teammates: Record<string, number>; teraTypes?: Record<string, number> }> }
    | null;
  if (!raw?.pokemon) return null;
  const mons: Record<string, UsageMon> = {};
  for (const [name, d] of Object.entries(raw.pokemon)) {
    if (d.usage.weighted < 0.0005) continue;
    mons[name] = {
      name,
      usage: d.usage.weighted,
      abilities: normalize(d.abilities, 1, TOP.abilities, k => k),
      items: normalize(d.items, 1, TOP.items, k => (toID(k) === 'nothing' ? '' : k)),
      moves: normalize(d.moves, 1, TOP.moves, k => (toID(k) === 'nothing' ? '' : k)),
      spreads: Object.entries(d.spreads).sort((a, b) => b[1] - a[1]).slice(0, TOP.spreads)
        .map(([k, v]) => parseSpread(k, v)).filter((s): s is Spread => !!s),
      teras: [],
      teammates: normalize(d.teammates ?? {}, 1, TOP.teammates, k => k),
    };
  }
  return finish(format.id, `pkmn.cc ${src.file}`, raw.battles, mons);
}

function finish(format: string, source: string, battles: number, mons: Record<string, UsageMon>): UsageData {
  const ranking = Object.keys(mons).sort((a, b) => mons[b].usage - mons[a].usage);
  return { format, source, battles, mons, ranking };
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export { usageForPure as usageFor } from './engine/usageLookup';
