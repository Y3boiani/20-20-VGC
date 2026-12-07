'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { Grade } from '@/lib/engine/analyze';
import { GRADE_LABEL } from '@/lib/plain';
import sample from '@/lib/sampleGame.json';
import { GameStrip } from './GameStrip';
import { GRADE_FILL } from './ui';

/** Turns where the engine saw no choice (knocked out or flinched first) show as "not enough info". */
const TURNS = sample.turns.map(t => ({ ...t, grade: (t.hidden ? 'Unknown' : t.grade) as Grade }));
const GRADED = TURNS.filter(t => !t.hidden);
export const SAMPLE_BEST = GRADED.filter(t => t.grade === 'Best').length;
export const SAMPLE_GRADED = GRADED.length;
export const SAMPLE_LUCK = Math.abs(Math.round(sample.luckBalance));
export const SAMPLE_FORMAT = sample.format;
/** Opens on the turn that shows the idea best: a mistake the dice covered up. */
const FIRST = 2;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "hurt you a lot" → "hurt them a lot": the example is someone else's game. */
const them = (s: string) => s.replace(/\byou\b/, 'them');

/** One sentence for a turn: the grade, what was stronger, then their call and the dice. */
function turnLine(t: (typeof TURNS)[number]) {
  if (t.hidden) return `${t.you.replace(/ couldn't move.*$/, '')} was knocked out before it could move. Luck ${them(t.luckEffect)}.`;
  const better = t.better ? ` ${t.better} was stronger.` : '';
  return `${GRADE_LABEL[t.grade]}.${better} The opponent's call ${them(t.read)}; luck ${them(t.luckEffect)}.`;
}

/** The home page's live example: a real ladder game from the losing side, one turn at a time. */
export function HeroSample() {
  const [turn, setTurn] = useState(FIRST);
  const t = TURNS.find(x => x.turn === turn)!;
  return (
    <div className="card min-w-0 space-y-4 p-4 sm:p-5">
      <p className="text-sm text-muted">Example: a real {SAMPLE_FORMAT} ladder game, from the side that lost. Pick a turn.</p>
      <GameStrip turns={TURNS} selected={turn} onPick={setTurn} caption={false} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4" aria-live="polite">
        <span className={`h-3 w-8 shrink-0 rounded-[2px] ${GRADE_FILL[t.grade]}`} aria-hidden />
        <p className="min-w-0 flex-1 basis-64"><span className="heading">Turn {t.turn}:</span> {cap(turnLine(t))}</p>
        <Link href={`/replay?r=${sample.replay}&side=${sample.side}#turn-${t.turn}`} className="btn-ghost shrink-0">
          Open the full review
        </Link>
      </div>
    </div>
  );
}
