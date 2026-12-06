import { describe, it, expect } from 'vitest';
import { trendOf } from './trend';
import { louvain, findCores } from '../knowledge/clusters';
import { blendUsage } from './replayStats';
import { genFor } from '../dex';
import type { UsageData, UsageMon } from '../usage';

describe('trend', () => {
  it('a real rise over many teams is rising', () => {
    const pts = [0.1, 0.13, 0.16, 0.19, 0.22].map(p => ({ n: 400, k: Math.round(p * 400) }));
    expect(trendOf(pts).direction).toBe('rising');
  });
  it('the same rise on tiny samples is steady', () => {
    const pts = [0.1, 0.13, 0.16, 0.19, 0.22].map(p => ({ n: 10, k: Math.round(p * 10) }));
    expect(trendOf(pts).direction).toBe('steady');
  });
  it('a fall is falling', () => {
    expect(trendOf([{ n: 300, k: 120 }, { n: 300, k: 90 }, { n: 300, k: 60 }]).direction).toBe('falling');
  });
});

describe('louvain', () => {
  it('splits two cliques joined by one weak edge', () => {
    const e: Array<[number, number, number]> = [];
    for (const g of [[0, 1, 2, 3], [4, 5, 6, 7]]) for (const a of g) for (const b of g) if (a < b) e.push([a, b, 5]);
    e.push([3, 4, 0.5]);
    const c = louvain(8, e);
    expect(new Set(c.slice(0, 4)).size).toBe(1);
    expect(new Set(c.slice(4)).size).toBe(1);
    expect(c[0]).not.toBe(c[4]);
  });
});

describe('cores from teams', () => {
  it('finds a Trick Room core and a rain core', () => {
    const tr = ['Indeedee-F', 'Torkoal', 'Ursaluna', 'Amoonguss'];
    const rain = ['Pelipper', 'Basculegion', 'Archaludon', 'Garchomp'];
    const teams = [
      ...Array.from({ length: 30 }, (_, i) => ({ species: [...tr, 'Incineroar', i % 2 ? 'Kingambit' : 'Sneasler'], won: i % 3 !== 0 })),
      ...Array.from({ length: 30 }, (_, i) => ({ species: [...rain, 'Incineroar', i % 2 ? 'Kingambit' : 'Sneasler'], won: i % 2 === 0 })),
    ];
    const usage = { format: 't', source: 't', battles: 1, ranking: [], mons: {
      'Indeedee-F': { name: 'Indeedee-F', usage: 0.5, abilities: [['Psychic Surge', 1]], items: [], moves: [['Trick Room', 0.9], ['Follow Me', 0.9]], spreads: [], teammates: [] },
      Pelipper: { name: 'Pelipper', usage: 0.5, abilities: [['Drizzle', 1]], items: [], moves: [['Hurricane', 0.9]], spreads: [], teammates: [] },
      Basculegion: { name: 'Basculegion', usage: 0.5, abilities: [['Swift Swim', 1]], items: [], moves: [['Wave Crash', 1]], spreads: [], teammates: [] },
    } } as unknown as UsageData;
    const cores = findCores(genFor(), teams, usage);
    const names = cores.map(c => c.name);
    expect(names.some(n => n.startsWith('Trick Room') && n.includes('Torkoal'))).toBe(true);
    expect(names.some(n => n.startsWith('Rain') && n.includes('Basculegion'))).toBe(true);
    expect(cores.every(c => c.winRate === null || (c.winRate >= 0 && c.winRate <= 1))).toBe(true);
  });
});

describe('blend', () => {
  const mon = (name: string, usage: number, o: Partial<UsageMon> = {}): UsageMon => ({ name, usage, abilities: [], items: [], moves: [], spreads: [], teammates: [], ...o });
  it('uses our usage when the prior is another regulation, and borrows its spreads', () => {
    const ours: UsageData = { format: 'd', source: 'ours', battles: 100, ranking: ['A'], mons: { A: mon('A', 0.4, { items: [['Sitrus Berry', 1]] }) } };
    const prior: UsageData = { format: 'c', source: 'smogon', battles: 1000, ranking: ['A', 'B'], mons: {
      A: mon('A', 0.1, { items: [['Leftovers', 1]], spreads: [{ nature: 'Bold', evs: [32, 0, 32, 0, 2, 0], p: 1 }] }), B: mon('B', 0.5) } };
    const b = blendUsage(ours, prior, false);
    expect(b.ranking).toEqual(['A']); // B is from the old regulation only
    expect(b.mons.A.usage).toBe(0.4);
    expect(b.mons.A.spreads[0].nature).toBe('Bold');
    expect(b.mons.A.items[0][0]).toBe('Sitrus Berry'); // 80 sightings outweigh the prior
  });
});
