/**
 * Guided draft: given the Pokémon picked so far, rank who to add next and say why.
 *
 * Four reasons feed the score: how often a candidate is brought with the picks (usage teammate
 * data), which of the team's shared weaknesses it resists, which missing roles it fills, and
 * which top threats it checks (by typing). A small usage prior breaks ties. Everything is
 * computed from usage stats and the type chart, so it is instant and needs no AI.
 */
import { ABILITY_IMMUNITY, ALL_TYPES, effectiveness, toID, type Generation, type TypeName } from '../dex';
import type { UsageData, UsageMon } from '../usage';
import type { StatKey, TeamSet } from './paste';
import { ROLE_LABEL, usualRoles, type RoleId } from './roles';

export const MAX_MEGAS = 2;

export const baseOf = (name: string) => name.replace(/-Mega(-[XYZ])?$/, '');
export const isMega = (name: string) => /-Mega(-[XYZ])?$/.test(name);

export interface Reason { kind: 'partner' | 'cover' | 'role' | 'threat' | 'usage' | 'mega'; text: string }

export interface Suggestion {
  name: string;
  types: string[];
  usage: number;
  score: number;
  reasons: Reason[];
  /** Weaknesses the team would have after adding it, and which existing ones it fixes. */
  fixes: string[];
  adds: string[];
  roles: RoleId[];
}

export interface DraftSummary {
  picks: Array<{ name: string; types: string[]; roles: RoleId[]; usage: number }>;
  /** Attacking types that hit more of the team than it resists. */
  problems: string[];
  roles: RoleId[];
  missingRoles: RoleId[];
  /** Top meta Pokémon the team has trouble with (by typing). */
  threats: string[];
  megas: number;
}

interface Member { name: string; types: TypeName[]; ability?: string; attacks: TypeName[]; roles: RoleId[]; usage: number }

/** The usage entry for a pick: exact name first, then a forme of the same species. */
export function findUsage(usage: UsageData | null, name: string): UsageMon | undefined {
  if (!usage) return undefined;
  return usage.mons[name] ?? Object.values(usage.mons).find(m => toID(m.name) === toID(name))
    ?? (isMega(name) ? undefined : usage.ranking.map(r => usage.mons[r]).find(m => baseOf(m.name) === name));
}

function member(gen: Generation, usage: UsageData | null, name: string): Member | null {
  const sp = gen.species.get(toID(name));
  if (!sp) return null;
  const u = findUsage(usage, name);
  const types = sp.types as TypeName[];
  const attacks = new Set<TypeName>(types);
  for (const [m, p] of u?.moves ?? []) {
    if (p < 0.3) continue;
    const md = gen.moves.get(toID(m));
    if (md && md.category !== 'Status' && (md.basePower ?? 0) > 0) attacks.add(md.type as TypeName);
  }
  return {
    name: sp.name, types, ability: u?.abilities[0]?.[0] ?? Object.values(sp.abilities ?? {})[0],
    attacks: [...attacks], roles: u ? usualRoles(gen, u.moves, u.abilities) : [], usage: u?.usage ?? 0,
  };
}

function hitInto(gen: Generation, atk: TypeName, m: Member): number {
  if (ABILITY_IMMUNITY[m.ability ?? ''] === atk) return 0;
  return effectiveness(gen, atk, m.types);
}

/** Attacking types that hit more of these Pokémon super-effectively than resist them. */
function problemTypes(gen: Generation, team: Member[]): string[] {
  if (!team.length) return [];
  const need = team.length >= 3 ? 2 : 1;
  return ALL_TYPES.filter(t => {
    const mult = team.map(m => hitInto(gen, t, m));
    const weak = mult.filter(x => x > 1).length;
    const resist = mult.filter(x => x < 1).length;
    return weak >= need && weak > resist;
  });
}

function threatsTo(gen: Generation, usage: UsageData | null, team: Member[]): Member[] {
  if (!usage || !team.length) return [];
  const bases = new Set(team.map(m => baseOf(m.name)));
  const out: Member[] = [];
  for (const name of usage.ranking.slice(0, 12)) {
    if (bases.has(baseOf(name))) continue;
    const t = member(gen, usage, name);
    if (!t) continue;
    const hits = team.filter(m => t.types.some(s => hitInto(gen, s, m) > 1)).length;
    const answered = team.some(m => m.attacks.some(a => hitInto(gen, a, t) > 1));
    if (hits >= Math.ceil(team.length / 2) || !answered) out.push(t);
  }
  return out;
}

export function summarize(gen: Generation, usage: UsageData | null, names: string[]): DraftSummary {
  const team = names.map(n => member(gen, usage, n)).filter((m): m is Member => !!m);
  const roles = [...new Set(team.flatMap(m => m.roles))];
  return {
    picks: team.map(m => ({ name: m.name, types: m.types, roles: m.roles, usage: m.usage })),
    problems: problemTypes(gen, team),
    roles,
    missingRoles: (Object.keys(ROLE_LABEL) as RoleId[]).filter(r => !roles.includes(r)),
    threats: threatsTo(gen, usage, team).map(t => t.name),
    megas: team.filter(m => isMega(m.name)).length,
  };
}

const pct = (p: number) => `${Math.round(p * 100)}%`;

export function suggest(gen: Generation, usage: UsageData | null, names: string[], limit = 9): { summary: DraftSummary; suggestions: Suggestion[] } {
  const summary = summarize(gen, usage, names);
  if (!usage) return { summary, suggestions: [] };
  const team = names.map(n => member(gen, usage, n)).filter((m): m is Member => !!m);
  const bases = new Set(team.map(m => baseOf(m.name)));
  const threats = threatsTo(gen, usage, team);
  const pickUsage = team.map(m => findUsage(usage, m.name));

  const out: Suggestion[] = [];
  for (const name of usage.ranking.slice(0, 80)) {
    if (bases.has(baseOf(name))) continue; // species clause
    const c = member(gen, usage, name);
    if (!c) continue;
    const reasons: Array<Reason & { w: number }> = [];

    // Common partners: P(candidate | pick), averaged over the picks.
    let partner = 0;
    let bestPartner: [string, number] = ['', 0];
    pickUsage.forEach((u, i) => {
      const p = u?.teammates.find(([m]) => m === name)?.[1] ?? 0;
      partner += p / team.length;
      if (p > bestPartner[1]) bestPartner = [team[i].name, p];
    });
    if (bestPartner[1] >= 0.08) reasons.push({ kind: 'partner', text: `On ${pct(bestPartner[1])} of ${bestPartner[0]} teams`, w: bestPartner[1] * 2.5 });

    // Weaknesses it covers, and any it adds.
    const after = problemTypes(gen, [...team, c]);
    const fixes = summary.problems.filter(t => !after.includes(t));
    const adds = after.filter(t => !summary.problems.includes(t));
    const resists = summary.problems.filter(t => hitInto(gen, t as TypeName, c) < 1);
    if (resists.length) reasons.push({ kind: 'cover', text: `Resists ${resists.slice(0, 3).join(', ')}`, w: Math.min(3, resists.length) * 0.35 });

    // Roles the team is missing.
    const fills = c.roles.filter(r => summary.missingRoles.includes(r));
    if (team.length && fills.length) reasons.push({ kind: 'role', text: `Adds ${fills.map(r => ROLE_LABEL[r]).join(', ')}`, w: fills.length * 0.6 });

    // Top threats it checks by typing: hits them super-effectively and isn't weak to their STAB.
    const checks = threats.filter(t => baseOf(t.name) !== baseOf(c.name) && c.attacks.some(a => hitInto(gen, a, t) > 1) && !t.types.some(s => hitInto(gen, s, c) > 1));
    if (checks.length) reasons.push({ kind: 'threat', text: `Checks ${checks.slice(0, 2).map(t => t.name).join(', ')}`, w: checks.length * 0.5 });

    if (!team.length || !reasons.length) reasons.push({ kind: 'usage', text: `Used on ${pct(c.usage)} of teams`, w: 0 });

    // With nothing picked yet, the most used Pokémon simply come first.
    let score = !team.length ? c.usage
      : partner * 2.5 + Math.min(3, resists.length) * 0.35 + fills.length * 0.6 + Math.min(3, checks.length) * 0.5 + c.usage * 1.5 - adds.length * 0.3;
    if (isMega(name) && summary.megas >= MAX_MEGAS) {
      score -= 1;
      reasons.unshift({ kind: 'mega', text: `Mega number ${summary.megas + 1}: only one Mega Evolves per game`, w: 99 });
    }
    out.push({
      name, types: c.types, usage: c.usage, score, fixes, adds, roles: c.roles,
      reasons: reasons.sort((a, b) => b.w - a.w).slice(0, 3).map(({ kind, text }) => ({ kind, text })),
    });
  }
  out.sort((a, b) => b.score - a.score);
  return { summary, suggestions: out.slice(0, limit) };
}

const STAT_ORDER: StatKey[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];

/** Mega Stone → the species it belongs to. */
export function megaStones(gen: Generation): Map<string, string> {
  const out = new Map<string, string>();
  for (const it of gen.items) {
    const ms = (it as { megaStone?: Record<string, string> }).megaStone;
    if (ms) out.set(it.name, Object.keys(ms)[0]);
  }
  return out;
}

/**
 * Fill each pick with its most common set. Item Clause aware: when an item is already held, the
 * next most common one is used and a note says so. Megas are stored as the base species holding the stone.
 */
export function fillSets(gen: Generation, usage: UsageData | null, names: string[]): { team: TeamSet[]; notes: string[] } {
  const stones = megaStones(gen);
  const taken = new Set<string>();
  const notes: string[] = [];
  const team = names.map((name): TeamSet => {
    const sp = gen.species.get(toID(name));
    const species = baseOf(sp?.name ?? name);
    const u = findUsage(usage, name);
    if (!u) {
      return { species, ability: Object.values(sp?.abilities ?? {})[0], evs: {}, moves: [] };
    }
    const legal = u.items.map(([i]) => i).filter(i => i && (!stones.has(i) || stones.get(i) === species));
    const item = legal.find(i => !taken.has(i));
    if (item) taken.add(item);
    if (legal[0] && item !== legal[0]) notes.push(`${legal[0]} was already taken, so ${species} holds ${item ?? 'nothing'} (its next most common item).`);
    const spread = u.spreads[0];
    const evs: TeamSet['evs'] = {};
    spread?.evs.forEach((v, i) => { if (v) evs[STAT_ORDER[i]] = v; });
    return {
      species, item, ability: u.abilities[0]?.[0], nature: spread?.nature, evs,
      moves: u.moves.filter(([m]) => m).slice(0, 4).map(([m]) => m),
    };
  });
  return { team, notes };
}

