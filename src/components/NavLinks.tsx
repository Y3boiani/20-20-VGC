'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ThemeToggle } from './ThemeToggle';
import { Logo } from './Logo';

const LINKS = [
  { href: '/replay', label: 'Review', match: ['/replay'] },
  { href: '/meta', label: 'Meta', match: ['/meta'] },
  { href: '/build', label: 'Build', match: ['/build', '/builder', '/ideas', '/team'] },
  { href: '/teams', label: 'My teams', match: ['/teams'] },
];

export function NavLinks() {
  const path = usePathname();
  return (
    <nav className="mx-auto flex max-w-6xl flex-wrap items-end gap-x-6 px-4 pt-3">
      <Link href="/" className="group mr-4 flex items-center gap-2 pb-2" aria-label="20/20 VGC Analyser, home">
        <Logo size={34} className="transition-transform duration-200 group-hover:-rotate-6 group-active:scale-95" />
        <span className="display text-2xl">20/20</span>
        <span className="text-sm font-medium text-muted">VGC Analyser</span>
      </Link>
      {LINKS.map(l => {
        const active = l.match.some(m => path === m || path.startsWith(`${m}/`));
        return (
          <Link key={l.href} href={l.href} aria-current={active ? 'page' : undefined}
            className={`-mb-0.5 border-b-4 pb-2 text-sm font-medium ${active ? 'border-accent text-ink' : 'border-transparent text-muted hover:border-line hover:text-ink'} transition-colors`}>
            {l.label}
          </Link>
        );
      })}
      <div className="ml-auto self-center pb-2"><ThemeToggle /></div>
    </nav>
  );
}
