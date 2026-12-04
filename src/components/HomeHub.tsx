'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BUILDER_STORAGE } from '@/lib/storage';
import { FAVOURITES, RECENT_REPLAYS, SAVED_TEAMS, ago, useSaved, type RecentReplay, type SavedTeam } from '@/lib/saved';
import type { TeamSet } from '@/lib/team/paste';
import { Sprite } from './ui';
import { RecentList } from './RecentList';

/** Paste a replay link straight from the home page. */
export function QuickReview() {
  const router = useRouter();
  const [v, setV] = useState('');
  const go = () => { if (v.trim()) router.push(`/replay?r=${encodeURIComponent(v.trim())}`); };
  return (
    <form className="flex max-w-xl flex-wrap gap-2" onSubmit={e => { e.preventDefault(); go(); }}>
      <label className="sr-only" htmlFor="quick-replay">Showdown replay link</label>
      <input id="quick-replay" className="input min-w-0 flex-1" placeholder="Paste a Showdown replay link" value={v} onChange={e => setV(e.target.value)} />
      <button className="btn" disabled={!v.trim()}>Review it</button>
    </form>
  );
}

/** "Pick up where you left off": the team in the builder, saved teams, favourites, recent reviews. */
export function HomeHub() {
  const [teams] = useSaved<SavedTeam[]>(SAVED_TEAMS, []);
  const [favs] = useSaved<string[]>(FAVOURITES, []);
  const [recent] = useSaved<RecentReplay[]>(RECENT_REPLAYS, []);
  const [current, setCurrent] = useState<{ team: TeamSet[]; name?: string } | null>(null);
  useEffect(() => {
    try {
      const j = JSON.parse(localStorage.getItem(BUILDER_STORAGE) ?? 'null');
      const team = (j?.team ?? []).filter((s: TeamSet) => s.species);
      if (team.length) setCurrent({ team, name: j.name });
    } catch { /* ignore */ }
  }, []);

  if (!current && !teams.length && !favs.length && !recent.length) return null;
  return (
    <section className="space-y-4" aria-labelledby="hub">
      <div className="flex items-end gap-3">
        <h2 id="hub" className="heading mr-auto text-2xl">Pick up where you left off</h2>
        <Link href="/teams" className="text-sm text-muted underline-offset-2 hover:text-ink hover:underline">My teams</Link>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          {current && (
            <Link href="/builder" className="card block space-y-2 transition-colors hover:border-accent">
              <p className="text-sm text-muted">In the builder</p>
              <p className="heading text-lg">{current.name || 'Your current team'}</p>
              <div className="flex flex-wrap">{current.team.map((s, i) => <Sprite key={i} species={s.species} size={44} />)}</div>
            </Link>
          )}
          {teams.length > 0 && (
            <div className="card space-y-2">
              <p className="text-sm text-muted">Saved teams</p>
              <ul className="space-y-1">
                {teams.slice(0, 3).map(t => (
                  <li key={t.id} className="flex items-center gap-2 text-sm">
                    <span className="flex shrink-0">{t.team.slice(0, 6).map((s, i) => <Sprite key={i} species={s.species} size={28} />)}</span>
                    <span className="truncate font-medium">{t.name}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted">{ago(t.updated)}</span>
                  </li>
                ))}
              </ul>
              <Link href="/teams" className="text-sm font-medium underline-offset-2 hover:underline">Open My teams</Link>
            </div>
          )}
          {favs.length > 0 && (
            <div className="card flex flex-wrap items-center gap-2">
              <span className="mr-1 text-sm text-muted">Favourites</span>
              {favs.slice(0, 8).map(f => <Sprite key={f} species={f} size={36} />)}
              <Link className="btn-ghost ml-auto !py-1 text-sm" href={`/build?core=${encodeURIComponent(favs.slice(0, 3).join(','))}`}>Draft with them</Link>
            </div>
          )}
        </div>
        {recent.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-muted">Recent reviews</p>
            <RecentList items={recent} limit={5} />
          </div>
        )}
      </div>
    </section>
  );
}
