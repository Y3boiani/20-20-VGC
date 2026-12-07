import { NextResponse } from 'next/server';
import { activeFormats, hasUnknown, refreshRunningSince } from '@/lib/refresh/job';
import { readDays, readManifest } from '@/lib/refresh/compact';
import { dataStore, NO_BUCKET } from '@/lib/refresh/store';
import { nextRefreshAt } from '@/lib/refresh/timer';
import { readRegistry, registryReady } from '@/lib/registry';
import { FORMATS } from '@/lib/formats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `owner`: for whoever runs the site (in /api/data-status), not shown to players on the Meta page. */
export interface Problem { level: 'warn' | 'info'; text: string; owner?: boolean }

const HOUR = 3600_000;
const ago = (ms: number) => (ms >= 48 * HOUR ? `${Math.round(ms / (24 * HOUR))} days` : `${Math.max(1, Math.round(ms / HOUR))} hours`);

/** How fresh our own meta data is, per active format, and anything a person should know about. */
export async function GET() {
  if (process.env.VERCEL && !process.env.STORE_BUCKET) {
    return NextResponse.json({ everyHours: 0, running: false, formats: [], problems: [{ level: 'warn', text: NO_BUCKET }] });
  }
  await registryReady();
  const store = dataStore();
  const now = Date.now();
  // On Vercel the GitHub Actions workflow refreshes every 6 hours (the in-process timer is off there).
  const hours = Number(process.env.REFRESH_EVERY_HOURS ?? 6);
  const who = process.env.VERCEL ? 'by the scheduled GitHub workflow' : 'while the app is running';
  const { current, previous, upcoming } = activeFormats();
  const reg = await readRegistry(store);
  const problems: Problem[] = [];
  const runningSince = await refreshRunningSince(store, now);
  if (runningSince) {
    problems.push({ level: 'info', text: `A refresh is running now (started ${Math.max(1, Math.round((now - runningSince) / 60_000))} min ago). The numbers update when it finishes.` });
  }

  const formats = await Promise.all([current, ...upcoming, previous].filter(f => !!f).map(async f => {
    const m = await readManifest(store, f!.id);
    const days = await readDays(store, f!.id);
    const role = f === current ? 'current' : f === previous ? 'previous' : 'upcoming';
    if (role !== 'previous') {
      if (m.lastError) problems.push({ level: 'warn', text: `${f!.short}: the last refresh failed (${m.lastError}).` });
      if (!runningSince && hours && m.lastRun && now - m.lastRun > 2 * hours * HOUR) problems.push({ level: 'warn', text: `${f!.short}: no refresh for ${ago(now - m.lastRun)} (it runs every ${hours} hours ${who}).` });
      if (!runningSince && role === 'current' && m.watermark && now - m.watermark * 1000 > 24 * HOUR) problems.push({ level: 'warn', text: `${f!.short}: the newest game we have is ${ago(now - m.watermark * 1000)} old.` });
      if (hasUnknown(m.unknown)) {
        const u = m.unknown!;
        const names = [...u.species, ...u.items, ...u.moves, ...u.abilities];
        problems.push({ level: 'warn', text: `${f!.short}: ${names.length} name${names.length > 1 ? 's' : ''} in the games aren't in our game data (${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}). Update @pkmn/sim and @smogon/calc.`, owner: true });
      }
    }
    return {
      format: f!.id, short: f!.short, role,
      lastRun: m.lastRun || null,
      nextRun: hours && m.lastRun ? nextRefreshAt(m.lastRun, hours) : null,
      lastAdded: m.lastAdded,
      lastError: m.lastError ?? null,
      games: days.reduce((a, d) => a + d.games, 0),
      days: days.length,
      rawReplays: Object.keys(m.raw).length,
      staleDays: days.filter(d => d.stale).length,
      newestGame: m.watermark ? new Date(m.watermark * 1000).toISOString() : null,
      unknown: m.unknown ?? null,
    };
  }));

  if (reg?.pending) {
    const f = FORMATS.find(x => x.id === reg.pending!.id);
    if (f) problems.push({ level: 'info', text: `${f.short} is on Showdown (${reg.pending.games} ladder games in the last day vs ${reg.pending.currentGames} for ${current.short}). It becomes the current regulation once it has as many.` });
  }
  if (reg?.adoptedAt && now - reg.adoptedAt < 3 * 24 * HOUR) {
    problems.push({ level: 'info', text: `${current.short} became the current regulation ${ago(now - reg.adoptedAt)} ago; its numbers lean on ${previous?.short ?? 'older data'} until it has more games.` });
  }

  return NextResponse.json({
    everyHours: hours,
    running: runningSince !== null,
    current: current.id,
    formats,
    problems,
    regulations: { checkedAt: reg?.checkedAt ?? null, events: (reg?.events ?? []).slice(-5), retired: reg?.retired ?? {} },
  });
}
