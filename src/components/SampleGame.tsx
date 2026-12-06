'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { Grade } from '@/lib/engine/analyze';
import { GRADE_LABEL } from '@/lib/plain';
import sample from '@/lib/sampleGame.json';
import { GameStrip } from './GameStrip';
import { GRADE_FILL, Sprite } from './ui';

/** Turns where the engine saw no choice (knocked out or flinched first) show as "not enough info". */
const TURNS = sample.turns.map(t => ({ ...t, grade: (t.hidden ? 'Unknown' : t.grade) as Grade }));
const GRADED = TURNS.filter(t => !t.hidden);
const BEST = GRADED.filter(t => t.grade === 'Best').length;
/** Opens on the turn that shows the idea best: a mistake the dice covered up. */
const FIRST = 2;

/** The home page's live example: a real ladder game from the losing side, one turn at a time. */
export function SampleGame() {
  const [turn, setTurn] = useState(FIRST);
  const t = TURNS.find(x => x.turn === turn)!;
  const foes = t.foes.filter(f => f.did && !f.did.includes('no visible action'));
  return (
    <section aria-labelledby="sample" className="space-y-5">
      <div className="max-w-3xl">
        <h2 id="sample" className="heading text-2xl sm:text-3xl">
          The best call on {BEST} of {GRADED.length} turns, and still a loss.
        </h2>
        <p className="mt-2 max-w-prose text-muted">
          A real {sample.format} ladder game, reviewed from the side that lost. The dice swung about{' '}
          {Math.abs(Math.round(sample.luckBalance))} Pokémon&apos;s worth of damage against them; the review keeps that apart from their decisions.
        </p>
      </div>

      <div className="card min-w-0 space-y-5 p-5">
        <GameStrip turns={TURNS} selected={turn} onPick={setTurn} />

        <div className="grid gap-5 border-t border-line pt-5 md:grid-cols-[12rem_1fr]" aria-live="polite">
          <div className="space-y-3">
            <p className="heading text-2xl">Turn {t.turn}</p>
            <p className="inline-flex items-center gap-2 font-semibold">
              <span className={`h-3 w-8 rounded-[2px] ${GRADE_FILL[t.grade]}`} aria-hidden />
              {t.hidden ? 'Nothing to grade' : GRADE_LABEL[t.grade]}
            </p>
            <div className="flex items-center gap-1" aria-label={`Your ${t.mine.join(' and ')} against their ${t.foes.map(f => f.species).join(' and ')}`}>
              {t.mine.map(s => <Sprite key={s} species={s} size={44} />)}
              <span className="px-1 text-xs text-muted" aria-hidden>vs</span>
              {t.foes.map(f => <Sprite key={f.species} species={f.species} size={44} />)}
            </div>
          </div>

          <dl className="grid grid-cols-[6.5rem_1fr] gap-x-4 gap-y-2 text-[0.95rem] leading-relaxed">
            <dt className="text-muted">You</dt>
            <dd>{t.hidden ? `${t.you.replace(/ couldn't move.*$/, '')} was knocked out before it could move, so there was no choice to grade.` : t.you}</dd>
            {!t.hidden && t.better && (<>
              <dt className="text-muted">Stronger</dt>
              <dd>{t.better}. <span className="text-muted">{t.why}</span></dd>
            </>)}
            {!t.hidden && !t.better && (<>
              <dt className="text-muted">Why</dt>
              <dd>{t.why}</dd>
            </>)}
            {foes.length > 0 && (<>
              <dt className="text-muted">They</dt>
              <dd>{foes.map(f => `${f.species}: ${f.did}`).join(' · ')}</dd>
            </>)}
            <dt className="text-muted">Their call</dt>
            <dd>{cap(t.read)}.</dd>
            <dt className="text-luck">Luck</dt>
            <dd>{cap(t.luckEffect)}.{t.luck ? ` ${t.luck}` : ''}</dd>
          </dl>
        </div>

        <Link href={`/replay?r=${sample.replay}&side=${sample.side}#turn-${t.turn}`} className="btn inline-block">
          Open the full review of this game
        </Link>
      </div>
    </section>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
