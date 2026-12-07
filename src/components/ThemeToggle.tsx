'use client';
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { BallIcon } from './BallIcon';
import { THEME_KEY, type Theme } from '@/lib/theme';

const listeners = new Set<() => void>();
function subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }
const current = (): Theme => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

function apply(theme: Theme) {
  document.documentElement.setAttribute('data-theme', theme);
  listeners.forEach(l => l());
}

const OPTIONS: Array<{ theme: Theme; ball: 'premier' | 'dusk'; ballName: string; label: string }> = [
  { theme: 'light', ball: 'premier', ballName: 'Premier Ball', label: 'Day' },
  { theme: 'dark', ball: 'dusk', ballName: 'Dusk Ball', label: 'Night' },
];

/** Day/night switch: a Premier Ball for the light theme, a Dusk Ball for the dark one. */
export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, current, () => 'light' as Theme);

  // React clears the attribute the head script set when Strict Mode remounts <html> in dev.
  useLayoutEffect(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark') apply(saved);
      else apply(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    } catch { /* storage unavailable: keep whatever is set */ }
  }, []);

  function choose(t: Theme) {
    apply(t);
    try { localStorage.setItem(THEME_KEY, t); } catch { /* not persisted */ }
  }

  return (
    <div role="radiogroup" aria-label="Colour theme" className="flex items-center rounded-full border border-line bg-panel2 p-0.5">
      {OPTIONS.map(o => {
        const on = theme === o.theme;
        return (
          <button key={o.theme} role="radio" aria-checked={on} onClick={() => choose(o.theme)}
            title={`${o.label} theme (${o.ballName})`}
            className={`flex items-center gap-1.5 rounded-full py-1 pl-1 pr-3 text-sm font-medium transition-colors ${on ? 'bg-panel text-ink shadow-[inset_0_0_0_1.5px_var(--color-ink)]' : 'text-muted hover:text-ink'}`}>
            <span className={`transition-[filter,opacity] ${on ? '' : 'opacity-60 grayscale'}`}><BallIcon ball={o.ball} /></span>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
