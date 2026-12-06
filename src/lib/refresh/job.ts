/**
 * The refresh job: one pass that keeps our meta data current. The CLI (`npm run refresh`), the
 * cron route (`/api/cron/refresh`) and the in-app timer (instrumentation.ts) all call `runRefresh`.
 *
 * For the current regulation: fetch games since the last run (or backfill on the first run),
 * re-tally the days that changed, compact raw replays older than two weeks into their day
 * aggregates, rebuild the stats with older days fading out, and check for newer Smogon stats.
 * The previous regulation is kept (re-tallied and rebuilt, not fetched). Older regulations lose
 * their raw replays; formats no longer listed are deleted.
 */
import fs from 'fs/promises';
import path from 'path';
import { CURRENT_FORMAT, FORMATS, type VGCFormat } from '../formats';
import { genFor } from '../dex';
import { combineDays, dayOf } from '../ingest/replayStats';
import { backfill, DEFAULT_SAMPLE } from '../ingest/sample';
import { refreshSmogon, statsKey } from '../usage';
import { monthsSince } from '../meta';
import { fetchNew, rawKey, rawPrefix, showdownFetcher, type Fetcher } from './fetchNew';
import { compactRaw, readDays, readManifest, rebuildDays, writeManifest, type Manifest } from './compact';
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
  error?: string;
}

export interface RefreshResult { ran: boolean; reason?: string; ms: number; results: FormatResult[]; retired: string[] }

/** Current and previous regulation (by list order); everything else is retired. */
export function activeFormats(): { current: VGCFormat; previous?: VGCFormat } {
  const i = FORMATS.indexOf(CURRENT_FORMAT);
  return { current: CURRENT_FORMAT, previous: FORMATS[i + 1] };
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

type JobOptions = typeof REFRESH_DEFAULTS & { backfill: boolean; smogon: boolean; tournaments: boolean; ai: boolean; now: Date; fetcher: Fetcher; log: (...a: unknown[]) => void };

async function refreshFormat(store: Store, format: VGCFormat, fetchIt: boolean, opt: JobOptions, current = fetchIt): Promise<FormatResult> {
  const t0 = Date.now();
  const gen = genFor(format);
  const m = await readManifest(store, format.id);
  const res: FormatResult = { format: format.id, added: 0, skipped: 0, rebuiltDays: 0, compacted: 0, games: 0, days: 0 };
  const migrated = await migrateLegacy(store, format, m);
  if (migrated) opt.log(`  ${format.short}: moved ${migrated} older replay files into raw/`);
  const touched = new Set<string>();

  try {
    if (fetchIt) {
      const have = new Set((await store.list(rawPrefix(format.id))).map(k => path.basename(k, '.json')));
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

/** Old regulations keep only their day aggregates and stats; unknown formats are removed. */
async function retire(store: Store, keep: Set<string>, months: boolean): Promise<string[]> {
  const known = new Set(FORMATS.map(f => f.id));
  const out: string[] = [];
  for (const k of await store.list('replays')) {
    const id = path.basename(k);
    if (!known.has(id)) { await store.remove(k); await store.remove(statsKey(id)); out.push(`${id} (removed)`); continue; }
    if (!keep.has(id) && (await store.list(`${k}/raw`)).length) { await store.remove(`${k}/raw`); out.push(`${id} (raw replays dropped)`); }
  }
  if (!months) return out;
  // Smogon month files: keep the months the Meta page charts for listed formats.
  const monthsDir = path.join(process.cwd(), '.cache', 'usage', 'months');
  const wanted = new Set(FORMATS.flatMap(f => monthsSince(f.since).map(mo => `${f.id}-${mo}.json`)));
  for (const f of await fs.readdir(monthsDir).catch(() => [] as string[])) {
    if (f.endsWith('.json') && !wanted.has(f)) { await fs.rm(path.join(monthsDir, f), { force: true }); out.push(`month file ${f}`); }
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
      teamWindowDays: pick('teamWindowDays'), backfillDays: pick('backfillDays'),
      backfill: !!options.backfill, smogon: options.smogon ?? true, tournaments: options.tournaments ?? true, ai: options.ai ?? true, now: options.now ?? new Date(), fetcher: options.fetcher ?? showdownFetcher, log,
    };
    const { current, previous } = activeFormats();
    const results: FormatResult[] = [];
    results.push(await refreshFormat(store, current, !options.noFetch, opt, true));
    if (previous) results.push(await refreshFormat(store, previous, false, opt));
    const retired = await retire(store, new Set([current.id, previous?.id].filter((x): x is string => !!x)), opt.smogon);
    return { ran: true, ms: Date.now() - t0, results, retired };
  } finally {
    await release();
  }
}

/** When the format was last refreshed (ms), or 0. */
export async function lastRefresh(store: Store, formatId = CURRENT_FORMAT.id): Promise<number> {
  return (await readManifest(store, formatId)).lastRun;
}
