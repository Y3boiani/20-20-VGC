'use client';
/**
 * What the app remembers in this browser: saved teams, favourite Pokémon and recently reviewed
 * replays. Plain localStorage, nothing leaves the device. useSaved() keeps every component (and
 * other tabs) in step when one of them changes a list.
 */
import { useCallback, useEffect, useState } from 'react';
import type { TeamSet } from './team/paste';

export const SAVED_TEAMS = 'vgc-saved-teams-v1';
export const FAVOURITES = 'vgc-favourites-v1';
export const RECENT_REPLAYS = 'vgc-recent-replays-v1';

export interface SavedTeam { id: string; name: string; format: string; team: TeamSet[]; updated: number }
export interface RecentReplay {
  id: string;
  players: { p1: string; p2: string };
  winner: 'p1' | 'p2' | null;
  format: string;
  scores: { p1: number; p2: number };
  at: number;
}

const EVENT = 'vgc-saved-change';
const MAX_RECENT = 12;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
}

function write<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new CustomEvent(EVENT, { detail: key }));
}

/** A remembered list, kept in sync across components and tabs. Empty until the browser has loaded it. */
export function useSaved<T>(key: string, fallback: T): [T, (next: T | ((prev: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(fallback);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const load = () => setValue(read(key, fallback));
    load();
    setReady(true);
    const onChange = (e: Event) => { if (!(e instanceof CustomEvent) || e.detail === key) load(); };
    const onStorage = (e: StorageEvent) => { if (e.key === key) load(); };
    window.addEventListener(EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(EVENT, onChange); window.removeEventListener('storage', onStorage); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    const prev = read(key, fallback);
    write(key, typeof next === 'function' ? (next as (p: T) => T)(prev) : next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return [value, set, ready];
}

export const newId = () => Math.random().toString(36).slice(2, 10);

export function saveTeam(entry: Omit<SavedTeam, 'id' | 'updated'> & { id?: string }): string {
  const id = entry.id ?? newId();
  const list = read<SavedTeam[]>(SAVED_TEAMS, []).filter(t => t.id !== id);
  write(SAVED_TEAMS, [{ ...entry, id, updated: Date.now() }, ...list]);
  return id;
}

export function rememberReplay(r: Omit<RecentReplay, 'at'>) {
  const list = read<RecentReplay[]>(RECENT_REPLAYS, []).filter(x => x.id !== r.id);
  write(RECENT_REPLAYS, [{ ...r, at: Date.now() }, ...list].slice(0, MAX_RECENT));
}

export function toggleFavourite(species: string) {
  const list = read<string[]>(FAVOURITES, []);
  write(FAVOURITES, list.includes(species) ? list.filter(s => s !== species) : [...list, species]);
}

/** "3 hours ago" style label. */
export function ago(t: number, now = Date.now()): string {
  const m = Math.round((now - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} day${d > 1 ? 's' : ''} ago` : new Date(t).toLocaleDateString();
}

/**
 * Before something replaces the builder's team (a draft, an AI idea, a saved team), keep the
 * current one in My teams if it has Pokémon and was never saved, so nothing is lost.
 */
export function stashBuilderTeam(builderKey: string) {
  try {
    const j = JSON.parse(localStorage.getItem(builderKey) ?? 'null');
    const team = (j?.team ?? []).filter((s: TeamSet) => s.species);
    if (team.length && !j.savedId) saveTeam({ name: j.name || 'Unsaved team', format: j.format, team });
  } catch { /* nothing to keep */ }
}

/** Put a team in the builder (stashing what was there), ready to navigate to /builder. */
export function openInBuilder(builderKey: string, team: TeamSet[], format: string, extra: { name?: string; savedId?: string; notes?: string[] } = {}) {
  stashBuilderTeam(builderKey);
  localStorage.setItem(builderKey, JSON.stringify({
    team: team.map(s => ({ ...s, moves: [...s.moves, '', '', '', ''].slice(0, 4) })), format, ...extra,
  }));
}
