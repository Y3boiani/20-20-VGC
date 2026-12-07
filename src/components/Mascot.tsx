'use client';
import { useEffect } from 'react';
import { INTRO_KEY } from '@/lib/theme';

/**
 * Mega Sceptile, the site's mascot: drops in beside the headline on the first visit of a session
 * (see `.intro-*` in globals.css), then idles; hovering makes it hop.
 */
export function Mascot() {
  useEffect(() => {
    // After the entrance has played, mark it seen so a return to the page (or a reload) skips it.
    const t = setTimeout(() => {
      try { sessionStorage.setItem(INTRO_KEY, '1'); } catch { /* not persisted */ }
      document.documentElement.dataset.intro = 'seen';
    }, 1200);
    return () => clearTimeout(t);
  }, []);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="https://play.pokemonshowdown.com/sprites/ani/sceptile-mega.gif" alt="Mega Sceptile"
      width={74} height={97}
      className="mascot intro-drop h-[97px] w-[74px] select-none sm:h-[194px] sm:w-[148px]"
      style={{ imageRendering: 'pixelated' }} draggable={false} />
  );
}
