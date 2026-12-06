/**
 * Getting games from Showdown. `Fetcher` is the only thing that talks to the network, so tests
 * swap in a fake one. Two ways to fill a format:
 *  - `fetchNew`: every public game since the last run (the watermark), paging the replay search
 *    backwards. When a window holds more than the per-run cap, an even spread across it is kept.
 *  - `backfill` (ingest/sample.ts): a first run with no watermark samples a few moments per day.
 */
import type { VGCFormat } from '../formats';
import type { RawReplay } from '../replay/parser';
import type { Store } from './store';

export interface SearchHit { id: string; uploadtime: number; rating?: number | null; private?: number }

export interface Fetcher {
  /** Up to ~50 public replays uploaded before `before` (unix seconds), newest first. */
  search(formatId: string, before: number): Promise<SearchHit[]>;
  load(id: string): Promise<RawReplay>;
  /** Pause between requests (a no-op in tests). */
  pause(ms: number): Promise<void>;
}

const UA = { 'User-Agent': 'vgc-analyzer' };
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** GET with up to three retries on rate limits and server errors, backing off each time. */
async function getJSON(url: string): Promise<unknown> {
  let wait = 2000;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: UA });
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < 3) { await sleep(wait); wait *= 2; continue; }
    throw new Error(`Showdown returned ${res.status} for ${url.replace(/^https:\/\/[^/]+/, '')}`);
  }
}

export const showdownFetcher: Fetcher = {
  search: async (formatId, before) => (await getJSON(`https://replay.pokemonshowdown.com/search.json?format=${formatId}&before=${before}`)) as SearchHit[],
  load: async id => (await getJSON(`https://replay.pokemonshowdown.com/${id}.json`)) as RawReplay,
  pause: sleep,
};

export const rawPrefix = (formatId: string) => `replays/${formatId}/raw`;
export const rawKey = (formatId: string, id: string) => `${rawPrefix(formatId)}/${id}.json`;

/** Saves one replay with its upload time and rating; returns its upload time. */
export async function saveReplay(store: Store, format: VGCFormat, hit: SearchHit, fetcher: Fetcher): Promise<number> {
  const raw = await fetcher.load(hit.id);
  const uploadtime = raw.uploadtime ?? hit.uploadtime;
  await store.put(rawKey(format.id, hit.id), JSON.stringify({ ...raw, uploadtime, rating: raw.rating ?? hit.rating ?? null }));
  return uploadtime;
}

/** Keeps `cap` items spread evenly over a time-sorted list (all of them when it fits). */
export function evenSpread<T>(items: T[], cap: number): T[] {
  if (items.length <= cap) return items;
  return Array.from({ length: cap }, (_, i) => items[Math.floor((i * items.length) / cap)]);
}

export interface FetchNewOptions {
  /** Newest upload time already seen (unix seconds). */
  watermark: number;
  cap: number;
  minRating: number;
  now: number;
  /** Ids already stored, so nothing is downloaded twice. */
  have: Set<string>;
  log?: (...a: unknown[]) => void;
}

export interface FetchNewResult { added: Array<{ id: string; uploadtime: number }>; scanned: number; newest: number; skipped: number }

/** Every game since the watermark (up to the cap), for the format and its aliases. */
export async function fetchNew(store: Store, format: VGCFormat, fetcher: Fetcher, opt: FetchNewOptions): Promise<FetchNewResult> {
  const log = opt.log ?? (() => {});
  const fresh = new Map<string, SearchHit>();
  let newest = opt.watermark;
  for (const fid of [format.id, ...(format.aliases ?? [])]) {
    let before = opt.now;
    for (let page = 0; page < 400; page++) {
      let hits: SearchHit[];
      try { hits = await fetcher.search(fid, before); } catch (e) { log(`  search failed: ${e instanceof Error ? e.message : e}`); break; }
      await fetcher.pause(250);
      if (!hits.length) break;
      for (const h of hits) {
        if (h.uploadtime <= opt.watermark) continue;
        newest = Math.max(newest, h.uploadtime);
        if (!h.private && (h.rating ?? 0) >= opt.minRating && !opt.have.has(h.id)) fresh.set(h.id, h);
      }
      const oldest = Math.min(...hits.map(h => h.uploadtime));
      if (oldest <= opt.watermark || oldest >= before) break;
      before = oldest;
    }
  }
  const wanted = evenSpread([...fresh.values()].sort((a, b) => a.uploadtime - b.uploadtime), opt.cap);
  const added: FetchNewResult['added'] = [];
  for (const h of wanted) {
    try {
      added.push({ id: h.id, uploadtime: await saveReplay(store, format, h, fetcher) });
      opt.have.add(h.id);
    } catch (e) { log(`  skip ${h.id}: ${e instanceof Error ? e.message : e}`); }
    await fetcher.pause(150);
  }
  return { added, scanned: fresh.size, newest, skipped: fresh.size - wanted.length };
}
