import { NextResponse } from 'next/server';
import { activeFormats } from '@/lib/refresh/job';
import { readDays, readManifest } from '@/lib/refresh/compact';
import { dataStore } from '@/lib/refresh/store';
import { nextRefreshAt } from '@/lib/refresh/timer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** How fresh our own meta data is, per active format. */
export async function GET() {
  const store = dataStore();
  const hours = Number(process.env.REFRESH_EVERY_HOURS ?? (process.env.VERCEL ? 0 : 6));
  const { current, previous } = activeFormats();
  const formats = await Promise.all([current, previous].filter(Boolean).map(async f => {
    const m = await readManifest(store, f!.id);
    const days = await readDays(store, f!.id);
    return {
      format: f!.id,
      lastRun: m.lastRun || null,
      nextRun: hours && m.lastRun ? nextRefreshAt(m.lastRun, hours) : null,
      lastAdded: m.lastAdded,
      lastError: m.lastError ?? null,
      games: days.reduce((a, d) => a + d.games, 0),
      days: days.length,
      rawReplays: Object.keys(m.raw).length,
      staleDays: days.filter(d => d.stale).length,
      newestGame: m.watermark ? new Date(m.watermark * 1000).toISOString() : null,
    };
  }));
  return NextResponse.json({ everyHours: hours, formats });
}
