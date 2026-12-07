import Link from 'next/link';
import { FORMATS } from '@/lib/formats';
import { HomeHub, QuickReview } from '@/components/HomeHub';
import { HeroSample, SAMPLE_BEST, SAMPLE_GRADED, SAMPLE_LUCK } from '@/components/SampleGame';
import { Mascot } from '@/components/Mascot';

const TOOLS = [
  { href: '/replay', title: 'Review a game', body: 'Paste a Showdown replay link. See which turns were good calls, which were mistakes, and which were just bad luck.' },
  { href: '/meta', title: 'See the meta', body: 'Who is rising and falling, how each Pokémon is built, speed tiers, and the pairs people bring together.' },
  { href: '/build', title: 'Build a team', body: 'Start from a Pokémon or an idea. Get suggestions with reasons, then sets filled in with one click.' },
  { href: '/builder', title: 'Check a team', body: 'Paste or tweak a team, then see its matchups, speed and roles against the most used Pokémon.' },
  { href: '/teams', title: 'My teams', body: 'Saved teams, favourite Pokémon and recent reviews, kept in this browser. Share a team with one link.' },
];

const LANES = [
  { title: 'Your call', tone: 'bg-g-best', body: 'Graded only on what you could see before you chose: their likely sets, speed and habits. Never on what happened next.' },
  { title: "Their call", tone: 'bg-ink', body: 'How much the move your opponent actually picked helped or hurt you. A good read by them is not your mistake.' },
  { title: 'Luck', tone: 'bg-luck', body: 'Crits, misses, damage rolls and flinches, measured on their own, so a bad roll never counts against your play.' },
];

/** The Leaf Blade slash that crosses the hero during the entrance. */
function Slash() {
  return (
    <svg className="intro-slash pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="leaf" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-leaf)" stopOpacity="0.95" />
          <stop offset="1" stopColor="var(--color-leaf)" stopOpacity="0.15" />
        </linearGradient>
      </defs>
      <path d="M97 6 Q 62 46 3 94" fill="none" stroke="var(--color-leaf)" strokeOpacity="0.25" strokeWidth="34" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <path d="M97 6 Q 62 46 3 94" fill="none" stroke="url(#leaf)" strokeWidth="14" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <path d="M97 6 Q 62 46 3 94" fill="none" stroke="white" strokeOpacity="0.8" strokeWidth="3" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function Home() {
  return (
    <div className="space-y-20">
      <section className="relative isolate space-y-8" aria-labelledby="hero">
        <Slash />
        <div className="grid items-end gap-x-8 gap-y-2 sm:grid-cols-[1fr_auto]">
          <div className="space-y-5">
            <h1 id="hero" className="display max-w-[14ch] pr-20 text-[2.6rem] sm:pr-0 sm:text-7xl">Grade the click, not the dice.</h1>
            <p className="max-w-[46ch] text-lg text-muted">Paste a Showdown replay. See which turns were you, and which were the dice.</p>
            <QuickReview />
          </div>
          <div className="absolute -top-3 right-0 sm:static sm:justify-self-end"><Mascot /></div>
        </div>
        <div className="intro-reveal"><HeroSample /></div>
      </section>

      <section className="space-y-6" aria-labelledby="how">
        <div className="max-w-3xl space-y-2">
          <h2 id="how" className="heading text-2xl sm:text-3xl">The best call on {SAMPLE_BEST} of {SAMPLE_GRADED} turns, and still a loss.</h2>
          <p className="max-w-prose text-muted">
            In the example the dice swung about {SAMPLE_LUCK} Pokémon&apos;s worth of damage against the losing side. Every review keeps three things apart:
          </p>
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          {LANES.map(l => (
            <div key={l.title} className="space-y-2">
              <p className="heading flex items-center gap-2 text-lg"><span className={`h-2.5 w-6 rounded-[2px] ${l.tone}`} aria-hidden />{l.title}</p>
              <p className="max-w-prose text-muted">{l.body}</p>
            </div>
          ))}
        </div>
      </section>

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
