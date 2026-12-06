'use client';
import type { TurnAnalysis } from '@/lib/engine/analyze';
import { GRADE_FILL } from './ui';
import { GRADE_LABEL, plainAction } from '@/lib/plain';

const LANE_H = 20; // px each way from the baseline in the swing lanes
const CAP = 0.6; // a swing of 0.6 Pokémon (a KO-sized swing) fills the lane

function Swing({ v, tone }: { v: number | null; tone: string }) {
  if (v === null) return <div style={{ height: LANE_H * 2 }} className="border-y border-dashed border-transparent" />;
  const h = Math.max(1.5, Math.min(1, Math.abs(v) / CAP) * LANE_H);
  return (
    <div className="relative" style={{ height: LANE_H * 2 }}>
      <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
      <div className={`absolute inset-x-[18%] ${tone}`}
        style={v >= 0 ? { bottom: LANE_H, height: h } : { top: LANE_H, height: h }} />
    </div>
  );
}

/**
 * The whole game from one player's seat: decision grade per turn, then how much the
 * opponent's actual choice and the dice moved things. Click a turn to jump to it.
 */
export function GameStrip({ turns, selected, onPick, caption = true }: {
  turns: Pick<TurnAnalysis, 'turn' | 'grade' | 'chosen' | 'readSwing' | 'luckSwing'>[];
  /** With onPick, turns are buttons that pick a turn on the same page instead of links. */
  selected?: number; onPick?: (turn: number) => void; caption?: boolean;
}) {
  if (!turns.length) return null;
  const lanes = 'grid grid-cols-[7.5rem_1fr] items-center gap-x-3';
  return (
    <figure className="relative overflow-x-auto">
      <div className="min-w-[36rem] space-y-1">
        <div className={lanes}>
          <span className="text-sm font-semibold">Your call</span>
          <div className="flex gap-0.5">
            {turns.map(t => {
              const cls = `h-9 flex-1 rounded-[2px] ${GRADE_FILL[t.grade]} hover:outline-2 hover:outline-ink`;
              const title = `Turn ${t.turn}: ${GRADE_LABEL[t.grade]}. ${plainAction(t.chosen)}`;
              const label = <span className="sr-only">Turn {t.turn}, {GRADE_LABEL[t.grade]}</span>;
              return onPick
                ? <button key={t.turn} type="button" title={title} aria-pressed={selected === t.turn} onClick={() => onPick(t.turn)}
                    className={`${cls} ${selected === t.turn ? 'outline-2 outline-offset-2 outline-ink' : ''}`}>{label}</button>
                : <a key={t.turn} href={`#turn-${t.turn}`} title={title} className={cls}>{label}</a>;
            })}
          </div>
        </div>
        <div className={lanes}>
          <span className="text-sm text-muted">Their call</span>
          <div className="flex gap-0.5">{turns.map(t => <div key={t.turn} className="flex-1"><Swing v={t.readSwing} tone="bg-ink" /></div>)}</div>
        </div>
        <div className={lanes}>
          <span className="text-sm text-muted">Luck</span>
          <div className="flex gap-0.5">{turns.map(t => <div key={t.turn} className="flex-1"><Swing v={t.luckSwing} tone="bg-luck" /></div>)}</div>
        </div>
        <div className={lanes}>
          <span className="text-xs text-muted">Turn</span>
          <div className="flex gap-0.5">{turns.map(t => <span key={t.turn} className={`flex-1 text-center text-xs ${selected === t.turn ? 'font-bold text-ink' : 'text-muted'}`}>{t.turn}</span>)}</div>
        </div>
      </div>
      {caption && (
        <figcaption className="mt-3 text-sm text-muted">
          Green is a good call, red a mistake. Bars above the line helped you, below hurt you. Tap a turn to {onPick ? 'see it' : 'jump to it'}.
        </figcaption>
      )}
    </figure>
  );
}
