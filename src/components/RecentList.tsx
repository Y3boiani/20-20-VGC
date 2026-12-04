'use client';
import Link from 'next/link';
import { ago, type RecentReplay } from '@/lib/saved';

/** Recent replay reviews, newest first; shared by My teams and the home page. */
export function RecentList({ items, limit }: { items: RecentReplay[]; limit?: number }) {
  return (
    <ul className="divide-y divide-line rounded-md border border-line bg-panel">
      {items.slice(0, limit).map(r => (
        <li key={r.id}>
          <Link href={`/replay?r=${encodeURIComponent(r.id)}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm hover:bg-panel2">
            <span className="font-medium">{r.players.p1} <span className="text-muted">vs</span> {r.players.p2}</span>
            <span className="text-muted">{r.winner ? `${r.players[r.winner]} won` : 'No result'}</span>
            <span className="ml-auto tabular-nums text-muted" title="Decision scores">{r.scores.p1} · {r.scores.p2}</span>
            <span className="w-28 text-right text-xs text-muted">{ago(r.at)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
