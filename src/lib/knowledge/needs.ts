/**
 * Needs and provides: why a move, item or ability fits one team and not another.
 *
 * A team *provides* things (rain, trapping, Trick Room, redirection, ...), worked out from its
 * members' abilities and moves. A set feature can *need* one of them (Perish Song needs trapping),
 * *benefit* from one (Weather Ball is better in weather) or *clash* with one (Sunny Day on a rain
 * team). The vocabulary below is the only hand-written part; which feature needs what comes from:
 *  - the game's mechanics (this file: weather and terrain users, setter items, ...),
 *  - your corrections (`needs-overrides.json`),
 *  - patterns learned from real teams (learnNeeds.ts),
 *  - Gemini tags for the long tail, checked against the data (refresh job).
 */
import { genFor, toID } from '../dex';
import { megaFormeFor } from '../engine/belief';
import overrides from './needs-overrides.json';

export const NEEDS = [
  'trap', 'perish', 'rain', 'sun', 'sand', 'snow',
  'psychic-terrain', 'electric-terrain', 'grassy-terrain', 'misty-terrain',
  'trick-room', 'tailwind', 'redirection', 'fake-out', 'helping-hand', 'intimidate', 'justified', 'screens',
] as const;
export type Need = (typeof NEEDS)[number];

export const NEED_LABEL: Record<Need, string> = {
  trap: 'trapping (Shadow Tag, Arena Trap, Mean Look)', perish: 'Perish Song', rain: 'rain', sun: 'sun', sand: 'sand', snow: 'snow',
  'psychic-terrain': 'Psychic Terrain', 'electric-terrain': 'Electric Terrain', 'grassy-terrain': 'Grassy Terrain', 'misty-terrain': 'Misty Terrain',
  'trick-room': 'Trick Room', tailwind: 'Tailwind', redirection: 'redirection (Follow Me, Rage Powder)', 'fake-out': 'Fake Out',
  'helping-hand': 'Helping Hand', intimidate: 'Intimidate', justified: 'a Justified partner', screens: 'Reflect or Light Screen',
};

export type FeatureKind = 'move' | 'item' | 'ability';
export type Relation = 'needs' | 'benefits' | 'clashes';
export type Source = 'dex' | 'override' | 'data' | 'ai';

/** One fact: "the move Perish Song needs trapping". `tags` are any-of. */
export interface NeedRule {
  kind: FeatureKind;
  name: string;
  relation: Relation;
  tags: Need[];
  source: Source;
  /** Strong rules can drop a feature; soft ones only re-rank it. */
  strength: 'strong' | 'soft';
  /** Plain-language note on where it came from ("seen on 23 teams, 9× more often with trapping"). */
  evidence?: string;
}

/** A team member as these rules see it. */
export interface SetLike { species: string; ability?: string; item?: string; moves: string[] }

// --- What a team provides --------------------------------------------------------------------

export const PROVIDED_BY: Record<string, Need[]> = {
  'Shadow Tag': ['trap'], 'Arena Trap': ['trap'], 'Mean Look': ['trap'], Block: ['trap'], 'Spider Web': ['trap'],
  'Fairy Lock': ['trap'], 'Anchor Shot': ['trap'], 'Spirit Shackle': ['trap'], 'Jaw Lock': ['trap'], 'Thousand Waves': ['trap'],
  'Perish Song': ['perish'],
  Drizzle: ['rain'], 'Rain Dance': ['rain'], Drought: ['sun'], 'Orichalcum Pulse': ['sun'], 'Sunny Day': ['sun'],
  'Sand Stream': ['sand'], Sandstorm: ['sand'], 'Snow Warning': ['snow'], Snowscape: ['snow'],
  'Psychic Surge': ['psychic-terrain'], 'Psychic Terrain': ['psychic-terrain'],
  'Electric Surge': ['electric-terrain'], 'Hadron Engine': ['electric-terrain'], 'Electric Terrain': ['electric-terrain'],
  'Grassy Surge': ['grassy-terrain'], 'Grassy Terrain': ['grassy-terrain'], 'Misty Surge': ['misty-terrain'], 'Misty Terrain': ['misty-terrain'],
  'Trick Room': ['trick-room'], Tailwind: ['tailwind'],
  'Follow Me': ['redirection'], 'Rage Powder': ['redirection'], 'Lightning Rod': ['redirection'], 'Storm Drain': ['redirection'],
  'Fake Out': ['fake-out'], 'Helping Hand': ['helping-hand'], Intimidate: ['intimidate'], Justified: ['justified'],
  Reflect: ['screens'], 'Light Screen': ['screens'], 'Aurora Veil': ['screens'],
};

/** Weather and terrain a member sets automatically (abilities): another one clashes with these. */
const AUTO_FIELD: Record<string, Need> = {
  Drizzle: 'rain', Drought: 'sun', 'Orichalcum Pulse': 'sun', 'Sand Stream': 'sand', 'Snow Warning': 'snow',
  'Psychic Surge': 'psychic-terrain', 'Electric Surge': 'electric-terrain', 'Hadron Engine': 'electric-terrain',
  'Grassy Surge': 'grassy-terrain', 'Misty Surge': 'misty-terrain',
};

/** Its abilities, counting the Mega forme's when it holds its stone (sheets show the base ability). */
export function abilitiesOf(m: SetLike): string[] {
  const out = m.ability ? [m.ability] : [];
  if (m.item) {
    const gen = genFor();
    const mega = megaFormeFor(gen, m.species.replace(/-Mega(-[XYZ])?$/, ''), m.item);
    const a = mega ? Object.values(gen.species.get(toID(mega))?.abilities ?? {})[0] as string | undefined : undefined;
    if (a && !out.includes(a)) out.push(a);
  }
  return out;
}

export function providesOf(m: SetLike): Need[] {
  const out = new Set<Need>();
  for (const f of [...abilitiesOf(m), ...m.moves]) for (const n of PROVIDED_BY[f] ?? []) out.add(n);
  return [...out];
}

/** Everything the members provide, with who provides it. */
export function teamProvides(team: SetLike[]): Map<Need, string[]> {
  const out = new Map<Need, string[]>();
  for (const m of team) for (const n of providesOf(m)) out.set(n, [...(out.get(n) ?? []), m.species]);
  return out;
}

/** Weather or terrain set automatically by the team's abilities. */
export function autoFields(team: SetLike[]): Map<Need, string[]> {
  const out = new Map<Need, string[]>();
  for (const m of team) for (const a of abilitiesOf(m)) { const f = AUTO_FIELD[a]; if (f) out.set(f, [...(out.get(f) ?? []), m.species]); }
  return out;
}

// --- Rules from the game's mechanics ---------------------------------------------------------

const WEATHERS: Need[] = ['rain', 'sun', 'sand', 'snow'];
const TERRAINS: Need[] = ['psychic-terrain', 'electric-terrain', 'grassy-terrain', 'misty-terrain'];
const rule = (kind: FeatureKind, name: string, relation: Relation, tags: Need[], strength: 'strong' | 'soft' = 'strong'): NeedRule =>
  ({ kind, name, relation, tags, strength, source: 'dex' });

export const DEX_RULES: NeedRule[] = [
  // Weather and terrain users.
  rule('ability', 'Swift Swim', 'needs', ['rain']), rule('ability', 'Chlorophyll', 'needs', ['sun']), rule('ability', 'Solar Power', 'needs', ['sun']),
  rule('ability', 'Sand Rush', 'needs', ['sand']), rule('ability', 'Sand Force', 'benefits', ['sand']), rule('ability', 'Slush Rush', 'needs', ['snow']),
  rule('ability', 'Surge Surfer', 'needs', ['electric-terrain']), rule('ability', 'Grass Pelt', 'benefits', ['grassy-terrain']),
  rule('ability', 'Rain Dish', 'benefits', ['rain']), rule('ability', 'Dry Skin', 'benefits', ['rain']), rule('ability', 'Harvest', 'benefits', ['sun']),
  rule('ability', 'Flower Gift', 'needs', ['sun']), rule('ability', 'Protosynthesis', 'benefits', ['sun']), rule('ability', 'Quark Drive', 'benefits', ['electric-terrain']),
  rule('move', 'Solar Beam', 'needs', ['sun']), rule('move', 'Solar Blade', 'needs', ['sun']), rule('move', 'Weather Ball', 'needs', WEATHERS, 'soft'),
  rule('move', 'Electro Shot', 'benefits', ['rain']), rule('move', 'Thunder', 'benefits', ['rain']), rule('move', 'Hurricane', 'benefits', ['rain']),
  rule('move', 'Blizzard', 'benefits', ['snow']), rule('move', 'Aurora Veil', 'needs', ['snow']),
  rule('move', 'Expanding Force', 'needs', ['psychic-terrain'], 'soft'), rule('move', 'Rising Voltage', 'benefits', ['electric-terrain']),
  rule('move', 'Grassy Glide', 'needs', ['grassy-terrain'], 'soft'), rule('move', 'Misty Explosion', 'needs', ['misty-terrain'], 'soft'),
  rule('move', 'Terrain Pulse', 'needs', TERRAINS, 'soft'),
  // Setter items do nothing without their field; Room Service needs Trick Room.
  rule('item', 'Damp Rock', 'needs', ['rain']), rule('item', 'Heat Rock', 'needs', ['sun']), rule('item', 'Smooth Rock', 'needs', ['sand']),
  rule('item', 'Icy Rock', 'needs', ['snow']), rule('item', 'Terrain Extender', 'needs', TERRAINS), rule('item', 'Room Service', 'needs', ['trick-room']),
  rule('item', 'Light Clay', 'needs', ['screens']),
  // Beat Up is a Justified trick.
  rule('move', 'Beat Up', 'needs', ['justified']),
  // A Choice Scarf works against your own Trick Room.
  rule('item', 'Choice Scarf', 'clashes', ['trick-room'], 'soft'),
];

/** A manual weather or terrain move clashes with any other field the team sets automatically. */
function fieldClash(kind: FeatureKind, name: string, team: SetLike[]): { tags: Need[]; by: string[] } | null {
  if (kind !== 'move') return null;
  const mine = PROVIDED_BY[name]?.find(n => WEATHERS.includes(n) || TERRAINS.includes(n));
  if (!mine) return null;
  const group = WEATHERS.includes(mine) ? WEATHERS : TERRAINS;
  const auto = autoFields(team);
  const rivals = group.filter(n => n !== mine && auto.has(n));
  return rivals.length ? { tags: rivals, by: rivals.flatMap(r => auto.get(r)!) } : null;
}

// --- Rule book ---------------------------------------------------------------------------------

export type RuleBook = Map<string, NeedRule[]>;
export const featureKey = (kind: FeatureKind, name: string) => `${kind}:${toID(name)}`;

const SOURCE_RANK: Record<Source, number> = { override: 4, dex: 3, data: 2, ai: 1 };

/**
 * All rules, keyed by feature. For each feature the most trusted source that says anything wins:
 * your overrides, then mechanics, then data, then AI (so data can't add "Blizzard needs screens"
 * on top of the mechanics' "Blizzard likes snow"). An override with no tags removes a rule.
 */
export function makeRuleBook(extra: NeedRule[] = []): RuleBook {
  const all = [...DEX_RULES, ...(overrides as { rules: NeedRule[] }).rules.map(r => ({ ...r, source: 'override' as const })), ...extra];
  const top = new Map<string, number>();
  for (const r of all) { const k = featureKey(r.kind, r.name); top.set(k, Math.max(top.get(k) ?? 0, SOURCE_RANK[r.source])); }
  const best = new Map<string, NeedRule>();
  for (const r of all) {
    if (SOURCE_RANK[r.source] < top.get(featureKey(r.kind, r.name))!) continue;
    const k = `${featureKey(r.kind, r.name)}|${r.relation}`;
    if (!best.has(k)) best.set(k, r);
  }
  const book: RuleBook = new Map();
  for (const r of best.values()) {
    if (!r.tags.length) continue;
    const k = featureKey(r.kind, r.name);
    book.set(k, [...(book.get(k) ?? []), r]);
  }
  return book;
}

export interface Fit {
  /** Multiplier on how likely the feature is: 0 drops it, under 1 ranks it down, over 1 up. */
  factor: number;
  /** Why it doesn't fit (for notes and warnings), when it doesn't. */
  problem?: string;
  strong: boolean;
}

const SOFT_PENALTY = 0.35;
const BENEFIT_BONUS = 1.25;

/** How well one feature of `self` fits a team (the team includes `self`). */
export function fitOf(book: RuleBook, kind: FeatureKind, name: string, team: SetLike[]): Fit {
  const provided = teamProvides(team);
  let factor = 1;
  let problem: string | undefined;
  let strong = false;
  for (const r of book.get(featureKey(kind, name)) ?? []) {
    const met = r.tags.filter(t => provided.has(t));
    if (r.relation === 'needs' && !met.length) {
      factor *= r.strength === 'strong' ? 0 : SOFT_PENALTY;
      strong ||= r.strength === 'strong';
      problem ??= `${name} needs ${r.tags.map(t => NEED_LABEL[t]).join(' or ')}, and nothing on this team provides it`;
    } else if (r.relation === 'benefits' && met.length) {
      factor *= BENEFIT_BONUS;
    } else if (r.relation === 'clashes' && met.length) {
      factor *= r.strength === 'strong' ? 0 : SOFT_PENALTY;
      strong ||= r.strength === 'strong';
      problem ??= `${name} works against this team's ${met.map(t => NEED_LABEL[t]).join(' and ')} (${met.flatMap(t => provided.get(t)!).join(', ')})`;
    }
  }
  const clash = fieldClash(kind, name, team);
  if (clash) {
    factor = 0; strong = true;
    problem ??= `${name} would replace the ${clash.tags.map(t => NEED_LABEL[t]).join(' or ')} that ${clash.by.join(' and ')} sets`;
  }
  return { factor, problem, strong };
}
