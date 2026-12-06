import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { genFor } from '../dex';
import { FsStore } from '../refresh/store';
import { CURRENT_FORMAT } from '../formats';
import type { SheetTeam } from '../ingest/replayStats';
import { importTournaments, regulationOf, tournamentTeams, type TournamentSource } from '../ingest/tournaments';
import { chooseSets } from '../team/sets';
import { analyzeTeam } from '../team/analysis';
import { fitOf, makeRuleBook, providesOf, type NeedRule } from './needs';
import { checkRule, learnRules, mantelHaenszel, observations } from './learnNeeds';
import { evaluateSets, usageFromSheets } from './evalSets';

const gen = genFor();
const perishNeedsTrap: NeedRule = { kind: 'move', name: 'Perish Song', relation: 'needs', tags: ['trap'], source: 'data', strength: 'strong' };

type S = SheetTeam['sets'][number];
const team = (sets: S[], day = '2026-12-02'): SheetTeam => ({ sets, brought: null, won: null, day, source: 'tournament' });
const gengar: S = { species: 'Gengar', item: 'Gengarite', ability: 'Cursed Body', moves: ['Perish Song', 'Shadow Ball', 'Sludge Bomb', 'Protect'] };
const filler = (species: string, moves = ['Protect', 'Tackle']): S => ({ species, moves });

describe('what a team provides', () => {
  it('counts a Mega forme ability (Gengar with Gengarite traps)', () => {
    expect(providesOf(gengar)).toContain('trap');
    expect(providesOf({ ...gengar, item: 'Life Orb' })).not.toContain('trap');
    expect(providesOf({ species: 'Politoed', ability: 'Drizzle', moves: [] })).toContain('rain');
  });
});

describe('fit and the rule book', () => {
  it('a strong unmet need scores zero, a met one is fine', () => {
    const book = makeRuleBook([perishNeedsTrap]);
    const poli = { species: 'Politoed', ability: 'Drizzle', moves: ['Perish Song'] };
    expect(fitOf(book, 'move', 'Perish Song', [poli]).factor).toBe(0);
    expect(fitOf(book, 'move', 'Perish Song', [poli]).problem).toMatch(/trapping/);
    expect(fitOf(book, 'move', 'Perish Song', [poli, gengar]).factor).toBe(1);
  });
  it('mechanics outrank data for the same feature', () => {
    const book = makeRuleBook([{ kind: 'move', name: 'Blizzard', relation: 'needs', tags: ['screens'], source: 'data', strength: 'strong' }]);
    expect(book.get('move:blizzard')!.every(r => r.source === 'dex')).toBe(true);
  });
  it('a manual weather move clashes with a rival auto-weather', () => {
    const book = makeRuleBook();
    const t = [{ species: 'Torkoal', ability: 'Drought', moves: [] }, { species: 'Pelipper', moves: ['Rain Dance'] }];
    expect(fitOf(book, 'move', 'Rain Dance', t).strong).toBe(true);
  });
});

describe('learning needs within species', () => {
  // Politoed runs Perish Song only beside Gengar; without Gengar it runs Ice Beam. Garchomp sits
  // on both kinds of team and never runs Perish Song.
  const teams: SheetTeam[] = [];
  for (let i = 0; i < 8; i++) {
    teams.push(team([gengar, { species: 'Politoed', ability: 'Drizzle', moves: ['Perish Song', 'Protect', 'Scald', 'Helping Hand'] }, filler('Garchomp')]));
    teams.push(team([{ species: 'Politoed', ability: 'Drizzle', moves: ['Ice Beam', 'Protect', 'Scald', 'Helping Hand'] }, filler('Garchomp'), filler('Incineroar')]));
    teams.push(team([{ species: 'Whimsicott', moves: i < 6 ? ['Perish Song', 'Tailwind'] : ['Moonblast', 'Tailwind'] }, i < 6 ? gengar : filler('Amoonguss'), filler('Rillaboom')]));
  }
  const obs = observations(teams);

  it('Mantel–Haenszel sees the pattern inside species', () => {
    const mh = mantelHaenszel(obs, 'move:Perish Song', ['trap']);
    expect(mh.strata).toBeGreaterThanOrEqual(2);
    expect(mh.or).toBeGreaterThan(3);
    expect(mh.chi2).toBeGreaterThan(3.84);
  });
  it('learns "Perish Song needs trapping" and nothing for Protect', () => {
    const rules = learnRules(obs);
    const perish = rules.find(r => r.name === 'Perish Song');
    expect(perish?.tags).toEqual(['trap']);
    expect(rules.some(r => r.name === 'Protect')).toBe(false);
  });
  it('checks outside labels against the data', () => {
    expect(checkRule(obs, { kind: 'move', name: 'Perish Song', relation: 'needs', tags: ['trap'] }).verdict).toBe('agrees');
    expect(checkRule(obs, { kind: 'move', name: 'Tackle', relation: 'needs', tags: ['trap'] }).verdict).toBe('contradicts');
    expect(checkRule(obs, { kind: 'move', name: 'Splash', relation: 'needs', tags: ['trap'] }).verdict).toBe('untested');
  });
  it('uses the four brought to the game when the replay shows them', () => {
    const t: SheetTeam = { ...team([gengar, { species: 'Politoed', moves: ['Perish Song'] }, filler('Garchomp')]), brought: ['Politoed', 'Garchomp'] };
    const o = observations([t]).find(x => x.species === 'Politoed')!;
    expect(o.mates.map(m => m.species)).toEqual(['Garchomp']);
  });
});

describe('choosing sets for the whole team', () => {
  const usage = usageFromSheets([
    team([{ species: 'Politoed', item: 'Sitrus Berry', ability: 'Drizzle', moves: ['Perish Song', 'Weather Ball', 'Protect', 'Helping Hand'] }]),
    team([{ species: 'Politoed', item: 'Sitrus Berry', ability: 'Drizzle', moves: ['Perish Song', 'Weather Ball', 'Protect', 'Ice Beam'] }]),
    team([{ species: 'Politoed', item: 'Sitrus Berry', ability: 'Drizzle', moves: ['Perish Song', 'Weather Ball', 'Protect', 'Helping Hand'] }]),
    team([{ species: 'Politoed', item: 'Leftovers', ability: 'Drizzle', moves: ['Weather Ball', 'Protect', 'Ice Beam', 'Helping Hand'] }]),
    team([gengar, { species: 'Farigiraf', item: 'Sitrus Berry', ability: 'Armor Tail', moves: ['Trick Room', 'Helping Hand', 'Psychic', 'Protect'] }]),
  ]);
  const book = makeRuleBook([perishNeedsTrap]);

  it('drops Perish Song without a trapper and keeps it with one, saying why', () => {
    const tr = chooseSets(gen, usage, ['Politoed', 'Farigiraf'], { book });
    expect(tr.team[0].moves).not.toContain('Perish Song');
    expect(tr.notes.join(' ')).toMatch(/Politoed: dropped Perish Song.*trapping/);
    const trap = chooseSets(gen, usage, ['Politoed', 'Gengar-Mega'], { book });
    expect(trap.team[0].moves).toContain('Perish Song');
    expect(trap.team[1].item).toBe('Gengarite');
  });
  it('keeps the Item Clause', () => {
    const r = chooseSets(gen, usage, ['Politoed', 'Farigiraf'], { book });
    expect(new Set(r.team.map(s => s.item)).size).toBe(2);
    expect(r.notes.join(' ')).toMatch(/Sitrus Berry went to another Pokémon/);
  });
  it('never changes pinned moves, only warns', () => {
    const r = chooseSets(gen, usage, ['Politoed', 'Farigiraf'], { book, pins: { Politoed: ['Perish Song'] } });
    expect(r.team[0].moves).toContain('Perish Song');
    expect(r.warnings[0]).toMatch(/kept as you asked/);
  });
  it('the team report flags a set that does not fit', () => {
    const t = chooseSets(gen, usage, ['Politoed', 'Farigiraf'], { book, pins: { Politoed: ['Perish Song'] } }).team;
    const report = analyzeTeam(t, CURRENT_FORMAT, null, book);
    expect(report.findings.some(f => f.level === 'warn' && /Perish Song needs trapping/.test(f.text))).toBe(true);
  });
});

describe('date-split evaluation', () => {
  it('trains only on earlier teams and scores both methods', () => {
    const teams = [
      ...Array.from({ length: 6 }, () => team([{ species: 'Politoed', item: 'Sitrus Berry', ability: 'Drizzle', moves: ['Weather Ball', 'Protect', 'Ice Beam', 'Perish Song'] }, filler('Farigiraf')], '2026-12-01')),
      ...Array.from({ length: 4 }, () => team([{ species: 'Politoed', item: 'Sitrus Berry', ability: 'Drizzle', moves: ['Weather Ball', 'Protect', 'Ice Beam', 'Helping Hand'] }, filler('Farigiraf'), filler('Garchomp'), filler('Incineroar')], '2026-12-05')),
    ];
    const r = evaluateSets(gen, teams, '2026-12-03', [{ kind: 'move', name: 'Perish Song', relation: 'needs', tags: ['trap'] }]);
    expect(r.train).toBe(6);
    expect(r.test).toBe(4);
    expect(r.baseline.sets).toBeGreaterThan(0);
    expect(r.chooser.nonsense).toBeLessThanOrEqual(r.baseline.nonsense);
  });
});

describe('tournament lists', () => {
  it('reads the regulation from the name first, then the format field when the date fits', () => {
    expect(regulationOf({ id: '1', name: 'Weekly | REG M-D', format: 'M-C', date: '2026-12-02T00:00:00Z' })?.short).toBe('Reg M-D');
    expect(regulationOf({ id: '2', name: 'Weekly', format: 'M-C', date: '2026-10-02T00:00:00Z' })?.short).toBe('Reg M-C');
    // An M-C label after M-D began is not trusted.
    expect(regulationOf({ id: '3', name: 'Weekly', format: 'M-C', date: '2026-12-02T00:00:00Z' })).toBeNull();
    expect(regulationOf({ id: '4', name: 'Weekly', format: 'CUSTOM', date: '2026-12-02T00:00:00Z' })).toBeNull();
  });

  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-tour-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('imports finished events once and skips unknown Pokémon', async () => {
    const store = new FsStore(dir);
    const mon = (name: string, item?: string) => ({ name, item, ability: '', attacks: ['Protect'] });
    const src: TournamentSource = {
      async list(page) { return page > 1 ? [] : [
        { id: 'a', name: 'Cup REG M-D', date: '2026-12-01', players: 16 },
        { id: 'b', name: 'Too new M-D', date: '2026-12-09', players: 16 },
        { id: 'c', name: 'Tiny M-D', date: '2026-12-01', players: 4 },
      ]; },
      async standings() { return [
        { decklist: ['Incineroar', 'Rillaboom', 'Gengar', 'Politoed'].map(n => mon(n)) },
        { decklist: ['Incineroar', 'Rillaboom', 'Notamon', 'Politoed'].map(n => mon(n)) },
      ]; },
      async pause() {},
    };
    const now = new Date('2026-12-10T00:00:00Z');
    expect(await importTournaments(store, CURRENT_FORMAT, src, { now })).toEqual({ imported: 1, teams: 1 });
    expect(await importTournaments(store, CURRENT_FORMAT, src, { now })).toEqual({ imported: 0, teams: 0 });
    const teams = await tournamentTeams(store, CURRENT_FORMAT.id);
    expect(teams).toHaveLength(1);
    expect(teams[0].sets.map(s => s.species)).toContain('Gengar');
  });
});
