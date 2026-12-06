import { describe, it, expect } from 'vitest';
import { archetypeFromBrief, buildTeams, tuneSpreads } from './builder';
import { CURRENT_FORMAT } from '../formats';
import { getUsage } from '../usage';
import { genFor, toID } from '../dex';
import type { TeamSet } from './paste';

const gen = genFor(CURRENT_FORMAT);

describe('team builder (beam search)', () => {
  it('builds legal, deterministic, varied teams around a core', async () => {
    const usage = await getUsage(CURRENT_FORMAT);
    if (!usage) return;
    const core = [usage.ranking[3]];
    const a = buildTeams(gen, usage, { core });
    const b = buildTeams(gen, usage, { core });
    expect(a.map(t => t.names)).toEqual(b.map(t => t.names));
    expect(a.length).toBeGreaterThan(0);
    for (const t of a) {
      expect(t.names).toHaveLength(6);
      expect(t.names[0]).toBe(core[0]);
      expect(new Set(t.team.map(s => toID(s.species))).size).toBe(6);
      const items = t.team.map(s => s.item).filter(Boolean);
      expect(new Set(items).size).toBe(items.length);
      expect(t.picks).toHaveLength(6);
      expect(t.picks.slice(1).every(p => p.reasons.length > 0)).toBe(true);
    }
    // Returned teams differ by at least two Pokémon.
    for (let i = 1; i < a.length; i++) expect(a[i].names.filter(n => !a[0].names.includes(n)).length).toBeGreaterThanOrEqual(2);
  });

  it('a Trick Room request leads with a setter and leans Trick Room', async () => {
    const usage = await getUsage(CURRENT_FORMAT);
    if (!usage) return;
    const [t] = buildTeams(gen, usage, { archetype: 'trick-room' });
    expect(t.team.some(s => s.moves.includes('Trick Room'))).toBe(true);
    expect(t.mix.find(m => m.id === 'trick-room')?.share ?? 0).toBeGreaterThan(0.25);
  });
});

describe('archetype from a brief', () => {
  it('reads common words', () => {
    expect(archetypeFromBrief('Trick Room, easy to pilot')).toBe('trick-room');
    expect(archetypeFromBrief('something with rain')).toBe('rain');
    expect(archetypeFromBrief('easy to pilot')).toBeUndefined();
    expect(archetypeFromBrief('trainer')).toBeUndefined(); // "tr" only as a word
  });
});

describe('archetype-aware spreads', () => {
  const set = (species: string, nature: string, evs: TeamSet['evs'], moves: string[]): TeamSet => ({ species, nature, evs, moves, level: 50 });
  it('Trick Room: slow members lose their Speed and get a −Speed nature', () => {
    const team = [set('Ursaluna', 'Adamant', { hp: 2, atk: 32, spe: 32 }, ['Facade', 'Headlong Rush', 'Protect', 'Earthquake'])];
    const notes = tuneSpreads(gen, null, team, ['Ursaluna'], 'trick-room');
    expect(team[0].nature).toBe('Brave');
    expect(team[0].evs.spe ?? 0).toBe(0);
    expect(Object.values(team[0].evs).reduce((a, b) => a + (b ?? 0), 0)).toBeLessThanOrEqual(66);
    expect(notes).toHaveLength(1);
  });
  it('Tailwind: attackers go to full Speed; fast or support sets are left alone', () => {
    const team = [
      set('Garchomp', 'Adamant', { hp: 32, atk: 32, def: 2 }, ['Earthquake', 'Dragon Claw', 'Rock Slide', 'Protect']),
      set('Whimsicott', 'Timid', { hp: 32, def: 32, spe: 2 }, ['Tailwind', 'Moonblast', 'Encore', 'Protect']),
    ];
    tuneSpreads(gen, null, team, ['Garchomp', 'Whimsicott'], 'tailwind');
    expect(team[0].evs.spe).toBe(32);
    expect(team[1].evs.hp).toBe(32); // the setter keeps its bulk
  });
});

describe('team ideas without AI', () => {
  it('the app explains its own teams: leads and roles come from the team', async () => {
    const usage = await getUsage(CURRENT_FORMAT);
    if (!usage) return;
    const key = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const { suggestTeams } = await import('../llm/teamIdeas');
      const { ideas, model } = await suggestTeams(CURRENT_FORMAT, usage, { brief: 'trick room please', count: 2 });
      expect(model).toBeNull();
      expect(ideas.length).toBeGreaterThan(0);
      for (const idea of ideas) {
        expect(idea.writtenBy).toBe('app');
        expect(idea.team).toHaveLength(6);
        const species = new Set(idea.team.map(s => s.species));
        for (const l of idea.leads) for (const p of l.pair) expect(species.has(p)).toBe(true);
        for (const s of idea.team) expect(idea.roles[s.species]).toBeTruthy();
        expect(idea.paste).toContain('@');
      }
      expect(ideas[0].style).toBe('Trick Room');
    } finally { if (key) process.env.GEMINI_API_KEY = key; }
  });
});
