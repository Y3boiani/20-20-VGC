import { NextResponse } from 'next/server';
import { runRefresh } from '@/lib/refresh/job';
import { dataStore } from '@/lib/refresh/store';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Runs one refresh pass on request, for hosts that can run it in time (a catch-up pass can take
 * over 10 minutes; on Vercel the GitHub Actions workflow refreshes instead). Needs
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
