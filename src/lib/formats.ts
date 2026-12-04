/**
 * VGC format registry: every official VGC ruleset Showdown hosts, from Gen 5 to Pokémon Champions.
 *
 * `calcGen` is the @smogon/calc generation used for damage maths: 0 is Champions mechanics
 * (Stat Points instead of EVs/IVs, Champions Megas), 5–9 the mainline generations.
 * `stats` lists where usage priors live, most preferred first. Smogon "chaos" files are tried in
 * order; `pkmn` falls back to the pkmn.cc sets/stats mirrors that cover formats Smogon never
 * published monthly stats for.
 */
export type StatsSource =
  | { kind: 'smogon'; month: string; file: string }
  | { kind: 'pkmn'; file: string };

export interface VGCFormat {
  id: string;
  name: string;
  gen: 5 | 6 | 7 | 8 | 9;
  calcGen: 0 | 5 | 6 | 7 | 8 | 9;
  champions: boolean;
  /** Mechanics gimmicks legal in the format; drives belief modelling (e.g. one Mega per team). */
  gimmicks: Array<'mega' | 'z' | 'dynamax' | 'tera'>;
  current?: boolean;
  stats: StatsSource[];
  /** Other Showdown format ids that should map onto this entry (Bo3 variants etc.). */
  aliases?: string[];
}

const sm = (month: string, file: string): StatsSource => ({ kind: 'smogon', month, file });

export const FORMATS: VGCFormat[] = [
  {
    id: 'gen9championsvgc2026regmd', name: 'Champions VGC 2026 Reg M-D', gen: 9, calcGen: 0, champions: true,
    gimmicks: ['mega'], current: true,
    // M-D stats are not published yet; M-C shares most of the legal pool so it is the best prior.
    stats: [sm('2026-12', 'gen9championsvgc2026regmd'), sm('2026-11', 'gen9championsvgc2026regmc')],
    aliases: ['gen9championsvgc2026regmdbo3'],
  },
  {
    id: 'gen9championsvgc2026regmc', name: 'Champions VGC 2026 Reg M-C', gen: 9, calcGen: 0, champions: true,
    gimmicks: ['mega'], stats: [sm('2026-11', 'gen9championsvgc2026regmc'), sm('2026-10', 'gen9championsvgc2026regmc')],
    aliases: ['gen9championsvgc2026regmcbo3'],
  },
  {
    id: 'gen9championsvgc2026regmb', name: 'Champions VGC 2026 Reg M-B', gen: 9, calcGen: 0, champions: true,
    gimmicks: ['mega'], stats: [sm('2026-08', 'gen9championsvgc2026regmb')], aliases: ['gen9championsvgc2026regmbbo3'],
  },
  {
    id: 'gen9championsvgc2026regma', name: 'Champions VGC 2026 Reg M-A', gen: 9, calcGen: 0, champions: true,
    gimmicks: ['mega'], stats: [sm('2026-05', 'gen9championsvgc2026regma')], aliases: ['gen9championsvgc2026regmabo3'],
  },
  { id: 'gen9vgc2025regi', name: 'SV VGC 2025 Reg I', gen: 9, calcGen: 9, champions: false, gimmicks: ['tera'], stats: [sm('2025-08', 'gen9vgc2025regi')], aliases: ['gen9vgc2025regibo3'] },
  { id: 'gen9vgc2024regh', name: 'SV VGC 2024 Reg H', gen: 9, calcGen: 9, champions: false, gimmicks: ['tera'], stats: [sm('2024-12', 'gen9vgc2024regh')], aliases: ['gen9vgc2024reghbo3', 'gen9vgc2025regh', 'gen9vgc2025reghbo3'] },
  { id: 'gen9vgc2024regg', name: 'SV VGC 2024 Reg G', gen: 9, calcGen: 9, champions: false, gimmicks: ['tera'], stats: [sm('2024-08', 'gen9vgc2024regg')], aliases: ['gen9vgc2024reggbo3', 'gen9vgc2025regg', 'gen9vgc2025reggbo3'] },
  { id: 'gen9vgc2024regf', name: 'SV VGC 2024 Reg F', gen: 9, calcGen: 9, champions: false, gimmicks: ['tera'], stats: [sm('2024-04', 'gen9vgc2024regf')], aliases: ['gen9vgc2024regfbo3'] },
  { id: 'gen9vgc2023rege', name: 'SV VGC 2023 Reg E', gen: 9, calcGen: 9, champions: false, gimmicks: ['tera'], stats: [sm('2023-12', 'gen9vgc2023regulatione')], aliases: ['gen9vgc2023regulatione'] },
  { id: 'gen9vgc2023regd', name: 'SV VGC 2023 Reg D', gen: 9, calcGen: 9, champions: false, gimmicks: ['tera'], stats: [sm('2023-08', 'gen9vgc2023regulationd')], aliases: ['gen9vgc2023regulationd'] },
  { id: 'gen9vgc2023regc', name: 'SV VGC 2023 Reg C', gen: 9, calcGen: 9, champions: false, gimmicks: ['tera'], stats: [sm('2023-05', 'gen9vgc2023regulationc')], aliases: ['gen9vgc2023regulationc'] },
  { id: 'gen8vgc2022', name: 'SwSh VGC 2022', gen: 8, calcGen: 8, champions: false, gimmicks: ['dynamax'], stats: [sm('2022-07', 'gen8vgc2022')] },
  { id: 'gen8vgc2021series11', name: 'SwSh VGC 2021 Series 11', gen: 8, calcGen: 8, champions: false, gimmicks: ['dynamax'], stats: [sm('2021-12', 'gen8vgc2021series11')], aliases: ['gen8vgc2021'] },
  { id: 'gen8vgc2020', name: 'SwSh VGC 2020', gen: 8, calcGen: 8, champions: false, gimmicks: ['dynamax'], stats: [sm('2020-05', 'gen8vgc2020')] },
  { id: 'gen7vgc2019ultraseries', name: 'USUM VGC 2019 Ultra Series', gen: 7, calcGen: 7, champions: false, gimmicks: ['mega', 'z'], stats: [sm('2019-07', 'gen7vgc2019ultraseries')], aliases: ['gen7vgc2019', 'gen7vgc2019sunseries', 'gen7vgc2019moonseries'] },
  { id: 'gen7vgc2018', name: 'USUM VGC 2018', gen: 7, calcGen: 7, champions: false, gimmicks: ['mega', 'z'], stats: [sm('2018-07', 'gen7vgc2018')] },
  { id: 'gen7vgc2017', name: 'SM VGC 2017', gen: 7, calcGen: 7, champions: false, gimmicks: ['z'], stats: [sm('2017-07', 'gen7vgc2017')] },
  { id: 'gen6vgc2016', name: 'ORAS VGC 2016', gen: 6, calcGen: 6, champions: false, gimmicks: ['mega'], stats: [sm('2016-07', 'vgc2016')], aliases: ['vgc2016'] },
  { id: 'gen6vgc2015', name: 'ORAS VGC 2015', gen: 6, calcGen: 6, champions: false, gimmicks: ['mega'], stats: [sm('2015-07', 'vgc2015')], aliases: ['vgc2015'] },
  { id: 'gen6vgc2014', name: 'XY VGC 2014', gen: 6, calcGen: 6, champions: false, gimmicks: ['mega'], stats: [sm('2014-11', 'vgc2014'), { kind: 'pkmn', file: 'gen6vgc2014' }], aliases: ['vgc2014'] },
  { id: 'gen5vgc2013', name: 'BW2 VGC 2013', gen: 5, calcGen: 5, champions: false, gimmicks: [], stats: [{ kind: 'pkmn', file: 'gen5vgc2013' }] },
  { id: 'gen5vgc2012', name: 'BW2 VGC 2012', gen: 5, calcGen: 5, champions: false, gimmicks: [], stats: [{ kind: 'pkmn', file: 'gen5vgc2012' }, { kind: 'pkmn', file: 'gen5vgc2013' }] },
  { id: 'gen5vgc2011', name: 'BW VGC 2011', gen: 5, calcGen: 5, champions: false, gimmicks: [], stats: [{ kind: 'pkmn', file: 'gen5vgc2011' }, { kind: 'pkmn', file: 'gen5vgc2013' }] },
];

export const CURRENT_FORMAT = FORMATS.find(f => f.current)!;

export function getFormat(id: string): VGCFormat | undefined {
  const clean = id.toLowerCase().replace(/[^a-z0-9]/g, '');
  return FORMATS.find(f => f.id === clean || f.aliases?.includes(clean));
}

/**
 * Best-effort mapping for a Showdown format id we have no explicit entry for (e.g. a new Bo3
 * variant): match by generation and Champions flag so mechanics are still right.
 */
export function resolveFormat(id: string): VGCFormat {
  const exact = getFormat(id) ?? getFormat(id.replace(/bo3$/, ''));
  if (exact) return exact;
  const clean = id.toLowerCase();
  if (clean.includes('champions')) return CURRENT_FORMAT;
  const gen = Number(clean.match(/^gen(\d)/)?.[1] ?? 9);
  return FORMATS.find(f => f.gen === gen && !f.champions) ?? CURRENT_FORMAT;
}
