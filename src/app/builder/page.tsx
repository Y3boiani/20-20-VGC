'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { TeamReport } from '@/lib/team/analysis';
import { CURRENT_FORMAT, MAX_SP, MAX_SP_TOTAL } from '@/lib/formats';
import { useLiveCurrent } from '@/lib/hooks/useFormats';
import { ItemPicker } from '@/components/ItemPicker';
import { Tip } from '@/components/Tip';
import { ItemIcon, ItemLabel } from '@/components/ItemIcon';
import { exportTeam, importTeam, spreadText, type StatKey, type TeamSet } from '@/lib/team/paste';
import { BUILDER_STORAGE } from '@/lib/storage';
import { FormatSelect } from '@/components/FormatSelect';
import { TeamReportView } from '@/components/TeamReportView';
import { QuickCalc } from '@/components/QuickCalc';
import { Spinner, Sprite, TypeChips } from '@/components/ui';
import { saveTeam, stashBuilderTeam } from '@/lib/saved';
import { teamFromFragment, teamLink } from '@/lib/share';

interface UsageEntry {
  name: string; usage: number; types: string[];
  set: { species: string; item?: string; ability?: string; nature?: string; evs?: Partial<Record<StatKey, number>>; moves?: string[] };
  items: Array<[string, number]>; abilities: Array<[string, number]>; moves: Array<[string, number]>; teammates: Array<[string, number]>;
}
interface DexInfo { species: string[]; items: string[]; natures: string[]; stones: Record<string, string> }
interface SpeciesInfo { moves: string[]; abilities: string[]; types: string[] }

const STATS: StatKey[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const LABEL: Record<StatKey, string> = { hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed' };
const SLOTS = 6;

const blank = (): TeamSet => ({ species: '', evs: {}, moves: ['', '', '', ''] });
const pad = (team: TeamSet[]) => [...team, ...Array.from({ length: SLOTS }, blank)].slice(0, SLOTS).map(s => ({ ...s, moves: [...(s.moves ?? []), '', '', '', ''].slice(0, 4) }));
const clean = (team: TeamSet[]) => team.filter(s => s.species).map(s => ({ ...s, moves: s.moves.filter(Boolean) }));
const spTotal = (s: TeamSet) => STATS.reduce((a, k) => a + (s.evs[k] ?? 0), 0);

export default function BuilderPage() {
  const [format, setFormat] = useState(CURRENT_FORMAT.id);
  const [team, setTeam] = useState<TeamSet[]>(() => pad([]));
  const [active, setActive] = useState<number | null>(null);
  const [usage, setUsage] = useState<UsageEntry[]>([]);
  const [dex, setDex] = useState<DexInfo | null>(null);
  const [info, setInfo] = useState<Record<string, SpeciesInfo>>({});
  const [report, setReport] = useState<TeamReport | null>(null);
  const [checkedTeam, setCheckedTeam] = useState<TeamSet[]>([]);
  const [loading, setLoading] = useState(false);
  const [checkError, setCheckError] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');
  const [copied, setCopied] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [savedId, setSavedId] = useState<string | undefined>();
  const [savedFlash, setSavedFlash] = useState('');
  const reportRef = useRef<HTMLDivElement>(null);

  const [loaded, setLoaded] = useState(false);
  // A saved or shared team keeps its own regulation; an empty builder follows the live current one.
  const [ownFormat, setOwnFormat] = useState(false);
  useLiveCurrent(format, setFormat, loaded && !ownFormat);
  // Read the share link once: the hash is cleared below, and React may run this effect twice.
  const sharedRef = useRef<{ hash: string; stashed: boolean } | null>(null);
  useEffect(() => {
    sharedRef.current ??= { hash: window.location.hash, stashed: false };
    // A shared team link (#team=...) opens that team. Whatever was here and unsaved is kept in My teams.
    const shared = teamFromFragment(sharedRef.current.hash);
    const saved = shared ? null : localStorage.getItem(BUILDER_STORAGE);
    if (saved) {
      try {
        const j = JSON.parse(saved);
        if (j.team?.length) setTeam(pad(j.team));
        if (j.format) { setFormat(j.format); if (j.team?.some((s: TeamSet) => s.species)) setOwnFormat(true); }
        if (j.notes?.length) setNotes(j.notes);
        setName(j.name ?? ''); setSavedId(j.savedId);
      } catch { /* ignore */ }
    }
    if (shared) {
      if (!sharedRef.current.stashed) { stashBuilderTeam(BUILDER_STORAGE); sharedRef.current.stashed = true; }
      const f = new URLSearchParams(window.location.search).get('format');
      if (f) setFormat(f);
      setOwnFormat(true);
      setTeam(pad(shared)); setName(''); setSavedId(undefined);
      setNotes(['You opened a shared team. Save it to keep it in My teams.']);
      history.replaceState(null, '', window.location.pathname);
    }
    setLoaded(true);
  }, []);
  // Only persist after the saved team has been restored, or the first render would overwrite it.
  useEffect(() => { if (loaded) localStorage.setItem(BUILDER_STORAGE, JSON.stringify({ team: clean(team).length ? team : [], format, name, savedId })); }, [team, format, name, savedId, loaded]);
  useEffect(() => {
    fetch(`/api/usage?format=${format}`).then(r => r.json()).then(j => setUsage(j.mons ?? []));
    fetch(`/api/dex?format=${format}`).then(r => r.json()).then(setDex);
    setInfo({});
  }, [format]);

  // Learnable moves, abilities and types for every species on the team.
  const speciesKey = team.map(s => s.species).join('|');
  useEffect(() => {
    for (const sp of new Set(team.map(s => s.species).filter(Boolean))) {
      if (info[sp] || !dex?.species.includes(sp)) continue;
      setInfo(m => ({ ...m, [sp]: { moves: [], abilities: [], types: [] } }));
      fetch(`/api/dex?format=${format}&species=${encodeURIComponent(sp)}`).then(r => r.json()).then(j => {
        setInfo(m => ({ ...m, [sp]: { moves: j.moves ?? [], abilities: j.species?.abilities ?? [], types: j.species?.types ?? [] } }));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speciesKey, format, dex]);

  const usageFor = (sp: string) => usage.find(u => u.name === sp) ?? usage.find(u => u.name.split('-Mega')[0] === sp);
  const update = (i: number, patch: Partial<TeamSet>) => setTeam(t => t.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  function setFromUsage(sp: string): TeamSet {
    const u = usageFor(sp);
    if (!u) return { ...blank(), species: sp };
    const base = sp.replace(/-Mega(-[XYZ])?$/, '');
    // Item Clause: if a teammate already holds the usual item, take the next most common one.
    const held = new Set(team.filter(s => s.species && s.species !== base).map(s => s.item));
    const item = [u.set.item, ...u.items.map(([k]) => k)].find(k => k && !held.has(k));
    return {
      species: base, item, ability: u.set.ability, nature: u.set.nature, evs: u.set.evs ?? {},
      moves: [...(u.set.moves ?? []), '', '', '', ''].slice(0, 4),
    };
  }

  function addSpecies(sp: string) {
    const empty = team.findIndex(s => !s.species);
    if (empty < 0) return;
    const set = setFromUsage(sp);
    setTeam(t => t.map((s, i) => (i === empty ? set : s)));
  }

  function loadPaste() {
    const t = importTeam(importText);
    if (!t.length) { setImportError("That doesn't look like a Showdown team. Copy it from Showdown's teambuilder with Import/Export."); return; }
    setTeam(pad(t)); setSavedId(undefined); setName('');
    setActive(null); setShowImport(false); setImportText(''); setImportError(''); setReport(null);
  }

  async function check() {
    setLoading(true); setCheckError('');
    try {
      const cleaned = clean(team);
      const res = await fetch('/api/team', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ team: cleaned, format }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setReport(j.report); setCheckedTeam(cleaned);
      setTimeout(() => reportRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    } catch (e) { setCheckError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }

  const paste = useMemo(() => exportTeam(clean(team)), [team]);
  function save(asNew = false) {
    const id = saveTeam({ id: asNew ? undefined : savedId, name: name.trim() || defaultName(), format, team: clean(team) });
    setSavedId(id);
    if (!name.trim()) setName(defaultName());
    flash('Saved to My teams');
  }
  const defaultName = () => filled.slice(0, 2).map(s => s.species).join(' + ') + (filled.length > 2 ? ' team' : '');
  function flash(msg: string) { setSavedFlash(msg); setTimeout(() => setSavedFlash(''), 2000); }
  async function share() {
    await navigator.clipboard.writeText(teamLink(window.location.origin, clean(team), format));
    flash('Link copied: anyone who opens it gets this team');
  }

  async function copy() {
    await navigator.clipboard.writeText(paste);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const filled = team.filter(s => s.species);
  const partnerIdeas = useMemo(() => {
    const score = new Map<string, number>();
    for (const s of team) for (const [m, p] of usageFor(s.species)?.teammates ?? []) score.set(m, (score.get(m) ?? 0) + p);
    const have = new Set(team.map(s => s.species));
    return [...score.entries()].filter(([m]) => !have.has(m) && !have.has(m.split('-Mega')[0])).sort((a, b) => b[1] - a[1]).slice(0, 6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team, usage]);
  const draftHref = `/build?format=${format}&core=${encodeURIComponent(filled.map(s => s.species).join(','))}`;
  const typesOf = (sp: string) => info[sp]?.types.length ? info[sp].types : usageFor(sp)?.types ?? [];
  const megaCount = filled.filter(s => s.item && dex?.stones[s.item] === s.species).length;

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="mr-auto">
            <h1 className="display text-4xl">Team builder</h1>
            <Tip id="builder">Click a card to edit it. Picking a Pokémon fills in its most common set; the item box shows what it usually holds.</Tip>
            <p className="mt-1 text-muted">Six slots. Click one to edit it, then check the team against the meta.</p>
          </div>
          <div className="w-72"><label className="label" htmlFor="fmt">Format</label><FormatSelect id="fmt" value={format} onChange={setFormat} /></div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn" onClick={check} disabled={loading || !filled.length}>Check this team</button>
          <Link className="btn-ghost" href={draftHref}>{filled.length && filled.length < 6 ? 'Get suggestions for the rest' : 'Start a new draft'}</Link>
          <button className="btn-ghost" onClick={copy} disabled={!filled.length}>{copied ? 'Copied' : 'Copy for Showdown'}</button>
          <button className="btn-ghost" onClick={() => setShowImport(s => !s)} aria-expanded={showImport}>Paste a team</button>
          {loading && <Spinner label="Checking against the most used Pokémon" />}
          {checkError && <span className="text-sm text-bad">{checkError}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input max-w-xs !py-1.5" placeholder={filled.length ? defaultName() : 'Team name'} value={name} onChange={e => setName(e.target.value)} aria-label="Team name" maxLength={60} />
          <button className="btn-ghost" disabled={!filled.length} onClick={() => save()}>{savedId ? 'Save changes' : 'Save to My teams'}</button>
          {savedId && <button className="btn-ghost" disabled={!filled.length} onClick={() => save(true)}>Save as new</button>}
          <button className="btn-ghost" disabled={!filled.length} onClick={share}>Copy share link</button>
          <Link className="text-sm text-muted underline-offset-2 hover:text-ink hover:underline" href="/teams">My teams</Link>
          {savedFlash && <span className="text-sm text-good" role="status">{savedFlash}</span>}
        </div>
        {showImport && (
          <div className="max-w-2xl space-y-2">
            <label className="label" htmlFor="import">Showdown team (this replaces the current team)</label>
            <textarea id="import" className="input h-48 font-mono text-xs" value={importText} onChange={e => setImportText(e.target.value)}
              placeholder={'Incineroar @ Sitrus Berry\nAbility: Intimidate\n- Fake Out\n...'} />
            <div className="flex items-center gap-3">
              <button className="btn" disabled={!importText.trim()} onClick={loadPaste}>Load this team</button>
              {importError && <span className="text-sm text-bad">{importError}</span>}
            </div>
          </div>
        )}
        {notes.length > 0 && (
          <div className="flex max-w-3xl items-start gap-3 rounded-md border border-info/40 bg-info/5 p-3 text-sm">
            <ul className="flex-1 space-y-0.5">{notes.map(n => <li key={n}>{n}</li>)}</ul>
            <button className="text-muted hover:text-ink" aria-label="Dismiss" onClick={() => setNotes([])}>×</button>
          </div>
        )}
        {megaCount > 2 && <p className="text-sm text-warn">{megaCount} Mega Stones: only one Pokémon can Mega Evolve per game, so most teams bring one or two.</p>}
      </section>

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Team">
        {team.map((s, i) => (
          <li key={i}>
            <MemberCard set={s} types={typesOf(s.species)} onOpen={() => setActive(i)} slot={i + 1} />
          </li>
        ))}
      </ul>

      {partnerIdeas.length > 0 && filled.length < 6 && (
        <section className="space-y-2">
          <h2 className="heading text-lg">Often paired with this team</h2>
          <ul className="flex flex-wrap gap-2">
            {partnerIdeas.map(([m]) => (
              <li key={m}>
                <button className="chip gap-1.5 !py-1 transition-colors hover:border-accent" onClick={() => addSpecies(m)} title={`Add ${m} with its most common set`}>
                  <Sprite species={m} size={32} />{m}<span className="text-accent">+</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div ref={reportRef} className="scroll-mt-4">
        {report && <TeamReportView report={report} team={checkedTeam} onAdd={filled.length < 6 ? addSpecies : undefined} />}
      </div>

      {active !== null && (
        <Drawer onClose={() => setActive(null)} title={team[active].species || `Slot ${active + 1}`}
          onPrev={() => setActive(a => ((a ?? 0) + SLOTS - 1) % SLOTS)} onNext={() => setActive(a => ((a ?? 0) + 1) % SLOTS)}>
          <Editor
            set={team[active]} format={format} usage={usageFor(team[active].species)} dex={dex} info={info[team[active].species]} meta={usage}
            takenBy={Object.fromEntries(team.filter((s, i) => i !== active && s.item).map(s => [s.item!, s.species]))}
            onChange={patch => update(active, patch)}
            onUsePopular={sp => update(active, setFromUsage(sp))}
            onRemove={() => { update(active, blank()); setActive(null); }}
          />
        </Drawer>
      )}
    </div>
  );
}

function MemberCard({ set, types, onOpen, slot }: { set: TeamSet; types: string[]; onOpen: () => void; slot: number }) {
  if (!set.species) {
    return (
      <button onClick={onOpen} className="flex h-full min-h-40 w-full flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-line text-muted transition-colors hover:border-accent hover:text-ink">
        <span className="text-2xl leading-none text-accent" aria-hidden>+</span>
        <span className="text-sm">Add a Pokémon <span className="sr-only">to slot {slot}</span></span>
      </button>
    );
  }
  const moves = set.moves.filter(Boolean);
  const total = spTotal(set);
  return (
    <button onClick={onOpen} className="card lift flex h-full min-h-40 w-full gap-3 text-left hover:border-accent active:scale-[0.99]">
      <span className="flex shrink-0 flex-col items-center gap-1">
        <span key={set.species} className="hop relative inline-block">
          <Sprite species={set.species} size={72} />
          {set.item && <ItemIcon item={set.item} size={24} className="absolute -bottom-1 -right-1 rounded-full bg-panel ring-2 ring-panel" />}
        </span>
        <TypeChips types={types} size="xs" />
      </span>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block truncate font-semibold leading-tight">{set.species}</span>
        <span className="block truncate text-xs"><ItemLabel item={set.item} size={18} /></span>
        <span className="block truncate text-xs text-muted">{set.ability || 'No ability'}</span>
        <span className="block truncate text-[11px] tabular-nums text-muted" title="Nature and Stat Points">{spreadText(set) || 'No spread yet'}</span>
        <ul className="grid grid-cols-2 gap-x-2 text-xs">
          {[0, 1, 2, 3].map(i => <li key={i} className={`truncate ${moves[i] ? '' : 'text-muted'}`}>{moves[i] ? `· ${moves[i]}` : '· —'}</li>)}
        </ul>
        {(moves.length < 4 || total > MAX_SP_TOTAL) && (
          <span className="block text-[11px] text-warn">{total > MAX_SP_TOTAL ? `${total} of ${MAX_SP_TOTAL} Stat Points` : `${4 - moves.length} move${moves.length === 3 ? '' : 's'} to pick`}</span>
        )}
      </span>
    </button>
  );
}

function Drawer({ title, onClose, onPrev, onNext, children }: { title: string; onClose: () => void; onPrev: () => void; onNext: () => void; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-ink/30 motion-safe:animate-[fade-in_150ms_ease-out]" onClick={onClose} aria-hidden />
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Edit ${title}`}
        className="absolute inset-y-0 right-0 flex w-full flex-col bg-paper shadow-2xl outline-none sm:w-[34rem] motion-safe:animate-[slide-in_220ms_ease-out]">
        <header className="flex items-center gap-2 border-b border-line bg-panel px-4 py-3">
          <h2 className="heading mr-auto truncate text-xl">{title}</h2>
          <button className="btn-ghost !px-2 !py-1" onClick={onPrev} aria-label="Previous slot">‹</button>
          <button className="btn-ghost !px-2 !py-1" onClick={onNext} aria-label="Next slot">›</button>
          <button className="btn !px-3 !py-1" onClick={onClose}>Done</button>
        </header>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

function Editor({ set, format, usage: u, dex, info, meta, takenBy, onChange, onUsePopular, onRemove }: {
  set: TeamSet; format: string; usage: UsageEntry | undefined; dex: DexInfo | null; info: SpeciesInfo | undefined; meta: UsageEntry[];
  takenBy: Record<string, string>;
  onChange: (patch: Partial<TeamSet>) => void; onUsePopular: (sp: string) => void; onRemove: () => void;
}) {
  const total = spTotal(set);
  function addMove(m: string) {
    if (set.moves.includes(m)) return;
    const moves = [...set.moves];
    const slot = moves.findIndex(x => !x);
    if (slot < 0) return;
    moves[slot] = m;
    onChange({ moves });
  }
  const badMove = set.moves.filter(Boolean).some(m => info?.moves.length && !info.moves.includes(m));

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <label className="label" htmlFor="species">Pokémon</label>
          <div className="flex items-center gap-2">
            {set.species && <Sprite species={set.species} size={48} />}
            <input id="species" className="input" list="species-list" value={set.species} placeholder="Start typing a name" autoFocus={!set.species}
              onChange={e => onChange({ species: e.target.value })}
              onBlur={e => { const v = e.target.value; if (v && dex?.species.includes(v) && !set.moves.some(Boolean)) onUsePopular(v); }} />
          </div>
          <datalist id="species-list">{(dex?.species ?? []).map(s => <option key={s} value={s} />)}</datalist>
        </div>
        <button className="btn-ghost" disabled={!set.species || !u} onClick={() => onUsePopular(set.species)}>Use its most popular set</button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="item">Item</label>
          <ItemPicker id="item" value={set.item} onChange={item => onChange({ item: item || undefined })} species={set.species}
            common={u?.items ?? []} all={dex?.items ?? []} stones={dex?.stones} takenBy={takenBy} />
        </div>
        <div>
          <label className="label" htmlFor="ability">Ability</label>
          <select id="ability" className="input" value={set.ability ?? ''} onChange={e => onChange({ ability: e.target.value })}>
            <option value="" />
            {[...new Set([...(info?.abilities ?? []), ...(u?.abilities.map(([a]) => a) ?? []), set.ability ?? ''])].filter(Boolean).map(a => <option key={a}>{a}</option>)}
          </select>
        </div>
      </div>

      <div>
        <span className="label">Moves</span>
        <div className="grid gap-2 sm:grid-cols-2">
          {[0, 1, 2, 3].map(i => (
            <input key={i} aria-label={`Move ${i + 1}`} className="input" list="move-list" value={set.moves[i] ?? ''} onChange={e => { const m = [...set.moves]; m[i] = e.target.value; onChange({ moves: m }); }} />
          ))}
        </div>
        <datalist id="move-list">{[...new Set([...(u?.moves.map(([m]) => m) ?? []), ...(info?.moves ?? [])])].map(m => <option key={m} value={m} />)}</datalist>
        {badMove && <p className="mt-1 text-sm text-warn">{set.species} can&apos;t learn one of these moves (Champions move lists are approximated from Scarlet and Violet).</p>}
        {u && (
          <div className="mt-2 flex flex-wrap gap-1">
            {u.moves.map(([k, p]) => (
              <button key={k} className={`chip text-xs transition-colors hover:border-accent ${set.moves.includes(k) ? 'border-accent font-semibold' : ''}`} onClick={() => addMove(k)} disabled={set.moves.includes(k)}
                title={set.moves.includes(k) ? 'Already on the set' : 'Add to an empty move slot'}>
                {k} <span className="text-muted">{Math.round(Math.min(1, p) * 100)}%</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <details className="rounded-md border border-line p-3">
        <summary className="cursor-pointer text-sm font-medium">Nature and Stat Points <span className="font-normal text-muted">({total} of {MAX_SP_TOTAL} used)</span></summary>
        <div className="mt-3 space-y-3">
          <div className="max-w-xs">
            <label className="label" htmlFor="nature">Nature</label>
            <select id="nature" className="input" value={set.nature ?? ''} onChange={e => onChange({ nature: e.target.value })}>
              <option value="" />{(dex?.natures ?? []).map(n => <option key={n}>{n}</option>)}
            </select>
          </div>
          <div>
            <span className="label">Stat Points: {total} of {MAX_SP_TOTAL} used{total > MAX_SP_TOTAL && <span className="text-bad">, over the limit</span>}</span>
            <div className="grid grid-cols-3 gap-2">
              {STATS.map(k => (
                <label key={k} className="text-center text-xs text-muted">{LABEL[k]}
                  <input type="number" min={0} max={MAX_SP} step={1} className="input mt-0.5 text-center" value={set.evs[k] ?? 0}
                    onChange={e => onChange({ evs: { ...set.evs, [k]: Math.max(0, Math.min(MAX_SP, Number(e.target.value) || 0)) } })} />
                </label>
              ))}
            </div>
          </div>
        </div>
      </details>

      {set.species && <QuickCalc set={set} format={format} meta={meta} />}

      {set.species && (
        <button className="text-sm text-bad underline-offset-2 hover:underline" onClick={onRemove}>Remove {set.species}</button>
      )}
    </div>
  );
}
