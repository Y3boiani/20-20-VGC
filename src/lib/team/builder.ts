/**
 * The software builds whole teams. A beam search grows teams one pick at a time from the player's
 * core (or nothing), keeping the best few partial teams at each step. Each step is scored by the
 * guided draft (partners by lift, mechanic combos, weaknesses covered, roles filled, threats
 * checked, Mega and weather clashes), plus a pull toward a wanted archetype. Finished teams get a
 * whole-team score (combo strength, archetype coherence, shared weaknesses, missing roles, threats
 * left unanswered), and the top few that differ by at least two Pokémon are returned with the
 * reasons each pick was made. Deterministic: same data and options, same teams.
 */
import { toID, type Generation, type StatID } from '../dex';
import type { Spread, UsageData } from '../usage';
import type { TeamSet } from './paste';
import { chooseSets } from './sets';
import type { RuleBook } from '../knowledge/needs';
import { baseOf, findUsage, spreadEVs, suggest, summarize, type Reason } from './draft';
import { findCombos, type Combo, type SynergyMon } from '../knowledge/synergy';
import { ARCHETYPE_LABEL, archetypeMix, type ArchetypeId, type ArchetypeShare } from '../knowledge/archetypes';
import { genericSpreads } from '../engine/belief';

export interface BuildOptions {
  /** Pokémon the team must include (kept in order). */
  core?: string[];
  /** Style to lean toward. */
  archetype?: ArchetypeId;
  /** What moves and items need (knowledge/ruleBook.ts); mechanics only when left out. */
  book?: RuleBook;
  /** Partial teams kept per step. */
  beam?: number;
  /** Candidates tried per partial team. */
  branch?: number;
  /** Teams returned. */
  results?: number;
}

export interface BuiltPick { name: string; reasons: Reason[] }

export interface BuiltTeam {
  /** Usage names (Megas as "X-Mega"), core first, then in pick order. */
  names: string[];
  score: number;
  picks: BuiltPick[];
  mix: ArchetypeShare[];
  combos: Combo[];
  /** Attacking types that hit several members, roles nobody covers, top threats left unanswered. */
  problems: string[];
  missingRoles: string[];
  threats: string[];
  team: TeamSet[];
  /** Spread and item choices worth knowing about. */
  notes: string[];
}

/** Words in a player's brief that name an archetype. */
const ARCHETYPE_WORDS: Array<[RegExp, ArchetypeId]> = [
  [/\b(trick ?room|tr)\b/i, 'trick-room'], [/\btail ?wind\b/i, 'tailwind'], [/\b(sun|drought)\b/i, 'sun'],
  [/\b(rain|drizzle)\b/i, 'rain'], [/\bsand\b/i, 'sand'], [/\b(snow|hail)\b/i, 'snow'],
  [/\bpsychic terrain\b/i, 'psychic-terrain'], [/\belectric terrain\b/i, 'electric-terrain'], [/\bgrassy terrain\b/i, 'grassy-terrain'],
  [/\bcommander\b/i, 'commander'], [/\bperish\b/i, 'perish'], [/\b(balance|balanced|goodstuffs?)\b/i, 'balance'],
];

/** The archetype a free-text brief asks for, if any ("Trick Room, easy to pilot" → trick-room). */
export function archetypeFromBrief(brief: string): ArchetypeId | undefined {
  return ARCHETYPE_WORDS.find(([re]) => re.test(brief))?.[1];
}

function synergyMon(usage: UsageData | null, name: string): SynergyMon {
  const u = findUsage(usage, name);
  return { species: name, ability: u?.abilities[0]?.[0], moves: (u?.moves ?? []).filter(([m, p]) => m && p >= 0.3).map(([m]) => m) };
}

const shareOf = (mix: ArchetypeShare[], id: ArchetypeId) => mix.find(m => m.id === id)?.share ?? 0;

interface State { names: string[]; score: number; picks: BuiltPick[] }

/** Whole-team score for a finished six (or as many as could be found). */
function finalScore(gen: Generation, usage: UsageData, names: string[], want?: ArchetypeId) {
  const mons = names.map(n => synergyMon(usage, n));
  const combos = findCombos(gen, mons);
  const mix = archetypeMix(gen, mons);
  const sum = summarize(gen, usage, names);
  const top = mix.find(m => m.id !== 'balance');
  // A team that commits to one plan beats one that dabbles in three.
  const coherence = want && want !== 'balance' ? shareOf(mix, want) * 3 : (top?.share ?? 0) * 1.5 + shareOf(mix, 'balance') * 0.5;
  const combo = Math.min(4, combos.reduce((a, c) => a + c.strength * 0.3, 0));
  const score = combo + coherence - sum.problems.length * 0.5 - sum.missingRoles.length * 0.35 - sum.threats.length * 0.4
    - Math.max(0, sum.megas - 2) * 2;
  return { score, combos, mix, sum };
}

/** Beam search for whole teams. Returns up to `results` teams, best first. */
export function buildTeams(gen: Generation, usage: UsageData, opt: BuildOptions = {}): BuiltTeam[] {
  const beam = opt.beam ?? 6;
  const branch = opt.branch ?? 6;
  const results = opt.results ?? 3;
  const want = opt.archetype;

  // The core, cleaned up: known species, one per species.
  const core: string[] = [];
  for (const raw of opt.core ?? []) {
    const name = findUsage(usage, raw)?.name ?? gen.species.get(toID(raw))?.name;
    if (name && !core.some(c => baseOf(c) === baseOf(name)) && core.length < 6) core.push(name);
  }

  let states: State[] = [{ names: core, score: 0, picks: core.map(name => ({ name, reasons: [{ kind: 'usage', text: 'Your pick' }] })) }];
  while (states.some(s => s.names.length < 6)) {
    const next = new Map<string, State>();
    for (const s of states) {
      if (s.names.length >= 6) { next.set([...s.names].sort().join('|'), s); continue; }
      const { suggestions } = suggest(gen, usage, s.names, branch * 2);
      const before = want ? shareOf(archetypeMix(gen, s.names.map(n => synergyMon(usage, n))), want) : 0;
      const ranked = suggestions.map(c => {
        let score = c.score;
        const reasons = [...c.reasons];
        if (want) {
          const after = shareOf(archetypeMix(gen, [...s.names, c.name].map(n => synergyMon(usage, n))), want);
          const gain = after - before;
          // With nothing picked yet, usage alone decides, so the style has to pull harder.
          score += gain * (s.names.length ? 4 : 10);
          if (gain >= 0.05 && want !== 'balance') reasons.unshift({ kind: 'synergy', text: `Fits ${ARCHETYPE_LABEL[want]}` });
        }
        return { c, score, reasons: reasons.slice(0, 3) };
      }).sort((a, b) => b.score - a.score).slice(0, branch);
      for (const r of ranked) {
        const names = [...s.names, r.c.name];
        const key = [...names].sort().join('|');
        const st: State = { names, score: s.score + r.score, picks: [...s.picks, { name: r.c.name, reasons: r.reasons }] };
        const old = next.get(key);
        if (!old || old.score < st.score) next.set(key, st);
      }
    }
    if (!next.size) break;
    const grown = [...next.values()];
    // Nothing could be added anywhere (tiny usage data): stop rather than loop.
    if (grown.every(g => states.some(s => s.names.length === g.names.length && s.names.every((n, i) => n === g.names[i])))) break;
    states = grown.sort((a, b) => b.score - a.score).slice(0, beam * 2);
    // Keep the beam varied: at most two partial teams per shared first non-core pick.
    const seen = new Map<string, number>();
    states = states.filter(st => {
      const k = st.names[core.length] ?? '';
      seen.set(k, (seen.get(k) ?? 0) + 1);
      return seen.get(k)! <= 2;
    }).slice(0, beam);
  }

  const finished = states.map(s => {
    const f = finalScore(gen, usage, s.names, want);
    return { s, f, total: s.score / Math.max(1, s.names.length - core.length) + f.score };
  }).sort((a, b) => b.total - a.total || a.s.names.join().localeCompare(b.s.names.join()));

  // Return teams that differ by at least two Pokémon.
  const out: BuiltTeam[] = [];
  for (const { s, f, total } of finished) {
    if (out.length >= results) break;
    if (out.some(o => s.names.filter(n => !o.names.includes(n)).length < 2)) continue;
    const arch = want ?? f.mix.find(m => m.id !== 'balance' && m.share >= 0.25)?.id;
    const { team, notes } = chooseSets(gen, usage, s.names, { book: opt.book });
    notes.push(...tuneSpreads(gen, usage, team, s.names, arch));
    out.push({
      names: s.names, score: Math.round(total * 100) / 100, picks: s.picks, mix: f.mix, combos: f.combos,
      problems: f.sum.problems, missingRoles: f.sum.missingRoles, threats: f.sum.threats, team, notes,
    });
  }
  return out;
}

// --- Archetype-aware spreads -------------------------------------------------------------

const STATS: StatID[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
/** Natures that lower Speed, by the stat they raise. */
const SLOW_NATURE: Partial<Record<StatID, string>> = { atk: 'Brave', spa: 'Quiet', def: 'Relaxed', spd: 'Sassy' };

function natureOf(gen: Generation, name?: string): { plus?: StatID; minus?: StatID } {
  const n = name ? (gen.natures.get(toID(name)) as { plus?: StatID; minus?: StatID } | undefined) : undefined;
  return { plus: n?.plus, minus: n?.minus };
}

/** Physical attacker? From the set's moves, else its better attacking stat. */
function physical(gen: Generation, s: TeamSet): boolean {
  let phys = 0, spec = 0;
  for (const m of s.moves) {
    const md = gen.moves.get(toID(m));
    if (md?.category === 'Physical') phys++;
    if (md?.category === 'Special') spec++;
  }
  if (phys !== spec) return phys > spec;
  const sp = gen.species.get(toID(s.species));
  return (sp?.baseStats.atk ?? 0) >= (sp?.baseStats.spa ?? 0);
}

/**
 * Trick Room teams want their slow members at minimum Speed (a −Speed nature, no Speed points);
 * Tailwind teams want their attackers at full Speed. Prefer a real usage spread that already does
 * this; otherwise move the Speed points and swap the nature. Returns notes for what changed.
 */
export function tuneSpreads(gen: Generation, usage: UsageData | null, team: TeamSet[], names: string[], arch?: ArchetypeId): string[] {
  if (arch !== 'trick-room' && arch !== 'tailwind') return [];
  const notes: string[] = [];
  team.forEach((s, i) => {
    const sp = gen.species.get(toID(names[i] ?? s.species));
    const base = sp?.baseStats.spe ?? 80;
    const u = findUsage(usage, names[i] ?? s.species);
    const spreads: Spread[] = (u?.spreads.length ? u.spreads : genericSpreads(gen, s.species, undefined, s.moves)).filter(x => x.p >= 0.03 || x === u?.spreads[0]);
    const setsTR = s.moves.includes('Trick Room');
    if (arch === 'trick-room' && (base <= 70 || setsTR)) {
      const slow = (x: Spread) => x.evs[5] === 0 && natureOf(gen, x.nature).minus === 'spe';
      if (s.nature && natureOf(gen, s.nature).minus === 'spe' && !s.evs.spe) return;
      const found = spreads.find(slow);
      if (found) {
        s.nature = found.nature; s.evs = spreadEVs(found.evs);
        notes.push(`${s.species} uses a minimum-Speed spread (${found.nature}, 0 Speed) for Trick Room.`);
        return;
      }
      const evs = { ...s.evs };
      const moved = evs.spe ?? 0;
      delete evs.spe;
      if (moved) evs.hp = Math.min(32, (evs.hp ?? 0) + moved);
      const total = STATS.reduce((a, k) => a + (evs[k] ?? 0), 0);
      if (total < 66) { const k: StatID = physical(gen, s) ? 'def' : 'spd'; evs[k] = Math.min(32, (evs[k] ?? 0) + 66 - total); }
      const plus = natureOf(gen, s.nature).plus;
      const nature = SLOW_NATURE[plus && plus !== 'spe' ? plus : physical(gen, s) ? 'atk' : 'spa']!;
      s.nature = nature; s.evs = evs;
      notes.push(moved
        ? `${s.species}: Speed points moved to bulk and a ${nature} nature for Trick Room; check the numbers fit your plan.`
        : `${s.species} gets a ${nature} nature (lower Speed) for Trick Room.`);
    } else if (arch === 'tailwind' && base >= 60 && base <= 115 && !setsTR) {
      const atk = physical(gen, s) ? 'atk' : 'spa';
      if (s.evs[atk] === undefined && !s.evs.spe) return; // a support set: leave it
      if ((s.evs.spe ?? 0) >= 30) return;
      const found = spreads.filter(x => x.evs[5] >= 30).sort((a, b) => b.p - a.p)[0];
      if (found) {
        s.nature = found.nature; s.evs = spreadEVs(found.evs);
        notes.push(`${s.species} uses a full-Speed spread (${found.nature}) to make the most of Tailwind.`);
        return;
      }
      const evs: TeamSet['evs'] = { hp: 2, [atk]: 32, spe: 32 };
      const minus = natureOf(gen, s.nature).minus;
      if (minus === 'spe' || !s.nature) s.nature = atk === 'atk' ? 'Adamant' : 'Modest';
      s.evs = evs;
      notes.push(`${s.species}: switched to a full-Speed attacking spread for Tailwind.`);
    }
  });
  return notes;
}
