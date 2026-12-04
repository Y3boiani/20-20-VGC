'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { TeamIdea } from '@/lib/llm/teamIdeas';
import { CURRENT_FORMAT, FORMATS } from '@/lib/formats';
import { useAiStatus } from '@/lib/hooks/useAiStatus';
import { BUILDER_STORAGE } from '@/lib/storage';
import { FormatSelect } from '@/components/FormatSelect';
import { AiSetupNote, Spinner, Sprite } from '@/components/ui';

export default function IdeasPage() {
  const [format, setFormat] = useState(CURRENT_FORMAT.id);
  const [brief, setBrief] = useState('');
  const [core, setCore] = useState<string[]>([]);
  const [ideas, setIdeas] = useState<TeamIdea[] | null>(null);
  const [source, setSource] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const ai = useAiStatus();

  // The builder links here with ?format=...&core=A,B to build around a started team.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const f = q.get('format');
    if (f && FORMATS.some(x => x.id === f)) setFormat(f);
    const c = q.get('core');
    if (c) setCore(c.split(',').map(s => s.trim()).filter(Boolean).slice(0, 5));
  }, []);

  async function suggest() {
    setLoading(true); setError(''); setIdeas(null);
    try {
      const res = await fetch('/api/ideas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format, brief, core }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setIdeas(j.ideas); setSource(j.usageSource);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }

  return (
    <div className="space-y-10">
      <section className="max-w-3xl space-y-4">
        <h1 className="display text-4xl">Team ideas</h1>
        <p className="text-muted">Complete teams built from what is winning in each format right now. Copy one straight into Showdown, or open it in the builder to make it yours.</p>
        <div className="grid gap-4 sm:grid-cols-[18rem_1fr]">
          <div><label className="label" htmlFor="fmt">Format</label><FormatSelect id="fmt" value={format} onChange={setFormat} /></div>
          <div>
            <label className="label" htmlFor="brief">What are you after? (optional)</label>
            <input id="brief" className="input" value={brief} onChange={e => setBrief(e.target.value)} maxLength={600}
              placeholder="e.g. Trick Room, easy to pilot, something with Kingambit" onKeyDown={e => { if (e.key === 'Enter' && ai?.configured && !loading) suggest(); }} />
          </div>
        </div>
        {core.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Building around</span>
            {core.map(c => (
              <span key={c} className="chip gap-1.5 !py-1"><Sprite species={c} size={28} />{c}
                <button aria-label={`Remove ${c}`} className="px-1 text-muted hover:text-ink" onClick={() => setCore(cs => cs.filter(x => x !== c))}>×</button>
              </span>
            ))}
          </div>
        )}
        {ai && !ai.configured && <AiSetupNote help={ai.help ?? ''} />}
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" disabled={loading || !ai?.configured} onClick={suggest}>{ideas ? 'Suggest different teams' : 'Suggest teams'}</button>
          {loading && <Spinner label="Building teams from the latest usage stats. This takes about 30 to 60 seconds." />}
          {error && <span className="max-w-prose text-sm text-bad">{error}</span>}
        </div>
      </section>

      {ideas && (
        <section className="space-y-8">
          {ideas.map((idea, i) => <IdeaCard key={i} idea={idea} format={format} />)}
          <p className="max-w-prose text-sm text-muted">
            Ideas are written by AI from {source || 'usage stats'}, then checked: every Pokémon, item, ability and move is confirmed legal for the format, and stat spreads use the most common ones. Treat them as starting points.
          </p>
        </section>
      )}
    </div>
  );
}

function IdeaCard({ idea, format }: { idea: TeamIdea; format: string }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);

  function openInBuilder() {
    const team = idea.team.map(s => ({ ...s, moves: [...s.moves, '', '', '', ''].slice(0, 4) }));
    localStorage.setItem(BUILDER_STORAGE, JSON.stringify({ team, format }));
    router.push('/builder');
  }
  async function copy() {
    await navigator.clipboard.writeText(idea.paste);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <article className="card space-y-5 !p-5">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="heading text-2xl">{idea.name}</h2>
          <span className="text-sm font-medium text-muted">{idea.style}</span>
        </div>
        <p className="max-w-prose leading-relaxed">{idea.summary}</p>
      </header>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {idea.team.map(s => (
          <li key={s.species} className="rounded-md bg-panel2 p-2 text-center">
            <Sprite species={s.species} size={64} />
            <div className="font-semibold leading-tight">{s.species}</div>
            <div className="text-xs text-muted">{s.item ?? 'No item'}</div>
            {idea.roles[s.species] && <div className="mt-1 text-xs">{idea.roles[s.species]}</div>}
          </li>
        ))}
      </ul>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <div>
            <h3 className="font-semibold">How it plays</h3>
            <p className="max-w-prose leading-relaxed text-muted">{idea.gamePlan}</p>
          </div>
          {idea.leads.length > 0 && (
            <div>
              <h3 className="font-semibold">Good leads</h3>
              <ul className="mt-1 space-y-2">
                {idea.leads.map((l, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm">
                    <span className="flex shrink-0">{l.pair.map(p => <Sprite key={p} species={p} size={36} />)}</span>
                    <span><span className="font-medium">{l.pair.join(' + ')}</span> <span className="text-muted">{l.when}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="space-y-3 text-sm">
          <h3 className="text-base font-semibold">Quick check</h3>
          <ul className="space-y-1.5">
            {idea.check.strengths.map((t, i) => <Finding key={`s${i}`} tone="bg-g-best" text={t} />)}
            {idea.check.warnings.map((t, i) => <Finding key={`w${i}`} tone="bg-g-inacc" text={t} />)}
          </ul>
          {idea.check.threats.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted">Watch out for</span>
              {idea.check.threats.map(t => <span key={t} className="chip !py-0.5"><Sprite species={t} size={24} />{t}</span>)}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn" onClick={openInBuilder}>Open in team builder</button>
        <button className="btn-ghost" onClick={copy}>{copied ? 'Copied' : 'Copy for Showdown'}</button>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted hover:text-ink">See the full sets</summary>
        <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-md bg-panel2 p-3 text-xs">{idea.paste}</pre>
      </details>
      {idea.fixes.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted hover:text-ink">What we fixed in the AI&apos;s draft ({idea.fixes.length})</summary>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-muted">{idea.fixes.map((f, i) => <li key={i}>{f}</li>)}</ul>
        </details>
      )}
    </article>
  );
}

function Finding({ tone, text }: { tone: string; text: string }) {
  return (
    <li className="flex items-baseline gap-2">
      <span className={`h-2.5 w-5 shrink-0 translate-y-px rounded-sm ${tone}`} aria-hidden />
      <span>{text}</span>
    </li>
  );
}
