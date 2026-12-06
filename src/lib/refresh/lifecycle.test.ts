import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FsStore } from './store';
import type { Fetcher, SearchHit } from './fetchNew';
import { runRefresh } from './job';
import { daysPrefix, readManifest } from './compact';
import type { FormatSource } from './regulations';
import { readRegistry } from '../registry';
import { applyRegistry, CURRENT_FORMAT, FORMATS, formatFromShowdownName, previousOf, regulationKey } from '../formats';
import { AGG_SCHEMA, shrinkBlend } from '../ingest/replayStats';
import { regulationOf } from '../ingest/tournaments';
import { statsKey, type UsageData, type UsageMon } from '../usage';
import type { RawReplay } from '../replay/parser';

const FIX = ['champions-regmd.json', 'champions-regmd-commander.json'].map(f => JSON.parse(fs.readFileSync(path.join('src/lib/__fixtures__', f), 'utf8')) as RawReplay & { players: string[] });
const DAY = 86400;
const NOW = Date.parse('2026-12-20T12:00:00Z') / 1000;
const MD = 'gen9championsvgc2026regmd';
const MC = 'gen9championsvgc2026regmc';
const ME = 'gen9championsvgc2026regme';

/** A fixture game copied into a format, with its own id, time and players. */
function game(i: number, formatid: string, uploadtime: number): RawReplay {
  const src = FIX[i % 2];
  let log = src.log;
  src.players.forEach((p, k) => { log = log.split(p).join(`P${formatid.slice(-2)}${i}x${k}`); });
  return { ...src, formatid, id: `${formatid}-${200000 + i}`, log, uploadtime, rating: 1300, players: src.players.map((_, k) => `P${i}x${k}`) };
}

function fakeShowdown(pool: RawReplay[]): Fetcher {
  return {
    async search(formatId: string, before: number): Promise<SearchHit[]> {
      return pool.filter(r => r.formatid === formatId && r.uploadtime! < before).sort((a, b) => b.uploadtime! - a.uploadtime!).slice(0, 51)
        .map(r => ({ id: r.id, uploadtime: r.uploadtime!, rating: r.rating }));
    },
    async load(id: string) { const r = pool.find(x => x.id === id); if (!r) throw new Error('404'); return r; },
    async pause() {},
  };
}

const listing = (...regs: string[]): FormatSource => ({ ladderNames: async () => regs.flatMap(r => [`[Gen 9 Champions] VGC 2026 Reg ${r}`, `[Gen 9 Champions] VGC 2026 Reg ${r} (Bo3)`]) });
const quiet = { smogon: false, tournaments: false, ai: false } as const;
const at = (sec: number) => new Date(sec * 1000);

let dir: string;
let store: FsStore;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-lifecycle-')); store = new FsStore(dir); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
afterAll(() => applyRegistry(null));

describe('regulation names and order', () => {
  it('reads Showdown names into format entries, skipping Bo3 and other formats', () => {
    const f = formatFromShowdownName('[Gen 9 Champions] VGC 2026 Reg M-E', at(NOW))!;
    expect(f).toMatchObject({ id: ME, short: 'Reg M-E', name: 'Champions VGC 2026 Reg M-E', since: '2026-12', aliases: [`${ME}bo3`] });
    expect(f.stats.map(s => s.month)).toEqual(['2026-12', '2026-11']);
    expect(formatFromShowdownName('[Gen 9 Champions] VGC 2026 Reg M-E (Bo3)')).toBeNull();
    expect(formatFromShowdownName('[Gen 9 Champions] BSS Reg M-E')).toBeNull();
    expect(regulationKey(ME)).toBeGreaterThan(regulationKey(MD));
    expect(regulationKey('gen9championsvgc2027regma')).toBeGreaterThan(regulationKey(ME));
  });

  it('reads any regulation letter from tournament names, but not the word "me"', () => {
    applyRegistry({ added: [formatFromShowdownName('[Gen 9 Champions] VGC 2026 Reg M-E', at(NOW))!], current: MD, retired: {} });
    expect(regulationOf({ id: '1', name: 'Weekly REG M-E Cup', date: '2026-12-20' })?.id).toBe(ME);
    expect(regulationOf({ id: '2', name: 'Come play with me', date: '2026-12-20', format: 'CUSTOM' })).toBeNull();
    applyRegistry(null);
  });
});

describe('cold start blend', () => {
  const mon = (name: string, usage: number, moves: Array<[string, number]> = []): UsageMon => ({ name, usage, abilities: [], items: [], moves, spreads: [], teammates: [] });
  const usage = (mons: UsageMon[], source: string): UsageData => ({ format: 'x', source, battles: 0, mons: Object.fromEntries(mons.map(m => [m.name, m])), ranking: mons.map(m => m.name) });

  it('weighs new games by n / (n + 150), and drops Pokémon that stopped appearing', () => {
    const ours = usage([mon('A', 0.5, [['Protect', 1]])], 'ours');
    const prior = usage([mon('A', 0.4, [['Tackle', 1]]), mon('B', 0.3), mon('C', 0.001)], 'old');
    const out = shrinkBlend(ours, 150, prior, 'Reg M-D usage');
    expect(out.mons.A.usage).toBeCloseTo(0.45);
    expect(out.mons.B).toBeUndefined(); // expected 90 sightings in 300 teams, saw none
    expect(out.gone).toEqual(['B']);
    expect(out.mons.C.usage).toBeCloseTo(0.0005); // too rare to tell: kept, at half weight
    expect(out.mons.A.moves.map(([m]) => m)).toEqual(['Protect', 'Tackle']); // 150 sets: own sets count most
    expect(out.source).toContain('50% new data');
    // Few games: still mostly the old meta.
    expect(shrinkBlend(ours, 15, prior, 'old').mons.A.usage).toBeCloseTo(0.409, 2);
  });
});

describe('regulation lifecycle, end to end', () => {
  it('a new regulation appears, is backfilled, takes over, and the old ones retire', async () => {
    // M-C still has raw replays and day aggregates from when it was played.
    await store.put(`replays/${MC}/raw/old.json`, '{}');
    await store.put(`${daysPrefix(MC)}/2026-10-01.json`, JSON.stringify({ schema: AGG_SCHEMA, format: MC, day: '2026-10-01', games: 1, teams: 0, repeats: 0, sheetSets: 0, mons: {}, teamList: [], stale: true }));
    await store.put(statsKey(MC), '{}');

    // Day 1: only M-D on the ladder.
    const pool = Array.from({ length: 12 }, (_, i) => game(i, MD, NOW - 3600 - i * 600));
    const r1 = await runRefresh(store, { ...quiet, now: at(NOW), fetcher: fakeShowdown(pool), formatSource: listing('M-D') });
    expect(r1.lifecycle?.added).toEqual([]);
    expect(CURRENT_FORMAT.id).toBe(MD);
    expect((await readRegistry(store))?.retired).toHaveProperty('gen9championsvgc2026regma');
    expect(await store.list(`replays/${MC}/raw`)).toHaveLength(1); // previous: kept whole

    // Day 2: M-E shows up with a handful of games. Added and backfilled, but not current yet.
    const t2 = NOW + DAY;
    pool.push(...Array.from({ length: 5 }, (_, i) => game(100 + i, ME, t2 - 1800 - i * 600)));
    pool.push(...Array.from({ length: 10 }, (_, i) => game(200 + i, MD, t2 - 1200 - i * 600)));
    const r2 = await runRefresh(store, { ...quiet, now: at(t2), fetcher: fakeShowdown(pool), formatSource: listing('M-D', 'M-E') });
    expect(r2.lifecycle?.added).toEqual([ME]);
    expect(r2.lifecycle?.adopted).toBeUndefined();
    expect(CURRENT_FORMAT.id).toBe(MD);
    expect(FORMATS[0].id).toBe(ME);
    expect((await readRegistry(store))?.pending).toMatchObject({ id: ME, games: 5, currentGames: 10 });
    expect(r2.results.find(x => x.format === ME)?.added).toBe(5); // collected while upcoming
    expect((await readManifest(store, ME)).watermark).toBeGreaterThan(0);

    // Day 3: M-E has the ladder. It becomes current; M-D is previous; M-C retires.
    const t3 = t2 + DAY;
    pool.push(...Array.from({ length: 30 }, (_, i) => game(300 + i, ME, t3 - 1200 - i * 600)));
    pool.push(...Array.from({ length: 4 }, (_, i) => game(400 + i, MD, t3 - 1200 - i * 600)));
    const r3 = await runRefresh(store, { ...quiet, now: at(t3), fetcher: fakeShowdown(pool), formatSource: listing('M-D', 'M-E') });
    expect(r3.lifecycle?.adopted).toBe(ME);
    expect(CURRENT_FORMAT.id).toBe(ME);
    expect(previousOf(CURRENT_FORMAT)?.id).toBe(MD);
    expect(r3.results.map(x => x.format)).toEqual([ME, MD]);
    const reg = await readRegistry(store);
    expect(reg?.pending).toBeUndefined();
    expect(reg?.events?.at(-1)?.text).toContain('Reg M-E is now the current regulation');
    expect(reg?.retired[MC]).toBe(t3 * 1000);
    expect(await store.list(`replays/${MC}/raw`)).toHaveLength(0); // retired: raw dropped at once
    expect(await store.list(daysPrefix(MC))).toHaveLength(1); //    …day aggregates kept for now
    const me = JSON.parse((await store.get(statsKey(ME)))!);
    expect(me.games).toBeGreaterThanOrEqual(30);

    // A year and a day later (offline run): M-C's day aggregates go, its stats stay.
    const r4 = await runRefresh(store, { ...quiet, now: at(t3 + 366 * DAY), noFetch: true });
    expect(r4.retired.join(' ')).toContain(`${MC} (day aggregates dropped`);
    expect(await store.list(daysPrefix(MC))).toHaveLength(0);
    expect(await store.get(statsKey(MC))).not.toBeNull();
    expect(CURRENT_FORMAT.id).toBe(ME); // read back from the store, not re-detected
  });

  it('takes over at once when Showdown drops the current regulation', async () => {
    const t = NOW;
    const pool = [game(1, ME, t - 600), game(2, MD, t - 600)];
    const r = await runRefresh(store, { ...quiet, now: at(t), fetcher: fakeShowdown(pool), formatSource: listing('M-E') });
    expect(r.lifecycle?.adopted).toBe(ME);
    expect(CURRENT_FORMAT.id).toBe(ME);
  });

  it('a failed format check leaves everything as it was', async () => {
    const r = await runRefresh(store, { ...quiet, now: at(NOW), fetcher: fakeShowdown([]), formatSource: { ladderNames: async () => { throw new Error('offline'); } } });
    expect(r.lifecycle?.notes[0]).toContain('offline');
    expect(CURRENT_FORMAT.id).toBe(MD);
  });
});
