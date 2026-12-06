import Link from 'next/link';
import { FORMATS } from '@/lib/formats';
import { HomeHub, QuickReview } from '@/components/HomeHub';
import { SampleGame } from '@/components/SampleGame';

const TOOLS = [
  { href: '/replay', title: 'Review a game', body: 'Paste a Showdown replay link. See which turns were good calls, which were mistakes, and which were just bad luck.' },
  { href: '/meta', title: 'See the meta', body: 'Who is rising and falling, how each Pokémon is built, speed tiers, and the pairs people bring together.' },
  { href: '/build', title: 'Build a team', body: 'Start from a Pokémon or an idea. Get suggestions with reasons, then sets filled in with one click.' },
  { href: '/builder', title: 'Check a team', body: 'Paste or tweak a team, then see its matchups, speed and roles against the most used Pokémon.' },
  { href: '/teams', title: 'My teams', body: 'Saved teams, favourite Pokémon and recent reviews, kept in this browser. Share a team with one link.' },
];

export default function Home() {
  return (
    <div className="space-y-16">
      <section className="space-y-6">
        <h1 className="display max-w-[16ch] text-5xl sm:text-7xl">Grade the click, not the dice.</h1>
        <p className="max-w-[60ch] text-lg leading-relaxed text-muted">
          Hindsight is 20/20. Most reviews judge a play by what happened next. This one judges it by what you could
          know when you chose, and keeps your opponent&apos;s calls and the dice rolls separate.
        </p>
        <QuickReview />
      </section>

      <SampleGame />

      <HomeHub />

      <nav aria-label="Tools" className="grid gap-x-10 md:grid-cols-2">
        {TOOLS.map(t => (
          <Link key={t.href} href={t.href} className="group grid grid-cols-1 gap-1 border-t border-line py-4 sm:grid-cols-[11rem_1fr] sm:gap-4">
            <span className="heading text-lg group-hover:text-accent">{t.title}</span>
            <span className="max-w-prose text-muted">{t.body}</span>
          </Link>
        ))}
      </nav>

      <p className="max-w-prose text-sm text-muted">
        Built for Pokémon Champions VGC:{' '}
        {FORMATS.map(f => f.current ? <strong key={f.id} className="text-ink">{f.short} (current)</strong> : f.short).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, ', ', x] : [x]), [])}.
      </p>
    </div>
  );
}
