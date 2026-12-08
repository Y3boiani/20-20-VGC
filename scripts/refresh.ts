/**
 * One pass of the meta refresh (see src/lib/refresh/job.ts). A server cron or Windows Task
 * Scheduler can run this; the app also runs it on a timer while it's up. When hosted, the GitHub
 * Actions workflow (.github/workflows/refresh.yml) tries it every hour against the bucket
 * and refreshes once the data is 5 hours old.
 *
 *   npm run refresh                     fetch games since the last run, compact, rebuild
 *   npm run refresh -- --no-fetch       rebuild from what's stored, no network
 *   npm run refresh -- --if-older-than 5  only if the data is at least 5 hours old
 *   npm run ingest                      same, but sample past days again (backfill)
 *   npm run ingest -- --days 14 --cap 300 --min-rating 1200
 */
import nextEnv from '@next/env';
import { applyRegistry } from '../src/lib/formats';
import { readRegistry } from '../src/lib/registry';
import { lastRefresh, runRefresh } from '../src/lib/refresh/job';
import { dataStore } from '../src/lib/refresh/store';

const args = process.argv.slice(2);
const num = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : undefined; };

// Same .env.local as the app (the Gemini key for labelling the rule book).
nextEnv.loadEnvConfig(process.cwd());

async function main(): Promise<number> {
  if (process.env.GITHUB_ACTIONS && !process.env.STORE_BUCKET) {
    console.error('STORE_BUCKET is not set: add the STORE_* secrets to the repository (see README).');
    return 1;
  }
  // --if-older-than <hours>: skip unless the current format's data is at least that old. The
  // workflow tries every hour, since GitHub delays and sometimes drops scheduled runs.
  const minAge = num('if-older-than');
  if (minAge !== undefined) {
    applyRegistry(await readRegistry(dataStore()));
    const last = await lastRefresh(dataStore());
    const hours = (Date.now() - last) / 3_600_000;
    if (last && hours < minAge) {
      console.log(`Not due: last refresh ${hours.toFixed(1)} h ago (refreshing once it's ${minAge} h old).`);
      return 0;
    }
  }
  const r = await runRefresh(dataStore(), {
    noFetch: args.includes('--no-fetch'),
    backfill: args.includes('--backfill'),
    backfillDays: num('days'),
    cap: num('cap'),
    minRating: num('min-rating'),
    log: (...a) => console.log(...a),
  });
  if (!r.ran) { console.log(r.reason); return 0; }
  for (const f of r.results) {
    console.log(`${f.format}: +${f.added} games${f.skipped ? ` (${f.skipped} over the cap skipped)` : ''}, ${f.rebuiltDays} days re-tallied, ${f.compacted} raw replays compacted, ${f.games} games over ${f.days} days${f.tournaments ? `, ${f.tournaments} tournaments imported` : ''}${f.knowledge ? `
  rule book: ${f.knowledge}` : ''}${f.smogon ? `
  ${f.smogon}` : ''}${f.error ? `; error: ${f.error}` : ''}`);
  }
  if (r.retired.length) console.log(`retired: ${r.retired.join(', ')}`);
  console.log(`done in ${(r.ms / 1000).toFixed(1)} s`);
  // A failed format fails the run, so a scheduled job shows up red.
  return r.results.some(f => f.error) ? 1 : 0;
}

// Exit explicitly: open network connections (the S3 client's keep-alive) would hold the process.
main().then(code => process.exit(code), e => { console.error(e); process.exit(1); });
