import { describe, it, expect } from 'vitest';
import { canonSpecies, genFor, makePokemon } from './dex';
import { unknownGameData } from './refresh/job';
import { BUILTIN_FORMATS } from './formats';
import type { UsageData } from './usage';

const gen = genFor(BUILTIN_FORMATS[0]);

describe('colour variants', () => {
  it('play as their base species in the calc', () => {
    expect(canonSpecies('Vivillon-Tundra')).toBe('Vivillon');
    expect(canonSpecies('Alcremie-Salted-Cream')).toBe('Alcremie');
    expect(canonSpecies('Tatsugiri-Curly-Mega')).toBe('Tatsugiri-Curly-Mega'); // a real forme stays
    expect(makePokemon(gen, { species: 'Vivillon-Tundra' })?.name).toBe('Vivillon');
  });

  it("aren't reported as missing game data", () => {
    const usage = { format: 'x', source: '', battles: 0, ranking: [], mons: {
      'Vivillon-Tundra': { name: 'Vivillon-Tundra', usage: 0.01, abilities: [], items: [], moves: [], spreads: [], teammates: [] },
    } } as UsageData;
    expect(unknownGameData(gen, usage).species).toEqual([]);
  });
});
