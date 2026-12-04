import { describe, it, expect } from 'vitest';
import { repairTeam, type DraftTeam } from './teamIdeas';
import { CURRENT_FORMAT } from '../formats';
import { getUsage, usageFor } from '../usage';
import { genFor, toID } from '../dex';
import { learnableMoves } from '../team/learnset';

describe('team ideas: model drafts are repaired before anyone sees them', () => {
  it('fixes fake Pokémon, duplicate items, bad abilities and illegal moves, and fills to six', async () => {
    const format = CURRENT_FORMAT;
    const usage = await getUsage(format);
    if (!usage) return;
    const [a, b] = usage.ranking;
    const draft: DraftTeam = {
      name: 'Test', style: 'Test', summary: '', gamePlan: '',
      leads: [{ pair: [a, b], when: 'always' }, { pair: [a, 'Missingno'], when: 'never' }],
      members: [
        { species: a, item: 'Sitrus Berry', ability: 'Totally Real Ability', moves: ['Protect', 'Splash Of Doom', 'Protect'], role: 'lead' },
        { species: b, item: 'Sitrus Berry', ability: '', moves: [], role: 'partner' },
        { species: 'Missingno', item: 'Leftovers', ability: '', moves: [], role: 'glitch' },
        { species: a, item: 'Leftovers', ability: '', moves: [], role: 'duplicate' },
      ],
    };
    const idea = await repairTeam(draft, usage, format, genFor(format), []);

    expect(idea.team).toHaveLength(6);
    const species = idea.team.map(s => toID(s.species));
    expect(new Set(species).size).toBe(6);
    const items = idea.team.map(s => s.item).filter(Boolean).map(i => toID(i!));
    expect(new Set(items).size).toBe(items.length);
    for (const s of idea.team) {
      const u = usageFor(usage, s.species)!;
      expect(u).toBeTruthy();
      expect(s.moves.length).toBe(4);
      const legal = new Set([...u.moves.map(([m]) => toID(m)), ...(await learnableMoves(format, u.name)).map(toID)]);
      for (const m of s.moves) expect(legal.has(toID(m))).toBe(true);
      expect(s.ability).not.toBe('Totally Real Ability');
    }
    expect(idea.leads).toHaveLength(1);
    expect(idea.fixes.some(f => f.includes('Missingno'))).toBe(true);
    expect(idea.fixes.some(f => f.includes('Splash Of Doom'))).toBe(true);
    expect(idea.paste).toContain('@');
  });
});
