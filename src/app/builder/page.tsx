'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { TeamReport } from '@/lib/team/analysis';
import { CURRENT_FORMAT, FORMATS } from '@/lib/formats';
import { exportTeam, importTeam, type StatKey, type TeamSet } from '@/lib/team/paste';
import { BUILDER_STORAGE } from '@/lib/storage';
import { FormatSelect } from '@/components/FormatSelect';
import { TeamReportView } from '@/components/TeamReportView';
import { Spinner, Sprite } from '@/components/ui';

interface UsageEntry {
  name: string; usage: number; types: string[];
  set: { species: string; item?: string; ability?: string; nature?: string; evs?: Partial<Record<StatKey, number>>; moves?: string[]; teraType?: string };
  items: Array<[string, number]>; abilities: Array<[string, number]>; moves: Array<[string, number]>; teammates: Array<[string, number]>;
}
interface DexInfo { species: string[]; items: string[]; natures: string[] }

const STATS: StatKey[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const LABEL: Record<StatKey, string> = { hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed' };

const blank = (): TeamSet => ({ species: '', evs: {}, moves: ['', '', '', ''] });
const clean = (team: TeamSet[]) => team.filter(s => s.species).map(s => ({ ...s, moves: s.moves.filter(Boolean) }));

export default function BuilderPage() {
  const [format, setFormat] = useState(CURRENT_FORMAT.id);
  const [team, setTeam] = useState<TeamSet[]>([blank()]);
  const [active, setActive] = useState(0);
  const [usage, setUsage] = useState<UsageEntry[]>([]);
  const [dex, setDex] = useState<DexInfo | null>(null);
  const [learn, setLearn] = useState<Record<string, string[]>>({});
  const [abilities, setAbilities] = useState<Record<string, string[]>>({});
  const [report, setReport] = useState<TeamReport | null>(null);
  const [checkedTeam, setCheckedTeam] = useState<TeamSet[]>([]);
  const [loading, setLoading] = useState(false);
  const [checkError, setCheckError] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');
  const [copied, setCopied] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  const fmt = FORMATS.find(f => f.id === format)!;
  const maxStat = fmt.champions ? 32 : 252;
  const maxTotal = fmt.champions ? 66 : 510;
  const statName = fmt.champions ? 'Stat Points' : 'EVs';

  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem(BUILDER_STORAGE);
    if (saved) {
      try { const j = JSON.parse(saved); setTeam(j.team?.length ? j.team : [blank()]); if (j.format) setFormat(j.format); } catch { /* ignore */ }
    }
    setLoaded(true);
  }, []);
  // Only persist after the saved team has been restored, or the first render would overwrite it.
  useEffect(() => { if (loaded) localStorage.setItem(BUILDER_STORAGE, JSON.stringify({ team, format })); }, [team, format, loaded]);
  useEffect(() => {
    fetch(`/api/usage?format=${format}`).then(r => r.json()).then(j => setUsage(j.mons ?? []));
    fetch(`/api/dex?format=${format}`).then(r => r.json()).then(setDex);
    setLearn({}); setAbilities({});
  }, [format]);

  const cur = team[active];
  useEffect(() => {
    const sp = cur?.species;
    if (!sp || learn[sp]) return;
    fetch(`/api/dex?format=${format}&species=${encodeURIComponent(sp)}`).then(r => r.json()).then(j => {
      setLearn(l => ({ ...l, [sp]: j.moves ?? [] }));
      if (j.species) setAbilities(a => ({ ...a, [sp]: j.species.abilities }));
    });
  }, [cur?.species, format, learn]);

  const usageFor = (sp: string) => usage.find(u => u.name === sp) ?? usage.find(u => u.name.split('-Mega')[0] === sp);
  const update = (patch: Partial<TeamSet>) => setTeam(t => t.map((s, i) => (i === active ? { ...s, ...patch } : s)));

  function setFromUsage(sp: string): TeamSet {
    const u = usageFor(sp);
    if (!u) return { ...blank(), species: sp };
    const base = sp.replace(/-Mega(-[XYZ])?$/, '');
    return {
      species: base, item: u.set.item, ability: u.set.ability, nature: u.set.nature, evs: u.set.evs ?? {},
      moves: [...(u.set.moves ?? []), '', '', '', ''].slice(0, 4), teraType: fmt.champions ? undefined : u.set.teraType,
    };
  }

  function addSpecies(sp: string) {
    if (team.filter(s => s.species).length >= 6) return;
    const set = setFromUsage(sp);
    // Fill an empty slot if there is one, otherwise append.
    const empty = team.findIndex(s => !s.species);
    if (empty >= 0) { setTeam(t => t.map((s, i) => (i === empty ? set : s))); setActive(empty); }
    else { setTeam(t => [...t, set]); setActive(team.length); }
  }

  function addMove(m: string) {
    if (!cur || cur.moves.includes(m)) return;
    const moves = [...cur.moves];
    const slot = moves.findIndex(x => !x);
    if (slot < 0) return;
    moves[slot] = m;
    update({ moves });
  }

  function loadPaste() {
    const t = importTeam(importText);
    if (!t.length) { setImportError("That doesn't look like a Showdown team. Copy it from Showdown's teambuilder with Import/Export."); return; }
    setTeam(t.slice(0, 6).map(s => ({ ...s, moves: [...s.moves, '', '', '', ''].slice(0, 4) })));
    setActive(0); setShowImport(false); setImportText(''); setImportError(''); setReport(null);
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

  async function copy() {
    await navigator.clipboard.writeText(paste);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const paste = useMemo(() => exportTeam(clean(team), fmt.champions), [team, fmt.champions]);
  const filled = team.filter(s => s.species);
  const total = STATS.reduce((a, k) => a + (cur?.evs[k] ?? 0), 0);
  const u = cur?.species ? usageFor(cur.species) : undefined;
  const partnerIdeas = useMemo(() => {
    const score = new Map<string, number>();
    for (const s of team) for (const [m, p] of usageFor(s.species)?.teammates ?? []) score.set(m, (score.get(m) ?? 0) + p);
    const have = new Set(team.map(s => s.species));
    return [...score.entries()].filter(([m]) => !have.has(m) && !have.has(m.split('-Mega')[0])).sort((a, b) => b[1] - a[1]).slice(0, 6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team, usage]);
  const ideasHref = `/ideas?format=${format}&core=${encodeURIComponent(filled.map(s => s.species).join(','))}`;

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="mr-auto">
            <h1 className="display text-4xl">Team builder</h1>
            <p className="mt-1 text-muted">Pick up to six Pokémon. Start from a popular set, then tweak.</p>
          </div>
          <div className="w-72"><label className="label" htmlFor="fmt">Format</label><FormatSelect id="fmt" value={format} onChange={setFormat} /></div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn" onClick={check} disabled={loading || !filled.length}>Check this team</button>
          <Link className="btn-ghost" href={ideasHref}>{filled.length ? 'Finish it with team ideas' : 'Get team ideas'}</Link>
          <button className="btn-ghost" onClick={copy} disabled={!filled.length}>{copied ? 'Copied' : 'Copy for Showdown'}</button>
          <button className="btn-ghost" onClick={() => setShowImport(s => !s)} aria-expanded={showImport}>Paste a team</button>
          {loading && <Spinner label="Checking against the most used Pokémon" />}
          {checkError && <span className="text-sm text-bad">{checkError}</span>}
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
      </section>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Team members">
        {team.map((s, i) => (
          <button key={i} role="tab" aria-selected={i === active} onClick={() => setActive(i)}
            className={`card flex w-36 items-center gap-2 !p-2 ${i === active ? '!border-2 !border-ink' : 'hover:border-ink'}`}>
            {s.species ? <Sprite species={s.species} /> : <span className="h-10 w-10" />}
            <span className="truncate text-sm">{s.species || 'Empty'}</span>
          </button>
        ))}
        {team.length < 6 && <button className="card w-36 !p-2 text-sm text-muted hover:border-ink" onClick={() => { setTeam(t => [...t, blank()]); setActive(team.length); }}>+ Add a Pokémon</button>}
      </div>

      {cur && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="card space-y-4 lg:col-span-2">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <div>
                <label className="label" htmlFor="species">Pokémon</label>
                <input id="species" className="input" list="species-list" value={cur.species} placeholder="Start typing a name" onChange={e => update({ species: e.target.value })}
                  onBlur={e => { const v = e.target.value; if (v && usageFor(v) && !cur.moves.some(Boolean)) update(setFromUsage(v)); }} />
                <datalist id="species-list">{(dex?.species ?? []).map(s => <option key={s} value={s} />)}</datalist>
              </div>
              <button className="btn-ghost" disabled={!cur.species || !usageFor(cur.species)} onClick={() => update(setFromUsage(cur.species))}>Use its most popular set</button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="item">Item</label>
                <input id="item" className="input" list="item-list" value={cur.item ?? ''} onChange={e => update({ item: e.target.value })} />
                <datalist id="item-list">{[...(u?.items.map(([i]) => i) ?? []), ...(dex?.items ?? [])].map((s, i) => <option key={`${s}${i}`} value={s} />)}</datalist>
              </div>
              <div>
                <label className="label" htmlFor="ability">Ability</label>
                <select id="ability" className="input" value={cur.ability ?? ''} onChange={e => update({ ability: e.target.value })}>
                  <option value="" />
                  {[...new Set([...(abilities[cur.species] ?? []), ...(u?.abilities.map(([a]) => a) ?? []), cur.ability ?? ''])].filter(Boolean).map(a => <option key={a}>{a}</option>)}
                </select>
              </div>
            </div>

            <div>
              <span className="label">Moves</span>
              <div className="grid gap-2 sm:grid-cols-2">
                {[0, 1, 2, 3].map(i => (
                  <input key={i} aria-label={`Move ${i + 1}`} className="input" list="move-list" value={cur.moves[i] ?? ''} onChange={e => { const m = [...cur.moves]; m[i] = e.target.value; update({ moves: m }); }} />
                ))}
              </div>
              <datalist id="move-list">{[...new Set([...(u?.moves.map(([m]) => m) ?? []), ...(learn[cur.species] ?? [])])].map(m => <option key={m} value={m} />)}</datalist>
              {cur.moves.filter(Boolean).some(m => learn[cur.species]?.length && !learn[cur.species].includes(m)) && (
                <p className="mt-1 text-sm text-warn">{cur.species} can&apos;t learn one of these moves{fmt.champions ? ' (Champions move lists are approximated from Scarlet and Violet)' : ''}.</p>
              )}
            </div>

            {!fmt.champions && fmt.gimmicks.includes('tera') && (
              <div className="max-w-xs"><label className="label" htmlFor="tera">Tera type</label><input id="tera" className="input" value={cur.teraType ?? ''} onChange={e => update({ teraType: e.target.value })} /></div>
            )}

            <details className="rounded-md border border-line p-3">
              <summary className="cursor-pointer text-sm font-medium">Nature and {statName} <span className="font-normal text-muted">(advanced; the popular set fills these in)</span></summary>
              <div className="mt-3 space-y-3">
                <div className="max-w-xs">
                  <label className="label" htmlFor="nature">Nature</label>
                  <select id="nature" className="input" value={cur.nature ?? ''} onChange={e => update({ nature: e.target.value })}>
                    <option value="" />{(dex?.natures ?? []).map(n => <option key={n}>{n}</option>)}
                  </select>
                </div>
                <div>
                  <span className="label">{statName}: {total} of {maxTotal} used{total > maxTotal && <span className="text-bad">, over the limit</span>}</span>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {STATS.map(k => (
                      <label key={k} className="text-center text-xs text-muted">{LABEL[k]}
                        <input type="number" min={0} max={maxStat} step={fmt.champions ? 1 : 4} className="input mt-0.5 text-center" value={cur.evs[k] ?? 0}
                          onChange={e => update({ evs: { ...cur.evs, [k]: Math.max(0, Math.min(maxStat, Number(e.target.value) || 0)) } })} />
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </details>

            <button className="text-sm text-bad underline-offset-2 hover:underline" onClick={() => { setTeam(t => (t.length > 1 ? t.filter((_, i) => i !== active) : [blank()])); setActive(0); }}>
              Remove {cur.species || 'this slot'}
            </button>
          </div>

          <div className="space-y-6">
            {u && (
              <div className="text-sm">
                <h2 className="heading mb-2 text-lg">Popular on {cur.species}</h2>
                <p className="mb-1 text-muted">Items (tap to use)</p>
                <div className="mb-3 flex flex-wrap gap-1">{u.items.map(([k, p]) => <button key={k} className="chip hover:border-ink" onClick={() => update({ item: k })}>{k} {Math.round(p * 100)}%</button>)}</div>
                <p className="mb-1 text-muted">Moves (tap to add)</p>
                <div className="flex flex-wrap gap-1">{u.moves.map(([k, p]) => (
                  <button key={k} className={`chip hover:border-ink ${cur.moves.includes(k) ? 'border-ink font-semibold' : ''}`} onClick={() => addMove(k)} disabled={cur.moves.includes(k)}>
                    {k} {Math.round(Math.min(1, p) * 100)}%
                  </button>
                ))}</div>
              </div>
            )}
            <div className="text-sm">
              <h2 className="heading mb-2 text-lg">Often paired with this team</h2>
              {!partnerIdeas.length && <p className="text-muted">Add a Pokémon to see who usually teams up with it.</p>}
              <ul className="space-y-1">
                {partnerIdeas.map(([m]) => (
                  <li key={m} className="flex items-center gap-2"><Sprite species={m} size={32} /><span className="flex-1">{m}</span>
                    <button className="btn-ghost !py-1" disabled={filled.length >= 6} onClick={() => addSpecies(m)}>Add</button></li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      <div ref={reportRef} className="scroll-mt-4">
        {report && <TeamReportView report={report} team={checkedTeam} onAdd={filled.length < 6 ? addSpecies : undefined} />}
      </div>
    </div>
  );
}
