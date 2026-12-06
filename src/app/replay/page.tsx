'use client';
import { Tip } from '@/components/Tip';
import { useEffect, useMemo, useState } from 'react';
import type { GameAnalysis } from '@/lib/engine/analyze';
import type { SideID } from '@/lib/replay/types';
import type { Commentary } from '@/lib/llm/commentary';
import { gameStory, keyTurns } from '@/lib/plain';
import { useAiStatus } from '@/lib/hooks/useAiStatus';
import { AiSetupNote, Spinner } from '@/components/ui';
import { GameStrip } from '@/components/GameStrip';
import { KeyTurns, ViewSwitch, type ReviewView } from '@/components/TurnReview';
import { ReplayMode, type ReplayTurn } from '@/components/ReplayMode';
import { RECENT_REPLAYS, rememberReplay, useSaved, type RecentReplay } from '@/lib/saved';

const VIEW_KEY = 'vgc-review-view';

interface ReplayPayload {
  analysis: GameAnalysis;
  replay: {
    id: string;
    preview: Record<SideID, string[]>;
    team: Record<SideID, Array<{ key: string; species: string; item?: string }>>;
    turns: ReplayTurn[];
  };
}

export default function ReplayPage() {
  const [input, setInput] = useState('');
  const [teams, setTeams] = useState<Record<SideID, string>>({ p1: '', p2: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<ReplayPayload | null>(null);
  const [side, setSide] = useState<SideID>('p1');
  // Grade as if team sheets were closed (?sheets=closed): the opponent's sheet is ignored.
  const [closed, setClosed] = useState(false);
  const [commentary, setCommentary] = useState<Partial<Record<SideID, Commentary>>>({});
  const [cLoading, setCLoading] = useState(false);
  const [cError, setCError] = useState('');
  const ai = useAiStatus();
  const [view, setViewState] = useState<ReviewView>('simple');
  useEffect(() => {
    if (localStorage.getItem(VIEW_KEY) === 'detailed') setViewState('detailed');
  }, []);
  const setView = (v: ReviewView) => { setViewState(v); localStorage.setItem(VIEW_KEY, v); };

  // Links from the home page, My teams and shared turn links: /replay?r=<id or link>&side=p2#turn-4.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const r = q.get('r');
    if (!r) return;
    const s = q.get('side');
    if (s === 'p1' || s === 'p2') setSide(s);
    const c = q.get('sheets') === 'closed';
    setClosed(c);
    setInput(r);
    analyze(r, c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function analyze(link = input, closedSheets = closed) {
    setLoading(true); setError(''); setData(null); setCommentary({}); setCError('');
    try {
      const res = await fetch('/api/replay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: link, teams, closedSheets }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setData(j);
      const a: GameAnalysis = j.analysis;
      rememberReplay({ id: j.replay.id, players: a.players, winner: a.winner ?? null, format: a.formatName, scores: { p1: a.summary.p1.accuracy, p2: a.summary.p2.accuracy } });

    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }

  async function getCommentary() {
    if (!data) return;
    setCLoading(true); setCError('');
    try {
      const res = await fetch('/api/commentary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ analysis: data.analysis, side }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setCommentary(c => ({ ...c, [side]: j.commentary }));
    } catch (e) { setCError(e instanceof Error ? e.message : String(e)); }
    finally { setCLoading(false); }
  }

  // Keep the address shareable: the replay, whose side, and (from the board) the turn.
  const replayId = data?.replay.id;
  useEffect(() => {
    if (replayId) history.replaceState(null, '', `/replay?r=${encodeURIComponent(replayId)}${side === 'p2' ? '&side=p2' : ''}${closed ? '&sheets=closed' : ''}${window.location.hash}`);
  }, [replayId, side, closed]);

  function toggleSheets() {
    const c = !closed;
    setClosed(c);
    analyze(data?.replay.id ?? input, c);
  }

  const turns = useMemo(() => data?.analysis.turns.filter(t => t.perspective === side) ?? [], [data, side]);
  const story = useMemo(() => (data ? gameStory(data.analysis, side) : []), [data, side]);
  const notes = commentary[side];
  const key = useMemo(() => keyTurns(turns), [turns]);

  return (
    <div className="space-y-10">
      <section className="max-w-3xl space-y-3">
        <h1 className="display text-4xl">Review a game</h1>
        <Tip id="replay">Each turn starts at your decision. Press “Play turn” to watch what happened, or use the ← and → keys.</Tip>
        <p className="text-muted">Paste a Showdown replay link. Every turn is judged on what the player knew when they chose, not on how it turned out.</p>
        <label className="label" htmlFor="replay-input">Replay link</label>
        <input id="replay-input" className="input" placeholder="https://replay.pokemonshowdown.com/…" value={input}
          onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && input.trim() && !loading) analyze(); }} />
        <RecentChips onPick={r => { setInput(r); analyze(r); }} />
        <details className="text-sm">
          <summary className="cursor-pointer text-muted hover:text-ink">More options: paste the teams for exact stats</summary>
          <p className="mt-2 text-muted">Optional. Without them, each player&apos;s stats are worked out from the game and usage data.</p>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            {(['p1', 'p2'] as SideID[]).map(s => (
              <div key={s}>
                <label className="label" htmlFor={`team-${s}`}>{s === 'p1' ? 'Player 1' : 'Player 2'} team</label>
                <textarea id={`team-${s}`} className="input h-32 font-mono text-xs" value={teams[s]} onChange={e => setTeams(t => ({ ...t, [s]: e.target.value }))} />
              </div>
            ))}
          </div>
        </details>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button className="btn" disabled={!input.trim() || loading} onClick={() => analyze()}>Review game</button>
          {loading && <Spinner label="Reading the replay" />}
          {error && <span className="text-sm text-bad">{error}</span>}
        </div>
      </section>

      {data && (
        <>
          <section className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">Simple shows what to take away from each turn; Detailed adds every option and the numbers behind it.</p>
              <ViewSwitch view={view} setView={setView} />
            </div>
            <PlayerSwitch a={data.analysis} side={side} setSide={setSide} />
            <SheetsNote sheets={data.analysis.sheets} onToggle={toggleSheets} busy={loading} />
            <KeyTurns turns={key} />
            <div className="max-w-prose space-y-1">
              <h2 className="heading text-xl">The short version</h2>
              {story.map((l, i) => <p key={i} className="leading-relaxed">{l}</p>)}
            </div>
            <GameStrip turns={turns} />
          </section>

          <section className={view === 'detailed' ? 'grid gap-8 lg:grid-cols-[3fr_2fr]' : ''}>
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="heading text-xl">Coach&apos;s review</h2>
                {ai?.configured && <button className="btn-ghost" disabled={cLoading} onClick={getCommentary}>{notes ? 'Write it again' : `Write a review for ${data.analysis.players[side]}`}</button>}
              </div>
              {ai && !ai.configured && <AiSetupNote help={ai.help ?? ''} />}
              {cLoading && <Spinner label="Writing the review" />}
              {cError && <p className="max-w-prose text-sm text-bad">{cError}</p>}
              {notes ? (
                <div className="max-w-prose space-y-3 leading-relaxed">
                  <p>{notes.overview}</p>
                  <ul className="list-disc space-y-1 pl-5">{notes.takeaways.map((t, i) => <li key={i}>{t}</li>)}</ul>
                </div>
              ) : ai?.configured && !cLoading && <p className="max-w-prose text-sm text-muted">An AI coach writes a short review from the same information the turn grades use, so it can&apos;t lean on hindsight either.</p>}
            </div>
            {view === 'detailed' && <TurningPoints a={data.analysis} />}
          </section>

          <div className="space-y-2">
            <h2 className="heading text-xl">Turn by turn</h2>
            <ReplayMode key={side} turns={turns} replay={data.replay.turns} me={side} team={data.replay.team} replayId={data.replay.id}
              players={data.analysis.players} onFlip={() => setSide(s => (s === 'p1' ? 'p2' : 'p1'))}
              preview={data.replay.preview} view={view}
              notes={notes ? Object.fromEntries(notes.turns.map(n => [n.turn, n.note])) : undefined} />
          </div>

          <details className="max-w-prose text-sm">
            <summary className="cursor-pointer font-semibold">How the judging works</summary>
            <p className="mt-2 text-muted">{data.analysis.formatName}. Opponent sets are estimated from {data.analysis.usageSource ?? 'typical spreads'}.</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">{data.analysis.method.map((m, i) => <li key={i}>{m}</li>)}</ul>
          </details>
        </>
      )}
    </div>
  );
}

function RecentChips({ onPick }: { onPick: (id: string) => void }) {
  const [recent] = useSaved<RecentReplay[]>(RECENT_REPLAYS, []);
  if (!recent.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-sm">
      <span className="text-muted">Recent:</span>
      {recent.slice(0, 4).map(r => (
        <button key={r.id} className="chip !py-0.5 transition-colors hover:border-accent" onClick={() => onPick(r.id)} title={r.id}>
          {r.players.p1} vs {r.players.p2}
        </button>
      ))}
    </div>
  );
}

function PlayerSwitch({ a, side, setSide }: { a: GameAnalysis; side: SideID; setSide: (s: SideID) => void }) {
  return (
    <div className="grid gap-px overflow-hidden rounded-md border-2 border-ink bg-ink sm:grid-cols-2" role="tablist" aria-label="Whose side to review">
      {(['p1', 'p2'] as SideID[]).map(s => {
        const sum = a.summary[s];
        const on = side === s;
        return (
          <button key={s} role="tab" aria-selected={on} onClick={() => setSide(s)}
            className={`flex items-center justify-between gap-4 p-4 text-left ${on ? 'bg-panel shadow-[inset_0_-3px_0_var(--color-accent)]' : 'bg-panel2 text-muted transition-colors hover:text-ink'}`}>
            <div>
              <div className="heading text-xl">{a.players[s]}</div>
              <div className="text-sm text-muted">{a.winner === s ? 'Won' : a.winner ? 'Lost' : 'No result'}{on ? '' : '. Tap to see their side'}</div>
            </div>
            <div className="text-right">
              <div className="display text-4xl tabular-nums">{sum.accuracy}</div>
              <div className="text-sm text-muted">decision score</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

/** Whether the opponent's team sheet was used, with a switch to grade as closed sheets. */
function SheetsNote({ sheets, onToggle, busy }: { sheets: GameAnalysis['sheets']; onToggle: () => void; busy: boolean }) {
  if (sheets === 'none') {
    return <p className="text-sm text-muted">Closed team sheets: opponent sets are estimated from usage data and what they showed, plus anything that can be ruled out for certain.</p>;
  }
  const open = sheets === 'open';
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="chip !py-0.5">{open ? 'Open team sheets' : 'Graded as closed sheets'}</span>
      <span className="text-muted">{open
        ? "Both players could see each other's moves, items and abilities, so grading uses them."
        : "The opponent's sheet is hidden: sets are estimated from usage and what they showed, as in a closed-sheet event."}</span>
      <button className="btn-ghost !py-0.5 text-sm" onClick={onToggle} disabled={busy}>{open ? 'Grade as closed sheets' : 'Use the open sheets'}</button>
    </div>
  );
}

const KIND_LABEL = { decision: 'Decision', luck: 'Luck', read: 'Opponent\'s call' } as const;
const KIND_TONE = { decision: 'bg-g-mistake', luck: 'bg-luck', read: 'bg-ink' } as const;

function TurningPoints({ a }: { a: GameAnalysis }) {
  return (
    <div>
      <h2 className="heading mb-2 text-xl">Moments that mattered</h2>
      {!a.turningPoints.length && <p className="text-sm text-muted">No single turn swung the game sharply.</p>}
      <ol className="space-y-3 text-sm">
        {a.turningPoints.slice(0, 6).map((tp, i) => (
          <li key={i} className="grid grid-cols-[3.25rem_1fr] gap-2">
            <a href={`#turn-${tp.turn}`} className="font-semibold underline-offset-2 hover:underline">Turn {tp.turn}</a>
            <div>
              <span className="mr-1.5 inline-flex items-center gap-1 font-medium"><span className={`h-2 w-2 rounded-full ${KIND_TONE[tp.kind]}`} aria-hidden />{KIND_LABEL[tp.kind]}.</span>
              <span className="text-muted">{tp.text}</span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
