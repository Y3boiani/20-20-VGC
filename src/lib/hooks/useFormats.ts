'use client';
import { useEffect, useState } from 'react';
import { CURRENT_FORMAT, FORMATS, type VGCFormat } from '../formats';

/**
 * The live regulation list. Starts from the built-in one (so the first render works) and swaps in
 * the server's, which includes regulations the refresh job found and the current one it chose.
 */
let cached: { formats: VGCFormat[]; current: string } | null = null;
let pending: Promise<{ formats: VGCFormat[]; current: string }> | null = null;

export function useFormats(): { formats: VGCFormat[]; current: string; loaded: boolean } {
  const [state, setState] = useState(cached ?? { formats: FORMATS, current: CURRENT_FORMAT.id });
  useEffect(() => {
    if (cached) { setState(cached); return; }
    pending ??= fetch('/api/formats').then(r => r.json()).then(j => (cached = { formats: j.formats, current: j.current }));
    let live = true;
    pending.then(c => { if (live) setState(c); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return { ...state, loaded: !!cached };
}

/**
 * For pages whose format starts as the built-in current one: move to the live current regulation
 * once known, unless the page already picked one (from the URL or the player).
 */
export function useLiveCurrent(format: string, setFormat: (id: string) => void, enabled = true) {
  const { current, loaded } = useFormats();
  useEffect(() => {
    if (enabled && loaded && format === CURRENT_FORMAT.id && current !== format) setFormat(current);
  }, [loaded, current, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}
