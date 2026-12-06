import { describe, expect, it } from 'vitest';
import { genFor } from '../dex';
import type { UsageData, UsageMon } from '../usage';
import { suggest, summarize } from './draft';
import { chooseSets as fillSets } from './sets';
import { rolesOf } from './roles';

const gen = genFor();
const mon = (name: string, usage: number, o: Partial<UsageMon> = {}): UsageMon => ({
  name, usage, abilities: [], items: [], moves: [], spreads: [], teammates: [], ...o,
});
const usage: UsageData = {
  format: 'test', source: 'test', battles: 1,
  ranking: ['Incineroar', 'Rillaboom', 'Charizard-Mega-Y', 'Gengar-Mega', 'Garchomp'],
  mons: {
    Incineroar: mon('Incineroar', 0.4, {
      abilities: [['Intimidate', 1]], items: [['Sitrus Berry', 0.6], ['Safety Goggles', 0.3]],
      moves: [['Fake Out', 1], ['Flare Blitz', 0.9], ['Parting Shot', 0.8], ['Knock Off', 0.7]],
      teammates: [['Rillaboom', 0.5]],
    }),
    Rillaboom: mon('Rillaboom', 0.35, { abilities: [['Grassy Surge', 1]], items: [['Sitrus Berry', 0.5], ['Miracle Seed', 0.4]], moves: [['Fake Out', 0.9], ['Grassy Glide', 1]] }),
    'Charizard-Mega-Y': mon('Charizard-Mega-Y', 0.2, { abilities: [['Drought', 1]], items: [['Charizardite Y', 1]], moves: [['Heat Wave', 1]] }),
    'Gengar-Mega': mon('Gengar-Mega', 0.1, { items: [['Gengarite', 1]], moves: [['Shadow Ball', 1]] }),
    Garchomp: mon('Garchomp', 0.1, { moves: [['Earthquake', 1]] }),
  },
};

describe('roles', () => {
  it('reads roles from moves and ability', () => {
    expect(rolesOf(gen, ['Tailwind', 'Fake Out', 'Heat Wave'], 'Intimidate')).toEqual(['speed', 'fakeout', 'intimidate', 'spread']);
    expect(rolesOf(gen, ['Protect'], 'Drought')).toEqual(['field']);
  });
});

describe('draft', () => {
  it('ranks by usage with nothing picked', () => {
    expect(suggest(gen, usage, []).suggestions.map(s => s.name).slice(0, 2)).toEqual(['Incineroar', 'Rillaboom']);
  });
  it('respects the species clause and explains partners', () => {
    const { suggestions } = suggest(gen, usage, ['Incineroar']);
    expect(suggestions.some(s => s.name === 'Incineroar')).toBe(false);
    const rilla = suggestions.find(s => s.name === 'Rillaboom')!;
    expect(rilla.reasons.some(r => r.kind === 'partner' && r.text.includes('50%'))).toBe(true);
  });
  it('warns about a third Mega', () => {
    const { summary, suggestions } = suggest(gen, usage, ['Charizard-Mega-Y', 'Gengar-Mega']);
    expect(summary.megas).toBe(2);
    expect(summarize(gen, usage, ['Charizard-Mega-Y']).megas).toBe(1);
    expect(suggestions.every(s => !s.name.includes('Mega') || s.reasons[0].kind === 'mega')).toBe(true);
  });
  it('fills sets without breaking the Item Clause', () => {
    const { team, notes } = fillSets(gen, usage, ['Incineroar', 'Rillaboom', 'Charizard-Mega-Y']);
    expect(team.map(s => s.item)).toEqual(['Sitrus Berry', 'Miracle Seed', 'Charizardite Y']);
    expect(team[2].species).toBe('Charizard');
    expect(notes[0]).toMatch(/Sitrus Berry went to another Pokémon/);
  });

  it('always gives a spread, even without spread or usage data', () => {
    const { team } = fillSets(gen, usage, ['Incineroar', 'Kommo-o']);
    for (const s of team) {
      expect(s.nature).toBeTruthy();
      expect(Object.values(s.evs).reduce((a, v) => a + (v ?? 0), 0)).toBeGreaterThan(0);
    }
  });
});
