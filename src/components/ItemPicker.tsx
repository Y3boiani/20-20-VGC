'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ItemIcon } from './ItemIcon';

/**
 * Item field as a tile picker: this Pokémon's common items first (with how often they're used),
 * then every item, searchable. Items a teammate already holds are marked (Item Clause).
 */
export function ItemPicker({ id, value, onChange, common, all, takenBy, species, stones = {} }: {
  id?: string;
  value: string | undefined;
  onChange: (item: string) => void;
  common: Array<[string, number]>;
  all: string[];
  /** Item → teammate holding it. */
  takenBy: Record<string, string>;
  species?: string;
  /** Mega Stone → its species; other species' stones are left out of "Other items". */
  stones?: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const needle = q.trim().toLowerCase();
  const commonShown = common.filter(([k]) => k && k.toLowerCase().includes(needle)).slice(0, 12);
  const rest = useMemo(() => {
    const seen = new Set(common.map(([k]) => k));
    const base = species?.replace(/-Mega(-[XYZ])?$/, '');
    return all.filter(k => !seen.has(k) && (!stones[k] || stones[k] === base) && k.toLowerCase().includes(needle)).slice(0, needle ? 60 : 36);
  }, [all, common, needle, stones, species]);

  function pick(item: string) { onChange(item); setOpen(false); setQ(''); }

  const tile = (item: string, p?: number) => {
    const holder = takenBy[item];
    return (
      <button key={item} type="button" onClick={() => pick(item)} title={holder ? `${holder} already holds ${item}` : item}
        className={`flex min-w-0 items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs transition-[border-color,transform] duration-150 active:scale-[0.97]
          ${item === value ? 'border-accent bg-accent/10' : 'border-line bg-panel hover:border-accent'} ${holder ? 'opacity-55' : ''}`}>
        <ItemIcon item={item} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{item}</span>
          {(p !== undefined || holder) && <span className="block truncate text-[10px] text-muted">{holder ? `on ${holder}` : `${Math.round(p! * 100)}% use it`}</span>}
        </span>
      </button>
    );
  };

  return (
    <div className="relative" ref={root}>
      <button id={id} type="button" className="input flex items-center gap-2 text-left" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {value ? <><ItemIcon item={value} /><span className="flex-1 truncate">{value}</span></> : <span className="flex-1 text-muted">Choose an item</span>}
        <span className="text-muted" aria-hidden>▾</span>
      </button>
      {open && (
        <div role="dialog" aria-label="Choose an item"
          className="absolute left-0 z-30 mt-1 w-[min(34rem,calc(100vw-2rem))] space-y-3 rounded-md border border-line bg-panel p-3 shadow-lg motion-safe:animate-[pop_140ms_ease-out]">
          <input ref={search} className="input" placeholder="Search items" value={q} onChange={e => setQ(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { const first = commonShown[0]?.[0] ?? rest[0]; if (first) pick(first); } }} />
          {commonShown.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-muted">Common{species ? ` on ${species}` : ''}</p>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">{commonShown.map(([k, p]) => tile(k, p))}</div>
            </div>
          )}
          {rest.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-muted">{needle ? 'Other items' : 'Other items (search to see all)'}</p>
              <div className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">{rest.map(k => tile(k))}</div>
            </div>
          )}
          {!commonShown.length && !rest.length && <p className="text-sm text-muted">No item matches “{q}”.</p>}
          {value && <button type="button" className="text-xs text-muted underline-offset-2 hover:underline" onClick={() => pick('')}>Remove item</button>}
        </div>
      )}
    </div>
  );
}
