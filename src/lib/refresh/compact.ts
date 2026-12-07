/**
 * Tiers of data for one format:
 *  - hot: raw replays (`replays/<fmt>/raw/`), kept for `rawDays` so days can be re-tallied when
 *    the parser or the stats improve;
 *  - warm: one aggregate per day (`replays/<fmt>/days/`), small, kept for the format's life;
 *  - built: `stats/<fmt>.json`, what the app reads.
 * A manifest per format remembers the watermark and which day each raw replay belongs to.
 */
import type { Generation } from '../dex';
import type { VGCFormat } from '../formats';
import { parseReplay, type RawReplay } from '../replay/parser';
import { AGG_SCHEMA, dayOf, tallyDays, type DayAggregate, type ReplayGame } from '../ingest/replayStats';
import { rawKey } from './fetchNew';
import type { Store } from './store';

export interface Manifest {
  schema: number;
  format: string;
  /** Newest upload time seen (unix seconds); the next run fetches games after it. */
  watermark: number;
  lastRun: number;
  lastAdded: number;
  lastError?: string;
  /** Raw replay id → its day. */
  raw: Record<string, string>;
  /** Names in the latest stats that the game data doesn't know (refresh job). */
  unknown?: { species: string[]; items: string[]; moves: string[]; abilities: string[] };
  /** Last few runs, newest last. */
  history: Array<{ at: number; added: number; games: number; ms: number }>;
}

export const manifestKey = (f: string) => `replays/${f}/manifest.json`;
export const dayKey = (f: string, day: string) => `replays/${f}/days/${day}.json`;
export const daysPrefix = (f: string) => `replays/${f}/days`;

export async function readManifest(store: Store, formatId: string): Promise<Manifest> {
  const text = await store.get(manifestKey(formatId));
  const m = text ? (JSON.parse(text) as Manifest) : null;
  return { schema: AGG_SCHEMA, format: formatId, watermark: 0, lastRun: 0, lastAdded: 0, raw: {}, history: [], ...m };
}

export const writeManifest = (store: Store, m: Manifest) => store.put(manifestKey(m.format), JSON.stringify(m));

/** Parsed doubles games from raw replays (others are skipped). */
export function toGames(raws: RawReplay[]): ReplayGame[] {
  const games: ReplayGame[] = [];
  for (const raw of raws) {
    try {
      if (!raw.uploadtime || !/\|gametype\|doubles/.test(raw.log)) continue;
      const battle = parseReplay(raw);
      if (!battle.preview.p1?.length || !battle.preview.p2?.length) continue;
      games.push({ battle, time: raw.uploadtime, rating: raw.rating ?? null });
    } catch { /* unparseable: skip */ }
  }
  return games;
}

export async function readDay(store: Store, formatId: string, day: string): Promise<DayAggregate | null> {
  const text = await store.get(dayKey(formatId, day));
  return text ? (JSON.parse(text) as DayAggregate) : null;
}

export async function readDays(store: Store, formatId: string): Promise<DayAggregate[]> {
  const keys = (await store.list(daysPrefix(formatId))).filter(k => k.endsWith('.json'));
  const out: DayAggregate[] = [];
  for (const k of keys) { const t = await store.get(k); if (t) out.push(JSON.parse(t) as DayAggregate); }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * Re-tallies days from their raw replays: days that got new games, have no aggregate, or were
 * tallied by an older AGG_SCHEMA. Days on an old schema with no raw left are marked stale.
 * Returns the days rebuilt.
 */
export async function rebuildDays(store: Store, gen: Generation, format: VGCFormat, m: Manifest, touched: Set<string>): Promise<string[]> {
  const byDay = new Map<string, string[]>();
  for (const [id, day] of Object.entries(m.raw)) byDay.set(day, [...(byDay.get(day) ?? []), id]);
  const rebuilt: string[] = [];
  for (const [day, ids] of byDay) {
    const agg = await readDay(store, format.id, day);
    if (agg && agg.schema >= AGG_SCHEMA && !touched.has(day)) continue;
    const raws: RawReplay[] = [];
    for (const id of ids) {
      const t = await store.get(rawKey(format.id, id));
      if (t) raws.push(JSON.parse(t) as RawReplay); else delete m.raw[id];
    }
    const [fresh] = tallyDays(gen, format.id, toGames(raws).filter(g => dayOf(g.time) === day));
    await store.put(dayKey(format.id, day), JSON.stringify(fresh ?? { schema: AGG_SCHEMA, format: format.id, day, games: 0, teams: 0, repeats: 0, sheetSets: 0, mons: {}, teamList: [] }));
    rebuilt.push(day);
  }
  // Old-schema days whose raw replays are gone: keep, but say they can't be rebuilt.
  for (const agg of await readDays(store, format.id)) {
    if (agg.schema < AGG_SCHEMA && !byDay.has(agg.day) && !agg.stale) await store.put(dayKey(format.id, agg.day), JSON.stringify({ ...agg, stale: true }));
  }
  return rebuilt.sort();
}

/**
 * Raw replays on disk that the manifest doesn't know: a run that died after writing them but
 * before saving the manifest. Without this, the next run sees them as "already have", skips them,
 * and they are never counted. Ones still inside the raw window join their day (which then gets
 * re-tallied); older ones are deleted, because their day was already compacted without them.
 */
export async function adoptOrphans(store: Store, formatId: string, m: Manifest, have: Iterable<string>, now: Date, rawDays: number, touched: Set<string>): Promise<number> {
  const cutoff = new Date(now.getTime() - rawDays * 86_400_000).toISOString().slice(0, 10);
  let adopted = 0;
  for (const id of have) {
    if (id in m.raw) continue;
    const text = await store.get(rawKey(formatId, id));
    const up = text ? (JSON.parse(text) as { uploadtime?: number }).uploadtime : undefined;
    const day = up ? dayOf(up) : null;
    if (!day || day < cutoff) { await store.remove(rawKey(formatId, id)); continue; }
    m.raw[id] = day;
    touched.add(day);
    adopted++;
  }
  return adopted;
}

/** Deletes raw replays older than `rawDays` once their day has a current aggregate. Returns how many. */
export async function compactRaw(store: Store, formatId: string, m: Manifest, now: Date, rawDays: number): Promise<number> {
  const cutoff = new Date(now.getTime() - rawDays * 86_400_000).toISOString().slice(0, 10);
  const ok = new Map<string, boolean>();
  let removed = 0;
  for (const [id, day] of Object.entries(m.raw)) {
    if (day >= cutoff) continue;
    if (!ok.has(day)) { const agg = await readDay(store, formatId, day); ok.set(day, !!agg && agg.schema >= AGG_SCHEMA); }
    if (!ok.get(day)) continue;
    await store.remove(rawKey(formatId, id));
    delete m.raw[id];
    removed++;
  }
  return removed;
}
