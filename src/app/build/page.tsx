'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { DraftSummary, Suggestion, Reason } from '@/lib/team/draft';
import type { TeamIdea } from '@/lib/llm/teamIdeas';
import { ROLES } from '@/lib/team/roles';
import { CURRENT_FORMAT } from '@/lib/formats';
import { useLiveCurrent } from '@/lib/hooks/useFormats';
import { useAiStatus } from '@/lib/hooks/useAiStatus';
import { BUILDER_STORAGE } from '@/lib/storage';
import { FAVOURITES, openInBuilder as putInBuilder, useSaved } from '@/lib/saved';
import { FormatSelect } from '@/components/FormatSelect';
import { IdeaCard } from '@/components/IdeaCard';
import { PlanEditor } from '@/components/PlanEditor';
import { emptyPlan, type TeamPlan } from '@/lib/team/planTypes';
import { Tip } from '@/components/Tip';
import { Spinner, Sprite, TypeChip, TypeChips } from '@/components/ui';

interface UsageEntry { name: string; usage: number; types: string[] }

const REASON_STYLE: Record<Reason['kind'], string> = {
  partner: 'border-info/50 text-info',
  synergy: 'border-info bg-info/10 text-info',
  clash: 'border-warn/60 text-warn',
  cover: 'border-good/50 text-good',
  role: 'border-accent/50 text-accent',
  threat: 'border-ink/40 text-ink',
  usage: 'border-line text-muted',
  mega: 'border-warn/60 text-warn',
};
const REASON_ICON: Record<Reason['kind'], string> = { synergy: '✦', clash: '!', partner: '♥', cover: '🛡', role: '✚', threat: '⚔', usage: '★', mega: '!' };

export default function BuildPage() {
  const router = useRouter();
  const [format, setFormat] = useState(CURRENT_FORMAT.id);
  useLiveCurrent(format, setFormat);
  const [picks, setPicks] = useState<string[]>([]);
  const [history, setHistory] = useState<string[][]>([]);
  const [summary, setSummary] = useState<DraftSummary | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Suggestion | null>(null);
  const [usage, setUsage] = useState<UsageEntry[]>([]);
  const [allSpecies, setAllSpecies] = useState<string[]>([]);
  const [allItems, setAllItems] = useState<string[]>([]);
  const [plan, setPlan] = useState<TeamPlan | null>(null);
  const [planBy, setPlanBy] = useState<'ai' | 'app' | 'hand'>('app');
  const [planNote, setPlanNote] = useState('');
  const [planBusy, setPlanBusy] = useState(false);
  /** The brief the current plan was read from, so an edited brief can be read again. */
  const [readFrom, setReadFrom] = useState('');
  const [q, setQ] = useState('');
  const [opening, setOpening] = useState(false);
  const [brief, setBrief] = useState('');
  const [idea, setIdea] = useState<TeamIdea | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiNote, setAiNote] = useState('');
  const ai = useAiStatus();
  const [favs] = useSaved<string[]>(FAVOURITES, []);
  const ideaRef = useRef<HTMLDivElement>(null);
  const seenIdeas = useRef(new Set<string>());
  const pool = useRef<{ key: string; ideas: TeamIdea[]; note: string }>({ key: '', ideas: [], note: '' });

  // Links from the Meta page and the builder arrive as ?format=...&core=A,B.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const f = sp.get('format');
    if (f && /^gen\d+championsvgc\d{4}reg[a-z]+$/.test(f)) setFormat(f);
    const c = sp.get('core');
    if (c) setPicks([...new Set(c.split(',').map(s => s.trim()).filter(Boolean))].slice(0, 6));
  }, []);

  useEffect(() => {
    fetch(`/api/usage?format=${format}`).then(r => r.json()).then(j => setUsage(j.mons ?? []));
    fetch(`/api/dex?format=${format}`).then(r => r.json()).then(j => { setAllSpecies(j.species ?? []); setAllItems(j.items ?? []); });
  }, [format]);

  useEffect(() => {
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      fetch('/api/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format, picks }) })
        .then(r => r.json())
        .then(j => { if (live) { setSummary(j.summary ?? null); setSuggestions(j.suggestions ?? []); } })
        .finally(() => { if (live) setBusy(false); });
    }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [format, picks]);

  const full = picks.length >= 6;
  const base = (n: string) => n.replace(/-Mega(-[XYZ])?$/, '');
  function change(next: string[]) { setHistory(h => [...h.slice(-20), picks]); setPicks(next); setPreview(null); setIdea(null); seenIdeas.current.clear(); }
  function add(name: string) {
    if (full || picks.some(p => base(p) === base(name))) return;
    change([...picks, name]);
    setQ('');
  }
  function remove(name: string) { change(picks.filter(p => p !== name)); }
  function undo() { setHistory(h => { const prev = h[h.length - 1]; if (prev) setPicks(prev); return h.slice(0, -1); }); setPreview(null); }

  async function openInBuilder() {
    setOpening(true);
    try {
      const res = await fetch('/api/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format, picks, fill: true }) });
      const j = await res.json();
      putInBuilder(BUILDER_STORAGE, j.team ?? [], format, { notes: j.notes ?? [] });
      router.push('/builder');
    } finally { setOpening(false); }
  }

  const ideaKey = (x: TeamIdea) => x.team.map(t => t.species).sort().join();
  function show(x: TeamIdea, note: string) {
    seenIdeas.current.add(ideaKey(x));
    setIdea(x); setAiNote(note);
    setTimeout(() => ideaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  async function readBrief() {
    setPlanBusy(true); setAiError(''); setPlanNote('');
    try {
      const res = await fetch('/api/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format, brief }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setPlan(j.plan); setPlanBy(j.by); setPlanNote(j.note ?? ''); setReadFrom(brief.trim()); setIdea(null);
    } catch (e) { setAiError(e instanceof Error ? e.message : String(e)); }
    finally { setPlanBusy(false); }
  }
  function clearPlan() { setPlan(null); setPlanNote(''); setReadFrom(''); setIdea(null); }
  const briefChanged = !!brief.trim() && brief.trim() !== readFrom;

  async function finishWithAi() {
    // "Try another" walks through the builder's other teams (it returns up to three) before asking again.
    const key = `${format}|${picks.join(',')}|${brief.trim()}|${plan ? JSON.stringify({ ...plan, notes: [] }) : ''}`;
    const next = pool.current.key === key ? pool.current.ideas.find(x => !seenIdeas.current.has(ideaKey(x))) : undefined;
    if (next) return show(next, pool.current.note);
    // Seen them all: the builder is deterministic, so cycle rather than ask again.
    if (pool.current.key === key && pool.current.ideas.length) { seenIdeas.current.clear(); return show(pool.current.ideas[0], pool.current.note); }
    setAiBusy(true); setAiError(''); setAiNote(''); setIdea(null);
    try {
      const res = await fetch('/api/ideas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format, brief, core: picks, count: 3, ...(plan ? { plan } : {}) }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      pool.current = { key, ideas: j.ideas ?? [], note: j.aiNote ?? '' };
      const first = pool.current.ideas.find(x => !seenIdeas.current.has(ideaKey(x))) ?? pool.current.ideas[0];
      if (first) show(first, pool.current.note);
      else setAiError('No team could be built from these picks.');
    } catch (e) { setAiError(e instanceof Error ? e.message : String(e)); }
    finally { setAiBusy(false); }
  }

  const needle = q.trim().toLowerCase();
  const gridMons = useMemo(() => {
    const top = usage.filter(u => !needle || u.name.toLowerCase().includes(needle)).slice(0, needle ? 24 : 36);
    if (!needle) {
      // Favourites first, starred.
      const fav = favs.map(f => usage.find(u => u.name === f) ?? { name: f, usage: 0, types: [] as string[] });
      return [...fav.map(f => ({ ...f, fav: true })), ...top.filter(t => !favs.includes(t.name))];
    }
    const extra = allSpecies.filter(s => s.toLowerCase().includes(needle) && !top.some(t => t.name === s)).slice(0, 24 - top.length)
      .map(name => ({ name, usage: 0, types: [] as string[] }));
    return [...top, ...extra];
  }, [usage, allSpecies, needle, favs]);

  return (
    <div className="space-y-8">
      <section className="flex flex-wrap items-end gap-4">
        <div className="mr-auto max-w-2xl">
          <h1 className="display text-4xl">Build a team</h1>
          <p className="mt-1 text-muted">Start with your favourite Pokémon. We suggest who to add next and say why, then fill in the sets.</p>
          <Tip id="build">Hover a suggestion to see how it changes your team’s weak spots before you add it.</Tip>
        </div>
        <div className="w-72"><label className="label" htmlFor="fmt">Format</label><FormatSelect id="fmt" value={format} onChange={f => { setFormat(f); setIdea(null); }} /></div>
      </section>

      <TeamStrip picks={picks} summary={summary} preview={preview} onRemove={remove} />

      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={!picks.length || opening} onClick={openInBuilder}>
          {full ? 'Fill in the sets and open the builder' : picks.length === 1 ? `Open ${picks[0]} in the builder` : picks.length ? `Open these ${picks.length} in the builder` : 'Open in the builder'}
        </button>
        <button className="btn-ghost" disabled={!history.length} onClick={undo}>Undo</button>
        {picks.length > 0 && <button className="btn-ghost" onClick={() => change([])}>Start over</button>}
        {opening && <Spinner label="Filling in the most common sets" />}
      </div>

      {!full && (
        <section className="space-y-3" aria-labelledby="sugg">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 id="sugg" className="heading text-2xl">{picks.length ? 'Good next picks' : 'Popular starting points'}</h2>
            <span className="text-sm text-muted">{picks.length ? 'Ranked by partners, weak spots covered, roles filled and threats checked' : 'Or search for your favourite below'}</span>
            {busy && <Spinner label="Updating" />}
          </div>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {suggestions.map(s => (
              <SuggestionCard key={s.name} s={s} onAdd={() => add(s.name)}
                onPreview={on => setPreview(p => (on ? s : p?.name === s.name ? null : p))} />
            ))}
          </ul>
        </section>
      )}

      {!full && (
        <section className="space-y-3" aria-labelledby="any">
          <div className="flex flex-wrap items-end gap-3">
            <h2 id="any" className="heading mr-auto text-2xl">Add any Pokémon</h2>
            <input className="input max-w-xs" placeholder="Search, e.g. Kommo-o" value={q} onChange={e => setQ(e.target.value)} aria-label="Search Pokémon"
              onKeyDown={e => { if (e.key === 'Enter' && gridMons[0]) add(gridMons[0].name); }} />
          </div>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-9">
            {gridMons.map(m => {
              const taken = picks.some(p => base(p) === base(m.name));
              return (
                <li key={m.name}>
                  <button disabled={taken} onClick={() => add(m.name)} title={taken ? `${base(m.name)} is already on the team` : `Add ${m.name}`}
                    className="flex w-full flex-col items-center rounded-md border border-line bg-panel p-1.5 text-center transition-[border-color,transform] duration-150 hover:border-accent active:scale-[0.97] disabled:opacity-40 disabled:hover:border-line">
                    <span className="relative"><Sprite species={m.name} size={48} />{'fav' in m && <span className="absolute -right-1 -top-1 text-sm text-warn" aria-label="favourite">★</span>}</span>
                    <span className="w-full truncate text-xs font-medium">{m.name}</span>
                    {m.usage > 0 && <span className="text-[10px] text-muted">{Math.round(m.usage * 100)}%</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {needle && !gridMons.length && <p className="text-sm text-muted">No Pokémon matches “{q}”.</p>}
        </section>
      )}

      {!full && <section className="band-accent"><div className="card max-w-3xl space-y-3" role="region" aria-labelledby="ai">
        <h2 id="ai" className="heading text-xl">Finish it for me</h2>
        <p className="text-sm text-muted">
          Describe your idea and the app reads it into a plan you can check: the Pokémon, moves and spreads you want. It then fills the remaining slots around {picks.length ? picks.join(', ') : 'your plan or the current meta'}, weighing partners, combos, weak spots and threats.
          {ai?.configured ? ' AI reads your idea and explains the game plan.' : ' Add a free Gemini key and AI will read your idea and write the game plan; without one the app reads it itself.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input max-w-xl flex-1" value={brief} onChange={e => setBrief(e.target.value)} maxLength={600} aria-label="What are you after? (optional)"
            placeholder="e.g. Mega Staraptor + Whimsicott Tickle/Charm, Staraptor max Speed and bulk"
            onKeyDown={e => { if (e.key === 'Enter' && !aiBusy && !planBusy) (briefChanged ? readBrief() : finishWithAi()); }} />
          {briefChanged
            ? <button className="btn" disabled={planBusy || aiBusy} onClick={readBrief}>{plan ? 'Read it again' : 'Read my idea'}</button>
            : !plan && <button className="btn" disabled={aiBusy} onClick={finishWithAi}>{idea ? 'Try another' : 'Finish it for me'}</button>}
          {!plan && !briefChanged && <button className="btn-ghost text-sm" onClick={() => { setPlan(emptyPlan()); setPlanBy('hand'); }}>Or plan it by hand</button>}
        </div>
        {planBusy && <Spinner label={ai?.configured ? 'AI is reading your idea.' : 'Reading your idea.'} />}
        {planNote && <p className="text-sm text-warn">! {planNote}</p>}
        {plan && (
          <PlanEditor plan={plan} onChange={p => { setPlan(p); }} format={format} species={allSpecies} items={allItems} by={planBy}
            onBuild={finishWithAi} onClear={clearPlan} busy={aiBusy} buildLabel={idea ? 'Try another' : 'Build 3 teams'} />
        )}
        {aiBusy && <Spinner label={ai?.configured ? 'Building the team, then writing the game plan. This takes up to 30 seconds.' : 'Building the team.'} />}
        {aiError && <p className="text-sm text-bad">{aiError}</p>}
        {aiNote && <p className="text-sm text-warn">! {aiNote}</p>}
      </div></section>}
      <div ref={ideaRef} className="scroll-mt-4">{idea && <IdeaCard idea={idea} format={format} />}</div>
    </div>
  );
}

/** The six slots, with the team's weak spots and roles; previews a hovered suggestion. */
function TeamStrip({ picks, summary, preview, onRemove }: { picks: string[]; summary: DraftSummary | null; preview: Suggestion | null; onRemove: (n: string) => void }) {
  const problems = summary?.problems ?? [];
  const roles = summary?.roles ?? [];
  const shownProblems = preview ? [...problems.filter(t => !preview.fixes.includes(t)), ...preview.adds] : problems;
  return (
    <section className="card space-y-4" aria-label="Your team so far">
      <ol className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => {
          const name = picks[i];
          const ghost = !name && preview && i === picks.length;
          const info = summary?.picks.find(p => p.name === name);
          return (
            <li key={i} className={`relative flex min-h-28 flex-col items-center justify-center rounded-md border-2 p-1.5 text-center
              ${name ? 'border-line bg-panel2' : ghost ? 'border-dashed border-accent bg-accent/5' : 'border-dashed border-line'}`}>
              {name ? (
                <>
                  <span key={name} className="hop"><Sprite species={name} size={56} /></span>
                  <span className="w-full truncate text-sm font-semibold">{name}</span>
                  {info && <TypeChips types={info.types} size="xs" />}
                  <button className="absolute right-1 top-0.5 px-1 text-muted hover:text-bad" aria-label={`Remove ${name}`} onClick={() => onRemove(name)}>×</button>
                </>
              ) : ghost ? (
                <span className="opacity-60"><Sprite species={preview!.name} size={56} /><span className="block text-xs">{preview!.name}?</span></span>
              ) : <span className="text-xs text-muted">{i === 0 ? 'Pick a favourite' : `Slot ${i + 1}`}</span>}
            </li>
          );
        })}
      </ol>

      {picks.length > 0 && (
        <div className="grid gap-4 text-sm md:grid-cols-[1fr_auto]">
          <div>
            <p className="mb-1 font-semibold">Weak spots {preview && <span className="font-normal text-muted">with {preview.name}</span>}</p>
            {shownProblems.length || preview?.fixes.length ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {shownProblems.map(t => (
                  <span key={t} className={preview?.adds.includes(t) ? 'rounded ring-2 ring-bad' : ''} title={preview?.adds.includes(t) ? `${preview.name} would add a ${t} weakness` : `More of your team is weak to ${t} than resists it`}>
                    <TypeChip type={t} />
                  </span>
                ))}
                {preview?.fixes.map(t => (
                  <span key={t} className="inline-flex items-center gap-1 text-good" title={`${preview.name} would cover this`}>
                    <span className="line-through opacity-60"><TypeChip type={t} /></span>✓
                  </span>
                ))}
              </div>
            ) : <p className="text-muted">No shared weaknesses.</p>}
          </div>
          <div>
            <p className="mb-1 font-semibold">Roles</p>
            <ul className="flex flex-wrap gap-1.5">
              {ROLES.map(r => {
                const have = roles.includes(r.id);
                const adds = !have && preview?.roles.includes(r.id);
                return (
                  <li key={r.id} title={r.hint} className={`chip !py-0.5 ${have ? 'border-good/60' : adds ? 'border-accent ring-1 ring-accent' : 'text-muted'}`}>
                    <span aria-hidden>{have ? '✓' : adds ? '+' : '○'}</span>{r.label}
                    <span className="sr-only">{have ? ' (covered)' : adds ? ' (would be added)' : ' (missing)'}</span>
                  </li>
                );
              })}
            </ul>
          </div>
          {(summary?.threats.length ?? 0) > 0 && (
            <div className="md:col-span-2">
              <p className="mb-1 font-semibold">Watch out for</p>
              <div className="flex flex-wrap gap-1.5">{summary!.threats.slice(0, 6).map(t => <span key={t} className="chip !py-0.5"><Sprite species={t} size={24} />{t}</span>)}</div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function SuggestionCard({ s, onAdd, onPreview }: { s: Suggestion; onAdd: () => void; onPreview: (on: boolean) => void }) {
  return (
    <li className="card lift flex gap-3 !p-3 hover:border-accent motion-safe:animate-[pop_160ms_ease-out]"
      onMouseEnter={() => onPreview(true)} onMouseLeave={() => onPreview(false)} onFocus={() => onPreview(true)} onBlur={() => onPreview(false)}>
      <Sprite species={s.name} size={64} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold leading-tight">{s.name}</p>
            <div className="mt-0.5 flex items-center gap-1.5"><TypeChips types={s.types} size="xs" /><span className="text-xs text-muted">{Math.round(s.usage * 100)}%</span></div>
          </div>
          <button className="btn !px-3 !py-1 text-sm" onClick={onAdd} aria-label={`Add ${s.name}`}>Add</button>
        </div>
        <ul className="flex flex-wrap gap-1">
          {s.reasons.map(r => (
            <li key={r.text} title={r.why} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${REASON_STYLE[r.kind]}`}>
              <span aria-hidden>{REASON_ICON[r.kind]}</span>{r.text}
            </li>
          ))}
        </ul>
        {s.reasons.find(r => r.why) && <p className="text-xs leading-snug text-muted">{s.reasons.find(r => r.why)!.why}</p>}
      </div>
    </li>
  );
}
