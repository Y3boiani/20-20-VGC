import { describe, it, expect } from 'vitest';
import { importTeam, exportTeam } from './paste';
import { analyzeTeam } from './analysis';
import { CURRENT_FORMAT } from '../formats';
import { getUsage } from '../usage';

const PASTE = `Incineroar @ Sitrus Berry
Ability: Intimidate
Level: 50
SPs: 32 HP / 2 Atk / 16 Def / 16 SpD
Careful Nature
- Fake Out
- Flare Blitz
- Knock Off
- Parting Shot

Whimsicott @ Focus Sash
Ability: Prankster
SPs: 2 HP / 32 SpA / 32 Spe
Timid Nature
- Tailwind
- Moonblast
- Encore
- Protect

Charizard @ Charizardite Y
Ability: Blaze
SPs: 2 HP / 32 SpA / 32 Spe
Timid Nature
- Heat Wave
- Weather Ball
- Solar Beam
- Protect

Garchomp @ Choice Scarf
Ability: Rough Skin
SPs: 2 HP / 32 Atk / 32 Spe
Jolly Nature
- Earthquake
- Dragon Claw
- Rock Slide
- Stomping Tantrum`;

describe('team analysis', () => {
  it('round-trips pastes and analyses a Champions team', async () => {
    const team = importTeam(PASTE);
    expect(team).toHaveLength(4);
    expect(team[0].evs.hp).toBe(32);
    expect(importTeam(exportTeam(team)).map(s => ({ ...s, level: undefined }))).toEqual(team.map(s => ({ ...s, level: undefined })));
    const report = analyzeTeam(team, CURRENT_FORMAT, await getUsage(CURRENT_FORMAT));
    console.log(report.members.map(m => `${m.species} ${m.types} spe ${m.speed.base}`));
    console.log(report.archetype, report.findings, report.threats.map(t => `${t.species} ${t.score.toFixed(2)}`), report.suggestions);
    expect(report.members[2].species).toBe('Charizard-Mega-Y');
    expect(report.meta.length).toBeGreaterThan(10);
  });
});

describe('a Mega plays with its own ability', () => {
  it('Charizard @ Charizardite Y listed with Blaze still counts as the sun setter', async () => {
    const team = importTeam(`Charizard @ Charizardite Y
Ability: Blaze
SPs: 2 HP / 32 SpA / 32 Spe
Timid Nature
- Heat Wave
- Weather Ball
- Solar Beam
- Protect

Venusaur @ Life Orb
Ability: Chlorophyll
SPs: 2 HP / 32 SpA / 32 Spe
Modest Nature
- Giga Drain
- Sludge Bomb
- Sleep Powder
- Protect`);
    const report = analyzeTeam(team, CURRENT_FORMAT, null);
    expect(report.roles.find(r => r.id === 'field')?.by).toEqual(['Charizard-Mega-Y']);
    expect(report.mix[0].id).toBe('sun');
  });
});
