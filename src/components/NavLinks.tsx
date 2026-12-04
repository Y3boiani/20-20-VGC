'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ThemeToggle } from './ThemeToggle';

const LINKS = [
  { href: '/replay', label: 'Review a game' },
  { href: '/meta', label: 'Meta' },
  { href: '/ideas', label: 'Team ideas' },
  { href: '/builder', label: 'Team builder' },
];

export function NavLinks() {
  const path = usePathname();
  return (
    <nav className="mx-auto flex max-w-6xl flex-wrap items-end gap-x-6 px-4 pt-3">
      <Link href="/" className="mr-4 flex items-baseline gap-1.5 pb-2" aria-label="20/20 VGC Analyser, home">
        <span className="display text-2xl">20/20</span>
        <span className="text-sm font-medium text-muted">VGC Analyser</span>
      </Link>
      {LINKS.map(l => {
        const active = path.startsWith(l.href);
        return (
          <Link key={l.href} href={l.href} aria-current={active ? 'page' : undefined}
            className={`-mb-0.5 border-b-4 pb-2 text-sm font-medium ${active ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
            {l.label}
          </Link>
        );
      })}
      <div className="ml-auto self-center pb-2"><ThemeToggle /></div>
    </nav>
  );
}
