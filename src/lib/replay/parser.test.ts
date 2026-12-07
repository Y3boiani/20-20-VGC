import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { parseReplay, replayIdFromInput } from './parser';

describe('parseReplay', () => {
  it('parses a Champions doubles replay into hindsight-safe turn records', () => {
    const raw = JSON.parse(fs.readFileSync('src/lib/__fixtures__/champions-regmd.json', 'utf8'));
    const b = parseReplay(raw);
    expect(b.preview.p1).toHaveLength(6);
    expect(b.turns.length).toBeGreaterThan(2);
    const t1 = b.turns[0];
    // Turn 1: nobody has revealed moves yet at the decision point.
    for (const m of Object.values(t1.before.sides.p2.mons)) expect(m.moves).toEqual([]);
    console.log(b.turns.map(t=>t.warnings));console.log(JSON.stringify(b.turns.map(t => ({ turn: t.turn, actions: t.actions.map(a => `${a.monKey} ${a.kind} ${a.move ?? a.switchTo ?? ''} ${JSON.stringify(a.target ?? '')} ${a.prevented ?? ''}${a.mega ? ' MEGA' : ''}`), luck: t.luck.map(l => l.detail), dmg: t.damage.map(d => `${d.attacker.species} ${d.move} -> ${d.defender.species} ${d.lostPct}%`), repl: t.replacements.map(r => r.monKey) })), null, 1));
    expect(b.winner).toBe('p1');
  });
  it('extracts replay ids', () => {
    expect(replayIdFromInput('https://replay.pokemonshowdown.com/gen9championsvgc2026regmd-2723630651')).toBe('gen9championsvgc2026regmd-2723630651');
    expect(replayIdFromInput('https://replay.pokemonshowdown.com/smogtours-gen9vgc2025regi-12345?p2')).toBe('smogtours-gen9vgc2025regi-12345');
  });
});

describe('open team sheets', () => {
  it('reads packed names back as written (Good as Gold, U-turn, Will-O-Wisp)', () => {
    const raw = JSON.parse(fs.readFileSync('src/lib/__fixtures__/champions-regmd-commander.json', 'utf8'));
    raw.log = raw.log.replace(/\|showteam\|p1\|[^\n]*/, '|showteam|p1|Gholdengo||LifeOrb|GoodasGold|MakeItRain,Uturn,WilloWisp,Protect|Timid||M|||50|]Rotom-Wash||SitrusBerry|Levitate|HydroPump,VoltSwitch,WilloWisp,Protect|Modest||M|||50|');
    const sheet = parseReplay(raw).teamSheets.p1!;
    expect(sheet[0]).toMatchObject({ species: 'Gholdengo', item: 'Life Orb', ability: 'Good as Gold', moves: ['Make It Rain', 'U-turn', 'Will-O-Wisp', 'Protect'] });
    expect(sheet[1].species).toBe('Rotom-Wash');
  });
});
