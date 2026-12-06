import fs from 'fs/promises';
import fsSync from 'fs';
import { blendUsage, shrinkBlend, type ReplayStats } from './ingest/replayStats';
import { genericSpreads } from './engine/belief';
import path from 'path';
import { previousOf, type VGCFormat, type StatsSource } from './formats';
import { genFor, itemName, moveName, abilityName } from './dex';
import { dataStore } from './refresh/store';
import { registryReady } from './registry';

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
/** Older location of our replay stats (before the refresh job); still read as a fallback. */
const LEGACY_REPLAY_STATS_DIR = path.join(CACHE_DIR, 'replays');
/** Fewer replays than this and our own numbers are too noisy to use. */
export const MIN_REPLAY_GAMES = 50;
const mem = new Map<string, Promise<UsageData | null>>();

/** Store key of the built replay stats for a format (written by the refresh job). */
export const statsKey = (formatId: string) => `stats/${formatId}.json`;
const legacyReplayFile = (format: VGCFormat) => path.join(LEGACY_REPLAY_STATS_DIR, `${format.id}.json`);
/** Older place of the Smogon cache (this machine's disk); read when the store has none yet. */
const legacySmogonFile = (format: VGCFormat) => path.join(CACHE_DIR, `${format.id}.json`);
/** Store key of the cached Smogon stats for a format. */
export const smogonKey = (formatId: string) => `cache/smogon/${formatId}.json`;
const mtimeOf = (f: string) => { try { return fsSync.statSync(f).mtimeMs; } catch { return 0; } };
/** When the format's Smogon cache last changed, wherever it is. */
async function smogonStamp(format: VGCFormat) {
  return (await dataStore().mtime(smogonKey(format.id))) || mtimeOf(legacySmogonFile(format));
}

/** Our own replay stats for the format (from the refresh job), or null when there are under 50 games. */
export async function readReplayStats(format: VGCFormat): Promise<ReplayStats | null> {
  const stats = await readAllReplayStats(format);
  return stats && stats.games >= MIN_REPLAY_GAMES ? stats : null;
}

/** Our own replay stats however few games they cover (the cold-start blend weighs them by count). */
async function readAllReplayStats(format: VGCFormat): Promise<ReplayStats | null> {
  const text = (await dataStore().get(statsKey(format.id))) ?? await fs.readFile(legacyReplayFile(format), 'utf8').catch(() => null);
  if (!text) return null;
  try {
    const stats = JSON.parse(text) as ReplayStats;
    return stats.games > 0 ? stats : null;
  } catch { return null; }
}

/**
 * Usage priors for a format: our own replay stats blended with Smogon's when we have enough
 * replays, else Smogon's alone. Re-reads when either file changes (the refresh job rewrites them).
 */
export async function getUsage(format: VGCFormat): Promise<UsageData | null> {
  await registryReady();
  const store = dataStore();
  const prev = previousOf(format);
  // A new regulation leans on the previous one's usage, so its key includes that one's files too.
  const prevStamp = prev ? `${await store.mtime(statsKey(prev.id))}@${await smogonStamp(prev)}` : '';
  const stamp = (await store.mtime(statsKey(format.id))) || mtimeOf(legacyReplayFile(format));
  const key = `${format.id}@${stamp}@${await smogonStamp(format)}@${prevStamp}`;
  let p = mem.get(key);
  if (!p) {
    p = loadBlended(format).catch(err => {
      console.error('usage load failed', format.id, err);
      mem.delete(key);
      return null;
    });
    mem.set(key, p);
  }
  return p;
}

/**
 * With Smogon stats for this regulation: our replays blended in once there are 50+ games.
 * Without (a new regulation): our games shrunk toward the previous regulation's usage by sample
 * size (`shrinkBlend`), so the numbers move smoothly from the old meta to the new one.
 */
async function loadBlended(format: VGCFormat): Promise<UsageData | null> {
  const [smogon, all] = await Promise.all([loadUsage(format), readAllReplayStats(format)]);
  // Smogon's file for this exact regulation, or a fallback from an earlier one?
  const same = !!smogon && smogon.source.includes(`${format.id} (`);
  let out: UsageData;
  if (same) {
    const own = all && all.games >= MIN_REPLAY_GAMES ? all : null;
    if (!own) return smogon;
    out = blendUsage(own.usage, smogon, true);
  } else {
    const prev = previousOf(format);
    const prior = (prev ? await getUsage(prev) : null) ?? smogon;
    const label = prev && prior !== smogon ? `${prev.short} usage` : (smogon?.source ?? 'older stats');
    if (!all) return prior ? { ...prior, format: format.id, source: `${label} (no ${format.short} games yet)` } : null;
    if (!prior) return all.usage;
    out = shrinkBlend(all.usage, all.games, prior, label);
  }
  // Pokémon new to this regulation have no Smogon spreads yet: give them a standard one.
  const gen = genFor(format);
  for (const m of Object.values(out.mons)) {
    if (!m.spreads.length) m.spreads = genericSpreads(gen, m.name.replace(/-Mega(-[XYZ])?$/, ''), format, m.moves.filter(([, p]) => p >= 0.3).map(([x]) => x)).slice(0, 1).map(s => ({ ...s, p: 1 }));
  }
  return out;
}

/** The Smogon cache file: the data, which source it came from, and when we last looked for a better one. */
interface SmogonCache { data: UsageData; src: StatsSource | null; checkedAt: number }

async function readSmogonCache(format: VGCFormat): Promise<SmogonCache | null> {
  try {
    const text = (await dataStore().get(smogonKey(format.id))) ?? await fs.readFile(legacySmogonFile(format), 'utf8');
    const raw = JSON.parse(text);
    if (raw && 'data' in raw && 'checkedAt' in raw) return raw as SmogonCache;
    // Older plain file: work out its source from the label ("Smogon 2026-11 gen9...regmc (1500+)").
    const data = raw as UsageData;
    const src = format.stats.find(s => data.source?.includes(`${s.month} ${s.file} `)) ?? null;
    return { data, src, checkedAt: 0 };
  } catch { return null; }
}

async function writeSmogonCache(format: VGCFormat, c: SmogonCache) {
  await dataStore().put(smogonKey(format.id), JSON.stringify(c));
}

/** Smogon stats for a format: cached, or the first published source in `format.stats`. */
async function loadUsage(format: VGCFormat): Promise<UsageData | null> {
  const cached = await readSmogonCache(format);
  if (cached) return cached.data;
  for (const src of format.stats) {
    const data = await fetchMonth(format, src);
    if (data) {
      await writeSmogonCache(format, { data, src, checkedAt: Date.now() });
      return data;
    }
  }
  return null;
}

/**
 * Looks for a better Smogon source than the cached one, at most once a day: a fallback (another
 * regulation's month) gets replaced as soon as the preferred month is published. Run by the
 * refresh job, never on a page view.
 */
export async function refreshSmogon(format: VGCFormat, now = Date.now(), fetcher = fetchMonth): Promise<string> {
  const cached = await readSmogonCache(format);
  const idx = cached?.src ? format.stats.findIndex(s => s.month === cached.src!.month && s.file === cached.src!.file) : -1;
  if (cached && idx === 0) return `Smogon ${cached.src!.month} is current`;
  if (cached && now - cached.checkedAt < 24 * 3600_000) return 'Smogon checked within the last day';
  const better = idx >= 0 ? format.stats.slice(0, idx) : format.stats;
  for (const src of better) {
    const data = await fetcher(format, src).catch(() => null);
    if (data) {
      await writeSmogonCache(format, { data, src, checkedAt: now });
      return `Smogon updated to ${src.month} ${src.file}`;
    }
  }
  if (cached) await writeSmogonCache(format, { ...cached, checkedAt: now });
  return cached ? `No newer Smogon stats than ${cached.src?.month ?? 'the cached month'}` : 'No Smogon stats published';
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
