'use client';
import { useState } from 'react';
import type { TeamReport } from '@/lib/team/analysis';
import type { TeamSet } from '@/lib/team/paste';
import type { TeamReview } from '@/lib/llm/teamReview';
import { useAiStatus } from '@/lib/hooks/useAiStatus';
import { AiSetupNote, Spinner, Sprite, TypeChip, TypeChips } from './ui';

const cellColor = (m: number) =>
  m === 0 ? 'bg-ink text-on-ink' : m >= 4 ? 'bg-g-blunder text-on-ink font-semibold' : m >= 2 ? 'bg-g-blunder/25' : m <= 0.25 ? 'bg-g-best/45' : m < 1 ? 'bg-g-best/20' : 'bg-transparent';
const cellText = (m: number) => (m === 1 ? '' : m === 0 ? '0' : m === 0.5 ? '½' : m === 0.25 ? '¼' : `${m}`);
const FINDING_TONE = { bad: 'bg-g-blunder', warn: 'bg-g-inacc', good: 'bg-g-best' } as const;
const FINDING_SR = { bad: 'Problem:', warn: 'Watch out:', good: 'Strength:' } as const;

export function TeamReportView({ report, team, onAdd }: { report: TeamReport; team: TeamSet[]; onAdd?: (species: string) => void }) {
  return (
    <div className="space-y-8">
      <h2 className="display text-3xl">How this team looks</h2>
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="space-y-6">
          <section>
            <h3 className="heading mb-2 text-lg">At a glance</h3>
            <ul className="space-y-1.5">
              {report.findings.map((f, i) => (
                <li key={i} className="flex items-baseline gap-2">
                  <span className={`h-2.5 w-5 shrink-0 translate-y-px rounded-sm ${FINDING_TONE[f.level]}`} aria-hidden />
                  <span className="sr-only">{FINDING_SR[f.level]}</span>
                  <span>{f.text}</span>
                </li>
              ))}
            </ul>
            {report.mix?.length > 0 && <ArchetypeBar mix={report.mix} />}
            {report.archetype.length > 0 && <p className="mt-2 text-sm text-muted">Tools: {report.archetype.join(', ')}.</p>}
          </section>

          {report.roles?.length > 0 && (
            <section>
              <h3 className="heading mb-2 text-lg">Role checklist</h3>
              <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
                {report.roles.map(r => (
                  <li key={r.id} className="flex items-start gap-2" title={r.hint}>
                    <span aria-hidden className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-bold ${r.by.length ? 'bg-good text-on-ink' : 'border border-line'}`}>{r.by.length ? '✓' : ''}</span>
                    <span><span className="font-medium">{r.label}</span><span className="sr-only">{r.by.length ? ': covered' : ': missing'}</span>{' '}
                      <span className="text-muted">{r.by.length ? r.by.join(', ') : `none (${r.hint})`}</span></span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {report.threats.length > 0 && (
            <section>
              <h3 className="heading mb-2 text-lg">Biggest threats</h3>
              <ul className="space-y-2">
                {report.threats.slice(0, 4).map(t => (
                  <li key={t.species} className="flex items-center gap-3">
                    <Sprite species={t.species} size={48} />
                    <div className="text-sm">
                      <div className="font-semibold">{t.species}</div>
                      <div className="text-muted">
                        {t.ohkos > 0 ? `Can knock out ${t.ohkos} of your Pokémon in one hit. ` : 'Hits your team hard. '}
                        {t.answer && t.answer.ko >= 0.5 ? `${t.answer.by}'s ${t.answer.move} can knock it out.` : t.answer ? `Your best hit is ${t.answer.by}'s ${t.answer.move} (${t.answer.range}).` : 'Nothing on your team hurts it much.'}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {report.suggestions.length > 0 && (
            <section>
              <h3 className="heading mb-2 text-lg">Pokémon that would help</h3>
              <ul className="space-y-2">
                {report.suggestions.map(s => (
                  <li key={s.species} className="flex items-center gap-3 text-sm">
                    <Sprite species={s.species} size={40} />
                    <div className="flex-1"><div className="font-semibold">{s.species}</div><div className="text-muted first-letter:uppercase">{s.reason}</div></div>
                    {onAdd && <button className="btn-ghost !py-1" onClick={() => onAdd(s.species)}>Add</button>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <CoachRead report={report} team={team} />
      </div>

      {(report.combos?.length > 0 || report.pairs?.length > 0) && <Synergies report={report} />}
      {report.meta[0]?.hitBy && <MatchupGrid report={report} />}
      {report.speed?.length > 0 && <SpeedBenchmarks report={report} />}

      <section className="space-y-2">
        <h3 className="heading text-lg">The details</h3>
        <details className="card">
          <summary className="cursor-pointer font-medium">Stats and speed at level 50</summary>
          <div className="relative mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted"><tr><th className="text-left">Pokémon</th><th>HP</th><th>Atk</th><th>Def</th><th>SpA</th><th>SpD</th><th>Speed</th><th>Speed in Tailwind</th></tr></thead>
              <tbody>
                {report.members.map(m => (
                  <tr key={m.species} className="border-t border-line">
                    <td className="py-1"><span className="flex items-center gap-1.5"><Sprite species={m.species} size={32} /><span>{m.species}<span className="block"><TypeChips types={m.types} size="xs" /></span></span></span></td>
                    {(['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const).map(s => <td key={s} className="text-center tabular-nums">{m.stats[s]}</td>)}
                    <td className="text-center tabular-nums text-muted">{m.speed.tailwind}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details className="card">
          <summary className="cursor-pointer font-medium">Type chart: which attacks hurt which Pokémon</summary>
          <p className="mt-2 text-sm text-muted">Red means that attack type does extra damage, green means reduced, dark means no effect.</p>
          <div className="relative mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr><th className="text-left text-muted">Attack type</th>{report.members.map(m => <th key={m.species}><Sprite species={m.species} size={28} /></th>)}<th className="text-muted">Weak</th><th className="text-muted">Resist</th></tr></thead>
              <tbody>
                {report.defense.map(r => (
                  <tr key={r.type} className="border-t border-line/50">
                    <td className="py-0.5 pr-2"><TypeChip type={r.type} /></td>
                    {r.perMember.map((m, i) => <td key={i} className={`text-center ${cellColor(m)}`}>{cellText(m)}</td>)}
                    <td className={`text-center ${r.weak >= 3 ? 'font-bold text-bad' : ''}`}>{r.weak}</td>
                    <td className="text-center">{r.resist + r.immune}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details className="card">
          <summary className="cursor-pointer font-medium">Against the {report.meta.length} most used Pokémon</summary>
          <p className="mt-2 text-sm text-muted">Each on its most common set. &ldquo;Your best hit&rdquo; is your strongest attack on it; the numbers are its strongest hit on each of your Pokémon, as % of their HP.</p>
          <div className="relative mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-muted"><tr><th className="text-left">Pokémon</th><th className="text-left">Your best hit</th>{report.members.map(m => <th key={m.species}><Sprite species={m.species} size={28} /></th>)}<th className="text-left">Speed</th></tr></thead>
              <tbody>
                {report.meta.map(row => (
                  <tr key={row.species} className={`border-t border-line/50 ${report.threats.some(t => t.species === row.species) ? 'bg-g-blunder/8' : ''}`}>
                    <td className="py-1" title={row.set}><Sprite species={row.species} size={28} /> {row.species} <span className="text-muted">{(row.usage * 100).toFixed(1)}%</span></td>
                    <td>{row.answer ? <span>{row.answer.by} {row.answer.move} <span className="text-muted">{row.answer.range}</span>{row.answer.ko >= 0.5 && <span className="text-good"> knocks out</span>}</span> : <span className="text-bad">none</span>}</td>
                    {row.threatTo.map(t => (
                      <td key={t.to} className={`text-center tabular-nums ${t.ko >= 0.5 ? 'bg-g-blunder/35 font-semibold' : t.maxPct >= 50 ? 'bg-g-blunder/12' : ''}`} title={t.move}>{t.maxPct}</td>
                    ))}
                    <td className="text-muted">{row.speedVs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>
    </div>
  );
}

const pctOf = (x: number) => `${Math.round(x * 100)}%`;

/** Top 12 meta Pokémon against each member: how hard each side hits the other. */
const MIX_TONE = ['bg-info', 'bg-info/60', 'bg-info/35', 'bg-info/20'];

/** The archetype mix as one stacked bar with a legend. */
function ArchetypeBar({ mix }: { mix: TeamReport['mix'] }) {
  return (
    <div className="mt-4 space-y-1.5">
      <div className="flex items-baseline justify-between text-sm"><span className="font-medium">Archetype</span><span className="text-muted">{mix[0].label}{mix[0].share < 0.6 && mix[1] ? ` with ${mix[1].label}` : ''}</span></div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-panel2" role="img" aria-label={mix.map(m => `${m.label} ${Math.round(m.share * 100)}%`).join(', ')}>
        {mix.map((m, i) => <span key={m.id} className={`${MIX_TONE[i] ?? MIX_TONE[3]} h-full`} style={{ width: `${m.share * 100}%` }} />)}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
        {mix.map((m, i) => (
          <li key={m.id} className="flex items-center gap-1.5" title={m.why}>
            <span aria-hidden className={`h-2 w-2 rounded-full ${MIX_TONE[i] ?? MIX_TONE[3]}`} />
            <span className="font-medium text-ink">{m.label}</span> {Math.round(m.share * 100)}%
          </li>
        ))}
      </ul>
    </div>
  );
}

const STRENGTH_LABEL = { 3: 'Core plan', 2: 'Strong', 1: 'Bonus' } as const;

/** "Why these work together": mechanic combos with a one-line why, then pairs players favour. */
function Synergies({ report }: { report: TeamReport }) {
  const [all, setAll] = useState(false);
  const combos = all ? report.combos : report.combos.slice(0, 6);
  return (
    <section className="space-y-3">
      <div>
        <h3 className="heading text-lg">Why these work together</h3>
        <p className="text-sm text-muted">Combos come from how the moves and abilities interact, not from what&apos;s popular.</p>
      </div>
      {report.combos.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {combos.map((c, i) => (
            <li key={i} className="card space-y-2 !p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex -space-x-2">{c.members.slice(0, 4).map(m => <Sprite key={m} species={m} size={40} />)}</div>
                <span className="text-[11px] font-medium text-info">{STRENGTH_LABEL[c.strength]}</span>
              </div>
              <div className="font-semibold leading-tight">{c.title}</div>
              <p className="text-sm leading-snug text-muted">{c.why}</p>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">No move or ability combos found yet. Redirection, weather, Trick Room or a spread move your partner is immune to would add some.</p>}
      {report.combos.length > 6 && <button className="btn-ghost !py-1 text-sm" onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show all ${report.combos.length}`}</button>}
      {report.pairs.length > 0 && (
        <div className="text-sm">
          <div className="font-medium">Often paired on the ladder</div>
          <ul className="mt-1 space-y-0.5 text-muted">{report.pairs.slice(0, 4).map(p => <li key={p.a + p.b}>{p.text}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

function MatchupGrid({ report }: { report: TeamReport }) {
  const rows = report.meta.slice(0, 12);
  const tone = (dealt: { pct: number; ko: number }, taken: { maxPct: number; ko: number }) => {
    const win = dealt.ko >= 0.5 || dealt.pct >= 50;
    const lose = taken.ko >= 0.5 || taken.maxPct >= 50;
    return win && !lose ? 'bg-g-best/25' : lose && !win ? 'bg-g-blunder/25' : win && lose ? 'bg-g-inacc/20' : '';
  };
  return (
    <section className="space-y-2">
      <h3 className="heading text-lg">Matchups against the top 12</h3>
      <p className="max-w-prose text-sm text-muted">
        Each cell is one of your Pokémon against one meta Pokémon on its most common set: <strong className="text-ink">your best hit</strong> on it, then <span>its best hit on you</span>, as % of HP.
        Green: you hit it hard and it doesn&apos;t. Red: the reverse. Yellow: you trade hits.
      </p>
      <div className="card relative overflow-x-auto !p-2">
        <table className="w-full min-w-[36rem] text-xs">
          <thead><tr><th className="text-left text-muted">vs</th>{report.members.map(m => <th key={m.species} className="font-normal"><Sprite species={m.species} size={32} /><span className="sr-only">{m.species}</span></th>)}</tr></thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.species} className="border-t border-line/50">
                <td className="whitespace-nowrap py-1 pr-2"><span className="inline-flex items-center gap-1"><Sprite species={row.species} size={28} />{row.species} <span className="text-muted">{pctOf(row.usage)}</span></span></td>
                {row.hitBy.map((h, i) => {
                  const t = row.threatTo[i];
                  return (
                    <td key={i} className={`text-center tabular-nums ${tone(h, t)}`}
                      title={`${h.by}${h.move ? `'s ${h.move}: ${h.pct}%${h.ko >= 0.5 ? ' (likely KO)' : ''}` : ': no damaging move'}
${row.species}${t.move ? `'s ${t.move}: ${t.maxPct}%${t.ko >= 0.5 ? ' (likely KO)' : ''}` : ': no damaging move'}`}>
                      <span className="font-semibold">{h.pct}{h.ko >= 0.5 && '✕'}</span>
                      <span className="text-muted"> / {t.maxPct}{t.ko >= 0.5 && '✕'}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">✕ marks a likely knockout in one hit. Hover a cell for the moves.</p>
    </section>
  );
}

/** Each member's Speed against the meta's common Speeds. */
function SpeedBenchmarks({ report }: { report: TeamReport }) {
  return (
    <section className="space-y-2">
      <h3 className="heading text-lg">Speed benchmarks</h3>
      <p className="max-w-prose text-sm text-muted">How much of the meta (weighted by usage, each on its most common spread) each of your Pokémon moves before.</p>
      <ul className="card space-y-3">
        {report.speed.map(s => (
          <li key={s.species} className="grid items-center gap-x-3 gap-y-1 text-sm sm:grid-cols-[12rem_1fr]">
            <span className="flex items-center gap-2"><Sprite species={s.species} size={32} /><span className="font-medium">{s.species}</span><span className="ml-auto tabular-nums text-muted">{s.spe}</span></span>
            <div className="space-y-1">
              <div className="flex items-center gap-2" title={`Outspeeds ${pctOf(s.beats)} of the meta`}>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-panel2"><div className="h-full rounded-full bg-info" style={{ width: pctOf(s.beats) }} /></div>
                <span className="w-10 text-right tabular-nums">{pctOf(s.beats)}</span>
              </div>
              <p className="text-xs text-muted">
                {pctOf(s.beatsTailwind)} in Tailwind · {pctOf(s.beatsTrickRoom)} first in Trick Room
                {s.below && <> · just faster than {s.below.species} ({s.below.spe})</>}
                {s.above && <> · just slower than {s.above.species} ({s.above.spe})</>}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CoachRead({ report, team }: { report: TeamReport; team: TeamSet[] }) {
  const ai = useAiStatus();
  const [review, setReview] = useState<TeamReview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function ask() {
    setLoading(true); setError('');
    try {
      const res = await fetch('/api/team-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ team, report }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setReview(j.review);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }

  return (
    <section className="card space-y-4 self-start !p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="heading text-lg">Coach&apos;s read</h3>
        {ai?.configured && <button className="btn-ghost" disabled={loading} onClick={ask}>{review ? 'Ask again' : 'Get a coach’s read'}</button>}
      </div>
      {ai && !ai.configured && <AiSetupNote help={ai.help ?? ''} />}
      {loading && <Spinner label="Reading your team" />}
      {error && <p className="text-sm text-bad">{error}</p>}
      {!review && ai?.configured && !loading && <p className="text-sm text-muted">An AI coach explains the checks above in plain words: how to play the team, what to lead with, and what to change.</p>}
      {review && (
        <div className="space-y-4">
          <p className="text-lg leading-snug">{review.verdict}</p>
          <div><h4 className="font-semibold">How to win with it</h4><p className="leading-relaxed text-muted">{review.gamePlan}</p></div>
          {review.leads.length > 0 && (
            <div>
              <h4 className="font-semibold">Leads to try</h4>
              <ul className="mt-1 space-y-2 text-sm">
                {review.leads.map((l, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span className="flex shrink-0">{l.pair.map(p => <Sprite key={p} species={p} size={36} />)}</span>
                    <span><span className="font-medium">{l.pair.join(' + ')}:</span> <span className="text-muted">{l.why}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {review.watchOut.length > 0 && (
            <div>
              <h4 className="font-semibold">Playing around threats</h4>
              <ul className="mt-1 space-y-1 text-sm">{review.watchOut.map((w, i) => <li key={i}><span className="font-medium">{w.threat}:</span> <span className="text-muted">{w.plan}</span></li>)}</ul>
            </div>
          )}
          {review.tweaks.length > 0 && (
            <div>
              <h4 className="font-semibold">Changes worth trying</h4>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">{review.tweaks.map((t, i) => <li key={i}>{t}</li>)}</ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
