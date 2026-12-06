import { describe, it, expect } from 'vitest';
import { genFor } from '../dex';
import { fieldClashes, findCombos, oftenPaired } from './synergy';
import { archetypeMix } from './archetypes';
import type { UsageData, UsageMon } from '../usage';

const gen = genFor();

describe('synergy combos', () => {
  it('Lightning Rod Sceptile + Rotom Discharge', () => {
    const combos = findCombos(gen, [
      { species: 'Sceptile', ability: 'Lightning Rod', moves: ['Leaf Storm', 'Protect'] },
      { species: 'Rotom-Wash', ability: 'Levitate', moves: ['Discharge', 'Hydro Pump'] },
    ]);
    const c = combos.find(x => x.kind === 'absorb');
    expect(c?.members).toEqual(['Sceptile', 'Rotom-Wash']);
    expect(c?.why).toMatch(/Discharge hits everyone/);
    expect(c?.why).toMatch(/gains Sp\. Atk/);
    expect(c?.strength).toBe(3);
  });

  it('a Flying type next to Earthquake', () => {
    const combos = findCombos(gen, [
      { species: 'Garchomp', ability: 'Rough Skin', moves: ['Earthquake'] },
      { species: 'Talonflame', ability: 'Gale Wings', moves: ['Brave Bird', 'Tailwind'] },
    ]);
    expect(combos.some(c => c.kind === 'absorb' && c.members[0] === 'Talonflame' && /immune/.test(c.why))).toBe(true);
  });

  it('weather setter with an abuser', () => {
    const combos = findCombos(gen, [
      { species: 'Pelipper', ability: 'Drizzle', moves: ['Hurricane'] },
      { species: 'Basculegion', ability: 'Swift Swim', moves: ['Wave Crash'] },
    ]);
    const rain = combos.find(c => c.kind === 'weather' && c.members[1] === 'Basculegion');
    expect(rain?.why).toMatch(/doubles its Speed/);
  });

  it('Trick Room groups the slow attackers', () => {
    const combos = findCombos(gen, [
      { species: 'Indeedee-F', ability: 'Psychic Surge', moves: ['Trick Room', 'Follow Me'] },
      { species: 'Torkoal', ability: 'Drought', moves: ['Eruption'] },
      { species: 'Ursaluna', ability: 'Guts', moves: ['Headlong Rush'] },
    ]);
    const tr = combos.find(c => c.kind === 'trick-room');
    expect(tr?.members).toEqual(['Indeedee-F', 'Torkoal', 'Ursaluna']);
    expect(combos.some(c => c.kind === 'support' && c.title === 'Follow Me + Trick Room')).toBe(false); // same Pokémon
  });

  it('rival weathers clash instead of combining', () => {
    const team = [
      { species: 'Pelipper', ability: 'Drizzle', moves: ['Hurricane', 'Weather Ball'] },
      { species: 'Torkoal', ability: 'Drought', moves: ['Eruption', 'Weather Ball'] },
    ];
    expect(findCombos(gen, team).filter(c => c.kind === 'weather')).toEqual([]);
    expect(fieldClashes(team)).toMatch(/overwrite each other/);
  });

  it('Commander', () => {
    expect(findCombos(gen, [
      { species: 'Tatsugiri-Curly', ability: 'Commander', moves: [] }, { species: 'Dondozo', ability: 'Unaware', moves: [] },
    ])[0].kind).toBe('commander');
  });
});

describe('archetype mix', () => {
  it('a Trick Room team reads mostly as Trick Room', () => {
    const mix = archetypeMix(gen, [
      { species: 'Indeedee-F', ability: 'Psychic Surge', moves: ['Trick Room', 'Follow Me'] },
      { species: 'Torkoal', ability: 'Drought', moves: ['Eruption'] },
      { species: 'Ursaluna', ability: 'Guts', moves: ['Headlong Rush'] },
      { species: 'Amoonguss', ability: 'Regenerator', moves: ['Spore', 'Rage Powder'] },
    ]);
    expect(mix[0].id).toBe('trick-room');
    expect(Math.round(mix.reduce((a, r) => a + r.share, 0) * 100)).toBeGreaterThanOrEqual(99);
  });

  it('a plain team is Balance', () => {
    expect(archetypeMix(gen, [{ species: 'Garchomp', moves: ['Earthquake'] }])[0].id).toBe('balance');
  });
});

describe('often paired (lift)', () => {
  const mon = (name: string, usage: number, teammates: Array<[string, number]>): UsageMon =>
    ({ name, usage, abilities: [], items: [], moves: [], spreads: [], teammates });
  const usage: UsageData = {
    format: 't', source: 't', battles: 1, ranking: [],
    mons: { A: mon('A', 0.5, [['B', 0.6], ['C', 0.5]]), B: mon('B', 0.2, []), C: mon('C', 0.5, []) },
  };
  it('ranks by lift, not raw co-usage', () => {
    const pairs = oftenPaired(usage, ['A', 'B', 'C']);
    expect(pairs.map(p => p.b)).toEqual(['B']); // 0.6 / 0.2 = 3×; C is 0.5 / 0.5 = 1×
    expect(pairs[0].lift).toBeCloseTo(3);
  });
});
