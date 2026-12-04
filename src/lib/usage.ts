import fs from 'fs/promises';
import path from 'path';
import type { VGCFormat, StatsSource } from './formats';
import { genFor, itemName, moveName, abilityName } from './dex';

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
    const data = await fetchMonth(format, src);
    if (data) {
      await fs.mkdir(CACHE_DIR, { recursive: true });
      await fs.writeFile(file, JSON.stringify(data));
      return data;
    }
  }
  return null;
}

const TOP = { items: 12, moves: 24, spreads: 12, abilities: 4, teammates: 20 };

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

/**
 * One month of Smogon usage stats for a format (the 1500+ ladder cutoff, the standard "competent
 * ladder" file Smogon publishes for every format). Null when that month isn't published.
 */
export async function fetchMonth(format: VGCFormat, src: StatsSource): Promise<UsageData | null> {
  const gen = genFor(format);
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
      teammates: normalize(d['Teammates'] as Record<string, number>, total, TOP.teammates, k => k),
    };
  }
  return finish(format.id, `Smogon ${src.month} ${src.file} (1500+)`, raw.info['number of battles'], mons);
}

function finish(format: string, source: string, battles: number, mons: Record<string, UsageMon>): UsageData {
  const ranking = Object.keys(mons).sort((a, b) => mons[b].usage - mons[a].usage);
  return { format, source, battles, mons, ranking };
}


export { usageForPure as usageFor } from './engine/usageLookup';
