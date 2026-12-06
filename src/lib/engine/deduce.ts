/**
 * Certain deductions: abilities and items a Pokémon *cannot* have, given what has already been seen.
 * A badly poisoned Zangoose can't have Immunity, so it must have Toxic Boost; a Pokémon that took an
 * Electric hit has no Volt Absorb or Lightning Rod. Every rule is a logical elimination from public
 * events before the turn being graded (only `past` turns and the current state are read), so this
 * stays hindsight-free. Likely-but-not-certain reads (speed order, damage rolls) live in belief.ts
 * as probability updates instead.
 */
import type { Generation } from '../dex';
import { toID } from '../dex';
import { Dex } from '@pkmn/dex';
import type { DamageObservation, MonView, TurnRecord } from '../replay/types';

export interface Deduction {
  /** Abilities ruled out. */
  noAbility: Set<string>;
  /** Items ruled out. */
  noItem: Set<string>;
  /** The only ability left, when the eliminations leave exactly one. */
  ability?: string;
  /** Plain-language reasons, one per rule that fired. */
  notes: string[];
}

/** Abilities that would have stopped (or cured) the status the Pokémon has right now. */
const STATUS_BLOCKERS: Record<string, string[]> = {
  psn: ['Immunity', 'Pastel Veil', 'Purifying Salt', 'Comatose'],
  tox: ['Immunity', 'Pastel Veil', 'Purifying Salt', 'Comatose'],
  brn: ['Water Veil', 'Water Bubble', 'Thermal Exchange', 'Purifying Salt', 'Comatose'],
  par: ['Limber', 'Purifying Salt', 'Comatose'],
  slp: ['Insomnia', 'Vital Spirit', 'Sweet Veil', 'Purifying Salt', 'Comatose'],
  frz: ['Magma Armor', 'Purifying Salt', 'Comatose'],
};
const STATUS_WORD: Record<string, string> = {
  psn: 'poisoned', tox: 'badly poisoned', brn: 'burned', par: 'paralysed', slp: 'asleep', frz: 'frozen',
};

/** Abilities that make the holder immune to (and usually absorb) a move type. */
const TYPE_ABSORBERS: Record<string, string[]> = {
  Electric: ['Volt Absorb', 'Lightning Rod', 'Motor Drive'],
  Water: ['Water Absorb', 'Storm Drain', 'Dry Skin'],
  Fire: ['Flash Fire', 'Well-Baked Body'],
  Grass: ['Sap Sipper'],
  Ground: ['Levitate', 'Earth Eater'],
};

/** Attacker abilities that ignore or rewrite the defender's ability or the move's type. */
const ABILITY_BREAKERS = ['Mold Breaker', 'Teravolt', 'Turboblaze', 'Neutralizing Gas', 'Normalize'];

const CHOICE_ITEMS = ['Choice Band', 'Choice Specs', 'Choice Scarf'];

/** Every ability the species can have. The calc's dex only lists the first one, so use @pkmn/dex. */
export function speciesAbilities(_gen: Generation, species: string): string[] {
  const sp = Dex.species.get(species);
  return sp?.exists ? (Object.values(sp.abilities) as string[]).filter(Boolean) : [];
}

/** True if the attacker could have had an ability that bypasses the defender's ability. */
function couldBreak(gen: Generation, attacker: MonView): boolean {
  if (attacker.ability) return ABILITY_BREAKERS.includes(attacker.ability);
  return speciesAbilities(gen, attacker.species).some(a => ABILITY_BREAKERS.includes(a));
}

function absorbRule(gen: Generation, o: DamageObservation, out: Deduction, own: string[]) {
  if (o.lostPct <= 0) return;
  const move = gen.moves.get(toID(o.move));
  if (!move) return;
  const blockers = TYPE_ABSORBERS[move.type];
  if (!blockers || couldBreak(gen, o.attacker)) return;
  // Grounding tricks make a Levitate Pokémon hittable by Ground moves.
  if (move.type === 'Ground' && (o.field.pseudo.some(p => toID(p) === 'gravity') || move.name === 'Thousand Arrows'
    || o.defender.item === 'Iron Ball' || o.defender.volatiles.includes('smackdown'))) return;
  // Only abilities this species could actually have are worth ruling out (and mentioning).
  const fresh = blockers.filter(a => own.includes(a) && !out.noAbility.has(a));
  if (!fresh.length) return;
  fresh.forEach(a => out.noAbility.add(a));
  out.notes.push(`T${o.turn}: took damage from ${move.name} (${move.type}), so it doesn't have ${fresh.join(' or ')}.`);
}

/**
 * What can be ruled out about `mon` from its current state and the turns before this one.
 * `past` must only hold turns already played.
 */
export function deduce(gen: Generation, mon: MonView, past: TurnRecord[]): Deduction {
  const out: Deduction = { noAbility: new Set(), noItem: new Set(), notes: [] };
  // A revealed ability or a Mega (fixed ability) leaves nothing to deduce about the ability.
  const abilityKnown = !!mon.ability || mon.mega;
  const anyNeutralizingGas = past.some(t => t.log.some(l => l.includes('Neutralizing Gas')));

  if (!abilityKnown && !anyNeutralizingGas) {
    // 1. Status it is carrying right now.
    const blockers = STATUS_BLOCKERS[mon.status];
    if (blockers) {
      blockers.forEach(a => out.noAbility.add(a));
      const own = speciesAbilities(gen, mon.species).filter(a => blockers.includes(a));
      if (own.length) out.notes.push(`It is ${STATUS_WORD[mon.status]}, so it can't have ${own.join(' or ')}.`);
    }

    // 2. Hits it took that an absorbing ability would have stopped.
    const own = speciesAbilities(gen, mon.species);
    for (const t of past) for (const o of t.damage) if (o.defender.key === mon.key) absorbRule(gen, o, out, own);

    // 3. Switched in at the start of a turn, facing a foe, without announcing Intimidate.
    // (Start-of-turn switches only: switches go first, so the foes in `before` were still there.)
    for (const t of past) {
      if (!t.actions.some(a => a.kind === 'switch' && a.switchTo === mon.key)) continue;
      const foesOut = Object.values(t.before.sides[mon.side === 'p1' ? 'p2' : 'p1'].mons).some(m => m.active && !m.fainted);
      const announced = t.log.some(l => l.startsWith('|-ability|') && l.includes(`: ${mon.nickname}|Intimidate`));
      if (foesOut && !announced && !out.noAbility.has('Intimidate')) {
        out.noAbility.add('Intimidate');
        if (speciesAbilities(gen, mon.species).includes('Intimidate')) out.notes.push(`T${t.turn}: switched in without Intimidate, so it doesn't have it.`);
      }
    }

    const left = speciesAbilities(gen, mon.species).filter(a => !out.noAbility.has(a));
    if (left.length === 1 && speciesAbilities(gen, mon.species).length > 1) {
      out.ability = left[0];
      out.notes.push(`Only ${left[0]} is left, so that's its ability.`);
    }
  }

  // 4. Items. Item swaps (Trick, Switcheroo) or a lost item make these unsafe, so skip them then.
  const swapped = past.some(t => t.log.some(l => /Trick|Switcheroo|Bestow|Thief|Covet/.test(l)));
  // A Mega always holds its stone, so there is nothing to deduce about its item.
  if (!mon.item && !mon.lostItem && !mon.mega && !swapped) {
    const used = movesInOrder(mon, past);
    for (let k = 1; k < used.length; k++) {
      const [a, b] = [used[k - 1], used[k]];
      if (b.turn === a.turn + 1 && !b.freshIn && a.move !== b.move) {
        CHOICE_ITEMS.forEach(i => out.noItem.add(i));
        out.notes.push(`T${b.turn}: used ${b.move} right after ${a.move} without switching, so no Choice item.`);
        break;
      }
    }
    const status = used.find(u => gen.moves.get(toID(u.move))?.category === 'Status');
    if (status) {
      out.noItem.add('Assault Vest');
      out.notes.push(`T${status.turn}: used ${status.move}, so no Assault Vest.`);
    }
  }
  return out;
}

/** Moves the Pokémon used on earlier turns, with whether it had just come in. */
function movesInOrder(mon: MonView, past: TurnRecord[]) {
  const out: Array<{ turn: number; move: string; freshIn: boolean }> = [];
  for (const t of past) {
    const o = t.order.find(x => x.monKey === mon.key);
    if (!o) continue;
    out.push({ turn: t.turn, move: o.move, freshIn: !!t.before.sides[mon.side].mons[mon.key]?.freshIn });
  }
  return out;
}
