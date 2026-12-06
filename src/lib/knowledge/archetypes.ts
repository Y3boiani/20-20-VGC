/**
 * Archetypes by named rules: how much a team leans on Trick Room, Tailwind, a weather, a terrain,
 * Commander or Perish trap, as a mix that adds up to 100% ("70% Trick Room, 30% Balance").
 * Learned clusters from real teams come later and get named by these rules.
 */
import { toID, type Generation } from '../dex';
import type { SynergyMon } from './synergy';

export type ArchetypeId =
  | 'trick-room' | 'tailwind' | 'sun' | 'rain' | 'sand' | 'snow'
  | 'psychic-terrain' | 'electric-terrain' | 'grassy-terrain' | 'commander' | 'perish' | 'balance';

export const ARCHETYPE_LABEL: Record<ArchetypeId, string> = {
  'trick-room': 'Trick Room', tailwind: 'Tailwind offense', sun: 'Sun', rain: 'Rain', sand: 'Sand', snow: 'Snow',
  'psychic-terrain': 'Psychic Terrain', 'electric-terrain': 'Electric Terrain', 'grassy-terrain': 'Grassy Terrain',
  commander: 'Commander', perish: 'Perish trap', balance: 'Balance',
};

export const ARCHETYPE_BLURB: Record<ArchetypeId, string> = {
  'trick-room': 'Reverses speed for five turns so slow, powerful Pokémon move first.',
  tailwind: 'Doubles Speed for four turns and races to knock foes out first.',
  sun: 'Sets sun to power Fire moves and speed up Chlorophyll users.',
  rain: 'Sets rain to power Water moves and speed up Swift Swim users.',
  sand: 'Sets sand to chip foes and boost Sand Rush or Sand Force users.',
  snow: 'Sets snow for Slush Rush, Aurora Veil and sure-hit Blizzard.',
  'psychic-terrain': 'Blocks priority moves and turns Expanding Force into a spread nuke.',
  'electric-terrain': 'Powers Electric moves and stops sleep.',
  'grassy-terrain': 'Heals each turn, softens Earthquake and gives Grassy Glide priority.',
  commander: 'Tatsugiri and Dondozo together: a huge stat boost from turn one.',
  perish: 'Traps the foes and lets Perish Song finish them.',
  balance: 'No single gimmick: good Pokémon, flexible answers and steady pressure.',
};

const WEATHER: Record<string, ArchetypeId> = {
  Drought: 'sun', 'Orichalcum Pulse': 'sun', 'Sunny Day': 'sun', Drizzle: 'rain', 'Rain Dance': 'rain',
  'Sand Stream': 'sand', Sandstorm: 'sand', 'Snow Warning': 'snow', Snowscape: 'snow',
  'Psychic Surge': 'psychic-terrain', 'Psychic Terrain': 'psychic-terrain', 'Electric Surge': 'electric-terrain',
  'Hadron Engine': 'electric-terrain', 'Electric Terrain': 'electric-terrain', 'Grassy Surge': 'grassy-terrain', 'Grassy Terrain': 'grassy-terrain',
};
const USERS: Partial<Record<ArchetypeId, string[]>> = {
  sun: ['Chlorophyll', 'Solar Power', 'Protosynthesis', 'Flower Gift', 'Harvest', 'Solar Beam', 'Solar Blade'],
  rain: ['Swift Swim', 'Rain Dish', 'Dry Skin', 'Thunder', 'Hurricane', 'Electro Shot'],
  sand: ['Sand Rush', 'Sand Force'],
  snow: ['Slush Rush', 'Ice Body', 'Blizzard', 'Aurora Veil'],
  'psychic-terrain': ['Expanding Force'],
  'electric-terrain': ['Surge Surfer', 'Quark Drive', 'Rising Voltage'],
  'grassy-terrain': ['Grassy Glide', 'Grass Pelt'],
};

export interface ArchetypeShare { id: ArchetypeId; label: string; share: number; why: string }

/** The team's archetype mix, largest first; shares under 10% are dropped and the rest rescaled. */
export function archetypeMix(gen: Generation, team: SynergyMon[]): ArchetypeShare[] {
  const mons = team.filter(m => m.species);
  const spe = (m: SynergyMon) => gen.species.get(toID(m.species))?.baseStats.spe ?? 80;
  const has = (m: SynergyMon, x: string) => m.ability === x || m.moves.includes(x);
  const score = new Map<ArchetypeId, { w: number; why: string[] }>();
  const add = (id: ArchetypeId, w: number, why: string) => {
    const s = score.get(id) ?? { w: 0, why: [] };
    s.w += w;
    if (why) s.why.push(why);
    score.set(id, s);
  };

  // Every team keeps some "just good Pokémon" weight, so a lone Tailwind isn't 100% Tailwind.
  add('balance', 2, '');

  const trSetters = mons.filter(m => m.moves.includes('Trick Room'));
  if (trSetters.length) {
    const slow = mons.filter(m => spe(m) <= 60);
    add('trick-room', 2 * trSetters.length + 0.75 * slow.length,
      `${trSetters.map(m => m.species).join(' and ')} set${trSetters.length === 1 ? 's' : ''} it${slow.length ? `; ${slow.length} slow attacker${slow.length === 1 ? '' : 's'}` : ''}`);
  }
  const twSetters = mons.filter(m => m.moves.includes('Tailwind'));
  if (twSetters.length) {
    const mid = mons.filter(m => spe(m) >= 60 && spe(m) <= 110).length;
    add('tailwind', 1.5 * twSetters.length + 0.3 * mid, `${twSetters.map(m => m.species).join(' and ')} set${twSetters.length === 1 ? 's' : ''} Tailwind`);
  }
  for (const m of mons) {
    for (const src of [m.ability ?? '', ...m.moves]) {
      const id = WEATHER[src];
      if (!id) continue;
      const users = mons.filter(x => x !== m && (USERS[id] ?? []).some(u => has(x, u))).map(x => x.species);
      add(id, 2 + 1.25 * users.length, `${m.species}'s ${src}${users.length ? ` for ${users.join(', ')}` : ''}`);
    }
  }
  if (mons.some(m => toID(m.species).startsWith('tatsugiri')) && mons.some(m => toID(m.species) === 'dondozo')) add('commander', 5, 'Tatsugiri + Dondozo');
  if (mons.some(m => m.moves.includes('Perish Song')) && mons.some(m => ['Shadow Tag', 'Arena Trap'].includes(m.ability ?? '') || m.moves.includes('Mean Look'))) {
    add('perish', 4, 'Perish Song with a trapper');
  }

  const total = [...score.values()].reduce((a, s) => a + s.w, 0);
  let rows = [...score.entries()].map(([id, s]) => ({ id, label: ARCHETYPE_LABEL[id], share: s.w / total, why: s.why.join('; ') || ARCHETYPE_BLURB[id] }));
  rows = rows.filter(r => r.share >= 0.1);
  const kept = rows.reduce((a, r) => a + r.share, 0);
  return rows.map(r => ({ ...r, share: Math.round((r.share / kept) * 100) / 100 })).sort((a, b) => b.share - a.share);
}
