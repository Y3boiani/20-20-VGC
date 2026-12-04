import { describe, expect, it } from 'vitest';
import { speedBench } from './analysis';

describe('speedBench', () => {
  const meta = [{ species: 'A', usage: 0.5, spe: 100 }, { species: 'B', usage: 0.3, spe: 150 }, { species: 'C', usage: 0.2, spe: 60 }];
  it('weights by usage, counts ties as half, and finds neighbours', () => {
    const [s] = speedBench([{ species: 'X', speed: { base: 100 } }], meta);
    expect(s.beats).toBeCloseTo(0.2 + 0.25);
    expect(s.beatsTailwind).toBeCloseTo(1);
    expect(s.beatsTrickRoom).toBeCloseTo(0.3 + 0.25);
    expect(s.above).toEqual({ species: 'B', spe: 150 });
    expect(s.below).toEqual({ species: 'C', spe: 60 });
  });
});
