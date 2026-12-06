/**
 * The in-app refresh timer. It never blocks start-up: the first check waits a little, and each
 * check only runs the job when the last run is older than the interval (so a PC that slept, or a
 * run from the CLI, is accounted for). The store lock keeps it from overlapping a CLI or cron run.
 */
import { runRefresh, lastRefresh } from './job';
import { dataStore } from './store';

const CHECK_EVERY_MS = 30 * 60_000;
const FIRST_CHECK_MS = 20_000;

const g = globalThis as unknown as { __vgcRefreshTimer?: boolean };

export function nextRefreshAt(last: number, hours: number) {
  return last ? last + hours * 3600_000 : Date.now();
}

export function startRefreshTimer(hours: number) {
  if (g.__vgcRefreshTimer) return; // dev reloads call register again
  g.__vgcRefreshTimer = true;
  const intervalMs = hours * 3600_000;
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const last = await lastRefresh(dataStore());
      if (Date.now() - last < intervalMs) return;
      const r = await runRefresh(dataStore());
      if (!r.ran) return;
      const cur = r.results[0];
      console.log(`[refresh] ${cur.format}: +${cur.added} games, ${cur.games} total over ${cur.days} days${cur.error ? `, error: ${cur.error}` : ''} (${(r.ms / 1000).toFixed(0)} s)`);
    } catch (e) {
      console.warn('[refresh] failed:', e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  };
  setTimeout(check, FIRST_CHECK_MS).unref?.();
  setInterval(check, CHECK_EVERY_MS).unref?.();
  console.log(`[refresh] meta refresh every ${hours} h while the app runs`);
}
