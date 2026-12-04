'use client';
import SPRITES from '@/lib/itemSprites.json';

const SHEET = 'https://play.pokemonshowdown.com/sprites/itemicons-sheet.png';
const INDEX = SPRITES as Record<string, number>;

/** Showdown's item icon (24 px sheet cell, scaled); nothing when the item has no icon. */
export function ItemIcon({ item, size = 24, className = '', title }: { item: string | undefined | null; size?: number; className?: string; title?: string }) {
  const n = item ? INDEX[item] : undefined;
  if (n === undefined) return null;
  const k = size / 24;
  return (
    <span role="img" aria-label={item!} title={title ?? item!} className={`inline-block shrink-0 align-middle ${className}`}
      style={{
        width: size, height: size, imageRendering: 'pixelated',
        backgroundImage: `url(${SHEET})`, backgroundRepeat: 'no-repeat',
        backgroundSize: `${384 * k}px auto`,
        backgroundPosition: `${-(n % 16) * 24 * k}px ${-Math.floor(n / 16) * 24 * k}px`,
      }} />
  );
}

/** Icon and name together, the usual way an item is shown. */
export function ItemLabel({ item, size = 24, className = '' }: { item: string | undefined | null; size?: number; className?: string }) {
  if (!item) return <span className={`text-muted ${className}`}>No item</span>;
  return <span className={`inline-flex items-center gap-1 ${className}`}><ItemIcon item={item} size={size} /><span className="truncate">{item}</span></span>;
}
