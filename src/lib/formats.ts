/**
 * Supported formats: Pokémon Champions VGC only. Older games (Scarlet/Violet and earlier) are no
 * longer played competitively, so the analyser models one set of mechanics: Stat Points instead of
 * EVs/IVs, Mega Evolution as the only gimmick, no Terastallization.
 *
 * `stats` lists the Smogon monthly "chaos" files that hold usage priors, most preferred first.
 */
export interface StatsSource { month: string; file: string }

export interface VGCFormat {
  id: string;
  name: string;
  /** Short name for tight spaces ("Reg M-D"). */
  short: string;
  current?: boolean;
  /** First month Smogon published stats for this regulation (YYYY-MM); the meta trends start here. */
  since: string;
  stats: StatsSource[];
  /** Other Showdown format ids that map onto this entry (Bo3 variants etc.). */
  aliases?: string[];
}

const sm = (month: string, file: string): StatsSource => ({ month, file });

/**
 * The regulations this code ships with. Newer ones are found on Showdown by the refresh job and
 * kept in `data/regulations.json` (see `applyRegistry`), so a new regulation needs no code change.
 */
export const BUILTIN_FORMATS: readonly VGCFormat[] = [
  {
    id: 'gen9championsvgc2026regmd', name: 'Champions VGC 2026 Reg M-D', short: 'Reg M-D', current: true, since: '2026-12',
    // M-D stats are not published yet; M-C shares most of the legal pool so it is the best prior.
    stats: [sm('2026-12', 'gen9championsvgc2026regmd'), sm('2026-11', 'gen9championsvgc2026regmc')],
    aliases: ['gen9championsvgc2026regmdbo3'],
  },
  {
    id: 'gen9championsvgc2026regmc', name: 'Champions VGC 2026 Reg M-C', short: 'Reg M-C', since: '2026-09',
    stats: [sm('2026-11', 'gen9championsvgc2026regmc'), sm('2026-10', 'gen9championsvgc2026regmc')],
    aliases: ['gen9championsvgc2026regmcbo3'],
  },
  {
    id: 'gen9championsvgc2026regmb', name: 'Champions VGC 2026 Reg M-B', short: 'Reg M-B', since: '2026-06',
    stats: [sm('2026-08', 'gen9championsvgc2026regmb')], aliases: ['gen9championsvgc2026regmbbo3'],
  },
  {
    id: 'gen9championsvgc2026regma', name: 'Champions VGC 2026 Reg M-A', short: 'Reg M-A', since: '2026-05',
    stats: [sm('2026-05', 'gen9championsvgc2026regma')], aliases: ['gen9championsvgc2026regmabo3'],
  },
];

/**
 * Every known regulation, newest first, and the current one. On the server these follow the
 * registry (`applyRegistry`); in the browser they start as the built-in list and the page asks
 * `/api/formats` for the live one. Both are updated in place, so importers always see the latest.
 */
export const FORMATS: VGCFormat[] = BUILTIN_FORMATS.map(f => ({ ...f }));
export let CURRENT_FORMAT: VGCFormat = FORMATS.find(f => f.current)!;

/** What the refresh job learned about regulations (stored as `regulations.json`). */
export interface Registry {
  /** Regulations found on Showdown that the code doesn't list. */
  added: VGCFormat[];
  /** The id of the current regulation. */
  current: string;
  /** When each regulation stopped being current or previous (ms), for retention. */
  retired: Record<string, number>;
  /** When the current one became current (ms). */
  adoptedAt?: number;
  /** Last time Showdown's format list was read (ms). */
  checkedAt?: number;
  /** A newer regulation that isn't current yet, with the game counts behind that. */
  pending?: { id: string; games: number; currentGames: number; at: number };
  /** Plain lines about recent changes, newest last. */
  events?: Array<{ at: number; text: string }>;
}

/** Sort key: later regulations first ("…2026regmd" after "…2026regmc", 2027 after 2026). */
export function regulationKey(id: string): number {
  const m = /vgc(\d{4})reg([a-z])([a-z])?/.exec(id);
  if (!m) return 0;
  return Number(m[1]) * 10_000 + (m[2].charCodeAt(0) - 96) * 100 + (m[3] ? m[3].charCodeAt(0) - 96 : 0);
}

/** Replace the known regulations with the built-in ones plus the registry's, and pick the current one. */
export function applyRegistry(reg: Registry | null) {
  const builtinCurrent = BUILTIN_FORMATS.find(f => f.current)!.id;
  const list = [...BUILTIN_FORMATS.map(f => ({ ...f })), ...(reg?.added ?? []).filter(a => !BUILTIN_FORMATS.some(b => b.id === a.id)).map(f => ({ ...f }))]
    .sort((a, b) => regulationKey(b.id) - regulationKey(a.id));
  const current = list.some(f => f.id === reg?.current) ? reg!.current : builtinCurrent;
  for (const f of list) { if (f.id === current) f.current = true; else delete f.current; }
  FORMATS.splice(0, FORMATS.length, ...list);
  CURRENT_FORMAT = FORMATS.find(f => f.current)!;
}

/** The regulation before this one (by order), if we know it. */
export function previousOf(format: VGCFormat): VGCFormat | undefined {
  return FORMATS.filter(f => regulationKey(f.id) < regulationKey(format.id)).sort((a, b) => regulationKey(b.id) - regulationKey(a.id))[0];
}

/** "[Gen 9 Champions] VGC 2026 Reg M-E" → a new format entry (null for anything else, or Bo3). */
export function formatFromShowdownName(name: string, now = new Date()): VGCFormat | null {
  const m = /^\[Gen (\d+) Champions\] VGC (\d{4}) Reg(?:ulation)? ([A-Z])-?([A-Z])?\s*$/i.exec(name.trim());
  if (!m) return null;
  const reg = `${m[3]}${m[4] ? `-${m[4]}` : ''}`.toUpperCase();
  const id = `gen${m[1]}championsvgc${m[2]}reg${reg.replace('-', '').toLowerCase()}`;
  const month = now.toISOString().slice(0, 7);
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  return {
    id, name: `Champions VGC ${m[2]} Reg ${reg}`, short: `Reg ${reg}`, since: month,
    // Smogon publishes a month's stats early the next month; until then the previous regulation is the prior.
    stats: [sm(month, id), sm(prev, id)],
    aliases: [`${id}bo3`],
  };
}

/** Run before reading the list, so a server process picks up registry changes (set by registry.ts). */
let beforeRead: (() => void) | null = null;
export function onFormatsRead(fn: () => void) { beforeRead = fn; }

/** Max Stat Points in one stat, and in total. */
export const MAX_SP = 32;
export const MAX_SP_TOTAL = 66;

const clean = (id: string) => id.toLowerCase().replace(/[^a-z0-9]/g, '');

export function getFormat(id: string): VGCFormat | undefined {
  beforeRead?.();
  const c = clean(id);
  return FORMATS.find(f => f.id === c || f.aliases?.includes(c));
}

/**
 * The entry for a replay's Showdown format id, or null when it isn't a Champions VGC format.
 * A Champions regulation we have no entry for yet (a new Bo3 variant, a brand-new regulation) maps
 * onto the current one, since the mechanics are the same.
 */
export function resolveFormat(id: string): VGCFormat | null {
  beforeRead?.();
  const exact = getFormat(id) ?? getFormat(id.replace(/bo3$/i, ''));
  if (exact) return exact;
  const c = clean(id);
  return c.includes('champions') && c.includes('vgc') ? CURRENT_FORMAT : null;
}

/** "gen9vgc2024regh" → "Gen 9 VGC 2024 Reg H"-ish, for the "not supported" message. */
export function describeFormatId(id: string): string {
  const m = clean(id).match(/^gen(\d)(.*)$/);
  if (!m) return id;
  const rest = m[2].replace(/vgc/, ' VGC ').replace(/(\d{4})/, '$1 ').replace(/reg(ulation)?([a-z])$/, 'Reg $2').trim();
  return `Gen ${m[1]} ${rest.replace(/\b([a-z])/g, c => c.toUpperCase())}`.replace(/\s+/g, ' ');
}
