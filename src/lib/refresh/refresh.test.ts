import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FsStore } from './store';
import { evenSpread, rawKey, rawPrefix, type Fetcher, type SearchHit } from './fetchNew';
import { refreshRunningSince, runRefresh } from './job';
import { readManifest, readDays, toGames } from './compact';
import { combineDays, decayWeight, tallyDays, AGG_SCHEMA } from '../ingest/replayStats';
import { CURRENT_FORMAT, type VGCFormat } from '../formats';
import { genFor } from '../dex';
import { refreshSmogon, statsKey } from '../usage';
import type { RawReplay } from '../replay/parser';
import type { UsageData } from '../usage';

const FIX = ['champions-regmd.json', 'champions-regmd-commander.json'].map(f => JSON.parse(fs.readFileSync(path.join('src/lib/__fixtures__', f), 'utf8')) as RawReplay & { players: string[] });
const DAY = 86400;
const NOW = Date.parse('2026-12-20T12:00:00Z') / 1000;

/** A copy of a fixture game with its own id, time and players (so dedupe doesn't merge them). */
function clone(i: number, uploadtime: number): RawReplay {
  const src = FIX[i % 2];
  let log = src.log;
  src.players.forEach((p, k) => { log = log.split(p).join(`Player${i}x${k}`); });
  return { ...src, id: `${src.formatid}-${100000 + i}`, log, uploadtime, rating: 1300, players: src.players.map((_, k) => `Player${i}x${k}`) };
}

/** A fake Showdown: replays in memory, the search API pages by `before` like the real one. */
function fakeShowdown(pool: RawReplay[]): Fetcher & { loads: number } {
  const f = {
    loads: 0,
    async search(formatId: string, before: number): Promise<SearchHit[]> {
      return pool.filter(r => r.formatid === formatId && r.uploadtime! < before).sort((a, b) => b.uploadtime! - a.uploadtime!).slice(0, 51)
        .map(r => ({ id: r.id, uploadtime: r.uploadtime!, rating: r.rating }));
    },
    async load(id: string) { f.loads++; const r = pool.find(x => x.id === id); if (!r) throw new Error('404'); return r; },
    async pause() {},
  };
  return f;
}

let dir: string;
let store: FsStore;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-refresh-')); store = new FsStore(dir); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('day aggregates', () => {
  it('combining per-day tallies equals one tally over everything', () => {
    const gen = genFor(CURRENT_FORMAT);
    const games = toGames(Array.from({ length: 12 }, (_, i) => clone(i, NOW - Math.floor(i / 3) * DAY)));
    expect(games.length).toBe(12);
    const all = tallyDays(gen, CURRENT_FORMAT.id, games);
    const early = tallyDays(gen, CURRENT_FORMAT.id, games.filter(g => g.time < NOW - DAY));
    const late = tallyDays(gen, CURRENT_FORMAT.id, games.filter(g => g.time >= NOW - DAY));
    expect(combineDays(CURRENT_FORMAT.id, [...late, ...early])).toEqual(combineDays(CURRENT_FORMAT.id, all));
    expect(all.every(d => d.schema === AGG_SCHEMA)).toBe(true);
  });
  it('older days fade with a 14-day half-life', () => {
    expect(decayWeight('2026-12-20', '2026-12-20', 14)).toBe(1);
    expect(decayWeight('2026-12-06', '2026-12-20', 14)).toBeCloseTo(0.5);
    expect(decayWeight('2026-11-22', '2026-12-20', 14)).toBeCloseTo(0.25);
    expect(decayWeight('2026-11-22', '2026-12-20', 0)).toBe(1);
  });
  it('even spread keeps the cap and covers the whole window', () => {
    const xs = Array.from({ length: 100 }, (_, i) => i);
    const kept = evenSpread(xs, 10);
    expect(kept).toHaveLength(10);
    expect(kept[0]).toBe(0);
    expect(kept[9]).toBeGreaterThanOrEqual(90);
    expect(evenSpread(xs.slice(0, 5), 10)).toHaveLength(5);
  });
});

describe('refresh job', () => {
  const opts = (fetcher: Fetcher, now: number, extra = {}) => ({ fetcher, now: new Date(now * 1000), smogon: false, tournaments: false, ai: false, backfillDays: 3, ...extra });

  it('backfills, then only fetches what is new, up to the cap', async () => {
    const pool = Array.from({ length: 30 }, (_, i) => clone(i, NOW - 3600 - i * 7200));
    const sd = fakeShowdown(pool);
    const first = await runRefresh(store, opts(sd, NOW));
    expect(first.ran).toBe(true);
    const m1 = await readManifest(store, CURRENT_FORMAT.id);
    expect(first.results[0].added).toBeGreaterThan(0);
    expect(m1.watermark).toBeGreaterThan(0);
    expect(await store.get(statsKey(CURRENT_FORMAT.id))).toBeTruthy();

    // Ten new games arrive; the cap lets four through, spread across the window.
    const later = NOW + 6 * 3600;
    for (let i = 0; i < 10; i++) pool.push(clone(100 + i, NOW + 600 + i * 1800));
    const loadsBefore = sd.loads;
    const second = await runRefresh(store, opts(sd, later, { cap: 4 }));
    expect(second.results[0].added).toBe(4);
    expect(second.results[0].skipped).toBe(6);
    expect(sd.loads - loadsBefore).toBe(4);
    const m2 = await readManifest(store, CURRENT_FORMAT.id);
    expect(m2.watermark).toBe(NOW + 600 + 9 * 1800);

    // Nothing new: nothing downloaded.
    const third = await runRefresh(store, opts(sd, later + 60));
    expect(third.results[0].added).toBe(0);
  });

  it('compacts raw replays older than 14 days into their day aggregates', async () => {
    const pool = Array.from({ length: 8 }, (_, i) => clone(i, NOW - 3600 - i * 7200));
    await runRefresh(store, opts(fakeShowdown(pool), NOW));
    const raw = (await store.list(rawPrefix(CURRENT_FORMAT.id))).length;
    expect(raw).toBeGreaterThan(0);
    const games = (await readDays(store, CURRENT_FORMAT.id)).reduce((a, d) => a + d.games, 0);

    const r = await runRefresh(store, { now: new Date((NOW + 20 * DAY) * 1000), noFetch: true, smogon: false, ai: false });
    expect(r.results[0].compacted).toBe(raw);
    expect(await store.list(rawPrefix(CURRENT_FORMAT.id))).toHaveLength(0);
    // The day aggregates (and so the stats) are untouched.
    expect((await readDays(store, CURRENT_FORMAT.id)).reduce((a, d) => a + d.games, 0)).toBe(games);
    expect(JSON.parse((await store.get(statsKey(CURRENT_FORMAT.id)))!).games).toBe(games);
  });

  it('counts replays a crashed run saved but never recorded', async () => {
    const pool = Array.from({ length: 6 }, (_, i) => clone(i, NOW - 3600 - i * 7200));
    await runRefresh(store, opts(fakeShowdown(pool), NOW));
    const games = JSON.parse((await store.get(statsKey(CURRENT_FORMAT.id)))!).games as number;
    // A run died after writing these two, before saving the manifest.
    const fresh = clone(50, NOW - 1800), stale = clone(51, NOW - 30 * DAY);
    for (const r of [fresh, stale]) await store.put(rawKey(CURRENT_FORMAT.id, r.id), JSON.stringify(r));
    const r = await runRefresh(store, opts(fakeShowdown([...pool, fresh, stale]), NOW + 60));
    expect(r.results[0].added).toBe(0); // both look "already have" to the fetch...
    expect(JSON.parse((await store.get(statsKey(CURRENT_FORMAT.id)))!).games).toBe(games + 1); // ...but the fresh one is counted
    const m = await readManifest(store, CURRENT_FORMAT.id);
    expect(m.raw[fresh.id]).toBeTruthy();
    expect(await store.get(rawKey(CURRENT_FORMAT.id, stale.id))).toBeNull(); // its day was already compacted
  });

  it('does not run twice at once', async () => {
    expect(await refreshRunningSince(store)).toBeNull();
    const release = await store.lock('refresh', 60_000);
    expect(release).toBeTruthy();
    expect(await refreshRunningSince(store)).not.toBeNull(); // the status page says a refresh is running
    const r = await runRefresh(store, opts(fakeShowdown([]), NOW));
    expect(r.ran).toBe(false);
    await release!();
    expect((await runRefresh(store, opts(fakeShowdown([]), NOW))).ran).toBe(true);
  });

  it('removes formats that are no longer listed', async () => {
    await store.put('replays/gen9oldformat/days/2025-01-01.json', '{}');
    await store.put(statsKey('gen9oldformat'), '{}');
    const r = await runRefresh(store, opts(fakeShowdown([]), NOW, { noFetch: true }));
    expect(r.retired.some(x => x.startsWith('gen9oldformat'))).toBe(true);
    expect(await store.get(statsKey('gen9oldformat'))).toBeNull();
  });
});

describe('Smogon cache refresh', () => {
  const format: VGCFormat = { id: 'zz-test-smogon', name: 'Test', short: 'T', since: '2026-12', stats: [{ month: '2026-12', file: 'zz-new' }, { month: '2026-11', file: 'zz-old' }] };
  const data = (label: string): UsageData => ({ format: format.id, source: label, battles: 1, mons: {}, ranking: [] });
  const file = path.join(process.cwd(), 'data', 'cache', 'smogon', `${format.id}.json`);
  beforeEach(() => fs.rmSync(file, { force: true }));
  afterEach(() => fs.rmSync(file, { force: true }));

  it('swaps a fallback for the preferred month once it is published, at most once a day', async () => {
    const t = Date.parse('2026-12-10T00:00:00Z');
    expect(await refreshSmogon(format, t, async (_f, s) => (s.file === 'zz-old' ? data('old') : null))).toContain('2026-11');
    // Within a day: no new check, even though the new month is now out.
    expect(await refreshSmogon(format, t + 3600_000, async () => data('new'))).toContain('within the last day');
    expect(await refreshSmogon(format, t + 25 * 3600_000, async (_f, s) => (s.file === 'zz-new' ? data('new') : null))).toContain('updated to 2026-12');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).data.source).toBe('new');
    expect(await refreshSmogon(format, t + 60 * 3600_000, async () => { throw new Error('should not fetch'); })).toContain('is current');
  });
});
