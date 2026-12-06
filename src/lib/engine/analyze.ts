/**
 * Turn-by-turn, hindsight-free analysis of a parsed battle.
 *
 * For every turn and every analysed player, the board is rebuilt *as that player saw it* when
 * they locked in their choice:
 *   - their own team is fully known (they built it),
 *   - the opponent's team is known only through team preview, open team sheets, and what had been
 *     revealed on earlier turns — usage stats fill in the rest, sharpened by earlier damage rolls
 *     and move order.
 * Each joint action is scored by expected value against a model of the opponent's likely choices.
 * The turn's result is then split into three parts that never get mixed up:
 *   decision (your choice vs your best choice, both judged before the turn),
 *   read     (how much the opponent's actual choice helped or hurt that choice),
 *   luck     (what RNG and unmodelled effects did on top of that).
 */
import type { Generation } from '../dex';
import { genFor, toID } from '../dex';
import type { VGCFormat } from '../formats';
import type {
  BattleView, ChosenAction, DamageObservation, FullSet, LuckEvent, MonView, ParsedBattle, SideID, Target, TurnRecord,
} from '../replay/types';
import type { UsageData } from '../usage';
import { usageForPure } from './usageLookup';
import type { Belief, Candidate } from './belief';
import { buildPrior, megaFormeFor, summarizeBelief, updateWithDamage, updateWithOrder } from './belief';
import type { Actor, EvalCtx, Option } from './evaluate';
import { dmgHist, histMean, makeActor, pBefore, priorityFor, resolve } from './evaluate';
import { solveQRE } from './equilibrium';
import { deduce } from './deduce';
import { plainAction } from '../plain';
import type { EngineParams } from './params';
import { FITTED_ON, params } from './params';
import type { ValueScale } from './valueModel';
import { valueScale } from './valueModel';
import { PROTECT_MOVES, isStatus, moveData, priorityOf, targetKind } from './moves';

export type Grade = 'Best' | 'Good' | 'Inaccuracy' | 'Mistake' | 'Blunder' | 'Forced' | 'Unknown';

export interface ScoredOption { label: string; ev: number }

export interface SlotAnalysis {
  slot: number;
  mon: string;
  species: string;
  chosen: string;
  chosenEV: number | null;
  best: string;
  bestEV: number;
  regret: number | null;
  grade: Grade;
  options: ScoredOption[];
}

/** One Pokémon on the field after a play: HP before, and HP likely lost (sure ≤ mean ≤ maybe). */
export interface CardMon {
  key: string;
  species: string;
  mine: boolean;
  /** HP before the turn, in %. */
  hp: number;
  /** HP it loses in most of the opponent's likely replies. */
  sure: number;
  /** Expected HP lost. */
  mean: number;
  /** HP it could lose if things go badly (still a likely reply, not a worst case). */
  maybe: number;
  /** Chance it is knocked out. */
  ko: number;
}

/** A joint play, priced against the opponent model, for the side-by-side cards. */
export interface PlayCard {
  label: string;
  ev: number;
  moves: Array<{ species: string; action: string }>;
  mons: CardMon[];
  /** For the stronger play: one typical way it goes against their most likely reply. */
  story?: StoryEvent[];
  /** Their reply the story assumes, e.g. "Mawile-Mega: Protect". */
  against?: string[];
}

/** One step of a replayed alternative: text, plus the board change it makes. */
export interface StoryEvent {
  text: string;
  key?: string;
  hp?: number;
  faint?: boolean;
  switchIn?: { side: SideID; slot: number; key: string; species: string; hp: number };
}

/** A hit that matters this turn, from what the player could know. */
export interface KeyHit {
  attacker: string;
  move: string;
  defender: string;
  /** True when it's our attack, false for theirs. */
  mine: boolean;
  min: number;
  max: number;
  mean: number;
  ko: number;
}

export interface FoeRead {
  slot: number;
  mon: string;
  species: string;
  predicted: Array<{ label: string; p: number }>;
  actual: string | null;
  /** Probability the model gave to what they actually did (null when hidden). */
  actualP: number | null;
  belief: { items: Array<[string, number]>; spreads: Array<[string, number]>; notes: string[]; source: string };
  speed: string;
  /** Chance each of our active Pokémon moves before this one (same priority). */
  speeds: Array<{ species: string; pFirst: number }>;
}

export interface TurnAnalysis {
  turn: number;
  perspective: SideID;
  chosen: string;
  chosenEV: number | null;
  best: string;
  bestEV: number;
  regret: number | null;
  grade: Grade;
  topJoint: ScoredOption[];
  slots: SlotAnalysis[];
  foes: FoeRead[];
  /** EV of the chosen play once the opponent's real choices are known. */
  evGivenActual: number | null;
  /** Measured result of the turn in the same unit. */
  realized: number;
  readSwing: number | null;
  luckSwing: number | null;
  luck: Array<LuckEvent & { forYou: boolean }>;
  /** The play with the best worst case against everything the opponent plausibly does. */
  safest: string;
  safestWorst: number;
  chosenWorst: number | null;
  /** Best play against a purely typical player, ignoring game-theory adaptation. */
  popBest: string;
  /** The chosen play is one game-theory play mixes in often, so it is never graded a mistake. */
  mixed: boolean;
  /** Fitted model's chance this player wins from the board before the turn (null without one). */
  pWin: number | null;
  /** Expected board after the chosen, the stronger, and (when different) the safer play. */
  cards: { chosen: PlayCard | null; best: PlayCard; safer: PlayCard | null };
  facts: string[];
  /** The one or two hits that matter most this turn (one each way when possible). */
  keyHits: KeyHit[];
  warnings: string[];
}

export interface PlayerSummary {
  side: SideID;
  name: string;
  accuracy: number;
  grades: Record<Grade, number>;
  totalRegret: number;
  luckBalance: number;
  readBalance: number;
  keyMistakes: Array<{ turn: number; regret: number; chosen: string; best: string }>;
}

export interface GameAnalysis {
  battleId: string;
  format: string;
  formatName: string;
  usageSource: string | null;
  players: Record<SideID, string>;
  winner: SideID | null;
  turns: TurnAnalysis[];
  summary: Record<SideID, PlayerSummary>;
  turningPoints: Array<{ turn: number; side: SideID; kind: 'decision' | 'luck' | 'read'; swing: number; text: string }>;
  method: string[];
  /** 'open': opponents' sheets were used; 'hidden': the replay had them but grading ignored them; 'none': no sheets. */
  sheets: 'open' | 'hidden' | 'none';
}

const other = (s: SideID): SideID => (s === 'p1' ? 'p2' : 'p1');
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function gradeFor(regret: number): Grade {
  if (regret <= 0.03) return 'Best';
  if (regret <= 0.1) return 'Good';
  if (regret <= 0.2) return 'Inaccuracy';
  if (regret <= 0.4) return 'Mistake';
  return 'Blunder';
}

/** Collects what calibration needs; see scripts/calibrate.ts. */
export interface CalibrationSink {
  /** Equilibrium temperatures to record opponent marginals for. */
  eqTemps?: number[];
  foe: Array<{ features: SlotFeatures; actual: string; eq: Record<string, Record<string, number>> }>;
}

export interface AnalyzeOptions {
  perspectives?: SideID[];
  collect?: CalibrationSink;
  /** Full team pastes (with spreads) supplied by the user, keyed by side. */
  teams?: Partial<Record<SideID, FullSet[]>>;
  /** Grade as if team sheets were closed: ignore the opponent's sheet (your own is still known). */
  closedSheets?: boolean;
}

export function analyzeBattle(parsed: ParsedBattle, format: VGCFormat, usage: UsageData | null, opts: AnalyzeOptions = {}): GameAnalysis {
  const gen = genFor(format);
  const perspectives = opts.perspectives ?? ['p1', 'p2'];
  const turns: TurnAnalysis[] = [];
  const ownBeliefs: Record<SideID, Map<string, Belief>> = {
    p1: buildOwnBeliefs(gen, format, parsed, usage, 'p1', opts.teams?.p1),
    p2: buildOwnBeliefs(gen, format, parsed, usage, 'p2', opts.teams?.p2),
  };

  // Own beliefs above keep the player's own sheet; only the opponent's sheet is hidden.
  const hasSheets = Object.values(parsed.teamSheets).some(s => s?.length);
  const graded = opts.closedSheets ? { ...parsed, teamSheets: {} } : parsed;
  parsed.turns.forEach((t, idx) => {
    for (const me of perspectives) {
      const a = analyzeTurn(gen, format, graded, usage, idx, me, ownBeliefs[me], opts.collect);
      if (a) turns.push(a);
    }
  });

  const summary = {
    p1: summarize('p1', parsed.players.p1, turns.filter(t => t.perspective === 'p1')),
    p2: summarize('p2', parsed.players.p2, turns.filter(t => t.perspective === 'p2')),
  };

  const turningPoints: GameAnalysis['turningPoints'] = [];
  const luckTurns = new Set<number>();
  const byLuck = [...turns].filter(t => t.luckSwing !== null).sort((a, b) => Math.abs(b.luckSwing!) - Math.abs(a.luckSwing!));
  for (const t of turns) {
    const name = parsed.players[t.perspective];
    if (t.regret !== null && t.regret > 0.2) {
      turningPoints.push({ turn: t.turn, side: t.perspective, kind: 'decision', swing: -t.regret,
        text: `${name} went for ${plainAction(t.chosen)}, but ${plainAction(t.best)} was ${t.regret > 0.4 ? 'much' : 'clearly'} better with what they knew.` });
    }
    if (t.readSwing !== null && t.readSwing < -0.35) {
      const did = plainAction(t.foes.filter(f => f.actual).map(f => `${f.species}: ${f.actual}`).join(' + '));
      turningPoints.push({ turn: t.turn, side: t.perspective, kind: 'read', swing: t.readSwing,
        text: `${name}'s opponent made a strong call that was hard to see coming${did ? `: ${did}` : ''}.` });
    }
  }
  // One luck entry per turn: the same crit or Focus Sash shows up from both seats.
  for (const t of byLuck) {
    if (Math.abs(t.luckSwing!) <= 0.35 || !t.luck.length || luckTurns.has(t.turn)) continue;
    luckTurns.add(t.turn);
    turningPoints.push({ turn: t.turn, side: t.perspective, kind: 'luck', swing: t.luckSwing!,
      text: `${t.luck.map(l => l.detail).join('; ')}: ${t.luckSwing! > 0 ? 'lucky' : 'unlucky'} for ${parsed.players[t.perspective]}.` });
  }
  turningPoints.sort((a, b) => Math.abs(b.swing) - Math.abs(a.swing));

  return {
    battleId: parsed.id,
    format: format.id,
    formatName: parsed.formatName || format.name,
    usageSource: usage?.source ?? null,
    players: parsed.players,
    winner: parsed.winner,
    turns,
    summary,
    turningPoints: turningPoints.slice(0, 8),
    sheets: !hasSheets ? 'none' : opts.closedSheets ? 'hidden' : 'open',
    method: [
      'Each decision is judged only on what the player could see before choosing: their own sets, team preview/open sheets, and what the opponent had revealed on earlier turns.',
      `Unknown opposing items, abilities, spreads and moves come from ${usage?.source ?? 'generic spreads (no usage data available)'}, updated by earlier damage rolls and move order.`,
      'Damage is calculated with @smogon/calc against every candidate set; opponent choices are modelled as a probability distribution, not as what actually happened.',
      params.win
        ? `Scores come from a win-probability model fitted on ${FITTED_ON ?? 'public replays'}: 1% HP on an even board = 0.01, a KO and Tailwind are worth what they were worth in those games, and every swing shrinks when one side is far ahead.`
        : 'Scores are in Pokémon-equivalents: 1% HP = 0.01, a KO adds 0.5. Decision regret is the gap between your best option and your actual one, both priced before the turn.',
      `The opponent is modelled as ${Math.round(params.popWeight * 100)}% "how people actually play" and ${Math.round((1 - params.popWeight) * 100)}% game-theory play that answers your options, so "best" holds up even against an opponent who adapts. A play the game-theory solution mixes in often is never graded a mistake.`,
      'Read swing = how the opponent\'s actual choice changed the value of your play; luck swing = the real result minus that, i.e. crits, rolls, misses, secondary effects and anything the model does not simulate.',
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Beliefs
// ---------------------------------------------------------------------------------------------

function buildOwnBeliefs(gen: Generation, format: VGCFormat, parsed: ParsedBattle, usage: UsageData | null, side: SideID, pasted?: FullSet[]): Map<string, Belief> {
  const out = new Map<string, Belief>();
  const keys = new Set([...parsed.brought[side], ...Object.keys(parsed.ownSets[side])]);
  for (const key of keys) {
    const own = parsed.ownSets[side][key];
    if (!own) continue;
    const paste = pasted?.find(s => toID(s.species) === toID(own.species) || toID(s.species).startsWith(toID(own.species)));
    const sheet = parsed.teamSheets[side]?.find(s => toID(s.species) === toID(own.species));
    const known: FullSet = {
      species: own.species,
      item: paste?.item ?? sheet?.item ?? own.item,
      ability: paste?.ability ?? sheet?.ability ?? own.ability,
      moves: paste?.moves?.length ? paste.moves : sheet?.moves?.length ? sheet.moves : own.moves,
      teraType: paste?.teraType ?? sheet?.teraType ?? own.teraType,
      nature: paste?.nature,
      evs: paste?.evs,
    };
    const mon = blankMon(key, side, own.species);
    const b = buildPrior({
      gen, format, mon, usage: usageForPure(usage, own.species), known, knownSource: 'own', teamItems: [], megaAvailable: false,
    });
    out.set(key, b);
  }
  // Own spreads are private knowledge the player always had, so every observation in the game may
  // be used to pin them down (it reveals nothing the player did not already know).
  if (!pasted) {
    const allObs = parsed.turns.flatMap(t => t.damage);
    const foePriors = new Map<string, Candidate[]>();
    for (const o of allObs) {
      for (const m of [o.attacker, o.defender]) {
        if (m.side === side || foePriors.has(m.key)) continue;
        const b = buildPrior({ gen, format, mon: m, usage: usageForPure(usage, m.baseSpecies), teamItems: [], megaAvailable: false });
        foePriors.set(m.key, b.candidates);
      }
    }
    for (const b of out.values()) updateWithDamage(gen, b, allObs, foePriors);
  }
  for (const b of out.values()) {
    b.candidates = b.candidates.slice(0, 1).map(c => ({ ...c, p: 1 }));
  }
  return out;
}

function blankMon(key: string, side: SideID, species: string): MonView {
  return {
    key, side, nickname: key.split(':').slice(1).join(':'), species, baseSpecies: species, hpPct: 100, fainted: false, seen: true, status: '',
    boosts: {}, item: '', lostItem: '', ability: '', moves: [], teraType: '', terastallized: false, mega: false, lastMove: '',
    freshIn: true, volatiles: [], active: false, slot: null,
  };
}

function foeBeliefs(
  gen: Generation, format: VGCFormat, parsed: ParsedBattle, usage: UsageData | null, idx: number, foe: SideID,
  own: Map<string, Belief>,
): Map<string, Belief> {
  const t = parsed.turns[idx];
  const view = t.before.sides[foe];
  const past = parsed.turns.slice(0, idx);
  const pastObs: DamageObservation[] = past.flatMap(x => x.damage);
  const teamItems = Object.values(view.mons).map(m => m.item || m.lostItem).filter(Boolean);
  const megaAvailable = !view.megaUsed;
  const knownSets = new Map<string, Candidate[]>();
  for (const [k, b] of own) knownSets.set(k, b.candidates);
  const out = new Map<string, Belief>();
  for (const mon of Object.values(view.mons)) {
    const sheet = parsed.teamSheets[foe]?.find(s => toID(s.species) === toID(mon.baseSpecies));
    const b = buildPrior({
      gen, format, mon, usage: usageForPure(usage, mon.mega ? mon.species : mon.baseSpecies) ?? usageForPure(usage, mon.baseSpecies),
      known: sheet, knownSource: sheet ? 'sheet' : undefined,
      teamItems: teamItems.filter(i => i !== (mon.item || mon.lostItem)),
      megaAvailable: megaAvailable && !mon.mega,
      deduction: sheet ? undefined : deduce(gen, mon, past),
    });
    updateWithDamage(gen, b, pastObs, knownSets);
    updateWithOrder(gen, b, past, knownSets, foe, {
      priority: m => priorityOf(m, '', ''),
      isStatus,
    });
    out.set(mon.key, b);
  }
  return out;
}

/**
 * What `foe`'s opponent believed about `foe`'s Pokémon just before turn `idx`. Calibration uses it
 * to check item beliefs against items revealed later; `own` can be passed to reuse work.
 */
export function foeBeliefsAt(
  parsed: ParsedBattle, format: VGCFormat, usage: UsageData | null, idx: number, foe: SideID,
  own?: Map<string, Belief>,
): Map<string, Belief> {
  const gen = genFor(format);
  return foeBeliefs(gen, format, parsed, usage, idx, foe, own ?? buildOwnBeliefs(gen, format, parsed, usage, other(foe)));
}

export function ownBeliefsFor(parsed: ParsedBattle, format: VGCFormat, usage: UsageData | null, side: SideID): Map<string, Belief> {
  return buildOwnBeliefs(genFor(format), format, parsed, usage, side);
}

function ownBeliefForTurn(gen: Generation, b: Belief, mon: MonView, action: ChosenAction | undefined): Belief {
  if (!action?.mega || mon.mega) return b;
  const c = b.candidates[0];
  const forme = megaFormeFor(gen, mon.baseSpecies, c.set.item ?? '');
  if (!forme) return b;
  return { ...b, candidates: [{ ...c, set: { ...c.set, species: forme } }] };
}

// ---------------------------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------------------------

function speciesOf(ctx: EvalCtx, key: string | null) {
  if (!key) return '';
  const a = ctx.actors.get(key);
  return a?.cands[0]?.set.species ?? a?.mon.species ?? key;
}

function targetLabel(ctx: EvalCtx, side: SideID, t: Target | undefined): string {
  if (!t) return '';
  if (t.kind === 'spread') return ' (spread)';
  if (t.kind === 'foe') return ` → ${speciesOf(ctx, ctx.view.sides[other(side)].active[t.slot])}`;
  if (t.kind === 'ally') return ` → ally ${speciesOf(ctx, ctx.view.sides[side].active[t.slot])}`;
  return '';
}

/** "Incineroar: Switch → Rillaboom". Joint plays name who does what, so "Protect + switch" is never ambiguous. */
function tagged(ctx: EvalCtx, o: Pick<Option, 'actorKey' | 'label'> | null | undefined): string {
  return o ? `${speciesOf(ctx, o.actorKey)}: ${o.label}` : '';
}

function optionLabel(ctx: EvalCtx, o: Omit<Option, 'label' | 'p'>): string {
  if (o.kind === 'switch') return `Switch → ${speciesOf(ctx, o.switchTo ?? null)}`;
  if (o.kind === 'none') return 'No action';
  return `${o.move}${targetLabel(ctx, o.side, o.target)}`;
}

function targetsFor(ctx: EvalCtx, side: SideID, slot: number, move: string): Array<Target | undefined> {
  const tk = targetKind(move);
  const foeActive = ctx.view.sides[other(side)].active;
  const ally = ctx.view.sides[side].active[1 - slot];
  const targetable = (k: string | null) => !!k && !ctx.actors.get(k)?.mon.volatiles.includes('commanding');
  const foes = [0, 1].filter(i => targetable(foeActive[i])).map(i => ({ kind: 'foe' as const, slot: i }));
  switch (tk) {
    case 'foe': return foes.length ? foes : [];
    case 'any': return [...foes, ...(['Pollen Puff', 'Heal Pulse'].includes(move) && ally ? [{ kind: 'ally' as const, slot: 1 - slot }] : [])];
    case 'ally': return ally ? [{ kind: 'ally', slot: 1 - slot }] : [];
    case 'spread': return [{ kind: 'spread' }];
    case 'self': return [{ kind: 'self', slot }];
    default: return [{ kind: 'field' }];
  }
}

function ownOptions(ctx: EvalCtx, side: SideID, slot: number, actor: Actor, bench: string[]): Option[] {
  const out: Option[] = [];
  // Commanding Tatsugiri (and similar) cannot act at all.
  if (actor.mon.volatiles.includes('commanding')) return [];
  const known = actor.belief.moveProbs.filter(([, p]) => p >= 0.999).map(([m]) => m);
  let moves = known.length ? known : actor.belief.moveProbs.slice(0, 4).map(([m]) => m);
  const item = actor.mon.item || actor.cands[0]?.set.item || '';
  if (item.startsWith('Choice') && actor.mon.lastMove && !actor.mon.freshIn && moves.includes(actor.mon.lastMove)) moves = [actor.mon.lastMove];
  for (const move of moves) {
    if (move === 'Fake Out' && !actor.mon.freshIn) continue;
    for (const target of targetsFor(ctx, side, slot, move)) {
      const o = { side, slot, actorKey: actor.key, kind: 'move' as const, move, target };
      out.push({ ...o, label: optionLabel(ctx, o), p: 1 });
    }
  }
  for (const b of bench) {
    const o = { side, slot, actorKey: actor.key, kind: 'switch' as const, switchTo: b };
    out.push({ ...o, label: optionLabel(ctx, o), p: 1 });
  }
  if (!out.length) out.push({ side, slot, actorKey: actor.key, kind: 'none', label: 'No action', p: 1 });
  return out;
}

/** One option the opponent could pick, with the facts the opponent model scores it on. */
export interface PolicyCandidate {
  option: Omit<Option, 'p'>;
  /** Probability the foe carries the move. */
  pm: number;
  nTargets: number;
  /** Expected damage dealt, as a fraction of HP (capped at the target's HP). */
  dmg: number;
  /** Expected KOs. */
  ko: number;
  /** Hand-set worth of the move's non-damage effect (Tailwind, Trick Room, sleep, ...). */
  status: number;
  fakeOut: boolean;
}

/**
 * Everything the opponent model needs about one foe slot, independent of tunable parameters, so
 * calibration can re-score it under different parameters without re-running the engine.
 */
export interface SlotFeatures {
  candidates: PolicyCandidate[];
  /** The foe's Protect-like move, or a stand-in used when it has no other option. */
  protect: { option: Omit<Option, 'p'>; pm: number; chained: boolean };
  /** For each of our known attacks on this foe: expected damage fraction and KO chance. */
  threats: Array<{ dmg: number; ko: number }>;
}

function foeFeatures(ctx: EvalCtx, side: SideID, slot: number, actor: Actor): SlotFeatures | null {
  if (actor.mon.volatiles.includes('commanding')) return null;
  const mine = ctx.view.sides[other(side)].active.filter(Boolean) as string[];
  const moves = actor.belief.moveProbs.filter(([, p]) => p >= 0.1).slice(0, 7);
  const threats: SlotFeatures['threats'] = [];
  for (const k of mine) {
    const me = ctx.actors.get(k)!;
    for (const [m, p] of me.belief.moveProbs) {
      if (p < 0.999) continue;
      const h = dmgHist(ctx, k, actor.key, m);
      if (!h) continue;
      threats.push({ dmg: histMean(h) / 100, ko: koFrom(h, actor.mon.hpPct) });
    }
  }
  const candidates: PolicyCandidate[] = [];
  let protectPm = 0;
  for (const [move, pm] of moves) {
    if (move === 'Fake Out' && !actor.mon.freshIn) continue;
    if (PROTECT_MOVES.has(move)) { protectPm = pm; continue; }
    const targets = targetsFor(ctx, side, slot, move);
    for (const target of targets) {
      let dmg = 0, ko = 0;
      const hitKeys = target?.kind === 'spread' ? mine : target?.kind === 'foe' ? [ctx.view.sides[other(side)].active[target.slot]] : [];
      for (const k of hitKeys) {
        if (!k) continue;
        const h = dmgHist(ctx, actor.key, k, move);
        if (!h) continue;
        const def = ctx.actors.get(k)!;
        dmg += Math.min(histMean(h), def.mon.hpPct) / 100;
        ko += koFrom(h, def.mon.hpPct);
      }
      const o = { side, slot, actorKey: actor.key, kind: 'move' as const, move, target };
      candidates.push({
        option: { ...o, label: optionLabel(ctx, o) }, pm, nTargets: Math.max(1, targets.length), dmg, ko,
        status: isStatus(move) ? statusGuess(ctx, move, actor) : 0, fakeOut: move === 'Fake Out',
      });
    }
  }
  const protectMove = actor.belief.moveProbs.find(([m]) => PROTECT_MOVES.has(m))?.[0] ?? 'Protect';
  const po = { side, slot, actorKey: actor.key, kind: 'move' as const, move: protectMove, target: { kind: 'self' as const, slot } };
  return {
    candidates,
    protect: { option: { ...po, label: optionLabel(ctx, po) }, pm: protectPm, chained: PROTECT_MOVES.has(actor.mon.lastMove) && !actor.mon.freshIn },
    threats,
  };
}

/**
 * The population opponent model: how a typical player picks. A softmax (quantal response) over
 * each option's immediate value, weighted by how likely the foe is to carry the move, plus a
 * Protect chance that grows with how threatened the foe is.
 */
export function policyFromFeatures(f: SlotFeatures, prm: EngineParams = params, top = 5): Option[] {
  const threat = f.threats.reduce((m, t) => Math.max(m, t.dmg + prm.foeKo * t.ko), 0);
  const protectP = f.protect.pm
    * Math.min(prm.protectCap, (prm.protectBase + prm.protectThreat * Math.min(1, threat)) * (f.protect.chained ? prm.protectChain : 1));
  const opts: Option[] = f.candidates.map(c => {
    const v = c.dmg + prm.foeKo * c.ko + c.status;
    let w = (c.pm / c.nTargets) * Math.exp(prm.foeTemp * v);
    if (c.fakeOut) w *= prm.fakeOutBoost;
    return { ...c.option, p: w };
  });
  const total = opts.reduce((a, o) => a + o.p, 0);
  if (total > 0) opts.forEach(o => (o.p = (o.p / total) * (1 - protectP)));
  if (protectP > 0 || !opts.length) opts.push({ ...f.protect.option, p: opts.length ? protectP : 1 });
  opts.sort((a, b) => b.p - a.p);
  const kept = opts.slice(0, top);
  const t2 = kept.reduce((a, o) => a + o.p, 0) || 1;
  kept.forEach(o => (o.p /= t2));
  return kept;
}

function statusGuess(ctx: EvalCtx, move: string, actor: Actor) {
  if (move === 'Tailwind') return Object.keys(ctx.view.sides[actor.side].conditions).includes('tailwind') ? -0.5 : 0.55;
  if (['Final Gambit', 'Explosion', 'Self-Destruct', 'Memento'].includes(move)) return -0.6;
  if (move === 'Trick Room') return ctx.view.field.trickRoom ? -0.1 : 0.55;
  if (['Follow Me', 'Rage Powder', 'Helping Hand', 'Spore', 'Will-O-Wisp', 'Wide Guard'].includes(move)) return 0.2;
  return 0.05;
}

function koFrom(h: Float64Array, hp: number) {
  let s = 0;
  for (let i = Math.max(0, Math.ceil(hp - 0.05)); i < h.length; i++) s += h[i];
  return s;
}

function matchOption(opts: Option[], a: ChosenAction): Option | undefined {
  if (a.kind === 'switch') return opts.find(o => o.kind === 'switch' && o.switchTo === a.switchTo);
  if (a.kind !== 'move' || !a.move) return undefined;
  const same = opts.filter(o => o.kind === 'move' && o.move === a.move);
  if (same.length <= 1) return same[0];
  return same.find(o => JSON.stringify(o.target) === JSON.stringify(a.target)) ?? same[0];
}

// ---------------------------------------------------------------------------------------------
// One turn
// ---------------------------------------------------------------------------------------------

function analyzeTurn(
  gen: Generation, format: VGCFormat, parsed: ParsedBattle, usage: UsageData | null, idx: number, me: SideID,
  ownAll: Map<string, Belief>, collect?: CalibrationSink,
): TurnAnalysis | null {
  const t: TurnRecord = parsed.turns[idx];
  const foe = other(me);
  const view: BattleView = t.before;
  if (!view.sides[me].active.some(Boolean)) return null;

  const foeB = foeBeliefs(gen, format, parsed, usage, idx, foe, ownAll);
  const scale = valueScale(view, me);
  const ctx: EvalCtx = { gen, format, view, me, foe, actors: new Map(), dmgCache: new Map(), scale };

  // Own actors: active Pokémon plus healthy bench Pokémon that were brought.
  const myActions = t.actions.filter(a => a.side === me);
  for (const [key, b] of ownAll) {
    const mon = view.sides[me].mons[key] ?? (parsed.brought[me].includes(key) ? blankMon(key, me, b.species) : null);
    if (!mon || mon.fainted) continue;
    const action = myActions.find(a => a.monKey === key);
    ctx.actors.set(key, makeActor(gen, view, mon, ownBeliefForTurn(gen, b, mon, action)));
  }
  for (const [key, b] of foeB) {
    const mon = view.sides[foe].mons[key];
    if (!mon || mon.fainted) continue;
    ctx.actors.set(key, makeActor(gen, view, mon, b));
  }

  const myActive = view.sides[me].active;
  const bench = [...ownAll.keys()].filter(k =>
    !myActive.includes(k) && ctx.actors.has(k) && parsed.brought[me].includes(k) && !(view.sides[me].mons[k]?.fainted));

  const mySlots: Option[][] = [0, 1].map(slot => {
    const k = myActive[slot];
    const a = k ? ctx.actors.get(k) : undefined;
    return a ? ownOptions(ctx, me, slot, a, bench).slice(0, 12) : [];
  });
  const foeFeats: Array<SlotFeatures | null> = [0, 1].map(slot => {
    const k = view.sides[foe].active[slot];
    const a = k ? ctx.actors.get(k) : undefined;
    return a ? foeFeatures(ctx, foe, slot, a) : null;
  });
  const foeSlots: Option[][] = foeFeats.map(f => (f ? policyFromFeatures(f) : []));

  // Chosen options (added if the enumerator missed them, e.g. an unexpected move).
  const chosen: Array<Option | null> = [0, 1].map(slot => {
    const a = myActions.find(x => x.slot === slot);
    if (!a || !mySlots[slot].length || a.kind === 'none') return null;
    let o = matchOption(mySlots[slot], a);
    if (!o && (a.kind === 'move' || a.kind === 'switch') && ctx.actors.has(a.monKey)) {
      const base = { side: me, slot, actorKey: a.monKey, kind: a.kind, move: a.move, target: a.target, switchTo: a.switchTo };
      if (a.kind !== 'switch' || ctx.actors.has(a.switchTo ?? '')) {
        o = { ...base, label: optionLabel(ctx, base), p: 1 };
        mySlots[slot].push(o);
      }
    }
    return o ?? null;
  });
  const hidden = [0, 1].some(slot => mySlots[slot].length && !chosen[slot]);

  // Opponent's actual options (only used for the read/luck split, never for grading).
  const foeActual: Array<Option | null> = [0, 1].map(slot => {
    const a = t.actions.find(x => x.side === foe && x.slot === slot);
    if (!a || !foeSlots[slot].length || a.kind === 'none') return null;
    let o = matchOption(foeSlots[slot], a);
    if (!o && (a.kind === 'move' || (a.kind === 'switch' && ctx.actors.has(a.switchTo ?? '')))) {
      const base = { side: foe, slot, actorKey: a.monKey, kind: a.kind, move: a.move, target: a.target, switchTo: a.switchTo };
      o = { ...base, label: optionLabel(ctx, base), p: 0 };
    }
    // A switch to a Pokémon not yet seen can't be priced; fall back to the policy for that slot.
    if (o && o.kind === 'switch' && o.switchTo && !ctx.actors.has(o.switchTo)) return null;
    return o ?? null;
  });

  // The turn as a matrix game ------------------------------------------------------------------
  // Rows: our joint actions. Columns: the opponent's joint actions. Entry: our expected value.
  const A: Array<Option | null> = mySlots[0].length ? mySlots[0] : [null];
  const B: Array<Option | null> = mySlots[1].length ? mySlots[1] : [null];
  const F0: Array<Option | null> = foeSlots[0].length ? foeSlots[0] : [null];
  const F1: Array<Option | null> = foeSlots[1].length ? foeSlots[1] : [null];
  const rows: Array<{ i: number; j: number }> = [];
  A.forEach((a, i) => B.forEach((b, j) => {
    if (a && b && a.kind === 'switch' && b.kind === 'switch' && a.switchTo === b.switchTo) return;
    rows.push({ i, j });
  }));
  const cols: Array<{ f0: Option | null; f1: Option | null; pop: number }> = [];
  for (const f0 of F0) for (const f1 of F1) cols.push({ f0, f1, pop: (f0?.p ?? 1) * (f1?.p ?? 1) });
  const M = rows.map(r => cols.map(c => resolve(ctx, [A[r.i], B[r.j], c.f0, c.f1]).value));

  // The opponent model is a blend: mostly how people actually play (the population model), partly
  // how a game-theory player would answer *our* options (quantal response equilibrium). The
  // blend keeps "best" from meaning "best only if they never adapt".
  const eq = solveQRE(M, params.eqTemp, 400, 1e-7);
  const q = cols.map((c, k) => params.popWeight * c.pop + (1 - params.popWeight) * eq.col[k]);
  const evTable: number[][] = A.map(() => B.map(() => -Infinity));
  rows.forEach((r, k) => { evTable[r.i][r.j] = M[k].reduce((acc, v, c) => acc + v * q[c], 0); });
  const rowLabel = (k: number) => [A[rows[k].i], B[rows[k].j]].filter(Boolean).map(o => tagged(ctx, o)).join(' + ');

  // Safest play: the best worst case over everything the opponent plausibly does.
  const plausible = q.map(x => x >= 0.02);
  const worst = M.map(row => Math.min(...row.filter((_, c) => plausible[c])));
  const safeK = worst.reduce((b, w, k) => (w > worst[b] ? k : b), 0);
  // Best against a purely typical player (no game-theory adaptation), for comparison.
  const popEV = M.map(row => row.reduce((acc, v, c) => acc + v * cols[c].pop, 0));
  const popK = popEV.reduce((b, v, k) => (v > popEV[b] ? k : b), 0);

  // What we expected each foe slot to do: the blend's per-slot marginals.
  const marg = [new Map<Option | null, number>(), new Map<Option | null, number>()];
  cols.forEach((c, k) => {
    marg[0].set(c.f0, (marg[0].get(c.f0) ?? 0) + q[k]);
    marg[1].set(c.f1, (marg[1].get(c.f1) ?? 0) + q[k]);
  });
  const blended: Array<Array<Option | null>> = [F0, F1].map((F, s) => F.map(o => (o ? { ...o, p: marg[s].get(o) ?? 0 } : null)));

  const joint: Array<{ i: number; j: number; ev: number; label: string }> = rows
    .map((r, k) => ({ i: r.i, j: r.j, ev: evTable[r.i][r.j], label: rowLabel(k) }));
  joint.sort((x, y) => y.ev - x.ev);
  const best = joint[0];

  let ci = chosen[0] ? A.indexOf(chosen[0]) : -1;
  let cj = chosen[1] ? B.indexOf(chosen[1]) : -1;
  if (A.length === 1 && !A[0]) ci = 0;
  if (B.length === 1 && !B[0]) cj = 0;
  // One slot's choice was hidden (flinch, sleep, fainted first): grade the visible slot by giving
  // the hidden one the benefit of the doubt — assume it chose its best partner action.
  let partnerAssumed = false;
  if (hidden && ci >= 0 && cj < 0) { cj = B.reduce((bj, _, j) => (evTable[ci][j] > evTable[ci][bj] ? j : bj), 0); partnerAssumed = true; }
  else if (hidden && cj >= 0 && ci < 0) { ci = A.reduce((bi, _, i) => (evTable[i][cj] > evTable[bi][cj] ? i : bi), 0); partnerAssumed = true; }
  const chosenIdx = { i: ci, j: cj };
  const chosenKnown = chosenIdx.i >= 0 && chosenIdx.j >= 0;
  const chosenEV = chosenKnown ? evTable[chosenIdx.i][chosenIdx.j] : null;
  const regret = chosenEV !== null ? Math.max(0, best.ev - chosenEV) : null;
  const totalOptions = joint.length;
  const chosenK = chosenKnown ? rows.findIndex(r => r.i === chosenIdx.i && r.j === chosenIdx.j) : -1;
  // A play the equilibrium itself mixes in often is a sound guess, not a mistake, even when the
  // read didn't favour it this time.
  const mixed = chosenK >= 0 && !partnerAssumed && eq.row[chosenK] >= params.mixedFloor;
  let grade: Grade = totalOptions <= 1 ? 'Forced' : regret === null ? 'Unknown' : gradeFor(regret);
  if (mixed && (grade === 'Inaccuracy' || grade === 'Mistake' || grade === 'Blunder')) grade = 'Good';

  // Per-slot view: vary one slot, keep the partner's actual choice fixed.
  const slots: SlotAnalysis[] = [];
  [0, 1].forEach(slot => {
    const list = slot === 0 ? A : B;
    if (!list[0]) return;
    const partnerIdx = slot === 0 ? (chosenIdx.j >= 0 ? chosenIdx.j : best.j) : (chosenIdx.i >= 0 ? chosenIdx.i : best.i);
    const scored = list.map((o, k) => ({ label: o!.label, ev: slot === 0 ? evTable[k][partnerIdx] : evTable[partnerIdx][k] }))
      .filter(s => Number.isFinite(s.ev)).sort((x, y) => y.ev - x.ev);
    const mine = chosen[slot];
    const myIdx = slot === 0 ? chosenIdx.i : chosenIdx.j;
    const cEV = mine && myIdx >= 0 ? (slot === 0 ? evTable[myIdx][partnerIdx] : evTable[partnerIdx][myIdx]) : null;
    const key = myActive[slot]!;
    const action = myActions.find(x => x.slot === slot);
    const r = cEV !== null && Number.isFinite(cEV) ? Math.max(0, scored[0].ev - cEV) : null;
    slots.push({
      slot, mon: key, species: speciesOf(ctx, key),
      chosen: mine?.label ?? (action?.prevented ? `Hidden (${action.prevented})` : 'Unknown'),
      chosenEV: cEV !== null ? r3(cEV) : null,
      best: scored[0].label, bestEV: r3(scored[0].ev),
      regret: r !== null ? r3(r) : null,
      grade: list.length <= 1 ? 'Forced' : r === null ? 'Unknown' : gradeFor(r),
      options: scored.slice(0, 6).map(s => ({ label: s.label, ev: r3(s.ev) })),
    });
  });

  // Read and luck split --------------------------------------------------------------------------
  let evGivenActual: number | null = null;
  if (chosenKnown) {
    const F0a = foeActual[0] ? [{ ...foeActual[0], p: 1 }] : blended[0];
    const F1a = foeActual[1] ? [{ ...foeActual[1], p: 1 }] : blended[1];
    let ev = 0;
    for (const f0 of F0a) for (const f1 of F1a) {
      const p = (f0?.p ?? 1) * (f1?.p ?? 1);
      if (p < 1e-4) continue;
      ev += p * resolve(ctx, [A[chosenIdx.i], B[chosenIdx.j], f0, f1]).value;
    }
    evGivenActual = ev;
  }
  const realized = realizedValue(t, me, scale);
  const readSwing = chosenEV !== null && evGivenActual !== null ? evGivenActual - chosenEV : null;
  const luckSwing = evGivenActual !== null ? realized - evGivenActual : null;

  const predicted = blended.map(F => (F.filter(Boolean) as Option[]).sort((x, y) => y.p - x.p));

  // Cards: what the board likely looks like after a play, against the blended opponent model.
  const weightedQuantile = (xs: Array<{ v: number; w: number }>, at: number) => {
    const sorted = [...xs].sort((a, b) => a.v - b.v);
    const tot = sorted.reduce((a, x) => a + x.w, 0) || 1;
    let acc = 0;
    for (const x of sorted) { acc += x.w / tot; if (acc >= at) return x.v; }
    return sorted[sorted.length - 1]?.v ?? 0;
  };
  const card = (k: number): PlayCard => {
    const r = rows[k];
    const plays = [A[r.i], B[r.j]];
    const mineOnField = [0, 1].map(slot => {
      const o = plays[slot];
      return o?.kind === 'switch' && o.switchTo ? o.switchTo : myActive[slot];
    }).filter((x): x is string => !!x && ctx.actors.has(x));
    const theirs = view.sides[foe].active.filter((x): x is string => !!x && ctx.actors.has(x));
    const per = new Map<string, Array<{ loss: number; ko: number; w: number }>>();
    for (const key of [...mineOnField, ...theirs]) per.set(key, []);
    cols.forEach((c, ci) => {
      if (q[ci] < 1e-4) return;
      const res = resolve(ctx, [plays[0], plays[1], c.f0, c.f1]);
      for (const [key, list] of per) {
        const o = res.outcome[key];
        list.push({ loss: o?.loss ?? 0, ko: o?.ko ?? 0, w: q[ci] });
      }
    });
    const mons: CardMon[] = [...per.entries()].map(([key, list]) => {
      const a = ctx.actors.get(key)!;
      const hp = a.mon.hpPct;
      const tot = list.reduce((acc, x) => acc + x.w, 0) || 1;
      const mean = list.reduce((acc, x) => acc + x.w * x.loss, 0) / tot;
      const ko = list.reduce((acc, x) => acc + x.w * x.ko, 0) / tot;
      const qs = list.map(x => ({ v: x.loss, w: x.w }));
      const sure = Math.min(mean, weightedQuantile(qs, 0.25));
      const maybe = ko >= 0.6 ? hp : Math.min(hp, Math.max(mean, weightedQuantile(qs, 0.75)));
      return { key, species: speciesOf(ctx, key), mine: a.side === me, hp, sure: Math.round(sure), mean: Math.round(mean), maybe: Math.round(maybe), ko: r3(ko) };
    });
    return {
      label: rowLabel(k),
      ev: r3(evTable[r.i][r.j]),
      moves: [0, 1].flatMap(slot => (plays[slot] && myActive[slot] ? [{ species: speciesOf(ctx, myActive[slot]), action: plays[slot]!.label }] : [])),
      mons,
    };
  };
  const bestK = rows.findIndex(r => r.i === best.i && r.j === best.j);
  // Their single most likely reply, used to replay the stronger play as one concrete story.
  const likelyCol = q.reduce((b, v, c) => (v > q[b] ? c : b), 0);
  const bestCard: PlayCard = {
    ...card(bestK),
    story: typicalStory(ctx, [A[rows[bestK].i], B[rows[bestK].j], cols[likelyCol].f0, cols[likelyCol].f1]),
    against: [cols[likelyCol].f0, cols[likelyCol].f1].filter((o): o is Option => !!o).map(o => `${speciesOf(ctx, o.actorKey)}: ${o.label}`),
  };
  const known = keyFacts(ctx, me);
  const cards = {
    chosen: chosenK >= 0 && !partnerAssumed ? card(chosenK) : null,
    best: bestCard,
    safer: safeK !== bestK && safeK !== chosenK ? card(safeK) : null,
  };

  // Calibration: record what the opponent model saw and what was actually picked.
  if (collect) {
    const eqByTemp = (collect.eqTemps ?? []).map(temp => {
      const sol = solveQRE(M, temp, 400, 1e-7);
      const m: Array<Record<string, number>> = [{}, {}];
      cols.forEach((c, k) => {
        if (c.f0) m[0][c.f0.label] = (m[0][c.f0.label] ?? 0) + sol.col[k];
        if (c.f1) m[1][c.f1.label] = (m[1][c.f1.label] ?? 0) + sol.col[k];
      });
      return { temp, m };
    });
    [0, 1].forEach(slot => {
      const f = foeFeats[slot];
      const a = t.actions.find(x => x.side === foe && x.slot === slot);
      if (!f || !a || a.kind === 'none' || a.prevented) return;
      collect.foe.push({
        features: f,
        actual: foeActual[slot]?.label ?? (a.kind === 'switch' ? 'Switch' : `${a.move ?? '?'}`),
        eq: Object.fromEntries(eqByTemp.map(e => [String(e.temp), e.m[slot]])),
      });
    });
  }

  // Foe reads ------------------------------------------------------------------------------------------
  const foes: FoeRead[] = [];
  [0, 1].forEach(slot => {
    const key = view.sides[foe].active[slot];
    if (!key) return;
    const actor = ctx.actors.get(key);
    const b = foeB.get(key);
    if (!actor || !b) return;
    const act = foeActual[slot];
    const actual = t.actions.find(x => x.side === foe && x.slot === slot);
    const s = summarizeBelief(b);
    const speeds = myActive.filter(Boolean).map(k => {
      const m = ctx.actors.get(k!)!;
      return { species: speciesOf(ctx, k!), pFirst: r3(pBefore(ctx, m, 'Tackle', actor, 'Tackle')) };
    });
    const mySpeeds = speeds.map(x => `${x.species} outspeeds ${Math.round(x.pFirst * 100)}%`);
    foes.push({
      slot, mon: key, species: speciesOf(ctx, key),
      predicted: predicted[slot].map(o => ({ label: o.label, p: r3(o.p) })),
      actual: act?.label ?? (actual?.prevented ? `Hidden (${actual.prevented})` : null),
      actualP: act ? r3(predicted[slot].find(o => o.label === act.label)?.p ?? 0) : null,
      belief: { items: s.items.map(([k, p]) => [k, r3(p)]), spreads: s.spreads.map(([k, p]) => [k, r3(p)]), notes: b.notes, source: b.source },
      speed: mySpeeds.join(', '),
      speeds,
    });
  });

  return {
    turn: t.turn,
    perspective: me,
    chosen: chosenKnown && !partnerAssumed
      ? [A[chosenIdx.i], B[chosenIdx.j]].filter(Boolean).map(o => tagged(ctx, o)).join(' + ')
      : [0, 1].map(slot => (chosen[slot] ? tagged(ctx, chosen[slot]) : (mySlots[slot].length ? describeHidden(ctx, myActions.filter(a => a.slot === slot)) : ''))).filter(Boolean).join(' + '),
    chosenEV: chosenEV !== null ? r3(chosenEV) : null,
    best: best.label,
    bestEV: r3(best.ev),
    regret: regret !== null ? r3(regret) : null,
    grade,
    topJoint: joint.slice(0, 6).map(j => ({ label: j.label, ev: r3(j.ev) })),
    slots,
    foes,
    evGivenActual: evGivenActual !== null ? r3(evGivenActual) : null,
    realized: r3(realized),
    readSwing: readSwing !== null ? r3(readSwing) : null,
    luckSwing: luckSwing !== null ? r3(luckSwing) : null,
    safest: rowLabel(safeK),
    safestWorst: r3(worst[safeK]),
    chosenWorst: chosenK >= 0 ? r3(worst[chosenK]) : null,
    popBest: rowLabel(popK),
    mixed,
    pWin: scale.pWin !== null ? r3(scale.pWin) : null,
    cards,
    luck: t.luck.map(l => ({ ...l, forYou: l.favours === me })),
    facts: known.facts,
    keyHits: known.hits,
    warnings: partnerAssumed
      ? [...t.warnings, "One Pokémon's choice was hidden (it could not act), so it is assumed to have picked its best option; only the visible choice is graded."]
      : t.warnings,
  };
}

function describeHidden(ctx: EvalCtx, actions: ChosenAction[]) {
  return actions.map(a => {
    const what = a.kind === 'move' ? `${a.move}${a.prevented ? ` (${a.prevented})` : ''}`
      : a.kind === 'switch' ? `Switch → ${speciesOf(ctx, a.switchTo ?? null) || 'a teammate'}`
      : `Hidden (${a.prevented ?? 'unknown'})`;
    return `${speciesOf(ctx, a.monKey)}: ${what}`;
  }).join(' + ');
}

/** Measured result of the turn: HP and KOs, from the state before and after it. */
export function realizedValue(t: TurnRecord, me: SideID, scale: ValueScale): number {
  if (!t.after) return 0;
  let v = 0;
  for (const side of ['p1', 'p2'] as SideID[]) {
    const sign = side === me ? -1 : 1;
    for (const [k, b] of Object.entries(t.before.sides[side].mons)) {
      if (b.fainted) continue;
      const a = t.after.sides[side].mons[k];
      if (!a) continue;
      const lost = b.hpPct - (a.fainted ? 0 : a.hpPct);
      v += sign * (lost / 100 + (a.fainted ? scale.ko : 0));
    }
  }
  return v * scale.factor;
}

function keyFacts(ctx: EvalCtx, me: SideID): { facts: string[]; hits: KeyHit[] } {
  const facts: string[] = [];
  const hits: KeyHit[] = [];
  const mine = ctx.view.sides[me].active.filter(Boolean) as string[];
  const theirs = ctx.view.sides[other(me)].active.filter(Boolean) as string[];
  const best = (atk: string, def: string, onlyKnown: boolean) => {
    const A = ctx.actors.get(atk)!;
    let top: { move: string; mean: number; ko: number; min: number; max: number } | null = null;
    for (const [m, p] of A.belief.moveProbs) {
      if (onlyKnown && p < 0.999) continue;
      if (!onlyKnown && p < 0.25) continue;
      if (isStatus(m)) continue;
      const h = dmgHist(ctx, atk, def, m);
      if (!h) continue;
      let min = 100, max = 0;
      for (let i = 0; i < h.length; i++) if (h[i] > 1e-6) { min = Math.min(min, i); max = Math.max(max, i); }
      const mean = histMean(h);
      const ko = koFrom(h, ctx.actors.get(def)!.mon.hpPct);
      if (!top || mean > top.mean) top = { move: m, mean, ko, min, max };
    }
    return top;
  };
  for (const a of mine) for (const d of theirs) {
    const b = best(a, d, true);
    if (!b) continue;
    facts.push(`${speciesOf(ctx, a)} ${b.move} vs ${speciesOf(ctx, d)} (${ctx.actors.get(d)!.mon.hpPct}% HP): ${b.min}–${b.max}%, KO ${Math.round(b.ko * 100)}%`);
    hits.push({ attacker: speciesOf(ctx, a), move: b.move, defender: speciesOf(ctx, d), mine: true, min: b.min, max: Math.min(b.max, ctx.actors.get(d)!.mon.hpPct), ko: r3(b.ko), mean: b.mean });
  }
  for (const a of theirs) for (const d of mine) {
    const b = best(a, d, false);
    if (!b) continue;
    facts.push(`Threat: ${speciesOf(ctx, a)} ${b.move} vs ${speciesOf(ctx, d)} (${ctx.actors.get(d)!.mon.hpPct}% HP): ${b.min}–${b.max}%, KO ${Math.round(b.ko * 100)}%`);
    hits.push({ attacker: speciesOf(ctx, a), move: b.move, defender: speciesOf(ctx, d), mine: false, min: b.min, max: Math.min(b.max, ctx.actors.get(d)!.mon.hpPct), ko: r3(b.ko), mean: b.mean });
  }
  // The hits that matter most: likely KOs first, then the biggest damage; one each way when possible.
  const rank = (h: KeyHit) => h.ko * 2 + h.mean / 100;
  const ownTop = hits.filter(h => h.mine).sort((x, y) => rank(y) - rank(x))[0];
  const theirTop = hits.filter(h => !h.mine).sort((x, y) => rank(y) - rank(x))[0];
  const top = [theirTop, ownTop].filter((h): h is KeyHit => !!h && (h.ko >= 0.25 || h.mean >= 35));
  return { facts, hits: top.map(h => ({ ...h, mean: Math.round(h.mean) })) };
}

/**
 * One typical way a turn plays out: the given choices, move order from priority and speed,
 * median damage rolls, no crits. Used to replay the stronger play on the board.
 */
function typicalStory(ctx: EvalCtx, plays: Array<Option | null>): StoryEvent[] {
  const ev: StoryEvent[] = [];
  // Game-style names: yours plain, theirs "the opposing X" (Illusion can make both sides look alike).
  const nm = (k: string | null) => (k && ctx.actors.get(k)?.side !== ctx.me ? `the opposing ${speciesOf(ctx, k)}` : speciesOf(ctx, k));
  const say = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  const hp = new Map<string, number>();
  for (const [k, a] of ctx.actors) hp.set(k, a.mon.hpPct);
  const occupant: Record<SideID, Array<string | null>> = { p1: [...ctx.view.sides.p1.active], p2: [...ctx.view.sides.p2.active] };
  const all = plays.filter((o): o is Option => !!o && o.kind !== 'none');
  for (const o of all) {
    if (o.kind !== 'switch' || !o.switchTo) continue;
    const out = occupant[o.side][o.slot];
    occupant[o.side][o.slot] = o.switchTo;
    ev.push({
      text: say(`${nm(out)} switches out for ${nm(o.switchTo)}.`),
      switchIn: { side: o.side, slot: o.slot, key: o.switchTo, species: speciesOf(ctx, o.switchTo), hp: hp.get(o.switchTo) ?? 100 },
    });
  }
  const movers = all.filter(o => o.kind === 'move' && o.move);
  movers.sort((a, b) => {
    const A = ctx.actors.get(a.actorKey)!, B = ctx.actors.get(b.actorKey)!;
    const pa = priorityFor(ctx, A, a.move!), pb = priorityFor(ctx, B, b.move!);
    if (pa !== pb) return pb - pa;
    return pBefore(ctx, A, a.move!, B, b.move!) >= 0.5 ? -1 : 1;
  });
  const shielded = new Set<string>();
  const flinched = new Set<string>();
  for (const o of movers) {
    const a = ctx.actors.get(o.actorKey)!;
    const name = say(nm(a.key));
    if ((hp.get(a.key) ?? 0) <= 0) continue;
    if (flinched.has(a.key)) { ev.push({ text: `${name} flinches and can't move.` }); continue; }
    const move = o.move!;
    if (PROTECT_MOVES.has(move)) { shielded.add(a.key); ev.push({ text: `${name} protects itself.` }); continue; }
    if (isStatus(move)) {
      const tk = o.target?.kind === 'foe' || o.target?.kind === 'ally' ? occupant[o.target.kind === 'foe' ? other(o.side) : o.side][o.target.slot] : null;
      ev.push({ text: `${name} uses ${move}${tk ? ` on ${nm(tk)}` : ''}.` });
      continue;
    }
    const foeSide = other(o.side);
    const alive = (k: string | null): k is string => !!k && (hp.get(k) ?? 0) > 0;
    let defs: string[] = [];
    const spread = targetKind(move) === 'spread';
    if (spread) {
      defs = occupant[foeSide].filter(alive);
      if (moveData(move).target === 'allAdjacent') defs.push(...[occupant[o.side][1 - o.slot]].filter(alive));
    } else if (o.target && (o.target.kind === 'foe' || o.target.kind === 'ally')) {
      const side = o.target.kind === 'foe' ? foeSide : o.side;
      let k = occupant[side][o.target.slot];
      if (!alive(k) && o.target.kind === 'foe') k = occupant[side][1 - o.target.slot];
      if (alive(k)) defs = [k];
    }
    if (!defs.length) { ev.push({ text: `${name} uses ${move}, but there's nothing left to hit.` }); continue; }
    ev.push({ text: `${name} uses ${move}${spread ? '' : ` on ${nm(defs[0])}`}.` });
    for (const d of defs) {
      const dn = say(nm(d));
      if (shielded.has(d) && ctx.actors.get(d)?.side !== o.side) { ev.push({ text: `${dn} is protected.`, key: d }); continue; }
      const h = dmgHist(ctx, a.key, d, move);
      if (!h) continue;
      const before = hp.get(d) ?? 100;
      let after = Math.max(0, before - histMedian(h));
      const D = ctx.actors.get(d);
      const sash = D ? D.cands.reduce((acc, c) => acc + (c.set.item === 'Focus Sash' || c.set.ability === 'Sturdy' ? c.p : 0), 0) : 0;
      if (after <= 0 && before >= 100 && sash > 0.5) {
        after = 1;
        ev.push({ text: `${dn} hangs on with Focus Sash.`, key: d, hp: after });
        hp.set(d, after);
        continue;
      }
      hp.set(d, after);
      if (move === 'Fake Out' && after > 0) flinched.add(d);
      ev.push(after <= 0
        ? { text: `${dn} is knocked out.`, key: d, hp: 0, faint: true }
        : { text: `${dn} loses about ${Math.round(before - after)}%.`, key: d, hp: after });
    }
  }
  return ev;
}

function histMedian(h: Float64Array): number {
  let acc = 0;
  for (let i = 0; i < h.length; i++) { acc += h[i]; if (acc >= 0.5) return i; }
  return h.length - 1;
}

function summarize(side: SideID, name: string, turns: TurnAnalysis[]): PlayerSummary {
  const grades: Record<Grade, number> = { Best: 0, Good: 0, Inaccuracy: 0, Mistake: 0, Blunder: 0, Forced: 0, Unknown: 0 };
  let regretSum = 0, n = 0, luck = 0, read = 0, accSum = 0;
  for (const t of turns) {
    grades[t.grade]++;
    if (t.regret !== null && t.grade !== 'Forced') {
      regretSum += t.regret; n++;
      accSum += 100 * Math.exp(-3 * t.regret);
    }
    luck += t.luckSwing ?? 0;
    read += t.readSwing ?? 0;
  }
  return {
    side, name,
    accuracy: n ? Math.round(accSum / n) : 0,
    grades,
    totalRegret: r3(regretSum),
    luckBalance: r3(luck),
    readBalance: r3(read),
    keyMistakes: turns.filter(t => (t.regret ?? 0) > 0.15).sort((a, b) => (b.regret ?? 0) - (a.regret ?? 0)).slice(0, 3)
      .map(t => ({ turn: t.turn, regret: t.regret!, chosen: t.chosen, best: t.best })),
  };
}
