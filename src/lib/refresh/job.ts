/**
 * The refresh job: one pass that keeps our meta data current. The CLI (`npm run refresh`), the
 * cron route (`/api/cron/refresh`) and the in-app timer (instrumentation.ts) all call `runRefresh`.
 *
 * First the regulation lifecycle (regulations.ts): read Showdown's format list, add new Champions
 * regulations, and switch the current one when a newer one has taken over the ladder.
 *
 * For the current regulation (and a newer one that hasn't taken over yet): fetch games since the
 * last run (or backfill on the first run), re-tally the days that changed, compact raw replays
 * older than two weeks into their day aggregates, rebuild the stats with older days fading out,
 * and check for newer Smogon stats. The previous regulation is kept (re-tallied and rebuilt, not
 * fetched). Older regulations lose their raw replays at once and their day aggregates a year after
 * they retired; their stats files are kept. Formats no longer listed anywhere are deleted.
 */
import fs from 'fs/promises';
import path from 'path';
import { applyRegistry, CURRENT_FORMAT, FORMATS, previousOf, regulationKey, type VGCFormat } from '../formats';
import { canonSpecies, genFor, toID, type Generation } from '../dex';
import type { UsageData } from '../usage';
import { readRegistry, writeRegistry } from '../registry';
import { emptyRegistry, showdownFormats, updateRegulations, type FormatSource, type LifecycleResult } from './regulations';

import { combineDays, dayOf } from '../ingest/replayStats';
import { backfill, DEFAULT_SAMPLE } from '../ingest/sample';
import { refreshSmogon, statsKey } from '../usage';
import { MONTHS_PREFIX, monthsSince } from '../meta';
import { fetchNew, rawKey, rawPrefix, showdownFetcher, type Fetcher } from './fetchNew';
import { adoptOrphans, compactRaw, daysPrefix, readDays, readManifest, rebuildDays, writeManifest, type Manifest } from './compact';
import type { Store } from './store';
import { importTournaments, limitless } from '../ingest/tournaments';
import { buildKnowledge } from '../knowledge/ruleBook';

export interface RefreshOptions {
  /** Don't contact Showdown or Smogon; just re-tally, compact and rebuild. */
  noFetch?: boolean;
  /** Sample past days again even when a watermark exists (`npm run ingest`). */
  backfill?: boolean;
  /** Check Smogon and prune its month files (default true; tests turn it off). */
  smogon?: boolean;
  /** Import Limitless tournament team lists (default true). */
  tournaments?: boolean;
  /** Ask Gemini to label new moves and items for the rule book (default true when a key is set). */
  ai?: boolean;
  /** Most replays downloaded per run. */
  cap?: number;
  minRating?: number;
  /** Raw replays older than this are folded into day aggregates and deleted. */
  rawDays?: number;
  /** Age half-life for usage and sets. */
  halfLifeDays?: number;
  /** Days of teams kept for clustering. */
  teamWindowDays?: number;
  /** Days sampled when a format has no watermark yet. */
  backfillDays?: number;
  now?: Date;
  fetcher?: Fetcher;
  /** Where new regulations are found. Default: Showdown's list, unless `fetcher` is a test fake or `noFetch` is set; null turns it off. */
  formatSource?: FormatSource | null;
  /** Retired regulations keep their day aggregates this long. */
  retainDays?: number;
  log?: (...a: unknown[]) => void;
}

export const REFRESH_DEFAULTS = { cap: 600, minRating: 1100, rawDays: 14, halfLifeDays: 14, teamWindowDays: 28, backfillDays: DEFAULT_SAMPLE.days };
const LOCK_TTL = 45 * 60_000;

export interface FormatResult {
  format: string;
  added: number;
  skipped: number;
  rebuiltDays: number;
  compacted: number;
  games: number;
  days: number;
  smogon?: string;
  tournaments?: number;
  knowledge?: string;
  /** Names in the data that the game data (dex) doesn't know: a sign @pkmn packages need updating. */
  unknown?: UnknownData;
  error?: string;
}

export interface UnknownData { species: string[]; items: string[]; moves: string[]; abilities: string[] }

/** Species, items, moves and abilities in the stats that the dex doesn't know. */
export function unknownGameData(gen: Generation, usage: UsageData): UnknownData {
  const out = { species: new Set<string>(), items: new Set<string>(), moves: new Set<string>(), abilities: new Set<string>() };
  for (const m of Object.values(usage.mons)) {
    if (!gen.species.get(toID(canonSpecies(m.name)))) out.species.add(m.name);
    for (const [x] of m.items) if (x && toID(x) !== 'nothing' && !gen.items.get(toID(x))) out.items.add(x);
    for (const [x] of m.moves) if (x && !gen.moves.get(toID(x))) out.moves.add(x);
    for (const [x] of m.abilities) if (x && toID(x) !== 'noability' && !gen.abilities.get(toID(x))) out.abilities.add(x);
  }
  return { species: [...out.species], items: [...out.items], moves: [...out.moves], abilities: [...out.abilities] };
}
export const hasUnknown = (u?: UnknownData) => !!u && (u.species.length + u.items.length + u.moves.length + u.abilities.length) > 0;

export interface RefreshResult { ran: boolean; reason?: string; ms: number; results: FormatResult[]; retired: string[]; lifecycle?: LifecycleResult }

/** Current and previous regulation, plus newer ones that haven't taken over yet; everything else is retired. */
export function activeFormats(): { current: VGCFormat; previous?: VGCFormat; upcoming: VGCFormat[] } {
  return {
    current: CURRENT_FORMAT,
    previous: previousOf(CURRENT_FORMAT),
    upcoming: FORMATS.filter(f => regulationKey(f.id) > regulationKey(CURRENT_FORMAT.id)),
  };
}

/** Raw files from before the refresh job (`replays/<fmt>/<id>.json`) move into `raw/`. */
async function migrateLegacy(store: Store, format: VGCFormat, m: Manifest): Promise<number> {
  const legacy = (await store.list(`replays/${format.id}`)).filter(k => k.endsWith('.json') && !k.endsWith('/manifest.json'));
  for (const k of legacy) {
    const text = await store.get(k);
    if (text) {
      const raw = JSON.parse(text) as { id: string; uploadtime?: number };
      const id = path.basename(k, '.json');
      await store.put(rawKey(format.id, id), text);
      if (raw.uploadtime) { m.raw[id] = dayOf(raw.uploadtime); m.watermark = Math.max(m.watermark, raw.uploadtime); }
    }
    await store.remove(k);
  }
  return legacy.length;
}

type JobOptions = typeof REFRESH_DEFAULTS & { retainDays: number; backfill: boolean; smogon: boolean; tournaments: boolean; ai: boolean; now: Date; fetcher: Fetcher; log: (...a: unknown[]) => void };

async function refreshFormat(store: Store, format: VGCFormat, fetchIt: boolean, opt: JobOptions, current = fetchIt): Promise<FormatResult> {
  const t0 = Date.now();
  const gen = genFor(format);
  const m = await readManifest(store, format.id);
  const res: FormatResult = { format: format.id, added: 0, skipped: 0, rebuiltDays: 0, compacted: 0, games: 0, days: 0 };
  const migrated = await migrateLegacy(store, format, m);
  if (migrated) opt.log(`  ${format.short}: moved ${migrated} older replay files into raw/`);
  const touched = new Set<string>();

  const have = new Set((await store.list(rawPrefix(format.id))).map(k => path.basename(k, '.json')));
  // The previous regulation is read-only, so only formats this run maintains are healed.
  const orphans = fetchIt || current ? await adoptOrphans(store, format.id, m, have, opt.now, opt.rawDays, touched) : 0;
  if (orphans) opt.log(`  ${format.short}: counted ${orphans} replays an earlier run saved but didn't record`);
  try {
    if (fetchIt) {
      const now = Math.floor(opt.now.getTime() / 1000);
      let added: Array<{ id: string; uploadtime: number }>;
      if (!m.watermark || opt.backfill) {
        opt.log(`  ${format.short}: ${m.watermark ? 'backfill requested' : 'no watermark yet'}, sampling the last ${opt.backfillDays} days`);
        added = await backfill(store, format, opt.fetcher, have, { ...DEFAULT_SAMPLE, days: opt.backfillDays, minRating: opt.minRating, log: opt.log }, opt.now);
        m.watermark = Math.max(m.watermark, now - 60, ...added.map(a => a.uploadtime));
      } else {
        const r = await fetchNew(store, format, opt.fetcher, { watermark: m.watermark, cap: opt.cap, minRating: opt.minRating, now, have, log: opt.log });
        added = r.added;
        res.skipped = r.skipped;
        m.watermark = r.newest;
      }
      for (const a of added) { m.raw[a.id] = dayOf(a.uploadtime); touched.add(m.raw[a.id]); }
      res.added = added.length;
    }
  } catch (e) {
    res.error = e instanceof Error ? e.message : String(e);
  }

  res.rebuiltDays = (await rebuildDays(store, gen, format, m, touched)).length;
  res.compacted = await compactRaw(store, format.id, m, opt.now, opt.rawDays);
  const days = await readDays(store, format.id);
  if (days.length) {
    const stats = combineDays(format.id, days, { halfLifeDays: opt.halfLifeDays, teamWindowDays: opt.teamWindowDays });
    await store.put(statsKey(format.id), JSON.stringify(stats));
    res.games = stats.games;
    res.days = days.length;
    res.unknown = unknownGameData(gen, stats.usage);
    m.unknown = res.unknown;
  }
  if (fetchIt && opt.tournaments) {
    const t = await importTournaments(store, format, limitless, { now: opt.now, log: opt.log }).catch(e => { opt.log(`  tournaments: ${e instanceof Error ? e.message : e}`); return { imported: 0, teams: 0 }; });
    res.tournaments = t.imported;
  }
  // The rule book (what each move and item needs) is rebuilt for the current regulation only.
  if (current) {
    const k = await buildKnowledge(store, format, { ai: fetchIt && opt.ai, log: opt.log });
    res.knowledge = `${k.learned.length} learned rules, ${k.ai.filter(r => r.verdict === 'agrees').length} AI labels backed by data, ${k.ai.filter(r => r.verdict === 'untested').length} untested, ${k.ai.filter(r => r.verdict === 'contradicts').length} ignored (${k.teams.replay} sheet teams, ${k.teams.tournament} tournament teams)`;
  }
  if (fetchIt && opt.smogon) res.smogon = await refreshSmogon(format).catch(e => `Smogon check failed: ${e instanceof Error ? e.message : e}`);

  m.lastRun = opt.now.getTime();
  m.lastAdded = res.added;
  m.lastError = res.error;
  m.history = [...m.history, { at: m.lastRun, added: res.added, games: res.games, ms: Date.now() - t0 }].slice(-20);
  await writeManifest(store, m);
  return res;
}

/**
 * Regulations that are neither current, previous nor upcoming: raw replays go at once, day
 * aggregates a year after retirement (the stats file stays, so the Meta page can still show them).
 * Formats no longer known at all are removed. Records retirement dates in the registry.
 */
async function retire(store: Store, keep: Set<string>, months: boolean, now: Date, retainDays: number): Promise<string[]> {
  const known = new Set(FORMATS.map(f => f.id));
  const reg = (await readRegistry(store)) ?? emptyRegistry();
  const out: string[] = [];
  let changed = false;
  for (const f of FORMATS) {
    if (keep.has(f.id)) { if (reg.retired[f.id]) { delete reg.retired[f.id]; changed = true; } continue; }
    if (!reg.retired[f.id]) { reg.retired[f.id] = now.getTime(); changed = true; }
  }
  for (const k of await store.list('replays')) {
    const id = path.basename(k);
    if (!known.has(id)) { await store.remove(k); await store.remove(statsKey(id)); out.push(`${id} (removed)`); continue; }
    if (keep.has(id)) continue;
    if ((await store.list(`${k}/raw`)).length) { await store.remove(`${k}/raw`); out.push(`${id} (raw replays dropped)`); }
    const since = reg.retired[id];
    if (since && now.getTime() - since > retainDays * 86400_000 && (await store.list(daysPrefix(id))).length) {
      await store.remove(daysPrefix(id));
      out.push(`${id} (day aggregates dropped, ${retainDays} days after it retired; stats kept)`);
    }
  }
  if (changed) await writeRegistry(store, reg);
  if (!months) return out;
  // Smogon month files: keep the months the Meta page charts for listed formats.
  const wanted = new Set(FORMATS.flatMap(f => monthsSince(f.since).map(mo => `${f.id}-${mo}.json`)));
  for (const k of await store.list(MONTHS_PREFIX)) {
    const f = k.slice(MONTHS_PREFIX.length + 1);
    if (f.endsWith('.json') && !wanted.has(f)) { await store.remove(k); out.push(`month file ${f}`); }
  }
  // The older place on this machine's disk (before month files moved into the store).
  const monthsDir = path.join(process.cwd(), '.cache', 'usage', 'months');
  for (const f of await fs.readdir(monthsDir).catch(() => [] as string[])) {
    if (f.endsWith('.json') && !wanted.has(f)) { await fs.rm(path.join(monthsDir, f), { force: true }).catch(() => {}); out.push(`month file ${f}`); }
  }
  return out;
}

export async function runRefresh(store: Store, options: RefreshOptions = {}): Promise<RefreshResult> {
  const t0 = Date.now();
  const log = options.log ?? (() => {});
  const release = await store.lock('refresh', LOCK_TTL);
  if (!release) return { ran: false, reason: 'Another refresh is already running.', ms: 0, results: [], retired: [] };
  try {
    const pick = <K extends keyof typeof REFRESH_DEFAULTS>(k: K) => options[k] ?? REFRESH_DEFAULTS[k];
    const opt: JobOptions = {
      cap: pick('cap'), minRating: pick('minRating'), rawDays: pick('rawDays'), halfLifeDays: pick('halfLifeDays'),
      teamWindowDays: pick('teamWindowDays'), backfillDays: pick('backfillDays'), retainDays: options.retainDays ?? 365,
      backfill: !!options.backfill, smogon: options.smogon ?? true, tournaments: options.tournaments ?? true, ai: options.ai ?? true, now: options.now ?? new Date(), fetcher: options.fetcher ?? showdownFetcher, log,
    };
    // The regulation list lives in the store: apply it, then look for new regulations.
    applyRegistry(await readRegistry(store));
    const source = options.formatSource === undefined ? (options.noFetch || options.fetcher ? null : showdownFormats) : options.formatSource;
    let lifecycle: LifecycleResult | undefined;
    if (source && !options.noFetch) {
      lifecycle = await updateRegulations(store, source, opt.fetcher, { now: opt.now, log }).catch(e => ({ added: [], notes: [`Regulation check failed: ${e instanceof Error ? e.message : e}`] }));
    }
    const { current, previous, upcoming } = activeFormats();
    const results: FormatResult[] = [];
    results.push(await refreshFormat(store, current, !options.noFetch, opt, true));
    // A newer regulation that hasn't taken over yet: collect its games (and tournaments) so it can start well.
    for (const f of upcoming) results.push(await refreshFormat(store, f, !options.noFetch, opt, false));
    if (previous) results.push(await refreshFormat(store, previous, false, opt));
    const keep = new Set([current.id, previous?.id, ...upcoming.map(f => f.id)].filter((x): x is string => !!x));
    const retired = await retire(store, keep, opt.smogon, opt.now, opt.retainDays);
    return { ran: true, ms: Date.now() - t0, results, retired, lifecycle };
  } finally {
    await release();
  }
}

/** When the format was last refreshed (ms), or 0. */
/** When the refresh holding the lock started, or null when none is running. */
export async function refreshRunningSince(store: Store, now = Date.now()): Promise<number | null> {
  try {
    const held = JSON.parse((await store.get('locks/refresh.lock')) ?? 'null') as { until?: number } | null;
    return held?.until && held.until > now ? held.until - LOCK_TTL : null;
  } catch { return null; }
}

export async function lastRefresh(store: Store, formatId = CURRENT_FORMAT.id): Promise<number> {
  return (await readManifest(store, formatId)).lastRun;
}
