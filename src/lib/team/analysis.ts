/**
 * Team analysis: typing, speed tiers, archetype, and a damage-calc matchup against the format's
 * most-used Pokémon (each on its most common set). Pure: usage data is passed in.
 */
import type { Generation, SetSpec, StatID, TypeName } from '../dex';
import { abilitiesOf, fitOf, makeRuleBook, type FeatureKind, type RuleBook, type SetLike } from '../knowledge/needs';
import { ABILITY_IMMUNITY, ALL_TYPES, damage, effectiveness, genFor, makePokemon, toID, Field } from '../dex';
import { MAX_SP, MAX_SP_TOTAL, type VGCFormat } from '../formats';
import type { UsageData, UsageMon } from '../usage';
import { megaFormeFor } from '../engine/belief';
import type { TeamSet } from './paste';
import { ROLES, rolesOf, type RoleId } from './roles';
import { fieldClashes, findCombos, oftenPaired, type Combo, type PairStat } from '../knowledge/synergy';
import { archetypeMix, type ArchetypeShare } from '../knowledge/archetypes';

export interface MemberInfo {
  species: string;
  types: string[];
  stats: Record<StatID, number>;
  speed: { base: number; scarf: number; tailwind: number };
  item: string;
  ability: string;
  moves: string[];
  issues: string[];
}

export interface TypeRow { type: string; weak: number; resist: number; immune: number; perMember: number[] }

export interface MetaRow {
  species: string;
  usage: number;
  set: string;
  /** Best damage we deal to it: who, with what, % range, KO chance. */
  answer: { by: string; move: string; range: string; ko: number; avg: number } | null;
  /** Its best damage into each of our members (average %). */
  threatTo: Array<{ to: string; move: string; maxPct: number; ko: number }>;
  /** Each of our members' best hit on it (average %), in team order. */
  hitBy: Array<{ by: string; move: string; pct: number; ko: number }>;
  /** Its Speed on its most common spread. */
  spe: number;
  /** Members it likely OHKOs, members that likely OHKO it. */
  ohkos: number;
  ohkoedBy: number;
  score: number;
  speedVs: string;
}

export interface TeamReport {
  format: string;
  members: MemberInfo[];
  defense: TypeRow[];
  offenseGaps: string[];
  archetype: string[];
  meta: MetaRow[];
  threats: MetaRow[];
  findings: Array<{ level: 'good' | 'warn' | 'bad'; text: string }>;
  suggestions: Array<{ species: string; reason: string; score: number }>;
  /** Role checklist: each role and who covers it. */
  roles: Array<{ id: RoleId; label: string; hint: string; by: string[] }>;
  /** Each member's Speed against the meta's common Speeds. */
  speed: SpeedBench[];
  /** Mechanic-level combos with a one-line why (knowledge/synergy.ts). */
  combos: Combo[];
  /** Pairs players bring together far more than chance (co-usage lift). */
  pairs: PairStat[];
  /** Archetype mix, e.g. 70% Trick Room, 30% Balance. */
  mix: ArchetypeShare[];
}

export interface SpeedBench {
  species: string;
  spe: number;
  /** Share of the most used Pokémon (usage-weighted) it outspeeds, normally and in Tailwind. */
  beats: number;
  beatsTailwind: number;
  /** Share it moves before in Trick Room (they are faster than it). */
  beatsTrickRoom: number;
  /** The closest meta Pokémon just above and just below it. */
  above?: { species: string; spe: number };
  below?: { species: string; spe: number };
}

const SPEED_CONTROL: Record<string, string> = {
  Tailwind: 'Tailwind', 'Trick Room': 'Trick Room', 'Icy Wind': 'Icy Wind', Electroweb: 'Electroweb', 'Thunder Wave': 'Thunder Wave',
};
const WEATHER_ABIL: Record<string, string> = { Drought: 'Sun', Drizzle: 'Rain', 'Sand Stream': 'Sand', 'Snow Warning': 'Snow', 'Orichalcum Pulse': 'Sun' };
const TERRAIN_ABIL: Record<string, string> = { 'Electric Surge': 'Electric Terrain', 'Psychic Surge': 'Psychic Terrain', 'Grassy Surge': 'Grassy Terrain', 'Misty Surge': 'Misty Terrain', 'Hadron Engine': 'Electric Terrain' };

export function toSpec(s: TeamSet, gen: Generation, format: VGCFormat): SetSpec {
  let species = s.species;
  const mega = s.item ? megaFormeFor(gen, s.species.replace(/-Mega.*/, ''), s.item) : null;
  if (mega) species = mega;
  return { species, item: s.item, ability: s.ability, nature: s.nature, evs: s.evs as never, ivs: s.ivs as never, moves: s.moves, level: s.level ?? 50 };
}

export function usageSpec(u: UsageMon, format: VGCFormat, gen: Generation): SetSpec {
  const sp = u.spreads[0];
  const stats: StatID[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
  const evs: Partial<Record<StatID, number>> = {};
  sp?.evs.forEach((v, i) => { if (v) evs[stats[i]] = v; });
  const item = u.items[0]?.[0] ?? '';
  let species = u.name;
  if (!/-Mega/.test(species)) species = megaFormeFor(gen, species, item) ?? species;
  return {
    species, item, ability: u.abilities[0]?.[0], nature: sp?.nature ?? 'Hardy', evs,
    moves: u.moves.filter(([m]) => m).slice(0, 4).map(([m]) => m), level: 50,
  };
}

export function analyzeTeam(team: TeamSet[], format: VGCFormat, usage: UsageData | null, book: RuleBook = makeRuleBook()): TeamReport {
  const gen = genFor(format);
  const specs = team.map(s => toSpec(s, gen, format));
  const findings: TeamReport['findings'] = [];

  // --- members ---------------------------------------------------------------------------------
  const members: MemberInfo[] = specs.map((spec, i) => {
    const p = makePokemon(gen, spec);
    const issues: string[] = [];
    if (!p) issues.push(`${spec.species} is not in the ${format.name} data.`);
    const max = MAX_SP;
    const total = Object.values(team[i].evs).reduce((a, b) => a + (b ?? 0), 0);
    const cap = MAX_SP_TOTAL;
    if (total > cap) issues.push(`${total} Stat Points invested (max ${cap}).`);
    if (Object.values(team[i].evs).some(v => (v ?? 0) > max)) issues.push(`A stat exceeds ${max}.`);
    if (team[i].moves.length < 4) issues.push(`Only ${team[i].moves.length} moves.`);
    const stats = p ? (p.rawStats as Record<StatID, number>) : { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
    return {
      species: spec.species,
      types: p ? (p.types as string[]) : [],
      stats,
      speed: { base: stats.spe, scarf: Math.floor(stats.spe * 1.5), tailwind: stats.spe * 2 },
      item: spec.item ?? '', ability: spec.ability ?? '', moves: spec.moves ?? [],
      issues,
    };
  });
  const items = specs.map(s => s.item).filter(Boolean);
  const dupItems = items.filter((x, i) => items.indexOf(x) !== i);
  if (dupItems.length) findings.push({ level: 'bad', text: `Two Pokémon hold the same item (${[...new Set(dupItems)].join(', ')}), which isn't allowed.` });
  const megas = specs.filter(s => /-Mega/.test(s.species));
  if (megas.length > 1) findings.push({ level: 'warn', text: `${megas.length} Mega Stones: only one Pokémon can Mega Evolve per battle, so plan which one.` });

  // --- defensive typing ---------------------------------------------------------------------------
  const defense: TypeRow[] = ALL_TYPES.map(t => {
    const perMember = members.map((m, i) => {
      const imm = ABILITY_IMMUNITY[specs[i].ability ?? ''];
      if (imm === t) return 0;
      return effectiveness(gen, t, m.types as TypeName[]);
    });
    return {
      type: t, perMember,
      weak: perMember.filter(x => x > 1).length,
      resist: perMember.filter(x => x > 0 && x < 1).length,
      immune: perMember.filter(x => x === 0).length,
    };
  });
  for (const row of defense) {
    if (row.weak >= 3 && row.resist + row.immune <= 1) findings.push({ level: 'bad', text: `${row.weak} of your Pokémon are weak to ${row.type} attacks and ${row.resist + row.immune ? `only ${row.resist + row.immune}` : 'none'} resist them.` });
    else if (row.weak >= 3) findings.push({ level: 'warn', text: `${row.weak} of your Pokémon are weak to ${row.type} attacks.` });
  }

  // --- offensive coverage ------------------------------------------------------------------------
  const attackTypes = new Set<string>();
  specs.forEach(s => (s.moves ?? []).forEach(m => {
    const md = gen.moves.get(toID(m));
    if (md && md.category !== 'Status' && (md.basePower ?? 0) > 0) attackTypes.add(md.type);
  }));
  const offenseGaps: string[] = [];
  for (const def of ALL_TYPES) {
    const best = Math.max(0, ...[...attackTypes].map(a => effectiveness(gen, a as TypeName, [def])));
    if (best < 1) offenseGaps.push(def);
  }
  if (offenseGaps.length) findings.push({ level: 'warn', text: `Nothing on the team hits ${offenseGaps.join(', ')}-type Pokémon for normal damage or better.` });

  // --- archetype ----------------------------------------------------------------------------------
  const archetype: string[] = [];
  const allMoves = specs.flatMap(s => s.moves ?? []);
  const control = [...new Set(allMoves.filter(m => SPEED_CONTROL[m]))];
  if (control.length) archetype.push(`Speed control: ${control.join(', ')}`);
  else findings.push({ level: 'warn', text: 'No way to control speed (moves like Tailwind, Trick Room or Icy Wind), so faster teams will move first.' });
  const fakeOut = specs.filter(s => s.moves?.includes('Fake Out')).map(s => s.species);
  if (fakeOut.length) archetype.push(`Fake Out: ${fakeOut.join(', ')}`);
  const redirect = specs.filter(s => s.moves?.some(m => m === 'Follow Me' || m === 'Rage Powder')).map(s => s.species);
  if (redirect.length) archetype.push(`Redirection: ${redirect.join(', ')}`);
  const intim = specs.filter(s => s.ability === 'Intimidate').map(s => s.species);
  if (intim.length) archetype.push(`Intimidate: ${intim.join(', ')}`);
  for (const s of specs) {
    if (s.ability && WEATHER_ABIL[s.ability]) archetype.push(`${WEATHER_ABIL[s.ability]} (${s.species})`);
    if (s.ability && TERRAIN_ABIL[s.ability]) archetype.push(`${TERRAIN_ABIL[s.ability]} (${s.species})`);
  }
  const protects = specs.filter(s => s.moves?.some(m => ['Protect', 'Detect', 'Spiky Shield', "King's Shield", 'Silk Trap', 'Burning Bulwark', 'Baneful Bunker'].includes(m))).length;
  archetype.push(`Protect on ${protects} of ${specs.length}`);
  if (protects < Math.min(3, specs.length)) findings.push({ level: 'warn', text: `${protects ? `Only ${protects}` : 'None'} of your Pokémon ${protects === 1 ? 'has' : 'have'} Protect; most teams give it to four or more.` });
  if (control.includes('Trick Room')) {
    const slow = members.filter(m => m.speed.base < 70).length;
    archetype.push(`${slow} Trick Room abusers (≤ 69 Spe)`);
  }

  // --- meta matchup -------------------------------------------------------------------------------
  const meta: MetaRow[] = [];
  const field = new Field({ gameType: 'Doubles' });
  const ourMons = specs.map(s => makePokemon(gen, s));
  for (const name of (usage?.ranking ?? []).slice(0, 24)) {
    const u = usage!.mons[name];
    const spec = usageSpec(u, format, gen);
    const them = makePokemon(gen, spec);
    if (!them) continue;
    let answer: MetaRow['answer'] = null;
    let ohkoedBy = 0;
    const hitBy: MetaRow['hitBy'] = [];
    ourMons.forEach((ours, i) => {
      const best = { by: specs[i].species, move: '', pct: 0, ko: 0 };
      hitBy.push(best);
      if (!ours) return;
      let bestKO = 0;
      for (const m of specs[i].moves ?? []) {
        const d = damage(gen, ours, them, m, { field });
        if (!d || d.maxPct === 0) continue;
        bestKO = Math.max(bestKO, d.koChance);
        if (d.avgPct > best.pct) Object.assign(best, { move: m, pct: Math.round(d.avgPct), ko: d.koChance });
        if (!answer || d.avgPct > answer.avg) {
          answer = { by: specs[i].species, move: m, range: `${d.minPct.toFixed(0)}–${d.maxPct.toFixed(0)}%`, ko: d.koChance, avg: d.avgPct };
        }
      }
      if (bestKO >= 0.5) ohkoedBy++;
    });
    const threatTo: MetaRow['threatTo'] = [];
    let ohkos = 0;
    ourMons.forEach((ours, i) => {
      if (!ours) return;
      let top = { move: '', maxPct: 0, ko: 0 };
      for (const m of spec.moves ?? []) {
        const d = damage(gen, them, ours, m, { field });
        if (d && d.avgPct > top.maxPct) top = { move: m, maxPct: Math.round(d.avgPct), ko: d.koChance };
      }
      threatTo.push({ to: specs[i].species, ...top });
      if (top.ko >= 0.5) ohkos++;
    });
    const theirSpe = them.rawStats.spe;
    const faster = members.filter(m => m.speed.base > theirSpe).length;
    const twoHKOd = threatTo.filter(t => t.maxPct >= 50).length;
    meta.push({
      species: spec.species, usage: u.usage,
      set: `${spec.item || 'no item'} · ${spec.ability} · ${spec.nature} · ${(spec.moves ?? []).join(' / ')}`,
      answer, threatTo, hitBy, spe: theirSpe, ohkos, ohkoedBy,
      score: ohkos * 1 + twoHKOd * 0.4 - ohkoedBy * 0.9 - (answer && (answer as { ko: number }).ko > 0 ? 0.3 : 0),
      speedVs: `${theirSpe} Spe — ${faster}/${members.length} of yours are faster`,
    });
  }
  const threats = [...meta].sort((a, b) => b.score - a.score).filter(m => m.score > 0.8).slice(0, 5);
  for (const t of threats.slice(0, 3)) {
    findings.push({ level: t.score > 2 ? 'bad' : 'warn', text: `${t.species} (used on ${(t.usage * 100).toFixed(1)}% of teams) can likely knock out ${t.ohkos} of your Pokémon in one hit; ${t.ohkoedBy ? `${t.ohkoedBy} of yours can do the same to it` : 'nothing on your team can do that back'}.` });
  }
  const handled = meta.filter(m => m.score < -0.5).map(m => m.species).slice(0, 5);
  if (handled.length) findings.push({ level: 'good', text: `Handles ${handled.join(', ')} well.` });

  // --- suggestions: popular partners that check your top threats ----------------------------------
  const suggestions: TeamReport['suggestions'] = [];
  if (usage) {
    const ours = new Set(specs.map(s => toID(s.species.replace(/-Mega.*/, ''))));
    const teammateScore = new Map<string, number>();
    for (const s of specs) {
      const u = Object.values(usage.mons).find(m => toID(m.name) === toID(s.species) || toID(m.name).startsWith(toID(s.species.replace(/-Mega.*/, ''))));
      for (const [mate, p] of u?.teammates ?? []) teammateScore.set(mate, (teammateScore.get(mate) ?? 0) + p);
    }
    for (const name of usage.ranking.slice(0, 60)) {
      if (ours.has(toID(name.replace(/-Mega.*/, '')))) continue;
      const u = usage.mons[name];
      const spec = usageSpec(u, format, gen);
      const cand = makePokemon(gen, spec);
      if (!cand) continue;
      let handles = 0;
      const reasons: string[] = [];
      for (const t of threats) {
        const tu = usage.mons[t.species] ?? Object.values(usage.mons).find(m => toID(m.name) === toID(t.species));
        if (!tu) continue;
        const tspec = usageSpec(tu, format, gen);
        const tp = makePokemon(gen, tspec);
        if (!tp) continue;
        let dealt = 0, taken = 0;
        for (const m of spec.moves ?? []) dealt = Math.max(dealt, damage(gen, cand, tp, m, { field })?.avgPct ?? 0);
        for (const m of tspec.moves ?? []) taken = Math.max(taken, damage(gen, tp, cand, m, { field })?.avgPct ?? 0);
        if (dealt >= 50 && taken <= 45) { handles++; reasons.push(`beats ${t.species} (hits it for about ${Math.round(dealt)}%, takes about ${Math.round(taken)}%)`); }
      }
      const synergy = teammateScore.get(name) ?? 0;
      const score = handles * 1 + synergy * 0.8 + u.usage;
      if (handles || synergy > 0.4) {
        suggestions.push({ species: name, score, reason: [...reasons, synergy > 0.2 ? `often teamed with your Pokémon` : ''].filter(Boolean).join('; ') });
      }
    }
    suggestions.sort((a, b) => b.score - a.score);
  }

  // --- roles and speed benchmarks -----------------------------------------------------------------
  const roleBy = specs.map(s => rolesOf(gen, s.moves ?? [], abilitiesOf({ species: s.species, item: s.item, ability: s.ability, moves: [] })));
  const roles = ROLES.map(r => ({ ...r, by: specs.filter((_, i) => roleBy[i].includes(r.id)).map(s => s.species) }));
  const speed = speedBench(members, meta);

  // --- synergy and archetype -----------------------------------------------------------------------
  // A Mega plays with its forme's ability (Charizard @ Charizardite Y sets sun with Drought, not Blaze).
  const syn = specs.map(s => ({ species: s.species, ability: abilitiesOf({ species: s.species, item: s.item, ability: s.ability, moves: [] }).at(-1), moves: s.moves ?? [], item: s.item }));
  const combos = findCombos(gen, syn);
  const clash = fieldClashes(syn);
  if (clash) findings.push({ level: 'warn', text: clash });
  const pairs = oftenPaired(usage, specs.map(s => s.species));
  const mix = archetypeMix(gen, syn);

  members.forEach(m => m.issues.forEach(i => findings.push({ level: 'bad', text: `${m.species}: ${i}` })));
  // Sets that don't fit the rest of the team. Your choices are never changed, only flagged.
  const sets: SetLike[] = team.map(s => ({ species: s.species, ability: s.ability, item: s.item, moves: s.moves.filter(Boolean) }));
  const fitSeen = new Set<string>();
  team.forEach(s => {
    const parts: Array<[FeatureKind, string | undefined]> = [...s.moves.map(m => ['move', m] as [FeatureKind, string]), ['item', s.item], ['ability', s.ability]];
    for (const [kind, name] of parts) {
      if (!name) continue;
      const fit = fitOf(book, kind, name, sets);
      const text = fit.problem && `${s.species}: ${fit.problem}.`;
      if (text && !fitSeen.has(text)) { fitSeen.add(text); findings.push({ level: 'warn', text: fit.strong ? text : `${text} It may still be a deliberate choice.` }); }
    }
  });
  return { format: format.id, members, defense, offenseGaps, archetype, meta, threats, findings, suggestions: suggestions.slice(0, 6), roles, speed, combos, pairs, mix };
}

/** Where each member sits against the meta's Speeds (usage-weighted; ties count as half). */
export function speedBench(members: Array<{ species: string; speed: { base: number } }>, meta: Array<{ species: string; usage: number; spe: number }>): SpeedBench[] {
  const total = meta.reduce((a, m) => a + m.usage, 0) || 1;
  const share = (f: (m: { spe: number }) => number) => meta.reduce((a, m) => a + m.usage * f(m), 0) / total;
  const cmp = (a: number, b: number) => (a > b ? 1 : a === b ? 0.5 : 0);
  return members.map(mem => {
    const spe = mem.speed.base;
    const above = meta.filter(m => m.spe > spe).sort((a, b) => a.spe - b.spe)[0];
    const below = meta.filter(m => m.spe < spe).sort((a, b) => b.spe - a.spe)[0];
    return {
      species: mem.species, spe,
      beats: share(m => cmp(spe, m.spe)),
      beatsTailwind: share(m => cmp(spe * 2, m.spe)),
      beatsTrickRoom: share(m => cmp(m.spe, spe)),
      above: above && { species: above.species, spe: above.spe },
      below: below && { species: below.species, spe: below.spe },
    };
  });
}
