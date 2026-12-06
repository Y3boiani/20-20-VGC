'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BUILTIN_FORMATS } from '@/lib/formats';
import { BUILDER_STORAGE } from '@/lib/storage';
import {
  FAVOURITES, RECENT_REPLAYS, SAVED_TEAMS, ago, openInBuilder, toggleFavourite, useSaved, type RecentReplay, type SavedTeam,
} from '@/lib/saved';
import { teamLink } from '@/lib/share';
import { exportTeam } from '@/lib/team/paste';
import { Sprite } from '@/components/ui';
import { ItemIcon } from '@/components/ItemIcon';
import { RecentList } from '@/components/RecentList';

/** "…regme" → "Reg M-E", for regulations newer than the built-in list too. */
const formatShort = (id: string) => BUILTIN_FORMATS.find(f => f.id === id)?.short ?? id.replace(/^.*reg([a-z])([a-z])$/, (_, a: string, b: string) => `Reg ${a.toUpperCase()}-${b.toUpperCase()}`);

export default function MyTeamsPage() {
  const [teams, setTeams, ready] = useSaved<SavedTeam[]>(SAVED_TEAMS, []);
  const [favs] = useSaved<string[]>(FAVOURITES, []);
  const [recent, setRecent] = useSaved<RecentReplay[]>(RECENT_REPLAYS, []);

  return (
    <div className="space-y-12">
      <section className="max-w-3xl space-y-2">
        <h1 className="display text-4xl">My teams</h1>
        <p className="text-muted">Your saved teams, favourite Pokémon and recent reviews. They are kept in this browser only.</p>
      </section>

      <section className="space-y-3" aria-labelledby="saved">
        <div className="flex flex-wrap items-end gap-3">
          <h2 id="saved" className="heading mr-auto text-2xl">Saved teams</h2>
          <Link href="/build" className="btn">Build a new team</Link>
        </div>
        {ready && !teams.length && (
          <p className="card text-muted">No saved teams yet. In the team builder, press <strong className="text-ink">Save to My teams</strong>.</p>
        )}
        <ul className="grid gap-3 md:grid-cols-2">
          {teams.map(t => <TeamCard key={t.id} t={t} onDelete={() => setTeams(ts => ts.filter(x => x.id !== t.id))}
            onRename={name => setTeams(ts => ts.map(x => (x.id === t.id ? { ...x, name } : x)))} />)}
        </ul>
      </section>

      <Favourites favs={favs} />

      <section className="space-y-3" aria-labelledby="recent">
        <div className="flex flex-wrap items-end gap-3">
          <h2 id="recent" className="heading mr-auto text-2xl">Recent reviews</h2>
          {recent.length > 0 && <button className="text-sm text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => setRecent([])}>Clear</button>}
        </div>
        {ready && !recent.length && <p className="card text-muted">Games you review show up here. <Link href="/replay" className="font-medium text-ink underline underline-offset-2">Review a game</Link></p>}
        <RecentList items={recent} />
      </section>
    </div>
  );
}

function TeamCard({ t, onDelete, onRename }: { t: SavedTeam; onDelete: () => void; onRename: (n: string) => void }) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const say = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 1800); };

  function open() {
    openInBuilder(BUILDER_STORAGE, t.team, t.format, { name: t.name, savedId: t.id });
    router.push('/builder');
  }

  return (
    <li className="card space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        {editing ? (
          <input autoFocus className="input !py-1 font-semibold" defaultValue={t.name} maxLength={60} aria-label="Team name"
            onBlur={e => { onRename(e.target.value.trim() || t.name); setEditing(false); }}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(false); }} />
        ) : (
          <button className="heading text-left text-xl hover:underline" onClick={() => setEditing(true)} title="Rename">{t.name}</button>
        )}
        <span className="text-xs text-muted">{formatShort(t.format)} · saved {ago(t.updated)}</span>
      </div>
      <ul className="flex flex-wrap gap-1" aria-label="Members">
        {t.team.map((s, i) => (
          <li key={i} className="relative" title={`${s.species}${s.item ? ` @ ${s.item}` : ''}`}>
            <Sprite species={s.species} size={48} />
            {s.item && <ItemIcon item={s.item} size={18} className="absolute -bottom-0.5 right-0" />}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button className="btn !py-1" onClick={open}>Open</button>
        <button className="btn-ghost !py-1" onClick={async () => { await navigator.clipboard.writeText(teamLink(window.location.origin, t.team, t.format)); say('Link copied'); }}>Share link</button>
        <button className="btn-ghost !py-1" onClick={async () => { await navigator.clipboard.writeText(exportTeam(t.team)); say('Copied for Showdown'); }}>Copy for Showdown</button>
        {confirm ? (
          <span className="flex items-center gap-1">
            <span className="text-bad">Delete it?</span>
            <button className="btn-ghost !py-1 text-bad" onClick={onDelete}>Delete</button>
            <button className="btn-ghost !py-1" onClick={() => setConfirm(false)}>Keep</button>
          </span>
        ) : <button className="ml-auto text-muted hover:text-bad" onClick={() => setConfirm(true)}>Delete</button>}
        {msg && <span className="text-good" role="status">{msg}</span>}
      </div>
    </li>
  );
}

function Favourites({ favs }: { favs: string[] }) {
  const [all, setAll] = useState<string[]>([]);
  const [q, setQ] = useState('');
  useEffect(() => { fetch('/api/dex').then(r => r.json()).then(j => setAll(j.species ?? [])); }, []);
  const matches = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? all.filter(s => s.toLowerCase().includes(n) && !favs.includes(s)).slice(0, 8) : [];
  }, [q, all, favs]);
  return (
    <section className="space-y-3" aria-labelledby="favs">
      <div className="flex flex-wrap items-end gap-3">
        <h2 id="favs" className="heading mr-auto text-2xl">Favourite Pokémon</h2>
        {favs.length > 0 && <Link className="btn" href={`/build?core=${encodeURIComponent(favs.slice(0, 3).join(','))}`}>Draft around {favs.length > 3 ? 'my top 3' : favs.length > 1 ? 'them' : 'it'}</Link>}
      </div>
      <p className="text-sm text-muted">Star Pokémon here or on the Meta page. They show up first when you build.</p>
      <div className="relative max-w-xs">
        <input className="input" placeholder="Add a favourite" value={q} onChange={e => setQ(e.target.value)} aria-label="Add a favourite"
          onKeyDown={e => { if (e.key === 'Enter' && matches[0]) { toggleFavourite(matches[0]); setQ(''); } }} />
        {matches.length > 0 && (
          <ul className="absolute z-20 mt-1 w-full rounded-md border border-line bg-panel p-1 shadow-lg">
            {matches.map(m => <li key={m}><button className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-panel2" onClick={() => { toggleFavourite(m); setQ(''); }}><Sprite species={m} size={28} />{m}</button></li>)}
          </ul>
        )}
      </div>
      {favs.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {favs.map(f => (
            <li key={f} className="chip gap-1.5 !py-1">
              <Sprite species={f} size={32} />{f}
              <button className="px-1 text-warn hover:text-muted" aria-label={`Unstar ${f}`} title="Remove from favourites" onClick={() => toggleFavourite(f)}>★</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
