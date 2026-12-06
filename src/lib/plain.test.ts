import { describe, it, expect } from 'vitest';
import { plainAction } from './plain';

describe('plainAction', () => {
  it('names who switches, and to what, in a joint play', () => {
    expect(plainAction('Amoonguss: Protect + Incineroar: Switch → Rillaboom'))
      .toBe('Amoonguss: Protect · Incineroar switches to Rillaboom');
  });
  it('keeps per-slot labels short', () => {
    expect(plainAction('Switch → Whimsicott')).toBe('switch to Whimsicott');
    expect(plainAction('Heat Wave (spread)')).toBe('Heat Wave (hits both)');
    expect(plainAction('Fake Out → Flutter Mane')).toBe('Fake Out into Flutter Mane');
  });
  it('handles a hidden choice with its actor', () => {
    expect(plainAction('Garchomp: Hidden (flinched) + Sneasler: Close Combat → Kingambit'))
      .toBe("Garchomp couldn't move (flinched) · Sneasler: Close Combat into Kingambit");
  });
});
