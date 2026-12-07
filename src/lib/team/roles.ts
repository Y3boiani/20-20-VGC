/**
 * Team roles: the jobs a doubles team usually wants covered. Pure helpers, used by the draft
 * (to suggest what a team is missing) and by the team report's role checklist.
 */
import { toID, type Generation } from '../dex';

export type RoleId = 'speed' | 'fakeout' | 'redirect' | 'intimidate' | 'spread' | 'field';

export const ROLES: Array<{ id: RoleId; label: string; hint: string }> = [
  { id: 'speed', label: 'Speed control', hint: 'Tailwind, Trick Room, Icy Wind, Electroweb or Thunder Wave' },
  { id: 'fakeout', label: 'Fake Out', hint: 'a free turn by making one foe flinch' },
  { id: 'redirect', label: 'Redirection', hint: 'Follow Me or Rage Powder to protect a partner' },
  { id: 'intimidate', label: 'Intimidate', hint: 'weakens both physical attackers on switch-in' },
  { id: 'spread', label: 'Spread damage', hint: 'a strong move that hits both foes' },
  { id: 'field', label: 'Weather or terrain', hint: 'sets sun, rain, sand, snow or a terrain' },
];

export const ROLE_LABEL = Object.fromEntries(ROLES.map(r => [r.id, r.label])) as Record<RoleId, string>;

const SPEED = new Set(['tailwind', 'trickroom', 'icywind', 'electroweb', 'thunderwave']);
const REDIRECT = new Set(['followme', 'ragepowder']);
const FIELD_ABIL = new Set([
  'drought', 'drizzle', 'sandstream', 'snowwarning', 'orichalcumpulse',
  'electricsurge', 'psychicsurge', 'grassysurge', 'mistysurge', 'hadronengine',
]);
const FIELD_MOVES = new Set(['sunnyday', 'raindance', 'sandstorm', 'snowscape', 'electricterrain', 'psychicterrain', 'grassyterrain', 'mistyterrain']);

/** Roles a set covers, from its moves and ability (or abilities: a Mega's own one counts too). */
export function rolesOf(gen: Generation, moves: string[], ability?: string | string[]): RoleId[] {
  const out = new Set<RoleId>();
  for (const m of moves) {
    const id = toID(m);
    if (SPEED.has(id)) out.add('speed');
    if (id === 'fakeout') out.add('fakeout');
    if (REDIRECT.has(id)) out.add('redirect');
    if (FIELD_MOVES.has(id)) out.add('field');
    const md = gen.moves.get(id);
    if (md && md.category !== 'Status' && (md.basePower ?? 0) >= 60 && (md.target === 'allAdjacentFoes' || md.target === 'allAdjacent')) out.add('spread');
  }
  for (const a of Array.isArray(ability) ? ability : [ability ?? '']) {
    const ab = toID(a);
    if (ab === 'intimidate') out.add('intimidate');
    if (FIELD_ABIL.has(ab)) out.add('field');
  }
  return ROLES.map(r => r.id).filter(id => out.has(id));
}

/** Roles a usage entry usually covers: moves on at least 30% of sets and its most common ability. */
export function usualRoles(gen: Generation, moves: Array<[string, number]>, abilities: Array<[string, number]>): RoleId[] {
  return rolesOf(gen, moves.filter(([, p]) => p >= 0.3).map(([m]) => m), abilities[0]?.[0]);
}
