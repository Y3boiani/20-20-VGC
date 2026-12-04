'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { TeamIdea } from '@/lib/llm/teamIdeas';
import { BUILDER_STORAGE } from '@/lib/storage';
import { openInBuilder as putInBuilder } from '@/lib/saved';
import { Sprite } from './ui';
import { ItemIcon } from './ItemIcon';

/** One AI-drafted team: members, game plan, leads, a quick check, and buttons to use it. */
export function IdeaCard({ idea, format }: { idea: TeamIdea; format: string }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);

  function openInBuilder() {
    putInBuilder(BUILDER_STORAGE, idea.team, format, { name: idea.name });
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
            <div className="relative inline-block">
              <Sprite species={s.species} size={64} />
              {s.item && <ItemIcon item={s.item} size={24} className="absolute -bottom-1 -right-2 rounded-full bg-panel ring-2 ring-panel" />}
            </div>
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
