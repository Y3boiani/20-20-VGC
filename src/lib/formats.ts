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

export const FORMATS: VGCFormat[] = [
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

export const CURRENT_FORMAT = FORMATS.find(f => f.current)!;

/** Max Stat Points in one stat, and in total. */
export const MAX_SP = 32;
export const MAX_SP_TOTAL = 66;

const clean = (id: string) => id.toLowerCase().replace(/[^a-z0-9]/g, '');

export function getFormat(id: string): VGCFormat | undefined {
  const c = clean(id);
  return FORMATS.find(f => f.id === c || f.aliases?.includes(c));
}

/**
 * The entry for a replay's Showdown format id, or null when it isn't a Champions VGC format.
 * A Champions regulation we have no entry for yet (a new Bo3 variant, a brand-new regulation) maps
 * onto the current one, since the mechanics are the same.
 */
export function resolveFormat(id: string): VGCFormat | null {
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
