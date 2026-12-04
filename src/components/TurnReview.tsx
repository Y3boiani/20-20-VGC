'use client';
import { useState } from 'react';
import type { CardMon, PlayCard, TurnAnalysis } from '@/lib/engine/analyze';
import {
  capitalize, cost, effect, foeSentence, gapWord, goodLine, keyTurnLine, plainAction, speedWords, whyLine,
} from '@/lib/plain';
import { Bar, GradeBadge, Sprite, Verdict } from './ui';

export type ReviewView = 'simple' | 'detailed';

const num = (v: number | null) => (v === null ? '' : `Engine value: ${v > 0 ? '+' : ''}${v.toFixed(2)} (1% HP on an even board = 0.01)`);

// ---------------------------------------------------------------------------------------------
// HP bars and play cards
// ---------------------------------------------------------------------------------------------

function hpColour(hp: number) {
  return hp > 50 ? 'bg-g-best' : hp > 20 ? 'bg-g-inacc' : 'bg-g-blunder';
}

/** Expected HP after the turn: solid = very likely left, faded = might be lost too. */
export function HpBar({ m }: { m: CardMon }) {
  const after = Math.max(0, m.hp - m.maybe);
  const maybeSeg = Math.max(0, m.maybe - m.sure);
  const likely = Math.max(0, m.hp - m.mean);
  const ko = m.ko >= 0.6 ? "KO'd" : m.ko >= 0.25 ? "maybe KO'd" : `${Math.round(likely)}%`;
  const title = `${m.species}: ${m.hp}% now, likely ${Math.round(likely)}% after${m.maybe > m.sure ? ` (${Math.max(0, m.hp - m.maybe)}–${Math.max(0, m.hp - m.sure)}%)` : ''}. Knock-out chance ${Math.round(m.ko * 100)}%.`;
  return (
    <div className="grid grid-cols-[1.75rem_6.5rem_1fr_4.75rem] items-center gap-2 text-sm" title={title}>
      <Sprite species={m.species} size={28} />
      <span className="truncate">{m.species}</span>
      <div className="relative h-2.5 overflow-hidden rounded-sm bg-panel2" aria-hidden>
        <div className={`absolute inset-y-0 left-0 ${hpColour(after)}`} style={{ width: `${after}%` }} />
        <div className={`absolute inset-y-0 ${hpColour(after)} opacity-35`} style={{ left: `${after}%`, width: `${maybeSeg}%` }} />
      </div>
      <span className={`text-right text-xs tabular-nums ${m.ko >= 0.25 ? 'font-semibold text-bad' : 'text-muted'}`}>{ko}</span>
    </div>
  );
}

export function PlayCardView({ title, card, accent }: { title: string; card: PlayCard; accent?: boolean }) {
  const mine = card.mons.filter(m => m.mine), theirs = card.mons.filter(m => !m.mine);
  return (
    <div className={`space-y-3 rounded-md p-3 ${accent ? 'bg-panel2 ring-2 ring-accent' : 'bg-panel2'}`} title={num(card.ev)}>
      <div className="text-sm font-semibold text-muted">{title}</div>
      <ul className="space-y-0.5">
        {card.moves.map((m, i) => <li key={i}><span className="font-medium">{m.species}:</span> {plainAction(m.action)}</li>)}
      </ul>
      <div className="space-y-1">
        <div className="text-xs text-muted">Your side after the turn</div>
        {mine.map(m => <HpBar key={m.key} m={m} />)}
        <div className="pt-1 text-xs text-muted">Their side</div>
        {theirs.map(m => <HpBar key={m.key} m={m} />)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// One turn
// ---------------------------------------------------------------------------------------------

const GOOD = new Set(['Best', 'Good', 'Forced']);

export function TurnCard({ t, note, log, view }: { t: TurnAnalysis; note?: string; log: string[]; view: ReviewView }) {
  const yours = cost(t.regret);
  const theirs = effect(t.readSwing);
  const dice = effect(t.luckSwing);
  const cards = t.cards;
  const good = GOOD.has(t.grade) || (t.mixed && (t.regret ?? 0) <= 0.1) || !cards?.chosen;
  const why = good ? null : whyLine(t);
  return (
    <article id={`turn-${t.turn}`} className="card scroll-mt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="heading text-lg">Turn {t.turn}</span>
        <GradeBadge grade={t.grade} />
      </div>
      {note && <p className="max-w-prose border-l-4 border-ink pl-3 text-sm leading-relaxed">{note}</p>}

      {cards && (good ? (
        <div className="grid gap-3 md:grid-cols-2">
          <PlayCardView title={cards.chosen ? 'Your play' : 'Best play'} card={cards.chosen ?? cards.best} />
          <div className="self-center space-y-2">
            <p className="font-semibold">{t.grade === 'Forced' ? 'Only one real option.' : t.grade === 'Unknown' ? 'Not enough was visible to judge this turn.' : 'Good call.'}</p>
            {t.grade !== 'Forced' && t.grade !== 'Unknown' && <p className="text-muted">{goodLine(t)}</p>}
            {t.mixed && <p className="text-sm text-muted">It was also a fair guess: someone playing it like a 50/50 would pick it often.</p>}
          </div>
        </div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <PlayCardView title="What you did" card={cards.chosen!} />
            <PlayCardView title="Stronger play" card={cards.best} accent />
          </div>
          {why && <p><span className="font-semibold">Why:</span> {why}</p>}
          {t.mixed && <p className="text-sm text-muted">Still a fair guess: someone playing it like a 50/50 would pick it often, so it isn&apos;t counted as a mistake.</p>}
        </>
      ))}
      {cards?.safer && (
        <p className="text-sm"><span className="font-semibold">Safer:</span> {plainAction(cards.safer.label)}. <span className="text-muted">Less to lose if they read you.</span></p>
      )}

      {t.foes.length > 0 && (
        <div className="space-y-1 text-sm">
          <div className="font-semibold">What they were likely to do</div>
          {t.foes.map(f => {
            const s = foeSentence(f);
            return (
              <p key={f.slot}>
                {s.likely}
                {s.did && <span className={s.surprise ? 'text-accent' : 'text-muted'}> It did: {s.did}{s.surprise ? ' (a surprise)' : ''}.</span>}
              </p>
            );
          })}
        </div>
      )}

      <dl className="grid gap-3 sm:grid-cols-3">
        <Verdict label="Your call" {...yours} title={num(t.regret !== null ? -t.regret : null)} />
        <Verdict label="Their call" {...theirs} title={num(t.readSwing)} />
        <Verdict label="Luck" {...dice} title={num(t.luckSwing)} />
      </dl>
      {t.luck.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {t.luck.map((l, i) => <li key={i} className={`chip ${l.forYou ? 'text-good' : 'text-bad'}`}>{l.forYou ? 'Lucky' : 'Unlucky'}: {l.detail}{l.probability ? ` (${Math.round(l.probability * 100)}% chance)` : ''}</li>)}
        </ul>
      )}

      {view === 'detailed' && <TurnDetails t={t} log={log} />}
    </article>
  );
}

function TurnDetails({ t, log }: { t: TurnAnalysis; log: string[] }) {
  const [showLog, setShowLog] = useState(false);
  return (
    <div className="space-y-4 border-t border-line pt-4">
      {t.warnings.map((w, i) => <p key={i} className="text-sm text-muted">Note: {w}</p>)}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Each Pokémon&apos;s options (with your partner&apos;s move fixed)</h3>
          {t.slots.map(s => (
            <div key={s.slot} className="rounded-md bg-panel2 p-3">
              <div className="mb-2 flex items-center gap-2"><Sprite species={s.species} /><span className="font-medium">{s.species}</span><span className="ml-auto"><GradeBadge grade={s.grade} /></span></div>
              <OptionList options={s.options} chosen={s.chosen} />
            </div>
          ))}
          <h3 className="pt-2 text-sm font-semibold">Both together</h3>
          <OptionList options={t.topJoint} chosen={t.chosen} />
          <ul className="space-y-1 text-sm">
            {t.popBest !== t.best && <li><span className="text-muted">Best against a typical player:</span> {plainAction(t.popBest)}</li>}
            <li><span className="text-muted">Safest (least to lose whatever they do):</span> {plainAction(t.safest)}</li>
            {t.pWin !== null && <li><span className="text-muted">Chance to win going into this turn:</span> about {Math.round(t.pWin * 100)}%</li>}
          </ul>
        </div>
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">What you could know about the opponent</h3>
          {t.foes.map(f => (
            <div key={f.slot} className="rounded-md bg-panel2 p-3 text-sm">
              <div className="mb-2 flex items-center gap-2"><Sprite species={f.species} /><span className="font-medium">{f.species}</span><span className="ml-auto text-xs text-muted">{f.belief.source === 'sheet' ? 'From open team sheet' : f.belief.source === 'usage' ? 'Set guessed from usage stats' : 'Set guessed from its typing'}</span></div>
              {f.speeds?.length > 0 && <p className="mb-2 text-xs text-muted">{capitalize(f.speeds.map(speedWords).join(', '))}.</p>}
              <div className="mb-1 text-xs font-medium">What it was likely to do</div>
              {f.predicted.map((p, i) => {
                const actual = p.label === f.actual;
                return (
                  <div key={i} className="mb-1">
                    <div className={`flex justify-between text-xs ${actual ? 'font-semibold text-accent' : ''}`}><span>{capitalize(plainAction(p.label))}{actual ? ' (what it did)' : ''}</span><span className="tabular-nums">{Math.round(p.p * 100)}%</span></div>
                    <Bar p={p.p} color={actual ? 'bg-accent' : 'bg-ink/45'} />
                  </div>
                );
              })}
              {f.actual && !f.predicted.some(p => p.label === f.actual) && <p className="text-xs text-accent">It did {plainAction(f.actual)}, which looked unlikely.</p>}
              <div className="mt-2 text-xs font-medium">Likely item</div>
              <div className="flex flex-wrap gap-1">{f.belief.items.map(([k, p]) => <span key={k} className="chip">{k} {Math.round(p * 100)}%</span>)}</div>
              {f.belief.notes.length > 0 && <ul className="mt-2 list-disc pl-4 text-xs text-muted">{f.belief.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
            </div>
          ))}
          <button className="text-xs font-medium text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => setShowLog(v => !v)} aria-expanded={showLog}>
            {showLog ? 'Hide' : 'Show'} damage calcs and battle log
          </button>
          {showLog && (
            <div className="text-xs">
              <ul className="space-y-1 text-muted">{t.facts.map((f, i) => <li key={i}>{f}</li>)}</ul>
              <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap text-muted">{log.filter(l => !l.startsWith('|t:|') && l !== '|').join('\n')}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function OptionList({ options, chosen }: { options: Array<{ label: string; ev: number }>; chosen: string }) {
  if (!options.length) return null;
  const max = Math.max(...options.map(o => o.ev));
  const min = Math.min(...options.map(o => o.ev));
  return (
    <div className="space-y-1">
      {options.map((o, i) => {
        const isChosen = o.label === chosen || chosen.split(' + ').includes(o.label);
        return (
          <div key={i} title={num(o.ev)}>
            <div className={`flex justify-between gap-2 text-xs ${isChosen ? 'font-semibold text-accent' : ''}`}>
              <span>{capitalize(plainAction(o.label))}{isChosen ? ' (played)' : ''}</span>
              <span className="text-muted">{gapWord(max - o.ev)}</span>
            </div>
            <Bar p={max === min ? 1 : (o.ev - min) / (max - min)} color={isChosen ? 'bg-accent' : 'bg-ink/45'} />
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Key turns and the view switch
// ---------------------------------------------------------------------------------------------

export function KeyTurns({ turns }: { turns: TurnAnalysis[] }) {
  if (!turns.length) return null;
  return (
    <div className="space-y-2">
      <h2 className="heading text-xl">Turns that mattered most</h2>
      <div className="grid gap-3 md:grid-cols-3">
        {turns.map(t => (
          <a key={t.turn} href={`#turn-${t.turn}`} className="card block space-y-1 !p-4 hover:ring-2 hover:ring-ink">
            <div className="flex items-center justify-between gap-2"><span className="heading">Turn {t.turn}</span><GradeBadge grade={t.grade} /></div>
            <p className="text-sm">{keyTurnLine(t)}</p>
          </a>
        ))}
      </div>
    </div>
  );
}

export function ViewSwitch({ view, setView }: { view: ReviewView; setView: (v: ReviewView) => void }) {
  return (
    <div role="radiogroup" aria-label="How much detail" className="inline-flex rounded-full border border-line bg-panel2 p-0.5 text-sm font-medium">
      {(['simple', 'detailed'] as ReviewView[]).map(v => (
        <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)}
          className={`rounded-full px-3 py-1 ${view === v ? 'bg-panel text-ink shadow-[inset_0_0_0_1.5px_var(--color-ink)]' : 'text-muted hover:text-ink'}`}>
          {v === 'simple' ? 'Simple' : 'Detailed'}
        </button>
      ))}
    </div>
  );
}
