/**
 * Copies this machine's data (the `data/` folder and the Smogon caches in `.cache/usage/`) into
 * the object-storage bucket named by STORE_BUCKET, so a fresh deploy starts with today's meta.
 * Run once before the first deploy: npm run push-data  (reads .env.local; existing keys are overwritten)
 */
import fs from 'fs';
import path from 'path';
import { S3Store, s3ConfigFromEnv } from '../src/lib/refresh/s3store';

function walk(dir: string, base = ''): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) return walk(path.join(dir, e.name), rel);
    return e.name.endsWith('.json') && !e.name.endsWith('.tmp') ? [rel] : [];
  });
}

(async () => {
  try { process.loadEnvFile('.env.local'); } catch { /* use the shell's environment */ }
  const cfg = s3ConfigFromEnv();
  if (!cfg) throw new Error('Set STORE_BUCKET, STORE_ENDPOINT, STORE_ACCESS_KEY_ID and STORE_SECRET_ACCESS_KEY (see .env.example).');
  const store = new S3Store(cfg);
  const jobs: Array<[string, string]> = [
    ...walk('data').filter(k => !k.startsWith('locks/')).map(k => [path.join('data', k), k] as [string, string]),
    ...walk('.cache/usage').filter(k => !k.includes('/') ).map(k => [path.join('.cache/usage', k), `cache/smogon/${k}`] as [string, string]),
    ...walk('.cache/usage/months').map(k => [path.join('.cache/usage/months', k), `cache/months/${k}`] as [string, string]),
  ];
  console.log(`Uploading ${jobs.length} files to ${cfg.bucket}${cfg.prefix ? `/${cfg.prefix}` : ''} ...`);
  let done = 0;
  const queue = [...jobs];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let j = queue.shift(); j; j = queue.shift()) {
      await store.put(j[1], fs.readFileSync(j[0], 'utf8'));
      if (++done % 100 === 0) console.log(`  ${done}/${jobs.length}`);
    }
  }));
  console.log(`Done: ${done} files.`);
})().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
