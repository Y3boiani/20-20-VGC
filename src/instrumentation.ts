/**
 * Runs once when the Next.js server starts. On a long-running Node server (like `npm run dev` on
 * this PC) it starts the meta refresh timer: catch up shortly after start if the data is older
 * than the interval, then check every 30 minutes. Serverless hosts can't keep timers, so there a
 * cron calls /api/cron/refresh instead (REFRESH_EVERY_HOURS=0 turns the timer off).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const hours = Number(process.env.REFRESH_EVERY_HOURS ?? (process.env.VERCEL ? 0 : 6));
  if (!hours) return;
  const { startRefreshTimer } = await import('./lib/refresh/timer');
  startRefreshTimer(hours);
}
