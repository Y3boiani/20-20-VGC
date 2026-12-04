import Link from 'next/link';
import { FORMATS } from '@/lib/formats';
import type { TurnAnalysis } from '@/lib/engine/analyze';
import { GameStrip } from '@/components/GameStrip';

// A sample game for the hero: a close win where the dice, not the decisions, did the damage.
const SAMPLE = ([
  ['Best', 0.1, 0], ['Good', -0.2, 0.05], ['Best', 0.3, -0.6], ['Inaccuracy', 0, 0.1],
  ['Best', -0.4, 0], ['Mistake', 0.2, -0.1], ['Best', 0, 0.45], ['Good', 0.1, -0.3], ['Best', 0, 0],
] as const).map(([grade, readSwing, luckSwing], i) => ({ turn: i + 1, grade, readSwing, luckSwing, chosen: '' })) as unknown as TurnAnalysis[];

const TOOLS = [
  { href: '/replay', title: 'Review a game', body: 'Paste a Showdown replay link. See which turns were good calls, which were mistakes, and which were just bad luck.' },
  { href: '/meta', title: 'The meta', body: 'Who is rising and falling, how each Pokémon is built, speed tiers, and the pairs people bring together.' },
  { href: '/ideas', title: 'Team ideas', body: 'Pick a format and get complete teams built from what is winning right now, ready to copy into Showdown.' },
  { href: '/builder', title: 'Team builder', body: 'Build or paste a team, fill sets with one click, then check its weak spots against the most used Pokémon.' },
];

export default function Home() {
  return (
    <div className="space-y-16">
      <section className="space-y-8">
        <h1 className="display max-w-[16ch] text-5xl sm:text-7xl">Grade the click, not the dice.</h1>
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[1fr_1.5fr]">
        <div className="space-y-5">
          <p className="max-w-prose text-lg leading-relaxed text-muted">
            Hindsight is 20/20. Most reviews judge a play by what happened next; this one judges it by what you could
            know when you chose, and keeps your opponent&apos;s calls and the dice rolls separate.
          </p>
          <Link href="/replay" className="btn inline-block">Review a game</Link>
        </div>
        <div className="card min-w-0">
          <GameStrip turns={SAMPLE} />
          <p className="mt-2 text-xs text-muted">Example game. On turn 3 a crit cost a Pokémon, but the play was still the best call.</p>
        </div>
        </div>
      </section>

      <section className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
        {TOOLS.map(t => (
          <Link key={t.href} href={t.href} className="group block border-t-4 border-ink pt-3">
            <h2 className="heading text-xl group-hover:underline group-hover:underline-offset-4">{t.title}</h2>
            <p className="mt-2 max-w-prose text-muted">{t.body}</p>
          </Link>
        ))}
      </section>

      <section>
        <h2 className="heading mb-3 text-xl">Formats</h2>
        <p className="max-w-prose text-sm text-muted">
          Built for Pokémon Champions VGC:{' '}
          {FORMATS.map(f => f.current ? <strong key={f.id} className="text-ink">{f.short} (current)</strong> : f.short).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, ', ', x] : [x]), [])}.
        </p>
      </section>
    </div>
  );
}
