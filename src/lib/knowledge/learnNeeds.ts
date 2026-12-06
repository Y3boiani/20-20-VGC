/**
 * Learning what moves, items and abilities need, from teams whose full sets are known (open team
 * sheets and tournament lists).
 *
 * The trap: species drag their partners along. Politoed sits on Gengar teams whatever moves it
 * runs, so "Perish Song appears with trapping" might only mean "Politoed appears with trapping".
 * So each species is its own stratum: within Politoed, are sets *with* the move more often on
 * trapping teams than sets *without* it? Those per-species tables are pooled with the
 * Mantel–Haenszel odds ratio and its chi-square test, so a pattern has to hold inside species,
 * across many of them, to count.
 *
 * "Team" means the four brought to the game when the replay shows it, else all six.
 */
import { NEEDS, NEED_LABEL, providesOf, type FeatureKind, type Need, type NeedRule, type SetLike } from './needs';
import type { SheetTeam } from '../ingest/replayStats';

export interface Observation { species: string; features: string[]; self: SetLike; mates: SetLike[] }

const feat = (kind: FeatureKind, name: string) => `${kind}:${name}`;
const unfeat = (f: string) => { const i = f.indexOf(':'); return { kind: f.slice(0, i) as FeatureKind, name: f.slice(i + 1) }; };

/** One observation per set, with the members it actually played alongside. */
export function observations(teams: SheetTeam[]): Observation[] {
  const out: Observation[] = [];
  for (const t of teams) {
    for (const s of t.sets) {
      const inGame = t.brought && t.brought.includes(s.species) ? t.sets.filter(x => t.brought!.includes(x.species)) : t.sets;
      out.push({
        species: s.species,
        features: [...s.moves.map(m => feat('move', m)), ...(s.item ? [feat('item', s.item)] : []), ...(s.ability ? [feat('ability', s.ability)] : [])],
        self: s,
        mates: inGame.filter(x => x !== s),
      });
    }
  }
  return out;
}

/** What the team provides around a set, not counting the feature itself (Rain Dance always "has" rain). */
function context(o: Observation, without?: string): Set<Need> {
  const out = new Set<Need>();
  for (const m of o.mates) for (const n of providesOf(m)) out.add(n);
  const self: SetLike = without
    ? (() => { const { kind, name } = unfeat(without); return { ...o.self, moves: kind === 'move' ? o.self.moves.filter(x => x !== name) : o.self.moves, ability: kind === 'ability' ? undefined : o.self.ability }; })()
    : o.self;
  for (const n of providesOf(self)) out.add(n);
  return out;
}

export interface MH { or: number; chi2: number; a: number; n: number; strata: number }

/** Mantel–Haenszel over species strata for "has feature" × "team provides one of tags". */
export function mantelHaenszel(obs: Observation[], f: string, tags: Need[]): MH {
  const bySpecies = new Map<string, Observation[]>();
  for (const o of obs) bySpecies.set(o.species, [...(bySpecies.get(o.species) ?? []), o]);
  let num = 0, den = 0, sumA = 0, sumE = 0, sumV = 0, aAll = 0, nAll = 0, strata = 0;
  for (const group of bySpecies.values()) {
    let a = 0, b = 0, c = 0, d = 0;
    for (const o of group) {
      const has = o.features.includes(f);
      const ctx = context(o, has ? f : undefined);
      const met = tags.some(t => ctx.has(t));
      if (has && met) a++; else if (has) b++; else if (met) c++; else d++;
    }
    const n = a + b + c + d;
    if (has0(a, b) || has0(c, d) || n < 2) { aAll += a; nAll += a + b; continue; } // no contrast inside this species
    strata++;
    num += (a * d) / n; den += (b * c) / n;
    sumA += a; sumE += ((a + b) * (a + c)) / n;
    sumV += ((a + b) * (c + d) * (a + c) * (b + d)) / (n * n * (n - 1));
    aAll += a; nAll += a + b;
  }
  const or = den ? num / den : num ? Infinity : 1;
  const chi2 = sumV ? Math.pow(Math.max(0, Math.abs(sumA - sumE) - 0.5), 2) / sumV : 0;
  return { or, chi2, a: aAll, n: nAll, strata };
}
const has0 = (x: number, y: number) => x + y === 0;

/** How often a feature's need is met where players actually run it (no species control needed: it's about the feature itself). */
export function metShare(obs: Observation[], f: string, tags: Need[]): { n: number; met: number } {
  let n = 0, met = 0;
  for (const o of obs) {
    if (!o.features.includes(f)) continue;
    n++;
    const ctx = context(o, f);
    if (tags.some(t => ctx.has(t))) met++;
  }
  return { n, met };
}

const CHI2_05 = 3.84, CHI2_001 = 10.83;

/** Rules found in the data: features that need (or clash with) something, inside species. */
export function learnRules(obs: Observation[], opt: { minUses?: number } = {}): NeedRule[] {
  const minUses = opt.minUses ?? 8;
  const counts = new Map<string, number>();
  for (const o of obs) for (const f of o.features) counts.set(f, (counts.get(f) ?? 0) + 1);
  const rules: NeedRule[] = [];
  for (const [f, uses] of counts) {
    if (uses < minUses) continue;
    const { kind, name } = unfeat(f);
    const needs: Need[] = [], clashes: Need[] = [];
    let strongest: { tag: Need; mh: MH } | null = null;
    for (const tag of NEEDS) {
      const mh = mantelHaenszel(obs, f, [tag]);
      if (mh.strata < 2 || mh.chi2 < CHI2_05) continue;
      if (mh.or >= 3 && mh.a >= minUses) { needs.push(tag); if (!strongest || mh.chi2 > strongest.mh.chi2) strongest = { tag, mh }; }
      if (mh.or <= 1 / 3) clashes.push(tag);
    }
    if (strongest) {
      // Only the strongest tag: things that travel with it (screens next to rain) would ride along otherwise.
      const tag = strongest.tag;
      const share = metShare(obs, f, [tag]);
      const rate = share.met / share.n;
      // A need players often ignore isn't a need, however strong the association.
      if (rate >= 0.8) {
        rules.push({
          kind, name, relation: 'needs', tags: [tag], source: 'data',
          // Strong (the feature gets dropped) only with plenty of evidence; otherwise it just ranks lower.
          strength: strongest.mh.chi2 >= CHI2_001 && share.n >= 20 && rate >= 0.9 ? 'strong' : 'soft',
          evidence: `On ${share.n} known sets, ${Math.round(100 * rate)}% had ${NEED_LABEL[tag]} alongside; within the same species it goes with it ${Number.isFinite(strongest.mh.or) ? `${strongest.mh.or.toFixed(1)}× as often` : 'every time'}.`,
        });
      }
    }
    // Learned clashes are left out for now: with a few hundred sets, "never seen together" is
    // mostly "both are rare". Clashes come from mechanics, overrides and data-checked AI tags.
    void clashes;
  }
  return rules;
}

export type Verdict = 'agrees' | 'contradicts' | 'untested';

/** Does the data back a rule (from Gemini or anywhere else)? */
export function checkRule(obs: Observation[], r: Pick<NeedRule, 'kind' | 'name' | 'relation' | 'tags'>): { verdict: Verdict; n: number; met: number } {
  const { n, met } = metShare(obs, feat(r.kind, r.name), r.tags);
  const share = n ? met / n : 0;
  if (r.relation === 'needs') return { n, met, verdict: n >= 10 && share < 0.5 ? 'contradicts' : n >= 5 && share >= 0.8 ? 'agrees' : 'untested' };
  if (r.relation === 'clashes') return { n, met, verdict: n >= 10 && share > 0.3 ? 'contradicts' : n >= 5 && share <= 0.05 ? 'agrees' : 'untested' };
  return { n, met, verdict: n >= 5 && share >= 0.5 ? 'agrees' : 'untested' };
}
