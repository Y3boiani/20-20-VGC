'use client';
import { useState } from 'react';
import type { TurnAnalysis } from '@/lib/engine/analyze';
import {
  capitalize, gapWord, keyTurnLine, plainAction, speedWords,
} from '@/lib/plain';
import { Bar, GradeBadge, Sprite } from './ui';

export type ReviewView = 'simple' | 'detailed';

const num = (v: number | null) => (v === null ? '' : `Engine value: ${v > 0 ? '+' : ''}${v.toFixed(2)} (1% HP on an even board = 0.01)`);

export function TurnDetails({ t, log }: { t: TurnAnalysis; log: string[] }) {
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
                    <div className={`flex justify-between text-xs ${actual ? 'font-semibold text-info' : ''}`}><span>{capitalize(plainAction(p.label))}{actual ? ' (what it did)' : ''}</span><span className="tabular-nums">{Math.round(p.p * 100)}%</span></div>
                    <Bar p={p.p} color={actual ? 'bg-info' : 'bg-ink/45'} />
                  </div>
                );
              })}
              {f.actual && !f.predicted.some(p => p.label === f.actual) && <p className="text-xs text-info">It did {plainAction(f.actual)}, which looked unlikely.</p>}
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
        // Joint labels are "Species: action + Species: action"; per-slot lists match on the action half.
        const isChosen = o.label === chosen || chosen.split(' + ').some(part => part === o.label || part.endsWith(`: ${o.label}`));
        return (
          <div key={i} title={num(o.ev)}>
            <div className={`flex justify-between gap-2 text-xs ${isChosen ? 'font-semibold text-info' : ''}`}>
              <span>{capitalize(plainAction(o.label))}{isChosen ? ' (played)' : ''}</span>
              <span className="text-muted">{gapWord(max - o.ev)}</span>
            </div>
            <Bar p={max === min ? 1 : (o.ev - min) / (max - min)} color={isChosen ? 'bg-info' : 'bg-ink/45'} />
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
          <a key={t.turn} href={`#turn-${t.turn}`} className="card lift block space-y-1 !p-4 hover:ring-2 hover:ring-ink">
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
          className={`rounded-full px-3 py-1 ${view === v ? 'bg-panel text-ink shadow-[inset_0_0_0_1.5px_var(--color-accent)]' : 'text-muted hover:text-ink'}`}>
          {v === 'simple' ? 'Simple' : 'Detailed'}
        </button>
      ))}
    </div>
  );
}
