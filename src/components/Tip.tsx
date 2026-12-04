'use client';
import { useEffect, useState } from 'react';
import { TIPS_STORAGE } from '@/lib/storage';

function seen(): string[] {
  try { return JSON.parse(localStorage.getItem(TIPS_STORAGE) ?? '[]'); } catch { return []; }
}

/** A one-line tip shown the first time someone opens a page; dismissing it is remembered. */
export function Tip({ id, children }: { id: string; children: React.ReactNode }) {
  const [show, setShow] = useState(false);
  useEffect(() => { setShow(!seen().includes(id)); }, [id]);
  if (!show) return null;
  const dismiss = () => {
    localStorage.setItem(TIPS_STORAGE, JSON.stringify([...new Set([...seen(), id])]));
    setShow(false);
  };
  return (
    <div role="note" className="flex max-w-3xl items-start gap-3 rounded-md border border-accent/40 bg-accent/8 px-3 py-2 text-sm motion-safe:animate-[pop_200ms_ease-out]">
      <span className="mt-0.5 rounded bg-accent px-1.5 text-[10px] font-bold uppercase tracking-wide text-on-accent">Tip</span>
      <p className="flex-1">{children}</p>
      <button type="button" onClick={dismiss} className="text-muted transition-colors hover:text-ink" aria-label="Dismiss tip">Got it</button>
    </div>
  );
}
