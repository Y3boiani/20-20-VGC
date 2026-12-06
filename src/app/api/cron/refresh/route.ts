import { NextResponse } from 'next/server';
import { runRefresh } from '@/lib/refresh/job';
import { dataStore } from '@/lib/refresh/store';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * For a hosted cron (Vercel Cron, GitHub Actions, ...): runs one refresh pass. Needs
 * `Authorization: Bearer $CRON_SECRET`; without a configured secret the route is off.
 */
async function handle(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Not allowed.' }, { status: 401 });
  }
  const r = await runRefresh(dataStore());
  return NextResponse.json(r, { status: r.ran ? 200 : 409 });
}

export const GET = handle;
export const POST = handle;
