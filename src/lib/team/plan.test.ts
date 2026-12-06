import { describe, it, expect } from 'vitest';
import { CURRENT_FORMAT, MAX_SP, MAX_SP_TOTAL } from '../formats';
import { genFor, makePokemon } from '../dex';
import { getUsage } from '../usage';
import { applySpreadGoals, checkPlan, fastestCommon, planFromText } from './plan';
import { buildTeams } from './builder';
import { findCombos } from '../knowledge/synergy';
import type { TeamSet } from './paste';

const gen = genFor(CURRENT_FORMAT);
const BRIEF = 'Mega Staraptor (Contrary) + Whimsicott Tickle/Charm, Staraptor max Speed and bulk, spams Close Combat';

describe('reading a brief without AI', () => {
  it('finds the Pokémon, their moves and spread goals, and merges repeated names', async () => {
    const plan = await checkPlan(CURRENT_FORMAT, await planFromText(CURRENT_FORMAT, BRIEF));
    expect(plan.mons.map(m => m.species)).toEqual(['Staraptor-Mega', 'Whimsicott']);
    const [st, wh] = plan.mons;
    expect(st.item).toBe('Staraptite');
    expect(st.moves).toEqual(['Close Combat']);
    expect(st.spread).toEqual(expect.arrayContaining(['max-speed', 'bulk']));
    expect(st.main).toBe(true);
    expect(wh.moves).toEqual(['Tickle', 'Charm']);
  });

  it('reads "no X" as a Pokémon to avoid, and a style word', async () => {
    const raw = await planFromText(CURRENT_FORMAT, 'Trick Room with Torkoal, no Incineroar please');
    expect(raw.avoid).toEqual(['Incineroar']);
    expect(raw.style).toBe('trick-room');
    expect(raw.mons?.map(m => m.species)).toEqual(['Torkoal']);
  });
});

describe('checking a plan', () => {
  it('drops what is illegal, with a note for each', async () => {
    const plan = await checkPlan(CURRENT_FORMAT, {
      mons: [
        { species: 'Whimsicott', moves: ['Tickle', 'Close Combat', 'Not A Move'], item: 'Charizardite Y' },
        { species: 'Notamon' },
        { species: 'Staraptor', item: 'Life Orb', spread: ['max-speed', 'min-speed'] },
        { species: 'Garchomp', item: 'Life Orb' },
      ],
      avoid: ['Whimsicott', 'Incineroar'],
    });
    expect(plan.mons.map(m => m.species)).toEqual(['Whimsicott', 'Staraptor', 'Garchomp']);
    expect(plan.mons[0].moves).toEqual(['Tickle']);
    expect(plan.mons[0].item).toBeUndefined();
    expect(plan.mons[2].item).toBeUndefined(); // Item Clause: Staraptor had Life Orb first
    expect(plan.mons[1].spread).toEqual(['max-speed']);
    expect(plan.avoid).toEqual(['Incineroar']);
    const notes = plan.notes.join('\n');
    for (const bit of ["can't learn Close Combat", 'Not A Move', 'Notamon', 'Charizardite Y', 'Life Orb', 'both wanted and avoided']) expect(notes).toContain(bit);
  });
});

describe('spread goals', () => {
  const set = (over: Partial<TeamSet> = {}): TeamSet => ({ species: 'Staraptor', item: 'Staraptite', nature: 'Adamant', evs: { atk: 32, spe: 32, hp: 2 }, moves: ['Close Combat', 'Brave Bird', 'Protect', 'Tailwind'], ...over });
  const total = (s: TeamSet) => Object.values(s.evs).reduce((a, b) => a + (b ?? 0), 0);

  it('stays within the Stat Point limits', async () => {
    const usage = await getUsage(CURRENT_FORMAT);
    for (const goals of [['max-speed', 'bulk'], ['max-attack', 'physical-bulk'], ['min-speed', 'special-bulk'], ['max-speed', 'max-attack']] as const) {
      const s = set();
      applySpreadGoals(gen, usage ?? null, s, 'Staraptor-Mega', [...goals]);
      expect(total(s)).toBeLessThanOrEqual(MAX_SP_TOTAL);
      expect(Math.max(...Object.values(s.evs).map(v => v ?? 0))).toBeLessThanOrEqual(MAX_SP);
    }
    const fast = set();
    applySpreadGoals(gen, null, fast, 'Staraptor-Mega', ['max-speed', 'bulk']);
    expect(fast.evs.spe).toBe(MAX_SP);
    expect(fast.evs.hp).toBe(MAX_SP);
    expect(fast.nature).toBe('Jolly');
    const slow = set({ species: 'Torkoal', moves: ['Eruption', 'Heat Wave', 'Protect', 'Trick Room'] });
    applySpreadGoals(gen, null, slow, 'Torkoal', ['min-speed']);
    expect(slow.evs.spe).toBeUndefined();
    expect(slow.nature).toBe('Quiet');
  });

  it('outspeeds a target by the smallest investment that works', async () => {
    const usage = await getUsage(CURRENT_FORMAT);
    const s = set();
    applySpreadGoals(gen, usage ?? null, s, 'Staraptor-Mega', [], 'Garchomp');
    const mine = makePokemon(gen, { species: 'Staraptor-Mega', nature: s.nature, evs: s.evs })!.stats.spe;
    const target = fastestCommon(gen, usage ?? null, 'Garchomp').speed;
    expect(mine).toBeGreaterThan(target);
    const one = makePokemon(gen, { species: 'Staraptor-Mega', nature: s.nature, evs: { ...s.evs, spe: (s.evs.spe ?? 0) - 1 } })!.stats.spe;
    expect(one).toBeLessThanOrEqual(target);
  });
});

describe('stat-flip combos', () => {
  it('Tickle or Charm on a Contrary partner, and Contrary Close Combat', () => {
    const combos = findCombos(gen, [
      { species: 'Staraptor-Mega', ability: 'Intimidate', moves: ['Close Combat', 'Brave Bird'] },
      { species: 'Whimsicott', ability: 'Prankster', moves: ['Tickle', 'Charm', 'Moonblast'] },
    ]);
    const pair = combos.find(c => c.kind === 'stat-flip' && c.members.length === 2);
    expect(pair?.members).toEqual(['Whimsicott', 'Staraptor-Mega']);
    expect(pair?.why).toContain('+2 Attack');
    expect(pair?.why).toContain('Prankster');
    expect(combos.some(c => c.kind === 'stat-flip' && c.title === 'Contrary + Close Combat')).toBe(true);
    // Without Contrary, nothing to flip.
    expect(findCombos(gen, [{ species: 'Staraptor', ability: 'Intimidate', moves: ['Close Combat'] }, { species: 'Whimsicott', moves: ['Charm'] }]).some(c => c.kind === 'stat-flip')).toBe(false);
  });
});

describe('building from a plan', () => {
  it('the Staraptor brief gives both Pokémon, their moves and the spread on every team', async () => {
    const usage = await getUsage(CURRENT_FORMAT);
    if (!usage) return;
    const plan = await checkPlan(CURRENT_FORMAT, { ...(await planFromText(CURRENT_FORMAT, BRIEF)), avoid: ['Incineroar'] });
    const teams = buildTeams(gen, usage, { plan, results: 3 });
    expect(teams.length).toBeGreaterThan(0);
    for (const t of teams) {
      const st = t.team.find(s => s.species === 'Staraptor')!;
      const wh = t.team.find(s => s.species === 'Whimsicott')!;
      expect(st.item).toBe('Staraptite');
      expect(st.moves).toContain('Close Combat');
      expect(st.evs.spe).toBe(MAX_SP);
      expect(st.evs.hp).toBe(MAX_SP);
      expect(wh.moves).toEqual(expect.arrayContaining(['Tickle', 'Charm']));
      expect(t.team.some(s => s.species === 'Incineroar')).toBe(false);
      expect(t.combos.some(c => c.kind === 'stat-flip' && c.members.includes('Whimsicott'))).toBe(true);
    }
  });
});
