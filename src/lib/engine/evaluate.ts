/**
 * One-turn expected-value evaluator for doubles.
 *
 * Given the board at a decision point and beliefs about every set, it scores each of the analysed
 * player's joint actions against a probabilistic model of the opponent's choices. Damage comes from
 * @smogon/calc over every candidate set; turn order uses speed beliefs and priority; Protect, Fake
 * Out, Helping Hand, redirection, Wide Guard, switching and speed control are modelled explicitly.
 *
 * Unit: Pokémon-equivalents (see valueModel.ts). Removing 1% of a foe's HP is +0.01 on an even board, a KO adds a fitted bonus, and the
 * same amounts count against you for your own Pokémon.
 */
import type { Generation, TypeName } from '../dex';
import { damage, makePokemon, toID, typesOf } from '../dex';
import type { VGCFormat } from '../formats';
import type { BattleView, MonView, SideID, Target } from '../replay/types';
import type { Belief, Candidate } from './belief';
import { calcField, effectiveSpeed } from './belief';
import {
  FOE_DEBUFF, HEAL_SELF, PIVOT_MOVES, PROTECT_MOVES, RECOIL, REDIRECT_MOVES, SELF_DROP, SELF_KO, SETUP,
  SLEEP_MOVES, SPEED_DROP_MOVES, isStatus, moveData, priorityOf, targetKind,
} from './moves';
import type { ValueScale } from './valueModel';

const BINS = 101;
type Hist = Float64Array;

export interface Actor {
  key: string;
  side: SideID;
  slot: number | null;
  mon: MonView;
  belief: Belief;
  cands: Candidate[];
  speeds: Array<{ s: number; p: number }>;
  types: TypeName[];
  isTera: boolean;
}

export interface Option {
  side: SideID;
  slot: number;
  actorKey: string;
  kind: 'move' | 'switch' | 'none';
  move?: string;
  target?: Target;
  switchTo?: string;
  label: string;
  /** Policy probability (opponent options) or 1. */
  p: number;
}

export interface EvalCtx {
  gen: Generation;
  format: VGCFormat;
  view: BattleView;
  me: SideID;
  foe: SideID;
  actors: Map<string, Actor>;
  dmgCache: Map<string, Hist | null>;
  /** Worth of HP, KOs and Tailwind on this board (see valueModel.ts). */
  scale: ValueScale;
}

const other = (s: SideID): SideID => (s === 'p1' ? 'p2' : 'p1');

// ---------------------------------------------------------------------------------------------
// Actors and damage histograms
// ---------------------------------------------------------------------------------------------

export function makeActor(
  gen: Generation, view: BattleView, mon: MonView, belief: Belief, opts: { tera?: boolean } = {},
): Actor {
  let cands = belief.candidates.slice(0, 4);
  const t = cands.reduce((a, c) => a + c.p, 0) || 1;
  cands = cands.map(c => ({ ...c, p: c.p / t }));
  const sideConds = Object.keys(view.sides[mon.side].conditions);
  const speedMap = new Map<number, number>();
  for (const c of cands) {
    const s = effectiveSpeed(gen, c.set, mon, sideConds, view.field);
    speedMap.set(s, (speedMap.get(s) ?? 0) + c.p);
  }
  const isTera = mon.terastallized || !!opts.tera;
  return {
    key: mon.key, side: mon.side, slot: mon.slot, mon, belief, cands,
    speeds: [...speedMap.entries()].map(([s, p]) => ({ s, p })),
    types: isTera && mon.teraType ? [mon.teraType as TypeName] : typesOf(gen, cands[0]?.set.species ?? mon.species),
    isTera,
  };
}

function toHist(rolls: number[], weight: number, h: Hist) {
  const w = weight / rolls.length;
  for (const r of rolls) h[Math.min(BINS - 1, Math.max(0, Math.round(r)))] += w;
}

export function dmgHist(ctx: EvalCtx, atkKey: string, defKey: string, move: string, helpingHand = false): Hist | null {
  const cacheKey = `${atkKey}|${defKey}|${move}|${helpingHand ? 1 : 0}`;
  if (ctx.dmgCache.has(cacheKey)) return ctx.dmgCache.get(cacheKey)!;
  const A = ctx.actors.get(atkKey), D = ctx.actors.get(defKey);
  let result: Hist | null = null;
  if (A && D && !isStatus(move) && moveData(move).exists) {
    const field = calcField(
      ctx.view.field, Object.keys(ctx.view.sides[A.side].conditions), Object.keys(ctx.view.sides[D.side].conditions), helpingHand,
    );
    const h = new Float64Array(BINS);
    let total = 0;
    for (const ca of A.cands.slice(0, 3)) {
      const atk = makePokemon(ctx.gen, ca.set, { boosts: A.mon.boosts as never, status: A.mon.status, isTera: A.isTera, curHPPercent: A.mon.hpPct });
      if (!atk) continue;
      for (const cd of D.cands.slice(0, 3)) {
        const def = makePokemon(ctx.gen, cd.set, { boosts: D.mon.boosts as never, status: D.mon.status, isTera: D.isTera, curHPPercent: D.mon.hpPct });
        if (!def) continue;
        const d = damage(ctx.gen, atk, def, move, { field });
        if (!d) continue;
        toHist(d.rollsPct, ca.p * cd.p, h);
        total += ca.p * cd.p;
      }
    }
    if (total > 0) {
      for (let i = 0; i < BINS; i++) h[i] /= total;
      result = h;
    }
  }
  ctx.dmgCache.set(cacheKey, result);
  return result;
}

function pAtLeast(h: Hist, hp: number) {
  const need = Math.max(0, Math.ceil(hp - 0.05));
  let s = 0;
  for (let i = need; i < BINS; i++) s += h[i];
  return Math.min(1, s);
}

export function histMean(h: Hist) {
  let s = 0;
  for (let i = 0; i < BINS; i++) s += i * h[i];
  return s;
}

/** Mixture-convolution: with probability q, add a hit drawn from `hit` to the running total. */
function addHit(dist: Hist, hit: Hist, q: number): Hist {
  if (q <= 0) return dist;
  const out = new Float64Array(BINS);
  for (let i = 0; i < BINS; i++) {
    const di = dist[i];
    if (!di) continue;
    out[i] += di * (1 - q);
    for (let j = 0; j < BINS; j++) {
      const hj = hit[j];
      if (!hj) continue;
      out[Math.min(BINS - 1, i + j)] += di * q * hj;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------------------------

function topAbility(a: Actor) {
  return a.mon.ability || a.cands[0]?.set.ability || '';
}

export function priorityFor(ctx: EvalCtx, a: Actor, move: string) {
  return priorityOf(move, topAbility(a), toID(ctx.view.field.terrain), a.mon.hpPct);
}

/** Probability that `a` (using moveA) acts before `b` (using moveB). */
export function pBefore(ctx: EvalCtx, a: Actor, moveA: string, b: Actor, moveB: string): number {
  const pa = priorityFor(ctx, a, moveA), pb = priorityFor(ctx, b, moveB);
  if (pa !== pb) return pa > pb ? 1 : 0;
  const tr = ctx.view.field.trickRoom;
  let p = 0;
  for (const x of a.speeds) for (const y of b.speeds) {
    const w = x.p * y.p;
    if (x.s === y.s) p += w * 0.5;
    else if ((x.s > y.s) !== tr) p += w;
  }
  return p;
}

// ---------------------------------------------------------------------------------------------
// Resolution of one joint choice
// ---------------------------------------------------------------------------------------------

interface Hit { attacker: string; defender: string; move: string; hist: Hist; blockP: number }

export interface Resolution {
  value: number;
  /** Expected HP% lost and KO probability per Pokémon. */
  outcome: Record<string, { loss: number; ko: number }>;
}

export function resolve(ctx: EvalCtx, options: Array<Option | null>): Resolution {
  const opts = options.filter((o): o is Option => !!o && o.kind !== 'none');
  const occupant: Record<SideID, Array<string | null>> = {
    p1: [...ctx.view.sides.p1.active], p2: [...ctx.view.sides.p2.active],
  };
  for (const o of opts) if (o.kind === 'switch' && o.switchTo) occupant[o.side][o.slot] = o.switchTo;
  const moving = opts.filter(o => o.kind === 'move' && o.move);
  const actorOf = (o: Option) => ctx.actors.get(o.actorKey)!;

  // Protection, guards, redirection --------------------------------------------------------
  const protectP = new Map<string, number>();
  const wideGuard: Record<SideID, boolean> = { p1: false, p2: false };
  const quickGuard: Record<SideID, boolean> = { p1: false, p2: false };
  const redirector: Record<SideID, { key: string; move: string } | null> = { p1: null, p2: null };
  const hhOn = new Set<string>();
  for (const o of moving) {
    const a = actorOf(o);
    if (PROTECT_MOVES.has(o.move!)) {
      const chained = PROTECT_MOVES.has(a.mon.lastMove) && !a.mon.freshIn;
      protectP.set(a.key, chained ? 1 / 3 : 1);
    }
    if (o.move === 'Wide Guard') wideGuard[o.side] = true;
    if (o.move === 'Quick Guard') quickGuard[o.side] = true;
    if (REDIRECT_MOVES.has(o.move!) && !redirector[o.side]) redirector[o.side] = { key: a.key, move: o.move! };
    if (o.move === 'Helping Hand') {
      const ally = occupant[o.side][1 - o.slot];
      if (ally) hhOn.add(ally);
    }
  }

  // Fake Out and other flinch sources ------------------------------------------------------
  const flinch = new Map<string, number>();
  for (const o of moving) {
    if (o.move !== 'Fake Out' || o.target?.kind !== 'foe') continue;
    const a = actorOf(o);
    const tKey = occupant[other(o.side)][o.target.slot];
    if (!tKey || !a.mon.freshIn) continue;
    const t = ctx.actors.get(tKey);
    if (!t || t.types.includes('Ghost' as TypeName) || topAbility(t) === 'Inner Focus') continue;
    const switchedIn = ctx.view.sides[t.side].active[o.target.slot] !== tKey;
    if (switchedIn) continue;
    const tOpt = moving.find(m => m.actorKey === tKey);
    const tPrio = tOpt ? priorityFor(ctx, t, tOpt.move!) : 0;
    if (tPrio >= 3) continue;
    const p = 1 - (protectP.get(tKey) ?? 0);
    flinch.set(tKey, 1 - (1 - (flinch.get(tKey) ?? 0)) * (1 - p));
  }

  // Hits ------------------------------------------------------------------------------------
  const hits: Hit[] = [];
  const statusPenalty = (a: Actor) => (a.mon.status === 'slp' ? 0.35 : a.mon.status === 'frz' ? 0.2 : a.mon.status === 'par' ? 0.75 : 1);
  for (const o of moving) {
    const a = actorOf(o);
    const move = o.move!;
    if (isStatus(move) || PROTECT_MOVES.has(move)) continue;
    const foeSide = other(o.side);
    const defenders: string[] = [];
    const tk = targetKind(move);
    if (tk === 'spread') {
      for (const k of occupant[foeSide]) if (k) defenders.push(k);
      if (moveData(move).target === 'allAdjacent') {
        const ally = occupant[o.side][1 - o.slot];
        if (ally) defenders.push(ally);
      }
    } else if (o.target && (o.target.kind === 'foe' || o.target.kind === 'ally')) {
      const side = o.target.kind === 'foe' ? foeSide : o.side;
      let k = occupant[side][o.target.slot] ?? occupant[side][1 - o.target.slot];
      if (k && ctx.actors.get(k)?.mon.volatiles.includes('commanding')) k = occupant[side][1 - o.target.slot];
      const red = redirector[foeSide];
      if (o.target.kind === 'foe' && red && k !== red.key && red.key && occupant[foeSide].includes(red.key)
        && !(red.move === 'Rage Powder' && a.types.includes('Grass' as TypeName)) && !['Stalwart', 'Propeller Tail'].includes(topAbility(a))) {
        k = red.key;
      }
      if (k) defenders.push(k);
    }
    const prio = priorityFor(ctx, a, move);
    for (const d of defenders) {
      if (ctx.actors.get(d)?.mon.volatiles.includes('commanding')) continue; // inside Dondozo
      const hist = dmgHist(ctx, a.key, d, move, hhOn.has(a.key));
      if (!hist) continue;
      const dActor = ctx.actors.get(d);
      const sameSide = dActor?.side === o.side;
      let block = sameSide ? 0 : (protectP.get(d) ?? 0) * (move === 'Feint' ? 0 : 1);
      if (!sameSide && tk === 'spread' && wideGuard[foeSide]) block = 1;
      if (!sameSide && prio > 0 && quickGuard[foeSide]) block = 1;
      hits.push({ attacker: a.key, defender: d, move, hist, blockP: block });
    }
  }

  // Probability each actor gets to act ------------------------------------------------------
  const pAct = new Map<string, number>();
  for (const o of moving) {
    const a = actorOf(o);
    let p = (1 - (flinch.get(a.key) ?? 0)) * statusPenalty(a);
    for (const h of hits) {
      if (h.defender !== a.key || ctx.actors.get(h.attacker)?.side === a.side) continue;
      const ho = moving.find(m => m.actorKey === h.attacker)!;
      const before = pBefore(ctx, ctx.actors.get(h.attacker)!, ho.move!, a, o.move!);
      const attackerActs = 1 - (flinch.get(h.attacker) ?? 0);
      p *= 1 - before * attackerActs * (1 - h.blockP) * pAtLeast(h.hist, a.mon.hpPct);
    }
    pAct.set(a.key, Math.max(0, p));
  }

  // Aggregate damage per defender --------------------------------------------------------------
  const outcome: Resolution['outcome'] = {};
  let value = 0;
  const byDef = new Map<string, Hit[]>();
  for (const h of hits) byDef.set(h.defender, [...(byDef.get(h.defender) ?? []), h]);
  for (const [defKey, hs] of byDef) {
    const D = ctx.actors.get(defKey);
    if (!D) continue;
    let dist: Hist = new Float64Array(BINS);
    dist[0] = 1;
    for (const h of hs) dist = addHit(dist, h.hist, (pAct.get(h.attacker) ?? 0) * (1 - h.blockP));
    const hp = D.mon.hpPct;
    let ko = pAtLeast(dist, hp);
    let loss = 0;
    for (let i = 0; i < BINS; i++) loss += Math.min(i, hp) * dist[i];
    // Focus Sash / Sturdy at full HP survive a single lethal hit.
    if (hp >= 100 && hs.length === 1) {
      const sash = D.cands.reduce((acc, c) => acc + (c.set.item === 'Focus Sash' || c.set.ability === 'Sturdy' ? c.p : 0), 0);
      const lost = ko * sash;
      ko -= lost;
      loss -= lost * 1;
    }
    outcome[defKey] = { loss, ko };
    const sign = D.side === ctx.me ? -1 : 1;
    value += sign * (loss / 100 + ctx.scale.ko * ko);
  }

  // Utility of non-damage effects ----------------------------------------------------------------
  for (const o of moving) {
    const a = actorOf(o);
    const u = utility(ctx, o, a, occupant, protectP, outcome);
    const sign = o.side === ctx.me ? 1 : -1;
    value += sign * u * (pAct.get(a.key) ?? 0);
  }
  return { value: value * ctx.scale.factor, outcome };
}

// ---------------------------------------------------------------------------------------------
// Utility of effects that are not raw damage
// ---------------------------------------------------------------------------------------------

/** Fraction of (ally, foe) active pairs where `side` moves first, optionally with tweaks applied. */
export function speedAdvantage(ctx: EvalCtx, side: SideID, tweak: { tailwind?: SideID; trickRoom?: boolean; foeDrop?: number } = {}) {
  const mine = ctx.view.sides[side].active.map(k => (k ? ctx.actors.get(k) : null)).filter(Boolean) as Actor[];
  const theirs = ctx.view.sides[other(side)].active.map(k => (k ? ctx.actors.get(k) : null)).filter(Boolean) as Actor[];
  if (!mine.length || !theirs.length) return 0.5;
  const tr = tweak.trickRoom ?? ctx.view.field.trickRoom;
  const twMine = Object.keys(ctx.view.sides[side].conditions).includes('tailwind') || tweak.tailwind === side;
  const twTheirs = Object.keys(ctx.view.sides[other(side)].conditions).includes('tailwind') || tweak.tailwind === other(side);
  const baseTwMine = Object.keys(ctx.view.sides[side].conditions).includes('tailwind');
  const baseTwTheirs = Object.keys(ctx.view.sides[other(side)].conditions).includes('tailwind');
  let s = 0, n = 0;
  for (const a of mine) for (const b of theirs) {
    for (const x of a.speeds) for (const y of b.speeds) {
      const sa = x.s * (twMine && !baseTwMine ? 2 : 1);
      let sb = y.s * (twTheirs && !baseTwTheirs ? 2 : 1);
      if (tweak.foeDrop) sb *= 2 / (2 + tweak.foeDrop);
      const w = x.p * y.p;
      s += w * (sa === sb ? 0.5 : ((sa > sb) !== tr ? 1 : 0));
      n += w;
    }
  }
  return n ? s / n : 0.5;
}

function utility(
  ctx: EvalCtx, o: Option, a: Actor, occupant: Record<SideID, Array<string | null>>,
  protectP: Map<string, number>, outcome: Resolution['outcome'],
): number {
  const move = o.move!;
  const foeSide = other(o.side);
  const foes = occupant[foeSide].filter(Boolean) as string[];
  const targetKey = o.target?.kind === 'foe' ? occupant[foeSide][o.target.slot] : null;
  const notProtected = (k: string) => 1 - (protectP.get(k) ?? 0);
  const conds = Object.keys(ctx.view.sides[o.side].conditions);
  let u = 0;
  const md = moveData(move);

  if (move === 'Tailwind') {
    if (conds.includes('tailwind')) return -0.05;
    const now = speedAdvantage(ctx, o.side);
    const after = speedAdvantage(ctx, o.side, { tailwind: o.side });
    const gain = Math.max(0, after - now);
    // Fitted: what Tailwind is worth in real games, scaled by how many speed match-ups it flips
    // here (0.5 is a typical swing). Unfitted: the original hand-set curve.
    u += ctx.scale.tailwind !== null ? ctx.scale.tailwind * Math.min(2, gain / 0.5) : 0.06 + 0.9 * gain;
  } else if (move === 'Trick Room') {
    const now = speedAdvantage(ctx, o.side);
    const after = speedAdvantage(ctx, o.side, { trickRoom: !ctx.view.field.trickRoom });
    u += 0.04 + 0.9 * (after - now);
  } else if (SPEED_DROP_MOVES[move] !== undefined) {
    const now = speedAdvantage(ctx, o.side);
    const after = speedAdvantage(ctx, o.side, { foeDrop: SPEED_DROP_MOVES[move] });
    const targets = targetKind(move) === 'spread' ? foes : (targetKey ? [targetKey] : []);
    const frac = targets.length ? targets.reduce((acc, k) => acc + notProtected(k), 0) / Math.max(1, foes.length) : 0;
    u += 0.5 * Math.max(0, after - now) * frac + 0.02 * targets.length;
  }

  if (FOE_DEBUFF[move]) {
    const targets = targetKind(move) === 'spread' ? foes : (targetKey ? [targetKey] : []);
    for (const k of targets) {
      const t = ctx.actors.get(k);
      if (!t || ['Clear Body', 'White Smoke', 'Full Metal Body', 'Mirror Armor', 'Defiant', 'Competitive'].includes(topAbility(t))) continue;
      const sp = ctx.gen.species.get(toID(t.cands[0]?.set.species ?? t.mon.species));
      const relevant = FOE_DEBUFF[move].stat === 'atk' ? (sp?.baseStats.atk ?? 0) >= (sp?.baseStats.spa ?? 0)
        : FOE_DEBUFF[move].stat === 'spa' ? (sp?.baseStats.spa ?? 0) > (sp?.baseStats.atk ?? 0) : true;
      u += (relevant ? 0.07 : 0.015) * FOE_DEBUFF[move].stages * notProtected(k);
    }
  }

  if (SLEEP_MOVES.has(move) && targetKey) {
    const t = ctx.actors.get(targetKey);
    const powderImmune = md.flags?.powder && (t?.types.includes('Grass' as TypeName) || topAbility(t!) === 'Overcoat' || t?.cands[0]?.set.item === 'Safety Goggles');
    const terrainBlock = ['electricterrain', 'mistyterrain'].includes(toID(ctx.view.field.terrain));
    if (t && !t.mon.status && !powderImmune && !terrainBlock && !['Insomnia', 'Vital Spirit', 'Sweet Veil'].includes(topAbility(t))) {
      u += (move === 'Yawn' ? 0.15 : 0.5) * notProtected(targetKey) * (typeof md.accuracy === 'number' ? md.accuracy / 100 : 1);
    }
  }
  if (move === 'Will-O-Wisp' && targetKey) {
    const t = ctx.actors.get(targetKey);
    const sp = t && ctx.gen.species.get(toID(t.mon.species));
    if (t && !t.mon.status && !t.types.includes('Fire' as TypeName)) {
      u += ((sp?.baseStats.atk ?? 0) > (sp?.baseStats.spa ?? 0) ? 0.32 : 0.06) * notProtected(targetKey) * 0.85;
    }
  }
  if ((move === 'Thunder Wave' || move === 'Glare' || move === 'Stun Spore' || move === 'Nuzzle') && targetKey) {
    const t = ctx.actors.get(targetKey);
    if (t && !t.mon.status && !(move === 'Thunder Wave' && (t.types.includes('Ground' as TypeName) || t.types.includes('Electric' as TypeName)))) {
      u += 0.18 * notProtected(targetKey);
    }
  }
  if (move === 'Taunt' && targetKey) {
    // Taunt is worth what it stops: the target's chance of carrying (and needing) key status moves.
    const t = ctx.actors.get(targetKey);
    let stopped = 0;
    for (const [m, p] of t?.belief.moveProbs ?? []) {
      if (!isStatus(m) || PROTECT_MOVES.has(m)) continue;
      const w = m === 'Trick Room' ? (ctx.view.field.trickRoom ? 0.1 : 0.45)
        : m === 'Tailwind' ? (Object.keys(ctx.view.sides[foeSide].conditions).includes('tailwind') ? 0.05 : 0.35)
        : SLEEP_MOVES.has(m) ? 0.3 : REDIRECT_MOVES.has(m) ? 0.2 : SETUP[m] ? 0.25 : HEAL_SELF[m] ? 0.15 : 0.06;
      stopped += p * w;
    }
    const aroma = t && topAbility(t) === 'Oblivious' ? 0 : 1;
    u += Math.min(0.55, 0.03 + stopped) * notProtected(targetKey) * aroma;
  }
  if (move === 'Encore') u += targetKey ? 0.1 * notProtected(targetKey) : 0;
  if (SETUP[move]) {
    let v = SETUP[move];
    // Iron Defense / Cotton Guard power up Body Press directly.
    if (['Iron Defense', 'Cotton Guard', 'Acid Armor'].includes(move) && a.belief.moveProbs.some(([m, p]) => m === 'Body Press' && p > 0.5)) v = 0.3;
    // Boosts stop mattering past +4-ish.
    const stat = move === 'Iron Defense' ? 'def' : move === 'Nasty Plot' || move === 'Calm Mind' || move === 'Quiver Dance' ? 'spa' : 'atk';
    if ((a.mon.boosts[stat as 'atk'] ?? 0) >= 4) v *= 0.2;
    u += v * (a.mon.hpPct / 100);
  }
  if (HEAL_SELF[move]) u += Math.min(HEAL_SELF[move], (100 - a.mon.hpPct) / 100) * 0.9;
  if ((move === 'Pollen Puff' || move === 'Heal Pulse' || move === 'Floral Healing') && o.target?.kind === 'ally') {
    const ally = occupant[o.side][o.target.slot];
    const t = ally && ctx.actors.get(ally);
    if (t) u += Math.min(0.5, (100 - t.mon.hpPct) / 100) * 0.9;
  }
  if (['Reflect', 'Light Screen'].includes(move)) u += conds.includes(toID(move)) ? -0.05 : 0.22;
  if (move === 'Aurora Veil') {
    const snow = ['snowscape', 'hail'].includes(toID(ctx.view.field.weather));
    u += !snow || conds.includes('auroraveil') ? -0.05 : 0.38;
  }
  if (['Sunny Day', 'Rain Dance', 'Sandstorm', 'Snowscape', 'Hail', 'Electric Terrain', 'Psychic Terrain', 'Grassy Terrain', 'Misty Terrain'].includes(move)) u += 0.08;
  if (move === 'Haze' || move === 'Clear Smog') {
    for (const k of foes) {
      const t = ctx.actors.get(k);
      if (t) u += 0.08 * Math.max(0, Object.values(t.mon.boosts).reduce((x, y) => x + (y ?? 0), 0));
    }
  }
  if (move === 'Knock Off' && targetKey) {
    const t = ctx.actors.get(targetKey);
    if (t && !t.mon.lostItem) u += 0.06 * notProtected(targetKey);
  }
  if (PIVOT_MOVES.has(move)) u += 0.04;
  if (SELF_KO.has(move) && move !== 'Destiny Bond') u -= a.mon.hpPct / 100 + ctx.scale.ko;
  if (SELF_DROP[move]) u -= SELF_DROP[move];
  if (RECOIL[move]) {
    const dealt = Object.entries(outcome).filter(([k]) => ctx.actors.get(k)?.side === foeSide).reduce((acc, [, v]) => acc + v.loss, 0);
    u -= (dealt / 100) * RECOIL[move] * 0.7;
  }
  if (PROTECT_MOVES.has(move)) {
    // Burning opposing speed-control turns is worth something on its own.
    const foeConds = Object.keys(ctx.view.sides[foeSide].conditions);
    if (foeConds.includes('tailwind')) u += 0.04;
    if (ctx.view.field.trickRoom && speedAdvantage(ctx, o.side) < 0.5) u += 0.04;
  }
  if (isStatus(move) && u === 0 && !PROTECT_MOVES.has(move) && !REDIRECT_MOVES.has(move)
    && !['Helping Hand', 'Wide Guard', 'Quick Guard', 'Fake Out', 'Ally Switch'].includes(move)) {
    u += 0.03; // unmodelled support move: small, explicitly marked as a heuristic
  }
  return u;
}
