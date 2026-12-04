'use client';
import { baseSpriteId } from '@/lib/sprites';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TurnAnalysis } from '@/lib/engine/analyze';
import type { BattleView, SideID } from '@/lib/replay/types';
import type { Board, FeedEvent } from '@/lib/replay/feed';
import { applyEvent, boardFrom, turnFeed } from '@/lib/replay/feed';
import {
  GRADE_LABEL, cost, effect, foeSentence, goodLine, hitSentence, itemLines, plainAction, speedLines, whyLine,
} from '@/lib/plain';
import { Battlefield, type BenchMon } from './Battlefield';
import { GRADE_FILL, GradeBadge, Verdict } from './ui';
import { TurnDetails, type ReviewView } from './TurnReview';

export interface ReplayTurn { turn: number; log: string[]; before: BattleView; after?: BattleView }

type Phase = 'decide' | 'play' | 'alt';
const STEP_MS = 800;
const GOOD = new Set(['Best', 'Good', 'Forced', 'Unknown']);

const other = (s: SideID): SideID => (s === 'p1' ? 'p2' : 'p1');
const baseOf = (s: string) => baseSpriteId(s);

export function ReplayMode({ turns, replay, me, team, preview, view, notes }: {
  turns: TurnAnalysis[];
  replay: ReplayTurn[];
  me: SideID;
  team: Record<SideID, Array<{ key: string; species: string }>>;
  preview: Record<SideID, string[]>;
  view: ReviewView;
  notes?: Record<number, string>;
}) {
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>('decide');
  const [n, setN] = useState(0);
  const boardRef = useRef<HTMLDivElement>(null);

  const t = turns[idx];
  const raw = replay.find(r => r.turn === t?.turn);
  const start = useMemo(() => (raw ? boardFrom(raw.before) : null), [raw]);
  const events: FeedEvent[] = useMemo(() => {
    if (!raw || !start || !t) return [];
    if (phase === 'play') return turnFeed(raw.log, start, me);
    if (phase === 'alt') return t.cards.best.story ?? [];
    return [];
  }, [raw, start, t, phase, me]);
  const done = n >= events.length;

  // Reveal the play-by-play one event at a time.
  useEffect(() => {
    if (phase === 'decide' || done) return;
    const timer = setTimeout(() => setN(x => x + 1), n === 0 ? 250 : STEP_MS);
    return () => clearTimeout(timer);
  }, [phase, n, done]);

  const board: Board | null = useMemo(() => {
    if (!start) return null;
    if (phase === 'decide') return start;
    const b = events.slice(0, n).reduce(applyEvent, start);
    // At the end of the real turn, snap to the recorded result (includes end-of-turn switch-ins).
    return phase === 'play' && done && raw?.after ? boardFrom(raw.after) : b;
  }, [start, phase, events, n, done, raw]);

  const ranges = useMemo(() => {
    if (phase !== 'alt' || !done || !t) return undefined;
    return Object.fromEntries(t.cards.best.mons.map(m => [m.key, { low: Math.max(0, m.hp - m.maybe) }]));
  }, [phase, done, t]);

  const go = (i: number, p: Phase = 'decide') => {
    if (i < 0 || i >= turns.length) return;
    setIdx(i); setPhase(p); setN(0);
  };
  const play = (p: Phase) => { setPhase(p); setN(0); };
  const skip = () => setN(events.length);

  // Keyboard: → plays / skips / next turn, ← goes back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (phase === 'decide') play('play');
        else if (!done) skip();
        else go(idx + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (phase !== 'decide') play('decide');
        else go(idx - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Key-turn cards and the game strip link to #turn-N: jump there on the board.
  useEffect(() => {
    const onHash = () => {
      const m = /^#turn-(\d+)$/.exec(window.location.hash);
      if (!m) return;
      const i = turns.findIndex(x => x.turn === Number(m[1]));
      if (i >= 0) { go(i); boardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns]);

  if (!t || !raw || !board) return <p className="text-muted">No turns to replay from this side.</p>;

  const foe = other(me);
  const activeKeys = new Set([...board.active[me], ...board.active[foe]].filter(Boolean) as string[]);
  const myBench: BenchMon[] = team[me].filter(m => !activeKeys.has(m.key)).map(m => {
    const b = board.mons[m.key];
    return { species: b?.species ?? m.species, hp: b ? b.hp : 100, fainted: !!b?.fainted, seen: true };
  });
  const foeSeen = Object.values(board.mons).filter(m => m.side === foe && m.seen);
  const theirBench: BenchMon[] = preview[foe].flatMap(sp => {
    const b = foeSeen.find(m => baseOf(m.species) === baseOf(sp));
    if (b && activeKeys.has(b.key)) return [];
    return [{ species: b?.species ?? sp, hp: b ? b.hp : null, fainted: !!b?.fainted, seen: !!b }];
  });

  const good = GOOD.has(t.grade) || (t.mixed && (t.regret ?? 0) <= 0.1) || !t.cards.chosen;
  const canAlt = !good && t.cards.best.story && t.cards.best.story.length > 0;
  const caption = phase === 'decide' ? 'Your decision: the board as you saw it' : phase === 'play' ? 'What happened' : 'What if: the stronger play (likely, not certain)';

  return (
    <section className="space-y-4" ref={boardRef} aria-label="Turn by turn replay">
      <Timeline turns={turns} idx={idx} go={go} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[3fr_2fr] [&>*]:min-w-0">
        <Battlefield board={board} me={me} myBench={myBench} theirBench={theirBench} ranges={ranges} caption={caption} />

        <aside className="card space-y-4 !p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="heading text-xl">Turn {t.turn}</h2>
            <GradeBadge grade={t.grade} />
          </div>

          {phase === 'decide' && (
            <>
              <p><span className="text-muted">You chose:</span> <span className="font-medium">{plainAction(t.chosen)}</span></p>
              {good ? (
                <p className="text-sm">{t.grade === 'Forced' ? 'Only one real option.' : t.grade === 'Unknown' ? 'Not enough was visible to judge this turn.' : goodLine(t)}</p>
              ) : (
                <div className="space-y-1">
                  <p><span className="text-muted">Stronger:</span> <span className="font-medium">{plainAction(t.best)}</span></p>
                  <p className="text-sm"><span className="font-semibold">Why:</span> {whyLine(t)}</p>
                </div>
              )}
              {t.mixed && <p className="text-sm text-muted">A fair guess: someone playing it like a 50/50 would pick it often, so it isn&apos;t counted as a mistake.</p>}
              {t.cards.safer && <p className="text-sm"><span className="font-semibold">Safer:</span> {plainAction(t.cards.safer.label)}. <span className="text-muted">Less to lose if they read you.</span></p>}
              {notes?.[t.turn] && <p className="border-l-4 border-ink pl-3 text-sm leading-relaxed">{notes[t.turn]}</p>}

              <div className="space-y-1 text-sm">
                <div className="font-semibold">What they were likely to do</div>
                {t.foes.map(f => <p key={f.slot}>{foeSentence(f).likely}</p>)}
              </div>
              <WhatYouKnew t={t} />

              <div className="flex flex-wrap gap-2 pt-1">
                <button className="btn" onClick={() => play('play')}>Play turn ▶</button>
                {canAlt && <button className="btn-ghost" onClick={() => play('alt')}>Replay the stronger play</button>}
              </div>
            </>
          )}

          {phase !== 'decide' && (
            <>
              {phase === 'alt' && (
                <div className="space-y-1 text-sm">
                  <p><span className="text-muted">Instead:</span> <span className="font-medium">{plainAction(t.best)}</span></p>
                  {t.cards.best.against?.length ? <p className="text-muted">Against their most likely moves: {t.cards.best.against.map(plainAction).join('; ')}. A typical roll, no crits; the faded part of each HP bar is how much worse it could go.</p> : null}
                </div>
              )}
              <ol className="max-h-80 space-y-1 overflow-y-auto text-sm" aria-live="polite">
                {events.slice(0, n).map((e, i) => (
                  <li key={i} className={e.tone === 'luck' ? 'text-luck font-medium' : e.tone === 'good' ? 'text-good' : e.tone === 'bad' ? 'text-bad' : ''}>{e.text}</li>
                ))}
                {!events.length && <li className="text-muted">Nothing happened this turn.</li>}
              </ol>
              {!done && <button className="text-sm font-medium text-muted underline-offset-2 hover:text-ink hover:underline" onClick={skip}>Skip to the end of the turn</button>}
              {done && phase === 'play' && (
                <>
                  <dl className="grid grid-cols-3 gap-2">
                    <Verdict label="Your call" {...cost(t.regret)} />
                    <Verdict label="Their call" {...effect(t.readSwing)} />
                    <Verdict label="Luck" {...effect(t.luckSwing)} />
                  </dl>
                  {t.luck.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5">
                      {t.luck.map((l, i) => <li key={i} className={`chip ${l.forYou ? 'text-good' : 'text-bad'}`}>{l.forYou ? 'Lucky' : 'Unlucky'}: {l.detail}{l.probability ? ` (${Math.round(l.probability * 100)}% chance)` : ''}</li>)}
                    </ul>
                  )}
                </>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <button className="btn-ghost" onClick={() => play('decide')}>◀ Back to the choice</button>
                {phase === 'alt' && <button className="btn-ghost" onClick={() => play('play')}>What really happened</button>}
                {phase === 'play' && done && canAlt && <button className="btn-ghost" onClick={() => play('alt')}>Replay the stronger play</button>}
                {idx < turns.length - 1 && <button className="btn" onClick={() => go(idx + 1)}>Next turn ▶</button>}
              </div>
            </>
          )}
          <p className="text-xs text-muted">Tip: use ← and → to step through the game.</p>
        </aside>
      </div>
      {view === 'detailed' && <div className="card"><TurnDetails t={t} log={raw.log} /></div>}
    </section>
  );
}

function WhatYouKnew({ t }: { t: TurnAnalysis }) {
  const speeds = speedLines(t.foes);
  const items = itemLines(t.foes);
  if (!speeds.length && !items.length && !t.keyHits?.length) return null;
  return (
    <div className="space-y-2 rounded-md bg-panel2 p-3 text-sm">
      <div className="font-semibold">What you knew</div>
      {t.keyHits?.length > 0 && <ul className="space-y-0.5">{t.keyHits.map((h, i) => <li key={i}>{hitSentence(h)}</li>)}</ul>}
      {speeds.length > 0 && <div><span className="text-muted">Speed: </span>{speeds.join(' ')}</div>}
      {items.length > 0 && <div><span className="text-muted">Their items: </span>{items.join(', ')}.</div>}
    </div>
  );
}

function Timeline({ turns, idx, go }: { turns: TurnAnalysis[]; idx: number; go: (i: number) => void }) {
  return (
    <nav aria-label="Turns" className="flex items-center gap-2">
      <button className="btn-ghost !px-2" disabled={idx === 0} onClick={() => go(idx - 1)} aria-label="Previous turn">◀</button>
      <div className="flex flex-1 gap-0.5 overflow-x-auto">
        {turns.map((t, i) => (
          <button key={t.turn} onClick={() => go(i)} title={`Turn ${t.turn}: ${GRADE_LABEL[t.grade]}`} aria-current={i === idx ? 'step' : undefined}
            className={`h-8 min-w-7 flex-1 rounded-[2px] text-xs font-semibold ${GRADE_FILL[t.grade]} ${i === idx ? 'outline outline-2 outline-offset-1 outline-ink' : 'opacity-70 hover:opacity-100'}`}>
            <span className="text-ink">{t.turn}</span>
          </button>
        ))}
      </div>
      <button className="btn-ghost !px-2" disabled={idx === turns.length - 1} onClick={() => go(idx + 1)} aria-label="Next turn">▶</button>
    </nav>
  );
}
