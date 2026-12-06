/**
 * Beliefs: what the analysed player could reasonably believe about each Pokémon's full set at a
 * decision point. The opponent's sets start from ladder usage priors and are updated *only* with
 * evidence that was public before the decision (revealed moves/items/abilities, damage dealt and
 * taken, who moved first). Nothing from later turns is allowed in — that is what makes the
 * analysis hindsight-free.
 */
import type { Generation, SetSpec, StatID } from '../dex';
import { damage, makePokemon, toID, Field } from '../dex';
import { MAX_SP, type VGCFormat } from '../formats';
import type { DamageObservation, FieldView, FullSet, MonView, SideID, TurnRecord } from '../replay/types';
import type { Dist, Spread, UsageData, UsageMon } from '../usage';
import { params } from './params';
import { speciesAbilities, type Deduction } from './deduce';

export interface Candidate {
  set: SetSpec;
  p: number;
  label: string;
}

export interface Belief {
  key: string;
  species: string;
  /** Candidate full sets with posterior probabilities (sum to 1). */
  candidates: Candidate[];
  /** Probability the Pokémon carries each move. Revealed moves have probability 1. */
  moveProbs: Dist;
  source: 'own' | 'sheet' | 'usage' | 'generic';
  /** Human-readable inferences, e.g. "Outsped Garchomp: 78% Choice Scarf". */
  notes: string[];
}

const STAT_ORDER: StatID[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const MAX_CANDIDATES = 8;

function spreadToEVs(s: Spread): Partial<Record<StatID, number>> {
  const evs: Partial<Record<StatID, number>> = {};
  s.evs.forEach((v, i) => { if (v) evs[STAT_ORDER[i]] = v; });
  return evs;
}

function spreadLabel(s: Spread) {
  return `${s.nature} ${s.evs.join('/')}`;
}

/** Fallback spreads for species with no usage data: one offensive, one bulky. */
export function genericSpreads(gen: Generation, species: string, _format?: VGCFormat, knownMoves: string[] = []): Spread[] {
  const sp = gen.species.get(toID(species));
  const max = MAX_SP;
  const small = 2;
  // Prefer the category of the moves we have actually seen; fall back to the higher attacking stat.
  let phys = 0, spec = 0;
  for (const m of knownMoves) {
    const md = gen.moves.get(toID(m));
    if (md?.category === 'Physical') phys++;
    if (md?.category === 'Special') spec++;
  }
  const physical = phys !== spec ? phys > spec : (sp?.baseStats.atk ?? 0) >= (sp?.baseStats.spa ?? 0);
  return [
    { nature: physical ? 'Adamant' : 'Modest', evs: physical ? [small, max, 0, 0, 0, max] : [small, 0, 0, max, 0, max], p: 0.6 },
    { nature: physical ? 'Adamant' : 'Modest', evs: physical ? [max, max, small, 0, 0, 0] : [max, 0, small, max, 0, 0], p: 0.4 },
  ];
}

/** Mega forme a stone produces for a species, using the calc's own species list (covers Champions Megas). */
export function megaFormeFor(gen: Generation, baseSpecies: string, item: string): string | null {
  if (!item || !/ite( [XYZ])?$/.test(item) || item === 'Eviolite') return null;
  const suffix = /ite ([XYZ])$/.exec(item)?.[1];
  const name = suffix ? `${baseSpecies}-Mega-${suffix}` : `${baseSpecies}-Mega`;
  return gen.species.get(toID(name)) ? name : null;
}

export interface BeliefInput {
  gen: Generation;
  format: VGCFormat;
  mon: MonView;
  usage: UsageMon | undefined;
  /** Set to use verbatim (own Pokémon, open team sheets, or user-supplied paste). */
  known?: FullSet & { spreadKnown?: boolean };
  knownSource?: 'own' | 'sheet';
  /** Items already revealed on other members of the same team (Item Clause). */
  teamItems: string[];
  megaAvailable: boolean;
  /** Certain eliminations from earlier turns (see deduce.ts). */
  deduction?: Deduction;
}

export function buildPrior(inp: BeliefInput): Belief {
  const { gen, format, mon, usage, known, deduction } = inp;
  const notes: string[] = deduction ? deduction.notes.map(n => `Certain: ${n}`) : [];
  const base = mon.baseSpecies;

  const revealedItem = mon.item || mon.lostItem || known?.item || '';
  const revealedAbility = mon.ability || known?.ability || '';

  // --- items -----------------------------------------------------------------------------------
  let items: Dist;
  if (revealedItem) items = [[revealedItem, 1]];
  else if (usage?.items.length) {
    const clause = new Set(inp.teamItems);
    items = usage.items.filter(([i]) => !clause.has(i) && !deduction?.noItem.has(i)).slice(0, 5);
    if (!items.length) items = [['', 1]];
  } else items = [['', 1]];
  items = renorm(items);

  // --- abilities -------------------------------------------------------------------------------
  const ruledOut = (a: string) => !!deduction?.noAbility.has(a);
  let abilities: Dist = revealedAbility
    ? [[revealedAbility, 1]]
    : deduction?.ability
      ? [[deduction.ability, 1]]
      : renorm((usage?.abilities ?? []).filter(([a]) => !ruledOut(a)).slice(0, 2));
  if (!abilities.length) {
    const sp = gen.species.get(toID(mon.species));
    const legal = speciesAbilities(gen, mon.species).filter(a => !ruledOut(a));
    abilities = [[legal[0] ?? (sp?.abilities as { 0?: string } | undefined)?.[0] ?? '', 1]];
  }

  // --- spreads ---------------------------------------------------------------------------------
  let spreads: Spread[] = known?.evs && known.nature
    ? [{ nature: known.nature, evs: STAT_ORDER.map(s => known.evs?.[s] ?? 0) as Spread['evs'], p: 1 }]
    : (usage?.spreads.length ? usage.spreads.slice(0, 6) : genericSpreads(gen, base, format, [...(known?.moves ?? []), ...mon.moves]));
  const sTotal = spreads.reduce((a, s) => a + s.p, 0) || 1;
  spreads = spreads.map(s => ({ ...s, p: s.p / sTotal }));

  // --- moves -----------------------------------------------------------------------------------
  const revealedMoves = known?.moves?.length && inp.knownSource ? known.moves : mon.moves;
  const moveProbs = moveDistribution(revealedMoves, usage, mon.moves);
  if (!usage && moveProbs.length < 4) {
    // No usage data: assume a STAB attack per type and Protect, flagged as a guess.
    for (const m of stabGuesses(gen, mon.species)) if (!moveProbs.some(([x]) => x === m)) moveProbs.push([m, 0.5]);
    if (!moveProbs.some(([x]) => x === 'Protect')) moveProbs.push(['Protect', 0.6]);
    notes.push('Unrevealed moves guessed from typing (STAB + Protect).');
  }

  // --- joint candidates (independence across marginals) ---------------------------------------
  const cands: Candidate[] = [];
  for (const sp of spreads) {
    for (const [item, pi] of items) {
      for (const [ability, pa] of abilities) {
        let species = mon.species;
        if (!mon.mega && inp.megaAvailable) {
          const mega = megaFormeFor(gen, base, item);
          if (mega) species = mega;
        }
        cands.push({
          set: {
            species, item, ability, nature: sp.nature, evs: spreadToEVs(sp),
          },
          p: sp.p * pi * pa,
          label: `${item || 'no item'} · ${ability} · ${spreadLabel(sp)}`,
        });
      }
    }
  }
  cands.sort((a, b) => b.p - a.p);
  const kept = cands.slice(0, 24);
  const total = kept.reduce((a, c) => a + c.p, 0) || 1;
  kept.forEach(c => (c.p /= total));

  const source = inp.knownSource ?? (usage ? 'usage' : 'generic');
  if (!usage && !inp.knownSource) notes.push('No usage data for this species — using a generic spread.');
  return { key: mon.key, species: mon.species, candidates: kept, moveProbs, source, notes };
}

function moveDistribution(revealed: string[], usage: UsageMon | undefined, alsoRevealed: string[]): Dist {
  const known = new Set([...revealed, ...alsoRevealed]);
  const out: Dist = [...known].map(m => [m, 1] as [string, number]);
  const slots = Math.max(0, 4 - known.size);
  if (slots && usage) {
    const rest = usage.moves.filter(([m]) => m && !known.has(m));
    const sum = rest.reduce((a, [, p]) => a + p, 0) || 1;
    // Usage probabilities of the unrevealed moves, rescaled to fill the remaining slots.
    const scale = Math.min(slots / sum, 1 / Math.max(...rest.map(([, p]) => p), 0.01));
    for (const [m, p] of rest) {
      const q = Math.min(1, p * scale);
      if (q >= 0.04) out.push([m, q]);
    }
  }
  return out;
}

const STAB: Record<string, [string, string]> = {
  Normal: ['Body Slam', 'Hyper Voice'], Fire: ['Fire Punch', 'Flamethrower'], Water: ['Liquidation', 'Surf'],
  Electric: ['Thunder Punch', 'Thunderbolt'], Grass: ['Seed Bomb', 'Energy Ball'], Ice: ['Ice Punch', 'Ice Beam'],
  Fighting: ['Drain Punch', 'Aura Sphere'], Poison: ['Poison Jab', 'Sludge Bomb'], Ground: ['High Horsepower', 'Earth Power'],
  Flying: ['Drill Peck', 'Air Slash'], Psychic: ['Zen Headbutt', 'Psychic'], Bug: ['X-Scissor', 'Bug Buzz'],
  Rock: ['Rock Slide', 'Power Gem'], Ghost: ['Shadow Claw', 'Shadow Ball'], Dragon: ['Dragon Claw', 'Dragon Pulse'],
  Dark: ['Crunch', 'Dark Pulse'], Steel: ['Iron Head', 'Flash Cannon'], Fairy: ['Play Rough', 'Moonblast'],
};

function stabGuesses(gen: Generation, species: string): string[] {
  const sp = gen.species.get(toID(species));
  if (!sp) return [];
  const physical = sp.baseStats.atk >= sp.baseStats.spa;
  return (sp.types as string[]).map(t => STAB[t]?.[physical ? 0 : 1]).filter((m): m is string => !!m && !!gen.moves.get(toID(m)));
}

function renorm(d: Dist): Dist {
  const t = d.reduce((a, [, p]) => a + p, 0);
  return t > 0 ? d.map(([k, p]) => [k, p / t] as [string, number]) : d;
}

// ---------------------------------------------------------------------------------------------
// Evidence updates
// ---------------------------------------------------------------------------------------------

export function calcField(f: FieldView, atkConds: string[], defConds: string[], helpingHand = false) {
  const weather = ({ sunnyday: 'Sun', raindance: 'Rain', sandstorm: 'Sand', snowscape: 'Snow', hail: 'Hail', desolateland: 'Harsh Sunshine', primordialsea: 'Heavy Rain', deltastream: 'Strong Winds' } as Record<string, string>)[toID(f.weather)];
  const terrain = ({ electricterrain: 'Electric', grassyterrain: 'Grassy', psychicterrain: 'Psychic', mistyterrain: 'Misty' } as Record<string, string>)[toID(f.terrain)];
  const field = new Field({
    gameType: 'Doubles',
    weather: weather as never,
    terrain: terrain as never,
    attackerSide: { isHelpingHand: helpingHand, isTailwind: atkConds.includes('tailwind') },
    defenderSide: {
      isReflect: defConds.includes('reflect'),
      isLightScreen: defConds.includes('lightscreen'),
      isAuroraVeil: defConds.includes('auroraveil'),
      isFriendGuard: false,
      isTailwind: defConds.includes('tailwind'),
    },
  });
  return field;
}

function likelihoodOfDamage(rolls: number[], obs: DamageObservation): number {
  const ko = obs.hpBefore - obs.lostPct <= 0.05;
  if (ko) return rolls.filter(r => r >= obs.hpBefore - 0.6).length / rolls.length;
  return rolls.filter(r => Math.abs(r - obs.lostPct) <= 1.6).length / rolls.length;
}


/**
 * Re-weights the candidates of `target` using damage observations from earlier turns where the
 * other Pokémon's set is (approximately) known.
 */
export function updateWithDamage(
  gen: Generation, target: Belief, obs: DamageObservation[], knownSets: Map<string, Candidate[]>,
): void {
  let changed = false;
  for (const o of obs) {
    const targetIsDefender = o.defender.key === target.key;
    const targetIsAttacker = o.attacker.key === target.key;
    if (!targetIsDefender && !targetIsAttacker) continue;
    const otherKey = targetIsDefender ? o.attacker.key : o.defender.key;
    const other = knownSets.get(otherKey)?.[0];
    if (!other) continue;
    const field = calcField(o.field, o.attackerSideConds, o.defenderSideConds, o.helpingHand);
    const ls = target.candidates.map(c => {
      // Use the forme each Pokémon was in at the time of the hit (e.g. before or after Mega).
      const atkSet = { ...(targetIsAttacker ? c.set : other.set), species: o.attacker.species };
      const defSet = { ...(targetIsDefender ? c.set : other.set), species: o.defender.species };
      const atk = makePokemon(gen, atkSet, { boosts: o.attacker.boosts as never, status: o.attacker.status });
      const def = makePokemon(gen, defSet, { boosts: o.defender.boosts as never, status: o.defender.status, curHPPercent: o.hpBefore });
      if (!atk || !def) return null;
      const d = damage(gen, atk, def, o.move, { field, crit: o.crit });
      if (!d || d.maxPct === 0) return null;
      return likelihoodOfDamage(d.rollsPct, o);
    });
    if (ls.some(l => l === null) || ls.every(l => l === 0)) continue; // unmodelled effect; skip
    target.candidates.forEach((c, i) => (c.p *= params.beliefEps + (ls[i] as number)));
    changed = true;
  }
  if (changed) normalizeAndPrune(target);
}

export function effectiveSpeed(
  gen: Generation, set: SetSpec, mon: MonView, sideConds: string[], field: FieldView,
): number {
  const p = makePokemon(gen, set);
  if (!p) return 0;
  let s = p.rawStats.spe;
  const stage = mon.boosts.spe ?? 0;
  s = Math.floor(s * (stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage)));
  const item = mon.item || (mon.lostItem ? '' : set.item || '');
  const ability = mon.ability || set.ability || '';
  if (item === 'Choice Scarf') s = Math.floor(s * 1.5);
  if (item === 'Iron Ball' || item === 'Macho Brace') s = Math.floor(s * 0.5);
  if (sideConds.includes('tailwind')) s *= 2;
  if (mon.status === 'par' && ability !== 'Quick Feet') s = Math.floor(s * (gen.num >= 7 || gen.num === 0 ? 0.5 : 0.25));
  const w = toID(field.weather);
  if ((ability === 'Swift Swim' && w === 'raindance') || (ability === 'Chlorophyll' && w === 'sunnyday')
    || (ability === 'Sand Rush' && w === 'sandstorm') || (ability === 'Slush Rush' && (w === 'snowscape' || w === 'hail'))
    || (ability === 'Surge Surfer' && toID(field.terrain) === 'electricterrain')
    || (ability === 'Unburden' && mon.lostItem)) s *= 2;
  return s;
}

/** Update speed beliefs using who moved first on earlier turns. */
export function updateWithOrder(
  gen: Generation, target: Belief, turns: TurnRecord[], knownSets: Map<string, Candidate[]>, targetSide: SideID,
  dex: { priority: (move: string) => number; isStatus: (move: string) => boolean },
): void {
  const notes: string[] = [];
  let changed = false;
  for (const t of turns) {
    const ord = t.order;
    const iT = ord.findIndex(o => o.monKey === target.key);
    if (iT < 0) continue;
    for (let j = 0; j < ord.length; j++) {
      if (j === iT) continue;
      const other = ord[j];
      if (other.side === targetSide) continue;
      const known = knownSets.get(other.monKey)?.[0];
      if (!known) continue;
      const later = Math.max(iT, j);
      if (!ord[later].speedStable) continue;
      const mT = ord[iT].move, mO = other.move;
      if (dex.priority(mT) !== 0 || dex.priority(mO) !== 0 || dex.isStatus(mT) || dex.isStatus(mO)) continue;
      const tMon = t.before.sides[targetSide].mons[target.key];
      const oSide: SideID = targetSide === 'p1' ? 'p2' : 'p1';
      const oMon = t.before.sides[oSide].mons[other.monKey];
      if (!tMon || !oMon) continue;
      const tr = t.before.field.trickRoom;
      const oSpeed = effectiveSpeed(gen, known.set, oMon, Object.keys(t.before.sides[oSide].conditions), t.before.field);
      const targetFirst = iT < j;
      target.candidates.forEach(c => {
        const s = effectiveSpeed(gen, c.set, tMon, Object.keys(t.before.sides[targetSide].conditions), t.before.field);
        const faster = tr ? s < oSpeed : s > oSpeed;
        const tie = s === oSpeed;
        const consistent = tie ? 0.5 : (faster === targetFirst ? 1 : 0);
        c.p *= params.beliefEps + consistent;
      });
      changed = true;
      notes.push(`T${t.turn}: ${targetFirst ? 'moved before' : 'moved after'} ${oMon.species}${tr ? ' (Trick Room)' : ''}`);
    }
  }
  if (changed) {
    normalizeAndPrune(target);
    target.notes.push(...notes.slice(0, 4));
  }
}

function normalizeAndPrune(b: Belief) {
  const t = b.candidates.reduce((a, c) => a + c.p, 0);
  if (t <= 0) return;
  b.candidates.forEach(c => (c.p /= t));
  b.candidates.sort((a, c) => c.p - a.p);
  b.candidates = b.candidates.filter((c, i) => i < MAX_CANDIDATES * 2 && (i < 2 || c.p > 0.01));
  const t2 = b.candidates.reduce((a, c) => a + c.p, 0);
  b.candidates.forEach(c => (c.p /= t2));
}

/** Summarise the posterior into readable item/spread claims (e.g. "Choice Scarf 81%"). */
export function summarizeBelief(b: Belief): { items: Dist; spreads: Dist } {
  const items = new Map<string, number>();
  const spreads = new Map<string, number>();
  for (const c of b.candidates) {
    items.set(c.set.item || 'none', (items.get(c.set.item || 'none') ?? 0) + c.p);
    const sp = `${c.set.nature} ${STAT_ORDER.map(s => c.set.evs?.[s] ?? 0).join('/')}`;
    spreads.set(sp, (spreads.get(sp) ?? 0) + c.p);
  }
  const sort = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4) as Dist;
  return { items: sort(items), spreads: sort(spreads) };
}
