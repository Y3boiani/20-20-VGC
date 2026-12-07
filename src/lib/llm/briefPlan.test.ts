import { describe, expect, it } from 'vitest';
import { megaFormeInBrief, readBrief } from './briefPlan';
import { checkPlan } from '../team/plan';
import { FORMATS } from '../formats';

const fmt = () => FORMATS[0];

describe('Mega X / Y from the brief', () => {
  it('reads the forme from the player\'s words', () => {
    expect(megaFormeInBrief('a sun team with Charizard Mega Y and Venusaur', 'Charizard')).toBe('Y');
    expect(megaFormeInBrief('Mega Charizard X with Dragon Dance', 'Charizard')).toBe('X');
    expect(megaFormeInBrief('Charizard @ Charizardite Y', 'Charizard')).toBe('Y');
    expect(megaFormeInBrief('Mewtwo with Mewtwonite Y', 'Mewtwo')).toBe('Y');
    expect(megaFormeInBrief('Mega Charizard and Venusaur', 'Charizard')).toBeUndefined();
    expect(megaFormeInBrief('Charizard Mega Y', 'Venusaur')).toBeUndefined();
  });

  it('checkPlan honours a forme and ignores one that does not exist', async () => {
    const zard = await checkPlan(fmt(), { mons: [{ species: 'Charizard', mega: true, megaForme: 'Y', moves: [], spread: [] }] });
    expect(zard.mons[0]).toMatchObject({ species: 'Charizard-Mega-Y', item: 'Charizardite Y' });
    const venu = await checkPlan(fmt(), { mons: [{ species: 'Venusaur', mega: true, megaForme: 'Y', moves: [], spread: [] }] });
    expect(venu.mons[0]).toMatchObject({ species: 'Venusaur-Mega', item: 'Venusaurite' });
  });

  it('the app\'s own reader gets Mega Y too', async () => {
    const { plan } = await readBrief(fmt(), 'a sun team with Charizard Mega Y and Venusaur, no Incineroar');
    expect(plan.mons.find(m => m.species.startsWith('Charizard'))?.species).toBe('Charizard-Mega-Y');
  });
});
