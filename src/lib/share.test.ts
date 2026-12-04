import { describe, expect, it } from 'vitest';
import { teamFragment, teamFromFragment, turnLink } from './share';

describe('share links', () => {
  it('round-trips a team through the URL fragment, accents included', () => {
    const team = [
      { species: 'Incineroar', item: 'Sitrus Berry', ability: 'Intimidate', nature: 'Adamant', evs: { hp: 32, atk: 32, spd: 2 }, moves: ['Fake Out', 'Flare Blitz'] },
      { species: 'Flabébé', evs: {}, moves: ['Moonblast'] },
    ];
    const back = teamFromFragment(`#${teamFragment(team)}`)!;
    expect(back.map(s => s.species)).toEqual(['Incineroar', 'Flabébé']);
    expect(back[0].evs).toEqual({ hp: 32, atk: 32, spd: 2 });
    expect(back[0].moves).toEqual(['Fake Out', 'Flare Blitz']);
  });
  it('ignores junk', () => {
    expect(teamFromFragment('#turn-3')).toBeNull();
    expect(teamFromFragment('#team=%%%')).toBeNull();
  });
  it('builds turn links', () => {
    expect(turnLink('https://x', 'gen9-1', 'p2', 4)).toBe('https://x/replay?r=gen9-1&side=p2#turn-4');
  });
});
