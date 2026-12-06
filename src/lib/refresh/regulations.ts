/**
 * The regulation lifecycle: find new Champions VGC regulations on Showdown, add them, and hand
 * over "current" when the new one is where the games are.
 *
 *  - Detect: Showdown's server config lists its ladder formats by name ("[Gen 9 Champions] VGC 2026
 *    Reg M-E"). A name we don't know becomes a registry entry; the refresh job then backfills it
 *    like any new format, and imports tournaments tagged with it.
 *  - Adopt: a regulation newer than the current one takes over once it had at least as many ladder
 *    games in the last day as the current one (and at least `minGames`), or at once if Showdown no
 *    longer lists the current one. The old current one becomes "previous"; the one before that is
 *    retired by the job.
 */
import { CURRENT_FORMAT, FORMATS, formatFromShowdownName, regulationKey, type Registry, type VGCFormat } from '../formats';
import { readRegistry, writeRegistry } from '../registry';
import type { Fetcher } from './fetchNew';
import type { Store } from './store';

export interface FormatSource {
  /** Names of Showdown's current ladder formats that mention Champions VGC. */
  ladderNames(): Promise<string[]>;
}

const FORMATS_URL = 'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/config/formats.ts';

export const showdownFormats: FormatSource = {
  async ladderNames() {
    const res = await fetch(FORMATS_URL, { headers: { 'User-Agent': 'vgc-analyzer' } });
    if (!res.ok) throw new Error(`Showdown's format list returned ${res.status}`);
    const text = await res.text();
    return [...text.matchAll(/name:\s*["'](\[Gen \d+ Champions\] VGC[^"']*)["']/g)].map(m => m[1]);
  },
};

const DAY = 86400;

/** Public ladder games in the last day for a format and its Bo3 variant (pages the replay search). */
export async function gamesLastDay(fetcher: Fetcher, format: VGCFormat, now: number): Promise<number> {
  let count = 0;
  for (const fid of [format.id, ...(format.aliases ?? [])]) {
    let before = now;
    for (let page = 0; page < 20; page++) {
      const hits = await fetcher.search(fid, before).catch(() => []);
      await fetcher.pause(250);
      const recent = hits.filter(h => h.uploadtime > now - DAY);
      count += recent.length;
      if (recent.length < hits.length || hits.length < 50) break;
      before = Math.min(...hits.map(h => h.uploadtime));
    }
  }
  return count;
}

export interface LifecycleResult { added: string[]; adopted?: string; notes: string[] }

export const emptyRegistry = (): Registry => ({ added: [], current: CURRENT_FORMAT.id, retired: {} });

/** Read Showdown's list, add new regulations, maybe switch the current one. Saves the registry. */
export async function updateRegulations(store: Store, source: FormatSource, fetcher: Fetcher, opt: { now: Date; minGames?: number; log?: (...a: unknown[]) => void }): Promise<LifecycleResult> {
  const log = opt.log ?? (() => {});
  const minGames = opt.minGames ?? 20;
  const reg = (await readRegistry(store)) ?? emptyRegistry();
  const res: LifecycleResult = { added: [], notes: [] };
  const event = (text: string) => { reg.events = [...(reg.events ?? []), { at: opt.now.getTime(), text }].slice(-20); res.notes.push(text); log(`  ${text}`); };

  let names: string[];
  try { names = await source.ladderNames(); } catch (e) {
    res.notes.push(`Couldn't read Showdown's format list: ${e instanceof Error ? e.message : e}`);
    return res;
  }
  reg.checkedAt = opt.now.getTime();
  const listed = new Set<string>();
  for (const name of names) {
    const f = formatFromShowdownName(name, opt.now);
    if (!f) continue;
    listed.add(f.id);
    if (FORMATS.some(x => x.id === f.id) || reg.added.some(x => x.id === f.id)) continue;
    reg.added.push(f);
    res.added.push(f.id);
    event(`Found ${f.name} on Showdown; collecting its games.`);
  }
  await writeRegistry(store, reg); // apply additions before counting games

  const current = FORMATS.find(f => f.id === reg.current) ?? CURRENT_FORMAT;
  const newer = FORMATS.filter(f => regulationKey(f.id) > regulationKey(current.id) && listed.has(f.id))
    .sort((a, b) => regulationKey(b.id) - regulationKey(a.id))[0];
  if (!newer) delete reg.pending;
  if (newer) {
    const now = Math.floor(opt.now.getTime() / 1000);
    const [gNew, gOld] = [await gamesLastDay(fetcher, newer, now), await gamesLastDay(fetcher, current, now)];
    const gone = !listed.has(current.id);
    delete reg.pending;
    if ((gNew >= minGames && gNew >= gOld) || (gone && gNew > 0)) {
      reg.current = newer.id;
      reg.adoptedAt = opt.now.getTime();
      res.adopted = newer.id;
      event(`${newer.short} is now the current regulation (${gNew} ladder games in the last day vs ${gOld} for ${current.short}).`);
    } else {
      reg.pending = { id: newer.id, games: gNew, currentGames: gOld, at: opt.now.getTime() };
      res.notes.push(`${newer.short}: ${gNew} ladder games in the last day vs ${gOld} for ${current.short}; it takes over when it has at least as many (and ${minGames}+).`);
    }
  }
  await writeRegistry(store, reg);
  return res;
}
