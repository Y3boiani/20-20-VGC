/**
 * Choosing sets for a whole team at once. Each Pokémon starts from its common moves, items and
 * abilities (usage stats); each choice is then weighed by how well it fits *this* team (needs and
 * clashes, knowledge/needs.ts) and by duplication (a second Follow Me or Helping Hand is worth
 * less). A few passes let the members settle around each other; items are handed out last so the
 * Item Clause is respected by the best overall assignment, not by whoever came first.
 *
 * Moves you pin are always kept; when they don't fit, you get a warning instead of a swap.
 */
import { toID, type Generation } from '../dex';
import type { UsageData, UsageMon } from '../usage';
import type { TeamSet } from './paste';
import { baseOf, findUsage, isMega, megaStones, spreadEVs } from './draft';
import { genericSpreads } from '../engine/belief';
import { fitOf, makeRuleBook, type RuleBook, type SetLike } from '../knowledge/needs';

export interface ChooseOptions {
  book?: RuleBook;
  /** Moves the player wants kept, by species (base name). */
  pins?: Record<string, string[]>;
  /** Items and abilities the player asked for, by species (base name). Items still obey the Item Clause. */
  items?: Record<string, string>;
  abilities?: Record<string, string>;
}

export interface ChosenSets {
  team: TeamSet[];
  /** What changed from each Pokémon's most common set, and why. */
  notes: string[];
  /** Pinned choices that don't fit the team. */
  warnings: string[];
}

/** Support moves where a second copy on the team is worth less. */
const ONCE: Record<string, number> = {
  'Follow Me': 0.5, 'Rage Powder': 0.5, 'Helping Hand': 0.6, 'Wide Guard': 0.5, 'Ally Switch': 0.6, Tailwind: 0.5,
  'Trick Room': 0.8, 'Light Screen': 0.4, Reflect: 0.4, 'Aurora Veil': 0.4, 'Rain Dance': 0.4, 'Sunny Day': 0.4,
};

interface Slot {
  name: string;
  species: string;
  u?: UsageMon;
  moves: Array<[string, number]>;
  items: Array<[string, number]>;
  abilities: Array<[string, number]>;
  pins: string[];
  forcedItem?: string;
}

function slotsFor(gen: Generation, usage: UsageData | null, names: string[], pins: Record<string, string[]>, wantItem: Record<string, string> = {}, wantAbility: Record<string, string> = {}): Slot[] {
  const stones = megaStones(gen);
  return names.map(name => {
    const sp = gen.species.get(toID(name));
    const species = baseOf(sp?.name ?? name);
    const u = findUsage(usage, name);
    const items = (u?.items ?? []).filter(([i]) => i && (!stones.has(i) || stones.get(i) === species)).slice(0, 8);
    // A Mega pick holds its own stone: the one in its usage data, else the stone for that forme.
    const stone = isMega(name) ? (u?.items.find(([i]) => stones.get(i) === species)?.[0] ?? megaStoneFor(gen, name, stones)) : undefined;
    const legalAbilities = Object.values(gen.species.get(toID(species))?.abilities ?? {}) as string[];
    const asked = wantAbility[species] ?? wantAbility[name];
    const abilities: Array<[string, number]> = asked ? [[asked, 1]]
      : u?.abilities.length ? u.abilities.filter(([a]) => a).slice(0, 3) : legalAbilities.slice(0, 1).map(a => [a, 1]);
    return {
      name, species, u,
      moves: (u?.moves ?? []).filter(([m, p]) => m && p >= 0.03).slice(0, 12),
      items, abilities,
      pins: (pins[species] ?? pins[name] ?? []).filter(Boolean).slice(0, 4),
      forcedItem: stone ?? wantItem[species] ?? wantItem[name],
    };
  });
}

/** The stone that makes this Mega forme ("Charizard-Mega-Y" → "Charizardite Y"). */
function megaStoneFor(gen: Generation, megaName: string, stones: Map<string, string>): string | undefined {
  const suffix = /-Mega-([XYZ])$/.exec(megaName)?.[1];
  const base = baseOf(megaName);
  const own = [...stones].filter(([, s]) => s === base).map(([i]) => i);
  return own.find(i => (suffix ? i.endsWith(` ${suffix}`) : !/ [XYZ]$/.test(i))) ?? own[0];
}

const like = (s: Slot, moves: string[], item?: string, ability?: string): SetLike => ({ species: s.species, moves, item, ability });

export function chooseSets(gen: Generation, usage: UsageData | null, names: string[], opt: ChooseOptions = {}): ChosenSets {
  const book = opt.book ?? makeRuleBook();
  const slots = slotsFor(gen, usage, names, opt.pins ?? {}, opt.items, opt.abilities);
  // Start from each Pokémon's most common set.
  const cur: Array<{ moves: string[]; item?: string; ability?: string }> = slots.map(s => ({
    moves: [...new Set([...s.pins, ...s.moves.map(([m]) => m)])].slice(0, 4),
    item: s.forcedItem ?? s.items[0]?.[0],
    ability: s.abilities[0]?.[0],
  }));
  const teamWith = (i: number, patch: Partial<(typeof cur)[number]>): SetLike[] =>
    slots.map((s, j) => (j === i ? like(s, patch.moves ?? cur[j].moves, patch.item ?? cur[j].item, patch.ability ?? cur[j].ability) : like(s, cur[j].moves, cur[j].item, cur[j].ability)));

  for (let pass = 0; pass < 3; pass++) {
    slots.forEach((s, i) => {
      if (!s.u) return;
      // Ability: the most common one that fits.
      const ab = s.abilities.map(([a, p]) => ({ a, v: p * fitOf(book, 'ability', a, teamWith(i, { ability: a })).factor })).sort((x, y) => y.v - x.v)[0];
      if (ab && ab.v > 0) cur[i].ability = ab.a;
      // Moves: pins first, then the best scored by usage × fit × duplication.
      const others = cur.filter((_, j) => j !== i).flatMap(c => c.moves);
      const scored = s.moves
        .filter(([m]) => !s.pins.includes(m))
        .map(([m, p]) => {
          const fit = fitOf(book, 'move', m, teamWith(i, { moves: [...cur[i].moves.filter(x => x !== m), m] })).factor;
          const dup = others.includes(m) ? ONCE[m] ?? 1 : 1;
          return { m, v: p * fit * dup };
        })
        .filter(x => x.v > 0)
        .sort((a, b) => b.v - a.v || a.m.localeCompare(b.m));
      cur[i].moves = [...s.pins, ...scored.map(x => x.m)].slice(0, 4);
    });
  }

  // Items: best overall assignment under the Item Clause (Megas keep their stone).
  const taken = new Set<string>();
  const itemOf: Array<string | undefined> = slots.map(() => undefined);
  slots.forEach((s, i) => { if (s.forcedItem && !taken.has(s.forcedItem)) { itemOf[i] = s.forcedItem; taken.add(s.forcedItem); } });
  const offers = slots.flatMap((s, i) => itemOf[i] ? [] : s.items.map(([it, p]) => ({ i, it, v: p * fitOf(book, 'item', it, teamWith(i, { item: it })).factor })))
    .filter(o => o.v > 0).sort((a, b) => b.v - a.v || a.it.localeCompare(b.it));
  for (const o of offers) if (!itemOf[o.i] && !taken.has(o.it)) { itemOf[o.i] = o.it; taken.add(o.it); }
  slots.forEach((_, i) => { cur[i].item = itemOf[i]; });

  // Notes: what differs from the most common set, with the reason.
  const notes: string[] = [];
  const warnings: string[] = [];
  const final = slots.map((s, i) => like(s, cur[i].moves, cur[i].item, cur[i].ability));
  slots.forEach((s, i) => {
    if (!s.u) {
      notes.push(s.pins.length && s.pins.length < 4
        ? `${s.species} has no usage data, so it gets a standard spread and only the moves you asked for; fill in the rest.`
        : s.pins.length ? `${s.species} has no usage data, so it gets a standard spread.` : `${s.species} has no usage data, so it gets a standard spread and no moves; fill them in.`);
      return;
    }
    for (const [m] of s.moves.slice(0, 4)) {
      if (cur[i].moves.includes(m)) continue;
      const fit = fitOf(book, 'move', m, final.map((x, j) => (j === i ? { ...x, moves: [...x.moves, m] } : x)));
      const dupBy = slots.find((o, j) => j !== i && cur[j].moves.includes(m));
      if (fit.problem) notes.push(`${s.species}: dropped ${m}. ${fit.problem}.`);
      else if (dupBy && ONCE[m]) notes.push(`${s.species}: dropped ${m}, since ${dupBy.species} already has it.`);
    }
    const top = s.items.find(([it]) => it)?.[0];
    if (!s.forcedItem && top && cur[i].item !== top) {
      const fit = fitOf(book, 'item', top, final);
      notes.push(fit.problem ? `${s.species}: no ${top}. ${fit.problem}.` : `${top} went to another Pokémon, so ${s.species} holds ${cur[i].item ?? 'nothing'}.`);
    }
    for (const m of s.pins) {
      const fit = fitOf(book, 'move', m, final);
      if (fit.problem) warnings.push(`${s.species}'s ${m} was kept as you asked, but it may not fit: ${fit.problem}.`);
    }
  });

  const team: TeamSet[] = slots.map((s, i) => {
    const spread = s.u?.spreads[0] ?? genericSpreads(gen, s.species, undefined, cur[i].moves)[0];
    return { species: s.species, item: cur[i].item, ability: cur[i].ability ?? (Object.values(gen.species.get(toID(s.species))?.abilities ?? {})[0] as string | undefined), nature: spread.nature, evs: spreadEVs(spread.evs), moves: cur[i].moves };
  });
  return { team, notes, warnings };
}
