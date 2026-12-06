/**
 * Backfill: samples public Showdown replays of a format across past days, so our own usage numbers
 * (and day-by-day trends) exist from day one instead of waiting for Smogon's monthly stats.
 * Showdown's replay search takes a `before` timestamp, so each day is sampled at a few evenly
 * spaced moments rather than paging through every game. Used by the refresh job when a format
 * has no watermark yet; later runs page forward from the watermark instead (refresh/fetchNew.ts).
 */
import type { VGCFormat } from '../formats';
import type { Store } from '../refresh/store';
import { saveReplay, type Fetcher, type SearchHit } from '../refresh/fetchNew';

export interface SampleOptions {
  /** Days back from today to sample (capped at the format's start). */
  days: number;
  /** Search slots per day (evenly spaced), and replays kept per slot. */
  slotsPerDay: number;
  perSlot: number;
  /** Skip games below this ladder rating (unrated games are kept only when this is 0). */
  minRating: number;
  log?: (...a: unknown[]) => void;
}

export const DEFAULT_SAMPLE: SampleOptions = { days: 28, slotsPerDay: 4, perSlot: 15, minRating: 1100 };

/** Samples and downloads replays into the store; ids in `have` are skipped. */
export async function backfill(store: Store, format: VGCFormat, fetcher: Fetcher, have: Set<string>, opt: SampleOptions = DEFAULT_SAMPLE, now = new Date()): Promise<Array<{ id: string; uploadtime: number }>> {
  const log = opt.log ?? (() => {});
  const start = Date.parse(`${format.since}-01T00:00:00Z`) / 1000;
  const end = Math.floor(now.getTime() / 1000);
  const ids = [format.id, ...(format.aliases ?? [])];
  const added: Array<{ id: string; uploadtime: number }> = [];
  for (let d = 0; d < opt.days; d++) {
    const dayEnd = end - d * 86400;
    if (dayEnd < start) break;
    let dayAdded = 0;
    for (let s = 0; s < opt.slotsPerDay; s++) {
      const before = dayEnd - Math.floor((s * 86400) / opt.slotsPerDay);
      if (before < start) break;
      for (const fid of ids) {
        let hits: SearchHit[] = [];
        try { hits = await fetcher.search(fid, before); } catch (e) { log(`  search failed: ${e instanceof Error ? e.message : e}`); continue; }
        await fetcher.pause(250);
        const keep = hits.filter(h => !h.private && h.uploadtime >= start && (opt.minRating ? (h.rating ?? 0) >= opt.minRating : true)).slice(0, opt.perSlot);
        for (const h of keep) {
          if (have.has(h.id)) continue;
          try {
            added.push({ id: h.id, uploadtime: await saveReplay(store, format, h, fetcher) });
            have.add(h.id);
            dayAdded++;
            await fetcher.pause(150);
          } catch (e) { log(`  skip ${h.id}: ${e instanceof Error ? e.message : e}`); }
        }
      }
    }
    log(`  ${new Date(dayEnd * 1000).toISOString().slice(0, 10)}: +${dayAdded}`);
  }
  return added;
}
