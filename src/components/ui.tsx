'use client';
import type { Grade } from '@/lib/engine/analyze';
import { GRADE_LABEL, type Tone } from '@/lib/plain';

export function spriteUrl(species: string) {
  const s = species.toLowerCase();
  const [base, ...rest] = s.split('-');
  const id = (x: string) => x.replace(/[^a-z0-9]/g, '');
  const forme = rest.join('');
  return `https://play.pokemonshowdown.com/sprites/gen5/${id(base)}${forme ? `-${id(forme)}` : ''}.png`;
}

export function Sprite({ species, size = 40 }: { species: string; size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={spriteUrl(species)} alt={species} width={size} height={size} className="inline-block"
      style={{ imageRendering: 'pixelated' }}
      onError={e => { const img = e.currentTarget; const base = species.split('-')[0].toLowerCase().replace(/[^a-z0-9]/g, ''); if (!img.src.endsWith(`/${base}.png`)) img.src = `https://play.pokemonshowdown.com/sprites/gen5/${base}.png`; }} />
  );
}

/** Grades follow the in-game HP bar: green while healthy, yellow, then red. */
export const GRADE_FILL: Record<Grade, string> = {
  Best: 'bg-g-best',
  Good: 'bg-g-good',
  Inaccuracy: 'bg-g-inacc',
  Mistake: 'bg-g-mistake',
  Blunder: 'bg-g-blunder',
  Forced: 'bg-g-none',
  Unknown: 'bg-g-none/50',
};

export function GradeBadge({ grade }: { grade: Grade }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
      <span className={`h-2.5 w-5 rounded-sm ${GRADE_FILL[grade]}`} aria-hidden />
      {GRADE_LABEL[grade]}
    </span>
  );
}

const TONE_TEXT: Record<Tone, string> = { good: 'text-good', bad: 'text-bad', neutral: 'text-ink' };

/** A label and a plain verdict, e.g. "Luck: hurt you a little". The number sits in the tooltip. */
export function Verdict({ label, text, tone, title }: { label: string; text: string; tone: Tone; title?: string }) {
  return (
    <div title={title}>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={`font-semibold ${TONE_TEXT[tone]}`}>{text}</dd>
    </div>
  );
}

/** Shown wherever an AI feature is offered but Gemini isn't set up yet. */
export function AiSetupNote({ help }: { help: string }) {
  return (
    <div className="max-w-prose rounded-md border border-dashed border-line p-3 text-sm">
      <p className="font-semibold">Turn on the AI features (free)</p>
      <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-muted">
        <li>Get a free key at <a className="underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>.</li>
        <li>Add <code className="rounded bg-panel2 px-1">GEMINI_API_KEY=your-key</code> to <code className="rounded bg-panel2 px-1">.env.local</code> in the project folder.</li>
        <li>Restart the app.</li>
      </ol>
      <p className="sr-only">{help}</p>
    </div>
  );
}

export function Signed({ v, digits = 2 }: { v: number | null; digits?: number }) {
  if (v === null || v === undefined) return <span className="text-muted">n/a</span>;
  const cls = v > 0.005 ? 'text-good' : v < -0.005 ? 'text-bad' : 'text-muted';
  return <span className={`tabular-nums ${cls}`}>{v > 0 ? '+' : v < 0 ? '−' : ''}{Math.abs(v).toFixed(digits)}</span>;
}

export function Bar({ p, color = 'bg-ink/70' }: { p: number; color?: string }) {
  return (
    <div className="h-1.5 w-full rounded-sm bg-panel2">
      <div className={`h-1.5 rounded-sm ${color}`} style={{ width: `${Math.max(2, Math.min(100, p * 100))}%` }} />
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return <div role="status" className="flex items-center gap-2 text-sm text-muted"><span className="h-4 w-4 animate-spin rounded-full border-2 border-ink border-t-transparent" />{label}</div>;
}
