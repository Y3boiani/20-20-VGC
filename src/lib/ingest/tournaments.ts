/**
 * Tournament team lists from Limitless (play.limitlesstcg.com public API, no key needed). Full
 * sets (species, item, ability, four moves) from grassroots Champions events; used to learn which
 * moves and items fit which teams, not for usage numbers (tournament teams aren't the ladder).
 *
 * The API's format field is unreliable (M-D events are often tagged M-C or CUSTOM), so the
 * regulation comes from the event name ("REG M-D") or, failing that, the format field when the
 * date is inside that regulation's period. Ambiguous events are skipped. Low volume and polite:
 * a few events per run, cached forever by id.
 */
import { FORMATS, type VGCFormat } from '../formats';
import { genFor, toID } from '../dex';
import type { Store } from '../refresh/store';
import type { SheetTeam } from './replayStats';

const API = 'https://play.limitlesstcg.com/api';

export interface LimitlessTournament { id: string; game?: string; format?: string; name: string; date: string; players?: number }
interface LimitlessMon { id?: string; name: string; item?: string; ability?: string; attacks?: string[] }
interface LimitlessStanding { decklist?: LimitlessMon[] | null; record?: { wins: number; losses: number; ties: number } }

export interface TournamentSource {
  list(page: number): Promise<LimitlessTournament[]>;
  standings(id: string): Promise<LimitlessStanding[]>;
  pause(ms: number): Promise<void>;
}

async function getJSON(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { 'User-Agent': 'vgc-analyzer', Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Limitless returned ${res.status}`);
  return res.json();
}

export const limitless: TournamentSource = {
  list: async page => (await getJSON(`${API}/tournaments?game=VGC&limit=50&page=${page}`)) as LimitlessTournament[],
  standings: async id => (await getJSON(`${API}/tournaments/${id}/standings`)) as LimitlessStanding[],
  pause: ms => new Promise<void>(r => setTimeout(r, ms)),
};

const startOf = (f: VGCFormat) => `${f.since}-01`;

/** Which of our regulations an event was played in, or null when it can't be told. */
export function regulationOf(t: LimitlessTournament): VGCFormat | null {
  const day = t.date.slice(0, 10);
  // "Reg M-E", "Regulation MD", "M-E": a "reg" word or the hyphen, so a plain "me" isn't read as M-E.
  const named = /\b(?:reg(?:ulation)?(?:\s*set)?\s*m-?|m-)([a-z])\b/i.exec(t.name);
  const byShort = (letter: string) => FORMATS.find(f => f.short.toLowerCase() === `reg m-${letter.toLowerCase()}`) ?? null;
  if (named) {
    const f = byShort(named[1]);
    return f && day >= startOf(f) ? f : null;
  }
  const code = /^M-([A-Z])$/i.exec(t.format ?? '');
  if (!code) return null;
  const f = byShort(code[1]);
  if (!f || day < startOf(f)) return null;
  // Trust the format field only before the next regulation began (organisers often don't update it).
  const newer = FORMATS.filter(x => startOf(x) > startOf(f)).map(startOf).sort()[0];
  return newer && day >= newer ? null : f;
}

export const tournamentKey = (formatId: string, id: string) => `tournaments/${formatId}/${id}.json`;
const indexKey = (formatId: string) => `tournaments/${formatId}/index.json`;

export interface TournamentFile { id: string; name: string; date: string; players: number; teams: SheetTeam[] }

/** Team lists of finished events for `format` not imported yet (at most `max` events per run). */
export async function importTournaments(store: Store, format: VGCFormat, src: TournamentSource = limitless, opt: { max?: number; minPlayers?: number; now?: Date; log?: (...a: unknown[]) => void } = {}): Promise<{ imported: number; teams: number }> {
  const max = opt.max ?? 10;
  const minPlayers = opt.minPlayers ?? 8;
  const log = opt.log ?? (() => {});
  const now = opt.now ?? new Date();
  const doneBy = new Date(now.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
  const gen = genFor(format);
  const index = JSON.parse((await store.get(indexKey(format.id))) ?? '{}') as Record<string, 'imported' | 'skipped'>;

  const todo: LimitlessTournament[] = [];
  for (let page = 1; page <= 10 && todo.length < max; page++) {
    let list: LimitlessTournament[];
    try { list = await src.list(page); } catch (e) { log(`  tournaments: ${e instanceof Error ? e.message : e}`); break; }
    await src.pause(1500);
    if (!list.length) break;
    for (const t of list) {
      if (index[t.id] || !t.date || t.date.slice(0, 10) > doneBy || (t.players ?? 0) < minPlayers) continue;
      if (regulationOf(t)?.id === format.id) todo.push(t);
      if (todo.length >= max) break;
    }
    // Pages are newest first: stop once we're before the regulation began.
    if (list.every(t => (t.date ?? '').slice(0, 10) < startOf(format))) break;
  }

  let imported = 0, teams = 0;
  for (const t of todo) {
    try {
      const standings = await src.standings(t.id);
      const day = t.date.slice(0, 10);
      const out: SheetTeam[] = [];
      for (const s of standings) {
        const mons = (s.decklist ?? []).filter(m => m?.name);
        if (mons.length < 4) continue;
        // Skip teams with Pokémon or items this game doesn't have (other games, typos).
        const sets = mons.map(m => ({ species: gen.species.get(toID(m.name))?.name ?? '', item: m.item || undefined, ability: m.ability || undefined, moves: (m.attacks ?? []).filter(Boolean) }));
        if (sets.some(x => !x.species || (x.item && !gen.items.get(toID(x.item))))) continue;
        out.push({ sets, brought: null, won: null, day, source: 'tournament' });
      }
      await store.put(tournamentKey(format.id, t.id), JSON.stringify({ id: t.id, name: t.name, date: day, players: t.players ?? 0, teams: out } satisfies TournamentFile));
      index[t.id] = 'imported';
      imported++; teams += out.length;
      log(`  ${t.name}: ${out.length} teams`);
    } catch (e) {
      log(`  skip ${t.name}: ${e instanceof Error ? e.message : e}`);
    }
    await src.pause(1500);
  }
  await store.put(indexKey(format.id), JSON.stringify(index));
  return { imported, teams };
}

/** Every stored tournament team for a format. */
export async function tournamentTeams(store: Store, formatId: string): Promise<SheetTeam[]> {
  const out: SheetTeam[] = [];
  for (const k of await store.list(`tournaments/${formatId}`)) {
    if (k.endsWith('/index.json') || !k.endsWith('.json')) continue;
    const t = await store.get(k);
    if (t) out.push(...(JSON.parse(t) as TournamentFile).teams);
  }
  return out;
}
