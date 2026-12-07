import { Generations, Pokemon, Move, Field, calculate, toID } from '@smogon/calc';
import type { Generation, StatID, TypeName } from '@smogon/calc/dist/data/interface';
import { Species as CalcSpecies } from '@smogon/calc/dist/data/species';
import { Moves as CalcMoves } from '@smogon/calc/dist/data/moves';
import { Items as CalcItems } from '@smogon/calc/dist/data/items';
import { Abilities as CalcAbilities } from '@smogon/calc/dist/data/abilities';
import { Dex } from '@pkmn/dex';
import type { VGCFormat } from './formats';

/**
 * The calc's Champions (gen 0) dataset lags behind Showdown: Pokémon and moves legalised in later
 * regulations (e.g. Regidrago, Dragon Energy in Reg M-D) are missing. Fall back to the Gen 9 entry
 * so those calcs still run under Champions mechanics instead of silently returning nothing.
 */
function patchChampionsFallback() {
  for (const Cls of [CalcSpecies, CalcMoves, CalcItems, CalcAbilities] as Array<{ prototype: { get: (id: string) => unknown; __vgcPatched?: boolean } }>) {
    if (Cls.prototype.__vgcPatched) continue;
    const orig = Cls.prototype.get;
    Cls.prototype.get = function (this: { gen: number }, id: string) {
      const hit = orig.call(this, id);
      return hit ?? (this.gen === 0 ? orig.call({ gen: 9 }, id) : undefined);
    };
    Cls.prototype.__vgcPatched = true;
  }
}
patchChampionsFallback();

export { toID };
export type { Generation, StatID, TypeName };

export const STATS: StatID[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];

/** The damage calc's Champions mechanics (generation 0 in @smogon/calc). */
export function genFor(_format?: VGCFormat): Generation {
  return Generations.get(0);
}

export function speciesName(gen: Generation, name: string): string | undefined {
  return gen.species.get(toID(name))?.name;
}

export function moveName(gen: Generation, idOrName: string): string {
  return gen.moves.get(toID(idOrName))?.name ?? idOrName;
}

export function itemName(gen: Generation, idOrName: string): string {
  if (!idOrName || toID(idOrName) === 'nothing') return '';
  return gen.items.get(toID(idOrName))?.name ?? idOrName;
}

export function abilityName(gen: Generation, idOrName: string): string {
  return gen.abilities.get(toID(idOrName))?.name ?? idOrName;
}

export function typesOf(gen: Generation, species: string): TypeName[] {
  return (gen.species.get(toID(species))?.types as TypeName[] | undefined) ?? [];
}

/** Type effectiveness multiplier of an attacking type into a defensive typing (ignores abilities). */
export function effectiveness(gen: Generation, atk: TypeName, defTypes: TypeName[]): number {
  const t = gen.types.get(toID(atk));
  if (!t) return 1;
  let m = 1;
  for (const d of defTypes) m *= (t.effectiveness as Record<string, number>)[d] ?? 1;
  return m;
}

export const ALL_TYPES: TypeName[] = [
  'Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground',
  'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy',
];

/** Abilities that grant immunities the raw type chart misses. */
export const ABILITY_IMMUNITY: Record<string, TypeName> = {
  Levitate: 'Ground', 'Flash Fire': 'Fire', 'Water Absorb': 'Water', 'Storm Drain': 'Water',
  'Dry Skin': 'Water', 'Volt Absorb': 'Electric', 'Lightning Rod': 'Electric', 'Motor Drive': 'Electric',
  'Sap Sipper': 'Grass', 'Earth Eater': 'Ground', 'Well-Baked Body': 'Fire',
};

export interface SetSpec {
  species: string;
  ability?: string;
  item?: string;
  nature?: string;
  evs?: Partial<Record<StatID, number>>;
  ivs?: Partial<Record<StatID, number>>;
  moves?: string[];
  level?: number;
}

/**
 * The battle species for a name: colour variants that play the same (Vivillon-Tundra,
 * Alcremie-Salted-Cream, Gastrodon-East) become their base species, which is all the calc knows.
 */
export function canonSpecies(name: string): string {
  if (!name) return name;
  const s = Dex.species.get(name);
  return s.exists && s.isCosmeticForme ? s.baseSpecies : name;
}

export function makePokemon(
  gen: Generation,
  set: SetSpec,
  extra: {
    curHPPercent?: number; boosts?: Partial<Record<StatID, number>>; status?: string;
    abilityOn?: boolean;
  } = {},
): Pokemon | null {
  const species = canonSpecies(set.species);
  if (!gen.species.get(toID(species))) return null;
  try {
    const p = new Pokemon(gen, species, {
      level: set.level ?? 50,
      ability: set.ability || undefined,
      item: set.item || undefined,
      nature: set.nature || undefined,
      evs: set.evs,
      ivs: set.ivs,
      boosts: extra.boosts,
      status: (extra.status || '') as never,
      abilityOn: extra.abilityOn,
    });
    if (extra.curHPPercent !== undefined) {
      p.originalCurHP = Math.max(1, Math.round((p.maxHP() * extra.curHPPercent) / 100));
    }
    return p;
  } catch {
    return null;
  }
}

export interface DamageSummary {
  /** Min/max/average damage as a percentage of the defender's max HP. */
  minPct: number;
  maxPct: number;
  avgPct: number;
  /** Probability (over the 16 rolls) that this hit KOs from the defender's current HP. */
  koChance: number;
  /** Every roll as % of max HP, for matching observed damage. */
  rollsPct: number[];
  desc?: string;
}

export function damage(
  gen: Generation,
  attacker: Pokemon,
  defender: Pokemon,
  moveName: string,
  opts: { field?: Field; spread?: boolean; crit?: boolean; helpingHand?: boolean; withDesc?: boolean } = {},
): DamageSummary | null {
  if (!gen.moves.get(toID(moveName))) return null;
  try {
    const move = new Move(gen, moveName, {
      isCrit: opts.crit,
      useZ: false,
      isSpread: opts.spread,
    } as never);
    const field = opts.field ?? new Field({ gameType: 'Doubles' });
    if (opts.helpingHand) field.attackerSide.isHelpingHand = true;
    const res = calculate(gen, attacker, defender, move, field);
    const raw = res.damage;
    const rolls: number[] = Array.isArray(raw)
      ? (Array.isArray(raw[0]) ? (raw as number[][]).map(r => r.reduce((a, b) => a + b, 0)) : (raw as number[]))
      : [raw as number];
    const max = defender.maxHP();
    const cur = defender.curHP();
    const rollsPct = rolls.map(r => (r / max) * 100);
    const ko = rolls.filter(r => r >= cur).length / rolls.length;
    return {
      minPct: Math.min(...rollsPct),
      maxPct: Math.max(...rollsPct),
      avgPct: rollsPct.reduce((a, b) => a + b, 0) / rollsPct.length,
      koChance: ko,
      rollsPct,
      desc: opts.withDesc ? safeDesc(res) : undefined,
    };
  } catch {
    return null;
  }
}

function safeDesc(res: { desc: () => string }) {
  try { return res.desc(); } catch { return undefined; }
}

export { Pokemon, Move, Field };
