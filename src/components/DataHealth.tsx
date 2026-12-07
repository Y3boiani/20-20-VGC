'use client';
import { useEffect, useState } from 'react';

interface Problem { level: 'warn' | 'info'; text: string; owner?: boolean }
interface Status { problems?: Problem[]; running?: boolean }

const POLL_MS = 20_000;

/**
 * One line per thing worth knowing about our data: stale, a failed refresh, unknown names, a new
 * regulation. While a refresh runs it checks back, and says when the new numbers are ready.
 */
export function DataHealth() {
  const [status, setStatus] = useState<Status>({});
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wasRunning = false;
    const load = () => fetch('/api/data-status').then(r => r.json()).then((j: Status) => {
      if (!live) return;
      setStatus(j);
      if (wasRunning && !j.running) setFinished(true);
      wasRunning = !!j.running;
      if (j.running) timer = setTimeout(load, POLL_MS);
    }).catch(() => {});
    load();
    return () => { live = false; clearTimeout(timer); };
  }, []);
  // Notes for the site's owner (e.g. "update @pkmn/sim") stay in /api/data-status; players can't act on them.
  const shown = (status.problems ?? []).filter(p => !p.owner);
  const problems = finished ? shown.filter(p => p.level === 'warn') : shown;
  if (!problems.length && !finished) return null;
  return (
    <ul className="space-y-0.5 text-sm" aria-label="Data status" aria-live="polite">
      {finished && (
        <li className="text-good">
          <span aria-hidden>✓ </span>The refresh finished.{' '}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={() => location.reload()}>Reload to see the new numbers</button>
        </li>
      )}
      {problems.map((p, i) => (
        <li key={i} className={p.level === 'warn' ? 'text-warn' : 'text-info'}>
          <span aria-hidden>{p.level === 'warn' ? '! ' : 'ⓘ '}</span>{p.text}
        </li>
      ))}
    </ul>
  );
}
