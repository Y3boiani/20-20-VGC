import { describe, it, expect } from 'vitest';
import { genFor } from '../dex';
import { deduce } from './deduce';
import { buildPrior } from './belief';
import { resolveFormat } from '../formats';
import type { BattleView, DamageObservation, MonView, SideID, TurnRecord } from '../replay/types';

const gen = genFor();

function mon(species: string, side: SideID, extra: Partial<MonView> = {}): MonView {
  return {
    key: `${side}:${species}`, side, nickname: species, species, baseSpecies: species, hpPct: 100, fainted: false, seen: true,
    status: '', boosts: {}, item: '', lostItem: '', ability: '', moves: [], teraType: '', terastallized: false, mega: false,
    lastMove: '', freshIn: false, volatiles: [], active: true, slot: 0, ...extra,
  };
}

function view(mons: MonView[]): BattleView {
  const side = (id: SideID) => ({
    id, name: id, active: mons.filter(m => m.side === id).map(m => m.key), preview: [], megaUsed: false, teraUsed: false, conditions: {},
    mons: Object.fromEntries(mons.filter(m => m.side === id).map(m => [m.key, m])),
  });
  return { turn: 1, sides: { p1: side('p1'), p2: side('p2') } as BattleView['sides'], field: { weather: '', terrain: '', trickRoom: false, trickRoomTurns: null, pseudo: [] } };
}

function turn(n: number, mons: MonView[], extra: Partial<TurnRecord> = {}): TurnRecord {
  return { turn: n, before: view(mons), actions: [], replacements: [], luck: [], damage: [], faints: [], log: [], warnings: [], order: [], ...extra };
}

function hit(attacker: MonView, defender: MonView, move: string, n = 1): DamageObservation {
  return {
    turn: n, attacker, defender, move, lostPct: 30, hpBefore: 100, crit: false, spread: false,
    field: { weather: '', terrain: '', trickRoom: false, trickRoomTurns: null, pseudo: [] },
    attackerSideConds: [], defenderSideConds: [], helpingHand: false,
  };
}

describe('certain deductions', () => {
  it('a badly poisoned Zangoose must have Toxic Boost', () => {
    const z = mon('Zangoose', 'p2', { status: 'tox' });
    const d = deduce(gen, z, []);
    expect(d.noAbility.has('Immunity')).toBe(true);
    expect(d.ability).toBe('Toxic Boost');
    const format = resolveFormat('gen9championsvgc2026regmd')!;
    const b = buildPrior({ gen, format, mon: z, usage: undefined, teamItems: [], megaAvailable: false, deduction: d });
    expect(b.candidates.every(c => c.set.ability === 'Toxic Boost')).toBe(true);
    expect(b.notes.some(n => n.startsWith('Certain:'))).toBe(true);
  });

  it('taking a Water hit rules out Storm Drain', () => {
    const g = mon('Gastrodon', 'p2');
    const d = deduce(gen, g, [turn(1, [g], { damage: [hit(mon('Pelipper', 'p1'), g, 'Hydro Pump')] })]);
    expect(d.noAbility.has('Storm Drain')).toBe(true);
    expect(d.ability).toBeUndefined(); // Sticky Hold and Sand Force are still possible
  });

  it('does not deduce through a possible Mold Breaker', () => {
    const b = mon('Bronzong', 'p2');
    const d = deduce(gen, b, [turn(1, [b], { damage: [hit(mon('Excadrill', 'p1'), b, 'Earthquake')] })]);
    expect(d.noAbility.has('Levitate')).toBe(false);
  });

  it('switching in silently in front of a foe rules out Intimidate', () => {
    const i = mon('Incineroar', 'p2', { active: false, slot: null });
    const foe = mon('Garchomp', 'p1');
    const d = deduce(gen, i, [turn(2, [i, foe], { actions: [{ side: 'p2', slot: 0, monKey: 'p2:X', kind: 'switch', switchTo: i.key }] })]);
    expect(d.ability).toBe('Blaze');
  });

  it('two different moves in a row rule out Choice items', () => {
    const g = mon('Garchomp', 'p2');
    const d = deduce(gen, g, [
      turn(1, [{ ...g, freshIn: true }], { order: [{ monKey: g.key, side: 'p2', move: 'Earthquake', speedStable: true }] }),
      turn(2, [g], { order: [{ monKey: g.key, side: 'p2', move: 'Dragon Claw', speedStable: true }] }),
    ]);
    expect(d.noItem.has('Choice Scarf')).toBe(true);
  });

  it('a revealed ability is left alone', () => {
    const z = mon('Zangoose', 'p2', { status: 'tox', ability: 'Toxic Boost' });
    expect(deduce(gen, z, []).notes).toEqual([]);
  });
});
