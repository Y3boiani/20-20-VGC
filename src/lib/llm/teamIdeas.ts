/**
 * Team ideas for a format. The software picks the team: a beam search over the draft scorer,
 * synergy combos and archetypes (team/builder.ts) chooses all six, with sets from usage and
 * archetype-aware spreads. Gemini only explains the finished team (name, game plan, leads, each
 * member's job) from structured facts we hand it: the combos with their reasons, the archetype mix,
 * weak spots, threats, and how similar teams did in real replays. It never picks Pokémon.
 *
 * Without an AI key (or when Gemini fails), the app writes a plainer explanation itself, so the
 * feature still works.
 */
import type { VGCFormat } from '../formats';
import type { UsageData } from '../usage';
import { genFor, type Generation } from '../dex';
import { exportTeam, spreadText, type TeamSet } from '../team/paste';
import { analyzeTeam } from '../team/analysis';
import { ROLE_LABEL, usualRoles } from '../team/roles';
import { baseOf, findUsage } from '../team/draft';
import { loadRuleBook } from '../knowledge/ruleBook';
import { archetypeFromBrief, buildTeams, type BuiltPick, type BuiltTeam } from '../team/builder';
import { ARCHETYPE_BLURB, ARCHETYPE_LABEL, type ArchetypeId } from '../knowledge/archetypes';
import type { ReplayTeam } from '../ingest/replayStats';
import { checkPlan, type RawPlan, type TeamPlan } from '../team/plan';
import { generateJSON, llmConfigured, toLLMError } from './gemini';

export interface TeamIdea {
  name: string;
  style: string;
  summary: string;
  gamePlan: string;
  leads: Array<{ pair: [string, string]; when: string }>;
  roles: Record<string, string>;
  team: TeamSet[];
  paste: string;
  /** Set choices worth knowing (spreads tuned for the style, Item Clause swaps). */
  notes: string[];
  check: { strengths: string[]; warnings: string[]; threats: string[] };
  /** Why the builder picked each member. */
  picks: BuiltPick[];
  /** The combos the team is built on, with a one-line why. */
  combos: Array<{ title: string; why: string }>;
  /** How similar teams did in real replays, when we have them. */
  evidence?: string;
  /** Who wrote the name, plan and leads. */
  writtenBy: 'ai' | 'app';
  /** The player's plan this team was built from, and anything about it that couldn't be kept. */
  plan?: { summary: string; notes: string[] };
}

export interface IdeasRequest {
  brief?: string;
  /** Pokémon the player wants on the team (from the draft). */
  core?: string[];
  count?: number;
  /** The plan the player confirmed (checked again here). */
  plan?: RawPlan;
}

const pct = (p: number) => `${Math.round(p * 100)}%`;

/** Replay teams sharing at least four of these six, and how they did. */
export function similarTeams(teams: ReplayTeam[] | undefined, names: string[]): string | undefined {
  if (!teams?.length) return undefined;
  const mine = new Set(names.map(baseOf));
  const close = teams.filter(t => t.species.filter(s => mine.has(baseOf(s))).length >= 4);
  if (close.length < 3) return undefined;
  const decided = close.filter(t => t.won !== null);
  const wr = decided.length >= 5 ? `, and won ${pct(decided.filter(t => t.won).length / decided.length)} of ${decided.length} games` : '';
  return `${close.length} teams in our replay sample had at least four of these six${wr}.`;
}

/** The main style: the strongest named archetype with a real share, else Balance. */
function styleOf(b: BuiltTeam, want?: ArchetypeId): ArchetypeId {
  if (want) return want;
  return b.mix.find(m => m.id !== 'balance' && m.share >= 0.25)?.id ?? 'balance';
}

const SETS: Record<string, string> = { 'trick-room': 'Sets Trick Room', tailwind: 'Sets Tailwind', weather: 'Sets the weather', terrain: 'Sets the terrain', commander: 'Commander' };

/** The app's own explanation: built from combos, roles and the archetype, no AI. */
function plainIdea(gen: Generation, usage: UsageData, b: BuiltTeam, format: VGCFormat, want: ArchetypeId | undefined, evidence?: string, plan?: TeamPlan): TeamIdea {
  const style = styleOf(b, want);
  const species = (n: string) => b.team[b.names.indexOf(n)]?.species ?? baseOf(n);

  // Each member's job: what it sets up, else its usual roles, else attacker.
  const roles: Record<string, string> = {};
  b.names.forEach(n => {
    const setter = b.combos.find(c => c.members[0] === n && SETS[c.kind]);
    const u = findUsage(usage, n);
    const usual = u ? usualRoles(gen, u.moves, u.abilities).map(r => ROLE_LABEL[r]) : [];
    roles[species(n)] = setter ? SETS[setter.kind] : usual.length ? usual.slice(0, 2).join(', ') : 'Attacker';
  });

  // Leads: the strongest two-Pokémon plans (setter with a partner, Fake Out with a setter, ...).
  const leads: TeamIdea['leads'] = [];
  for (const c of b.combos) {
    if (leads.length >= 2 || c.kind === 'type-cover' || c.members.length < 2) continue;
    const pair: [string, string] = [species(c.members[0]), species(c.members[1])];
    if (leads.some(l => l.pair.includes(pair[0]) && l.pair.includes(pair[1]))) continue;
    leads.push({ pair, when: `${c.title}: ${c.why}` });
  }

  const label = ARCHETYPE_LABEL[style];
  const top = b.combos.filter(c => c.kind !== 'type-cover').slice(0, 2);
  return finish(format, usage, b, {
    name: `${species(b.names[0])} ${label}`,
    style: label,
    summary: `${ARCHETYPE_BLURB[style]}${top.length ? ` Built around ${top.map(c => c.title).join(' and ')}.` : ''}`,
    gamePlan: [
      plan?.summary ?? '',
      leads[0] ? `Open with ${leads[0].pair.join(' and ')}.` : '',
      top[0]?.why ?? '',
      b.threats.length ? `Be careful against ${b.threats.slice(0, 2).join(' and ')}.` : '',
    ].filter(Boolean).join(' '),
    leads, roles, writtenBy: 'app',
  }, evidence, plan);
}

function finish(format: VGCFormat, usage: UsageData, b: BuiltTeam, words: Pick<TeamIdea, 'name' | 'style' | 'summary' | 'gamePlan' | 'leads' | 'roles' | 'writtenBy'>, evidence?: string, plan?: TeamPlan): TeamIdea {
  const report = analyzeTeam(b.team, format, usage);
  return {
    ...words,
    team: b.team,
    paste: exportTeam(b.team),
    notes: b.notes,
    picks: b.picks,
    combos: b.combos.filter((c, i) => b.combos.findIndex(x => x.title === c.title) === i).slice(0, 6).map(c => ({ title: c.title, why: c.why })),
    evidence,
    ...(plan?.mons.length ? { plan: { summary: plan.summary, notes: plan.notes } } : {}),
    check: {
      strengths: report.findings.filter(f => f.level === 'good').slice(0, 3).map(f => f.text),
      warnings: report.findings.filter(f => f.level !== 'good').slice(0, 3).map(f => f.text),
      threats: report.threats.slice(0, 4).map(t => t.species),
    },
  };
}

// --- Gemini narration ---------------------------------------------------------------------

const SYSTEM = `You explain Pokémon VGC (doubles) teams to a player who may be new to the format.

The teams are already chosen and checked by our software. Do not add, remove or swap any Pokémon, item or move: explain the team you are given.
Use the facts provided (combos and why they work, archetype mix, weak spots, threats, replay results). Do not invent statistics.
Be concrete: always say which Pokémon does what ("Incineroar uses Fake Out on the faster foe while Farigiraf sets Trick Room"), never just "Protect + switch".
Plain, friendly language. Explain any term a newer player might not know in a few words. Keep each field short.`;

const SCHEMA = {
  type: 'object',
  required: ['teams'],
  properties: {
    teams: {
      type: 'array',
      items: {
        type: 'object',
        required: ['index', 'name', 'style', 'summary', 'gamePlan', 'leads', 'roles'],
        properties: {
          index: { type: 'integer', description: 'The team number you were given.' },
          name: { type: 'string', description: 'A short, memorable team name.' },
          style: { type: 'string', description: 'Two to four words, e.g. "Tailwind offense" or "Trick Room".' },
          summary: { type: 'string', description: 'One or two sentences: what the team does and why it works.' },
          gamePlan: { type: 'string', description: 'Two or three sentences on how a typical game goes, naming the Pokémon involved.' },
          leads: {
            type: 'array',
            description: 'Two or three opening pairs from this team.',
            items: {
              type: 'object', required: ['pair', 'when'],
              properties: {
                pair: { type: 'array', items: { type: 'string' }, description: 'Exactly two species from this team.' },
                when: { type: 'string', description: 'When to lead with this pair and what each does on turn one, in one sentence.' },
              },
            },
          },
          roles: {
            type: 'array',
            description: 'One entry per team member.',
            items: { type: 'object', required: ['species', 'role'], properties: { species: { type: 'string' }, role: { type: 'string', description: 'Its job in a few words.' } } },
          },
        },
      },
    },
  },
};

interface Narration { index: number; name: string; style: string; summary: string; gamePlan: string; leads: Array<{ pair: string[]; when: string }>; roles: Array<{ species: string; role: string }> }

/** Everything Gemini gets about one team: facts only, already computed. */
function factSheet(i: number, b: BuiltTeam, idea: TeamIdea): string {
  return [
    `Team ${i}:`,
    ...b.team.map(s => `- ${s.species}${s.item ? ` @ ${s.item}` : ''}; ${s.ability ?? ''}; ${s.moves.join(', ')}; ${spreadText(s)}`),
    `Archetype mix: ${b.mix.map(m => `${m.label} ${pct(m.share)}${m.why ? ` (${m.why})` : ''}`).join(', ')}`,
    b.combos.length ? `Combos:\n${b.combos.slice(0, 6).map(c => `  * ${c.title}: ${c.why}`).join('\n')}` : '',
    `Why each was picked:\n${b.picks.map(p => `  * ${p.name}: ${p.reasons.map(r => r.text).join('; ')}`).join('\n')}`,
    b.problems.length ? `Shared weak spots: ${b.problems.join(', ')}` : '',
    idea.check.threats.length ? `Meta threats to plan around: ${idea.check.threats.join(', ')}` : '',
    idea.evidence ? `Replays: ${idea.evidence}` : '',
  ].filter(Boolean).join('\n');
}

function mergeNarration(idea: TeamIdea, n: Narration | undefined): TeamIdea {
  if (!n) return idea;
  const onTeam = (s: string) => idea.team.find(t => t.species.toLowerCase() === baseOf(s.trim()).toLowerCase())?.species;
  const leads = (n.leads ?? [])
    .map(l => ({ pair: (l.pair ?? []).map(onTeam).filter((s): s is string => !!s), when: l.when }))
    .filter(l => l.pair.length === 2 && l.pair[0] !== l.pair[1])
    .map(l => ({ pair: [l.pair[0], l.pair[1]] as [string, string], when: l.when }));
  const roles = { ...idea.roles };
  for (const r of n.roles ?? []) { const s = onTeam(r.species); if (s && r.role) roles[s] = r.role; }
  return {
    ...idea,
    name: n.name || idea.name, style: n.style || idea.style, summary: n.summary || idea.summary, gamePlan: n.gamePlan || idea.gamePlan,
    leads: leads.length ? leads : idea.leads, roles, writtenBy: 'ai',
  };
}

export async function suggestTeams(format: VGCFormat, usage: UsageData, req: IdeasRequest, replayTeams?: ReplayTeam[]): Promise<{ ideas: TeamIdea[]; model: string | null; aiNote?: string }> {
  const gen = genFor(format);
  const count = Math.max(1, Math.min(3, req.count ?? 3));
  const core = (req.core ?? []).filter(Boolean).slice(0, 5);
  const brief = (req.brief ?? '').trim().slice(0, 600);
  const plan = req.plan ? await checkPlan(format, req.plan) : undefined;
  const want = plan?.style ?? archetypeFromBrief(brief);

  const book = await loadRuleBook(format).catch(() => undefined);
  const built = buildTeams(gen, usage, { core, archetype: want, results: count, book, plan });
  const plain = built.map(b => plainIdea(gen, usage, b, format, want, similarTeams(replayTeams, b.names), plan));
  if (!built.length || !llmConfigured()) return { ideas: plain, model: null };

  const prompt = [
    `Format: ${format.name} (Pokémon Champions: Stat Points instead of EVs, no Terastallization, one Mega Evolution per game).`,
    brief ? `What the player asked for (preferences only): """${brief}"""` : '',
    core.length ? `The player started from: ${core.join(', ')}.` : '',
    plan?.mons.length ? `The team is built on the player's own plan; explain it in their terms and keep it central: ${plan.summary || plan.mons.map(m => `${m.species}${m.moves.length ? ` with ${m.moves.join(', ')}` : ''}`).join('; ')}` : '',
    ...built.map((b, i) => factSheet(i, b, plain[i])),
    `Explain each of the ${built.length} team${built.length > 1 ? 's' : ''} above.`,
  ].filter(Boolean).join('\n\n');

  try {
    const { data, model } = await generateJSON<{ teams: Narration[] }>({ system: SYSTEM, prompt, schema: SCHEMA, temperature: 0.6 });
    const byIndex = new Map((data.teams ?? []).map((n, i) => [Number.isInteger(n.index) ? n.index : i, n]));
    return { ideas: plain.map((p, i) => mergeNarration(p, byIndex.get(i))), model };
  } catch (e) {
    return { ideas: plain, model: null, aiNote: `${toLLMError(e).message} Until then, the team below has the app's own summary.` };
  }
}
