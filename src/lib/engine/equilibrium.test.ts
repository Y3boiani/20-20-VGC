import { describe, it, expect } from 'vitest';
import { softmax, solveNash, solveQRE } from './equilibrium';

const RPS = [[0, -1, 1], [1, 0, -1], [-1, 1, 0]];
// Row 0 beats row 1 whatever the column does.
const DOMINATED = [[1, 2], [0, 1]];
// Unbalanced matching pennies: both sides mix 40/60, value 0.2.
const PENNIES = [[2, -1], [-1, 1]];

describe('solveNash', () => {
  it('plays rock-paper-scissors evenly', () => {
    const s = solveNash(RPS);
    for (const p of [...s.row, ...s.col]) expect(p).toBeCloseTo(1 / 3, 2);
    expect(s.value).toBeCloseTo(0, 3);
  });
  it('never plays a dominated action', () => {
    const s = solveNash(DOMINATED);
    expect(s.row[1]).toBeLessThan(0.01);
    expect(s.col[0]).toBeGreaterThan(0.99);
  });
  it('finds the known mix of an unbalanced matching-pennies game', () => {
    const s = solveNash(PENNIES);
    expect(s.row[0]).toBeCloseTo(0.4, 2);
    expect(s.col[0]).toBeCloseTo(0.4, 2);
    expect(s.value).toBeCloseTo(0.2, 2);
  });
});

describe('solveQRE', () => {
  it('plays rock-paper-scissors evenly at any temperature', () => {
    for (const temp of [0.5, 4, 30]) {
      const s = solveQRE(RPS, temp);
      for (const p of [...s.row, ...s.col]) expect(p).toBeCloseTo(1 / 3, 4);
    }
  });
  it('is a fixed point: each side softmax-responds to the other', () => {
    const M = [[0.3, -0.2, 0.5], [-0.1, 0.4, 0], [0.2, 0.1, -0.3], [0, 0, 0.1]];
    const temp = 6;
    const s = solveQRE(M, temp);
    const qx = M.map(r => r.reduce((a, v, j) => a + v * s.col[j], 0));
    const qy = M[0].map((_, j) => -M.reduce((a, r, i) => a + r[j] * s.row[i], 0));
    softmax(qx, temp).forEach((p, i) => expect(s.row[i]).toBeCloseTo(p, 6));
    softmax(qy, temp).forEach((p, j) => expect(s.col[j]).toBeCloseTo(p, 6));
  });
  it('gives a dominated action little weight, and less as players get sharper', () => {
    const soft = solveQRE(DOMINATED, 2).row[1];
    const sharp = solveQRE(DOMINATED, 20).row[1];
    expect(soft).toBeLessThan(0.5);
    expect(sharp).toBeLessThan(soft);
    expect(sharp).toBeLessThan(0.01);
  });
  it('approaches the Nash mix as temperature rises', () => {
    const s = solveQRE(PENNIES, 200);
    expect(s.row[0]).toBeCloseTo(0.4, 1);
    expect(s.col[0]).toBeCloseTo(0.4, 1);
  });
});
