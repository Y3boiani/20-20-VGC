/**
 * Plain-language wording for the engine's numbers, so pages can say "hurt you a lot" instead of
 * "-0.62". Values are Pokémon-equivalents: 0.01 is 1% HP on an even board, a KO is worth extra (see engine/valueModel.ts).
 */
import type { FoeRead, GameAnalysis, Grade, KeyHit, PlayCard, TurnAnalysis } from './engine/analyze';
import type { SideID } from './replay/types';

export const GRADE_LABEL: Record<Grade, string> = {
  Best: 'Best call',
  Good: 'Good call',
  Inaccuracy: 'Slightly off',
  Mistake: 'Mistake',
  Blunder: 'Big mistake',
  Forced: 'Only option',
  Unknown: 'Not enough info',
};

export type Tone = 'good' | 'bad' | 'neutral';

/** How big a swing is, in words. */
export function size(v: number): 'none' | 'a little' | 'a fair bit' | 'a lot' {
  const a = Math.abs(v);
  if (a < 0.05) return 'none';
  if (a < 0.2) return 'a little';
  if (a < 0.45) return 'a fair bit';
  return 'a lot';
}

/** "Helped you a lot" / "hurt you a little" / "no real effect". */
export function effect(v: number | null): { text: string; tone: Tone } {
  if (v === null) return { text: "couldn't tell", tone: 'neutral' };
  const s = size(v);
  if (s === 'none') return { text: 'no real effect', tone: 'neutral' };
  return v > 0 ? { text: `helped you ${s}`, tone: 'good' } : { text: `hurt you ${s}`, tone: 'bad' };
}

/** How much a decision gave away, in words. */
export function cost(regret: number | null): { text: string; tone: Tone } {
  if (regret === null) return { text: "couldn't tell", tone: 'neutral' };
  if (regret <= 0.03) return { text: 'nothing given away', tone: 'good' };
  if (regret <= 0.1) return { text: 'gave away very little', tone: 'neutral' };
  if (regret <= 0.2) return { text: 'gave away a little', tone: 'bad' };
  if (regret <= 0.4) return { text: 'gave away a fair bit', tone: 'bad' };
  return { text: 'gave away a lot', tone: 'bad' };
}

const GRADED: Grade[] = ['Best', 'Good', 'Inaccuracy', 'Mistake', 'Blunder'];

/** A short, plain read of one player's game, built only from the analysis. */
export function gameStory(a: GameAnalysis, side: SideID): string[] {
  const name = a.players[side];
  const turns = a.turns.filter(t => t.perspective === side);
  const graded = turns.filter(t => GRADED.includes(t.grade));
  const solid = graded.filter(t => t.grade === 'Best' || t.grade === 'Good').length;
  const lines: string[] = [];

  if (graded.length) {
    const share = solid / graded.length;
    const verdict = share >= 0.85 ? 'played very well' : share >= 0.65 ? 'played solidly' : share >= 0.4 ? 'had a mixed game' : 'had a rough game';
    lines.push(`${name} ${verdict}: a good or best call on ${solid} of ${graded.length} turns.`);
  }

  const worst = [...turns].filter(t => (t.regret ?? 0) > 0.1).sort((x, y) => (y.regret ?? 0) - (x.regret ?? 0))[0];
  if (worst) lines.push(`The costliest choice was turn ${worst.turn}: ${plainAction(worst.best)} was the better play.`);
  else if (graded.length) lines.push('No choice gave away much.');

  const luck = a.summary[side].luckBalance;
  const bigLuck = biggest(turns, t => t.luckSwing);
  if (size(luck) === 'none' || size(luck) === 'a little') lines.push('Luck was roughly even.');
  else lines.push(`Luck ${luck > 0 ? 'was on their side' : 'went against them'} overall${bigLuck?.luck.length ? `, most of all on turn ${bigLuck.turn} (${bigLuck.luck[0].detail})` : ''}.`);

  const reads = a.summary[side].readBalance;
  if (size(reads) === 'a fair bit' || size(reads) === 'a lot') {
    lines.push(reads > 0 ? `The opponent's choices often played into ${name}'s hands.` : `The opponent made several strong calls that were hard for ${name} to see coming.`);
  }
  return lines;
}

function biggest(turns: TurnAnalysis[], f: (t: TurnAnalysis) => number | null): TurnAnalysis | undefined {
  return [...turns].filter(t => f(t) !== null).sort((x, y) => Math.abs(f(y)!) - Math.abs(f(x)!))[0];
}

// ---------------------------------------------------------------------------------------------
// Turn cards
// ---------------------------------------------------------------------------------------------

/**
 * Engine option labels in plain words. One slot: "Switch → Whimsicott" becomes "switch to Whimsicott".
 * A joint play names who does what: "Amoonguss: Protect + Incineroar: Switch → Rillaboom" becomes
 * "Amoonguss: Protect · Incineroar switches to Rillaboom".
 */
export function plainAction(label: string): string {
  const parts = label.split(' + ').map(part => {
    // "Species: action". Moves never contain ": ", so the last one splits off the actor.
    const cut = part.lastIndexOf(': ');
    const actor = cut > 0 ? part.slice(0, cut) : '';
    const what = cut > 0 ? part.slice(cut + 2) : part;
    const hidden = /^Hidden \((.*)\)$/.exec(what);
    if (hidden) return actor ? `${actor} couldn't move (${hidden[1]})` : `couldn't move (${hidden[1]})`;
    if (what.startsWith('Switch → ')) return actor ? `${actor} switches to ${what.slice(9)}` : `switch to ${what.slice(9)}`;
    let words = what;
    if (words.endsWith(' (spread)')) words = `${words.slice(0, -9)} (hits both)`;
    else if (words.includes(' → ally ')) words = words.replace(' → ally ', ' on ally ');
    else words = words.replace(' → ', ' into ');
    return actor ? `${actor}: ${words}` : words;
  });
  return parts.join(parts.some(p => p.includes(': ') || p.includes(' switches to ')) ? ' · ' : ' + ');
}

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** How an option compares to the best one, in words. */
export function gapWord(gap: number): string {
  if (gap <= 0.005) return 'best';
  if (gap <= 0.03) return 'about as good';
  if (gap <= 0.1) return 'a bit worse';
  if (gap <= 0.25) return 'worse';
  return 'much worse';
}

export function speedWords(s: { species: string; pFirst: number }): string {
  if (s.pFirst >= 0.95) return `${s.species} is faster`;
  if (s.pFirst <= 0.05) return `${s.species} is slower`;
  if (s.pFirst >= 0.4 && s.pFirst <= 0.6) return `${s.species} could go either way`;
  return `${s.species} ${s.pFirst > 0.5 ? 'is probably faster' : 'is probably slower'}`;
}

/** "Rillaboom: High Horsepower into Sneasler (60%) or Wood Hammer into Sneasler (13%)." */
export function foeSentence(f: FoeRead): { likely: string; did: string | null; surprise: boolean } {
  // Merge options that read the same (e.g. two targets that look alike because of Illusion).
  const merged = new Map<string, number>();
  for (const p of f.predicted) merged.set(plainAction(p.label), (merged.get(plainAction(p.label)) ?? 0) + p.p);
  const top = [...merged.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).filter(([, p], i) => i === 0 || p >= 0.15);
  const likely = `${f.species}: ${top.map(([text, p]) => `${text} (${Math.round(p * 100)}%)`).join(' or ') || 'hard to say'}.`;
  if (!f.actual) return { likely, did: null, surprise: false };
  // A Pokémon that fainted or was stopped before acting didn't choose anything surprising.
  const hidden = /^Hidden \((.*)\)$/.exec(f.actual);
  if (hidden) return { likely, did: `didn't get to move (${hidden[1]})`, surprise: false };
  const surprise = (merged.get(plainAction(f.actual)) ?? f.actualP ?? 0) < 0.1;
  return { likely, did: plainAction(f.actual), surprise };
}

/** The most likely attack into one of our Pokémon, e.g. " by Rillaboom's High Horsepower". */
function threatInto(t: TurnAnalysis, species: string): string {
  let best: { p: number; text: string } | null = null;
  for (const f of t.foes) {
    for (const p of f.predicted) {
      if (!p.label.endsWith(`→ ${species}`) && !p.label.endsWith('(spread)')) continue;
      if (!best || p.p > best.p) best = { p: p.p, text: ` by ${f.species}'s ${p.label.split(' → ')[0].replace(' (spread)', '')}` };
    }
  }
  return best && best.p >= 0.2 ? best.text : '';
}

const lostOf = (c: PlayCard, mine: boolean) => c.mons.filter(m => m.mine === mine).reduce((a, m) => a + m.mean, 0);

/** One plain reason the stronger play beats the chosen one, built only from the two cards. */
export function whyLine(t: TurnAnalysis): string | null {
  const { chosen, best } = t.cards ?? {};
  if (!chosen || !best || chosen.label === best.label) return null;
  const reasons: string[] = [];
  for (const m of chosen.mons.filter(x => x.mine && x.ko >= 0.5)) {
    const b = best.mons.find(x => x.key === m.key);
    if (!b) reasons.push(`it gets ${m.species} out before it's knocked out${threatInto(t, m.species)}`);
    else if (b.ko < 0.3) reasons.push(`it keeps ${m.species} from being knocked out${threatInto(t, m.species)}`);
  }
  for (const m of best.mons.filter(x => !x.mine && x.ko >= 0.5)) {
    const c = chosen.mons.find(x => x.key === m.key);
    if ((c?.ko ?? 0) < 0.3) reasons.push(`it's likely to knock out ${m.species}`);
  }
  if (reasons.length < 2) {
    const dealt = lostOf(best, false) - lostOf(chosen, false);
    const taken = lostOf(chosen, true) - lostOf(best, true);
    if (dealt >= 20) reasons.push(best.moves.some(m => m.action.endsWith('(spread)')) ? 'it hits both of them for more damage' : 'it does a lot more damage to them');
    else if (taken >= 20) reasons.push('you take a lot less damage');
  }
  if (!reasons.length) reasons.push('it holds up better against what they were likely to do');
  return capitalize(reasons.slice(0, 2).join(', and ')) + '.';
}

/** Why a good play was good, from its own card. */
export function goodLine(t: TurnAnalysis): string {
  const c = t.cards?.chosen ?? t.cards?.best;
  if (!c) return 'Nothing else did better with what you knew.';
  const kos = c.mons.filter(m => !m.mine && m.ko >= 0.5).map(m => m.species);
  const atRisk = c.mons.filter(m => m.mine && m.ko >= 0.5).map(m => m.species);
  if (kos.length) return `It's likely to knock out ${kos.join(' and ')}${atRisk.length ? `, even though ${atRisk.join(' and ')} is at risk` : ''}.`;
  if (!atRisk.length && lostOf(c, false) >= 30) return 'It does solid damage while keeping your Pokémon safe.';
  if (!atRisk.length) return 'It keeps your Pokémon safe from what they were likely to do.';
  return 'Nothing else did better with what you knew.';
}

/** The turns that mattered most for one player: biggest decision, read and luck swings. */
export function keyTurns(turns: TurnAnalysis[], n = 3): TurnAnalysis[] {
  const weight = (t: TurnAnalysis) => (t.regret ?? 0) * 1.5 + Math.abs(t.readSwing ?? 0) + Math.abs(t.luckSwing ?? 0);
  return [...turns].sort((a, b) => weight(b) - weight(a)).slice(0, n).sort((a, b) => a.turn - b.turn);
}

/** One line for a key-turn mini card. */
export function keyTurnLine(t: TurnAnalysis): string {
  if ((t.regret ?? 0) > 0.1 && !t.mixed) return `Stronger: ${plainAction(t.best)}.`;
  const luck = t.luckSwing ?? 0, read = t.readSwing ?? 0;
  if (Math.abs(luck) >= Math.abs(read) && t.luck.length) return `${t.luck[0].forYou ? 'Lucky' : 'Unlucky'}: ${t.luck[0].detail}.`;
  if (Math.abs(read) >= 0.05) return read > 0 ? 'Their choice played into your hands.' : 'They made a strong call you couldn\'t see coming.';
  return `You played ${plainAction(t.chosen)}.`;
}

// ---------------------------------------------------------------------------------------------
// Replay coach panel: "what you knew"
// ---------------------------------------------------------------------------------------------

/** "Their Rillaboom's High Horsepower KOs your Sneasler" / "Your Sneasler's Gunk Shot does 49–78% to their Farigiraf". */
export function hitSentence(h: KeyHit): string {
  const atk = h.mine ? `Your ${h.attacker}'s` : `Their ${h.attacker}'s`;
  const def = h.mine ? `their ${h.defender}` : `your ${h.defender}`;
  if (h.ko >= 0.9) return `${atk} ${h.move} KOs ${def}.`;
  if (h.ko >= 0.5) return `${atk} ${h.move} likely KOs ${def} (${Math.round(h.ko * 100)}%).`;
  if (h.ko >= 0.25) return `${atk} ${h.move} might KO ${def} (${Math.round(h.ko * 100)}%).`;
  return `${atk} ${h.move} does ${h.min}–${h.max}% to ${def}.`;
}

/** One line per of your active Pokémon: "Sneasler: faster than Mawile, slower than Rillaboom." */
export function speedLines(foes: FoeRead[]): string[] {
  const byMine = new Map<string, string[]>();
  for (const f of foes) {
    for (const s of f.speeds ?? []) {
      const word = s.pFirst >= 0.95 ? 'faster than' : s.pFirst <= 0.05 ? 'slower than' : s.pFirst >= 0.4 && s.pFirst <= 0.6 ? 'a speed tie-ish with' : s.pFirst > 0.5 ? 'probably faster than' : 'probably slower than';
      const part = `${word} ${f.species}`;
      const parts = byMine.get(s.species) ?? [];
      // Illusion can show two Pokémon under one name: say each comparison once.
      if (!parts.includes(part)) byMine.set(s.species, [...parts, part]);
    }
  }
  return [...byMine.entries()].map(([sp, parts]) => `${sp}: ${parts.join(', ')}.`);
}

/** "Rillaboom: Miracle Seed (89%)", or "(known)" once revealed. */
export function itemLines(foes: FoeRead[]): string[] {
  return foes.flatMap(f => {
    const [item, p] = f.belief.items[0] ?? [];
    if (!item || item === 'none') return [];
    return [`${f.species}: ${item}${p >= 0.99 ? ' (known)' : ` (${Math.round(p * 100)}%)`}`];
  });
}
