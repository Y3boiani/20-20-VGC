'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { Meta, MetaMon } from '@/lib/meta';
import type { Dist } from '@/lib/usage';
import { CURRENT_FORMAT } from '@/lib/formats';
import { useLiveCurrent } from '@/lib/hooks/useFormats';
import { DataHealth } from '@/components/DataHealth';
import { exportTeam } from '@/lib/team/paste';
import { FormatSelect } from '@/components/FormatSelect';
import { Bar, Spinner, Sprite, TypeChips } from '@/components/ui';
import { ItemIcon } from '@/components/ItemIcon';
import { Tip } from '@/components/Tip';
import { SpeedTiers, Sparkline, TrendChart, monthLabel, pct } from '@/components/MetaCharts';
import { ROLES, type RoleId } from '@/lib/team/roles';
import { FAVOURITES, toggleFavourite, useSaved } from '@/lib/saved';

const TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];
const isMega = (n: string) => /-Mega(-[XYZ])?$/.test(n);

function FavStar({ name }: { name: string }) {
  const [favs] = useSaved<string[]>(FAVOURITES, []);
  const on = favs.includes(name);
  return (
    <button type="button" onClick={() => toggleFavourite(name)} aria-pressed={on} title={on ? 'Remove from favourites' : 'Add to favourites'}
      className={`text-2xl leading-none transition-transform active:scale-90 ${on ? 'text-warn' : 'text-muted hover:text-warn'}`}>
      {on ? '★' : '☆'}<span className="sr-only">{on ? `Unstar ${name}` : `Star ${name}`}</span>
    </button>
  );
}

const STAT_ORDER = ['HP', 'Atk', 'Def', 'SpA', 'SpD', 'Spe'];

function points(d: number | null) {
  if (d === null) return '';
  const v = Math.round(d * 1000) / 10;
  return `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1)} pts`;
}

function RankMove({ m }: { m: MetaMon }) {
  if (m.prevRank === null) return <span className="text-xs font-semibold text-info" title="Not in last month's top list">new</span>;
  const d = m.prevRank - m.rank;
  if (!d) return <span className="text-xs text-muted" title="Same rank as last month">–</span>;
  return <span className={`text-xs font-semibold ${d > 0 ? 'text-good' : 'text-bad'}`} title={`Was #${m.prevRank} last month`}>{d > 0 ? '▲' : '▼'}{Math.abs(d)}</span>;
}

function DistList({ title, d, limit = 6, items = false }: { title: string; d: Dist; limit?: number; items?: boolean }) {
  return (
    <div>
      <h4 className="mb-1 text-sm font-semibold">{title}</h4>
      <ul className="space-y-1">
        {d.filter(([, p]) => p >= 0.005).slice(0, limit).map(([k, p]) => (
          <li key={k} className="text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1">{items && <ItemIcon item={k} />}<span className="truncate">{k}</span></span>
              <span className="tabular-nums text-muted">{pct(p, 0)}</span>
            </div>
            <Bar p={p} color="bg-info/70" />
          </li>
        ))}
      </ul>
    </div>
  );
}

function pasteFor(m: MetaMon) {
  const s = m.set;
  return exportTeam([{
    species: s.species.replace(/-Mega(-[XYZ])?$/, ''), item: s.item, ability: s.ability, nature: s.nature,
    evs: (s.evs ?? {}) as never, moves: s.moves ?? [], level: 50,
  }]);
}

function Detail({ m, meta, onPick }: { m: MetaMon; meta: Meta; onPick: (n: string) => void }) {
  const [copied, setCopied] = useState(false);
  const paste = useMemo(() => pasteFor(m), [m]);
  return (
    <article className="card space-y-5" aria-label={`${m.name} details`}>
      <header className="flex items-center gap-3">
        <Sprite species={m.name} size={56} />
        <div className="min-w-0 flex-1">
          <h3 className="heading truncate text-2xl">{m.name}</h3>
          <p className="text-sm text-muted">#{m.rank} · on {pct(m.usage)} of teams {m.delta !== null && <span className={m.delta > 0.005 ? 'text-good' : m.delta < -0.005 ? 'text-bad' : ''}>({points(m.delta)} {meta.period === 'day' ? `since ${monthLabel(meta.months[0])}` : 'since last month'})</span>}</p>
          <div className="mt-1"><TypeChips types={m.types} /></div>
        </div>
        <FavStar name={m.name} />
      </header>

      <TrendChart mon={m} months={meta.months} />

      <div className="grid gap-5 sm:grid-cols-2">
        <DistList title="Moves" d={m.moves} limit={8} />
        <div className="space-y-5">
          <DistList title="Items" d={m.items} limit={5} items />
          <DistList title="Abilities" d={m.abilities} limit={3} />
        </div>
      </div>

      <div>
        <h4 className="mb-1 text-sm font-semibold">Common spreads (Stat Points)</h4>
        <table className="w-full text-sm tabular-nums">
          <thead><tr className="text-left text-xs text-muted"><th className="font-medium">Nature</th>{STAT_ORDER.map(s => <th key={s} className="text-right font-medium">{s}</th>)}<th className="text-right font-medium">Share</th></tr></thead>
          <tbody>
            {m.spreads.slice(0, 4).map((s, i) => (
              <tr key={i} className="border-t border-line/60">
                <td>{s.nature}</td>{s.evs.map((v, j) => <td key={j} className={`text-right ${v ? '' : 'text-muted'}`}>{v}</td>)}<td className="text-right text-muted">{pct(s.p, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {m.speed && (
        <p className="text-sm">
          <span className="font-semibold">Speed:</span> {m.speed.common} with its most common build
          {m.speed.max !== m.speed.common && <>, {m.speed.max} at most</>}, {m.speed.min} at slowest.
          {m.speed.scarf >= 0.05 && <> {pct(m.speed.scarf, 0)} run Choice Scarf ({Math.floor(m.speed.common * 1.5)}).</>}
        </p>
      )}

      <div>
        <h4 className="mb-1 text-sm font-semibold">Often brought with</h4>
        <div className="flex flex-wrap gap-2">
          {m.teammates.slice(0, 6).map(([k, p]) => (
            <button key={k} type="button" className="chip gap-1.5 !py-1 hover:border-ink" onClick={() => onPick(k)} title={`${pct(p, 0)} of ${m.name} teams also have ${k}`}>
              <Sprite species={k} size={28} />{k}<span className="text-muted">{pct(p, 0)}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <h4 className="text-sm font-semibold">Most common set</h4>
          <div className="flex gap-2">
            <Link href={`/build?format=${meta.format.id}&core=${encodeURIComponent(m.name)}`} className="btn-ghost !py-1 text-xs">Build a team around it</Link>
            <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => { navigator.clipboard.writeText(paste); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
        </div>
        <pre className="overflow-x-auto rounded-md bg-panel2 p-3 text-xs leading-relaxed">{paste}</pre>
      </div>
    </article>
  );
}

function Movers({ title, names, meta, onPick, tone }: { title: string; names: string[]; meta: Meta; onPick: (n: string) => void; tone: 'good' | 'bad' }) {
  const by = new Map(meta.mons.map(m => [m.name, m]));
  return (
    <div className="card">
      <h3 className="heading mb-2 text-lg">{title}</h3>
      {!names.length && <p className="text-sm text-muted">Nothing moved much.</p>}
      <ul className="space-y-1">
        {names.map(n => {
          const m = by.get(n)!;
          return (
            <li key={n}>
              <button type="button" className="flex w-full items-center gap-2 rounded px-1 text-left text-sm hover:bg-panel2" onClick={() => onPick(n)}>
                <Sprite species={n} size={32} /><span className="flex-1 truncate">{n}</span>
                <span className="tabular-nums text-muted">{pct(m.usage)}</span>
                <span className={`w-20 text-right font-semibold tabular-nums ${tone === 'good' ? 'text-good' : 'text-bad'}`}>{points(m.delta)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function MetaPage() {
  const [format, setFormat] = useState(CURRENT_FORMAT.id);
  useLiveCurrent(format, setFormat);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [role, setRole] = useState<RoleId | ''>('');
  const [mega, setMega] = useState<'all' | 'mega' | 'non'>('all');
  const detailRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('format');
    if (q && /^gen\d+championsvgc\d{4}reg[a-z]+$/.test(q)) setFormat(q);
    const h = decodeURIComponent(window.location.hash.replace(/^#mon=/, ''));
    if (h && window.location.hash.startsWith('#mon=')) setSelected(h);
  }, []);

  useEffect(() => {
    let live = true;
    setMeta(null); setError('');
    fetch(`/api/meta?format=${format}`).then(async r => {
      const j = await r.json();
      if (!live) return;
      if (!r.ok) throw new Error(j.error);
      setMeta(j);
    }).catch(e => live && setError(e instanceof Error ? e.message : String(e)));
    return () => { live = false; };
  }, [format]);

  function pick(name: string) {
    setSelected(name);
    history.replaceState(null, '', `#mon=${encodeURIComponent(name)}`);
    if (window.innerWidth < 1024) detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const current = meta && (meta.mons.find(m => m.name === selected) ?? meta.mons[0]);
  const shown = meta?.mons.filter(m => m.name.toLowerCase().includes(query.trim().toLowerCase())
    && (!type || m.types.includes(type))
    && (!role || m.roles?.includes(role))
    && (mega === 'all' || (mega === 'mega') === isMega(m.name))) ?? [];
  const filtered = !!(type || role || mega !== 'all');
  const last = meta?.months[meta.months.length - 1];

  return (
    <div className="space-y-10">
      <section className="max-w-3xl space-y-4">
        <h1 className="display text-4xl">Meta</h1>
        <Tip id="meta">Click any Pokémon to see how it&apos;s built and who it&apos;s brought with. Its most common set is ready to copy.</Tip>
        <p className="text-muted">What people are bringing right now: who&apos;s rising, how each Pokémon is built, who outspeeds whom, and which pairs show up together.</p>
        <div className="max-w-xs"><label className="label" htmlFor="fmt">Format</label><FormatSelect id="fmt" value={format} onChange={setFormat} /></div>
        <DataHealth />
        {meta && (
          <p className="text-sm text-muted">
            {meta.origin === 'replays' ? (
              <>From our own sample of <strong className="text-ink">{meta.battles.toLocaleString()} public Showdown replays</strong>{meta.months.length > 0 && <> ({monthLabel(meta.months[0])} to {last && monthLabel(last)})</>}, so it&apos;s up to date before Smogon publishes. Sets are filled out from Smogon where replays don&apos;t show them (Stat Points). Rising and falling only count when the change is bigger than the noise for that sample size. Which moves suit which teams is also learned from tournament team lists via <a className="underline hover:text-ink" href="https://play.limitlesstcg.com" target="_blank" rel="noreferrer">Limitless</a>.{meta.updated && <> <span className="text-info">Updated {ago(meta.updated)}.</span></>}</>
            ) : (
              <>
                {meta.basedOn.fallback && <><strong className="text-ink">{meta.format.short} stats aren&apos;t published yet</strong>, so these are {meta.basedOn.short}&apos;s, the closest Pokémon pool. </>}
                Smogon ladder stats (1500+), {last && monthLabel(last)}: {meta.battles.toLocaleString()} battles. Trends cover {meta.months.map(monthLabel).join(', ')}.
              </>
            )}
          </p>
        )}
      </section>

      {error && <p className="text-bad">{error}</p>}
      {!meta && !error && <Spinner label="Loading the meta (the first load downloads a few months of stats)…" />}

      {meta && current && (
        <>
          <section className="band grid gap-4 md:grid-cols-2" aria-label="Biggest movers">
            <Movers title="Rising" names={meta.rising} meta={meta} onPick={pick} tone="good" />
            <Movers title="Falling" names={meta.falling} meta={meta} onPick={pick} tone="bad" />
          </section>

          <section className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_minmax(0,26rem)] [&>*]:min-w-0">
            <div className="space-y-3">
              <div className="flex items-end justify-between gap-3">
                <h2 className="heading text-2xl">Most used</h2>
                <input className="input max-w-[14rem]" placeholder="Find a Pokémon" value={query} onChange={e => setQuery(e.target.value)} aria-label="Find a Pokémon" />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Filters">
                <select className="input !w-auto !py-1" value={type} onChange={e => setType(e.target.value)} aria-label="Type">
                  <option value="">Any type</option>{TYPES.map(t => <option key={t}>{t}</option>)}
                </select>
                <select className="input !w-auto !py-1" value={role} onChange={e => setRole(e.target.value as RoleId | '')} aria-label="Role">
                  <option value="">Any role</option>{ROLES.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
                <div className="flex overflow-hidden rounded-md border border-line" role="radiogroup" aria-label="Mega Evolution">
                  {([['all', 'All'], ['mega', 'Mega'], ['non', 'Not Mega']] as const).map(([v, l]) => (
                    <button key={v} type="button" role="radio" aria-checked={mega === v} onClick={() => setMega(v)}
                      className={`px-2.5 py-1 ${mega === v ? 'bg-accent font-medium text-on-accent' : 'bg-panel text-muted hover:text-ink'}`}>{l}</button>
                  ))}
                </div>
                {filtered && <button type="button" className="text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => { setType(''); setRole(''); setMega('all'); }}>Clear filters</button>}
                {filtered && <span className="text-muted">{shown.length} of {meta.mons.length}</span>}
              </div>
              <div className="card relative overflow-x-auto !p-0">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="py-2 pl-3 font-medium">#</th><th className="font-medium">Pokémon</th>
                      <th className="text-right font-medium">Usage</th><th className="hidden pl-3 font-medium sm:table-cell">Share</th>
                      <th className="pl-3 font-medium">Trend</th><th className="pr-3 text-right font-medium">Month</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(m => (
                      <tr key={m.name} onClick={() => pick(m.name)} aria-selected={m.name === current.name}
                        className={`cursor-pointer border-t border-line/60 hover:bg-panel2 ${m.name === current.name ? 'bg-panel2' : ''}`}>
                        <td className="py-1 pl-3 tabular-nums text-muted">{m.rank}</td>
                        <td className="py-1">
                          <button type="button" className="flex items-center gap-1.5 text-left font-medium" onClick={e => { e.stopPropagation(); pick(m.name); }}>
                            <Sprite species={m.name} size={32} />
                            <span>{m.name}<span className="mt-0.5 hidden sm:block"><TypeChips types={m.types} size="xs" /></span></span>
                          </button>
                        </td>
                        <td className="py-1 text-right font-semibold tabular-nums">{pct(m.usage)}</td>
                        <td className="hidden w-32 py-1 pl-3 sm:table-cell"><Bar p={m.usage / meta.mons[0].usage} color="bg-info/70" /></td>
                        <td className="py-1 pl-3"><Sparkline values={m.trend} months={meta.months} /></td>
                        <td className="py-1 pr-3 text-right"><RankMove m={m} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!shown.length && <p className="p-4 text-sm text-muted">{filtered ? `No Pokémon in the top ${meta.mons.length} match these filters.` : <>No Pokémon in the top {meta.mons.length} matches “{query}”. Try part of the name, like “gar” for Garchomp.</>}</p>}
              </div>
            </div>
            <div ref={detailRef} className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:rounded-md"><Detail m={current} meta={meta} onPick={pick} /></div>
          </section>

          <section className="space-y-3">
            <h2 className="heading text-2xl">Speed tiers</h2>
            <p className="max-w-prose text-sm text-muted">The 30 most used Pokémon, fastest first. Numbers are actual Speed stats at level 50.</p>
            <div className="card"><SpeedTiers mons={meta.mons} onPick={pick} /></div>
          </section>

          {meta.clusters.length > 0 && (
            <section className="space-y-3">
              <h2 className="heading text-2xl">Team styles we found</h2>
              <p className="max-w-prose text-sm text-muted">Groups of Pokémon that real teams bring together, found from the teams themselves and then named by what they do. A team counts when it has at least three of the group. Win rates are from these replays, so small groups are rough.</p>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {meta.clusters.map(c => (
                  <li key={c.name} className="card space-y-2 !p-3">
                    <div className="flex flex-wrap gap-0.5">
                      {c.members.slice(0, 6).map(n => <button key={n} type="button" onClick={() => pick(n)} aria-label={n} title={n}><Sprite species={n} size={40} /></button>)}
                    </div>
                    <p className="font-semibold leading-tight">{c.archetype}</p>
                    <p className="text-sm text-muted">{c.members.slice(0, 6).join(', ')}{c.members.length > 6 ? ` and ${c.members.length - 6} more` : ''}</p>
                    <p className="text-sm"><span className="tabular-nums">{pct(c.share, 0)}</span> of teams ({c.teams})
                      {c.winRate !== null && <> · wins <span className="tabular-nums">{pct(c.winRate, 0)}</span></>}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-3">
            <h2 className="heading text-2xl">Common cores</h2>
            <p className="max-w-prose text-sm text-muted">Pairs that are most often on the same team.</p>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {meta.cores.map(c => (
                <li key={c.a + c.b} className="card flex items-center gap-3">
                  <div className="flex shrink-0">
                    <button type="button" onClick={() => pick(c.a)} aria-label={c.a}><Sprite species={c.a} size={44} /></button>
                    <button type="button" onClick={() => pick(c.b)} aria-label={c.b}><Sprite species={c.b} size={44} /></button>
                  </div>
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold">{c.a} + {c.b}</p>
                    <p className="text-muted">On {pct(c.together)} of teams. {pct(c.aWithB, 0)} of {c.a} teams have {c.b}; {pct(c.bWithA, 0)} the other way.</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

/** "just now", "40 min ago", "3 h ago", "2 days ago". */
function ago(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 2) return 'just now';
  if (min < 90) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
