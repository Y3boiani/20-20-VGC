'use client';
import { useEffect, useState } from 'react';

interface Problem { level: 'warn' | 'info'; text: string }

/** One line per thing worth knowing about our data: stale, a failed refresh, unknown names, a new regulation. */
export function DataHealth() {
  const [problems, setProblems] = useState<Problem[]>([]);
  useEffect(() => {
    let live = true;
    fetch('/api/data-status').then(r => r.json()).then(j => { if (live) setProblems(j.problems ?? []); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!problems.length) return null;
  return (
    <ul className="space-y-0.5 text-sm" aria-label="Data status">
      {problems.map((p, i) => (
        <li key={i} className={p.level === 'warn' ? 'text-warn' : 'text-info'}>
          <span aria-hidden>{p.level === 'warn' ? '! ' : 'ⓘ '}</span>{p.text}
        </li>
      ))}
    </ul>
  );
}
