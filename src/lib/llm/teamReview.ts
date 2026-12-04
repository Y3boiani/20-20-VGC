/**
 * A plain-language read of a team, written by Gemini from the team report's own numbers
 * (typing, speed, damage calcs against the meta). It explains; it does not invent new calcs.
 */
import type { TeamReport } from '../team/analysis';
import type { TeamSet } from '../team/paste';
import { toID } from '../dex';
import { generateJSON } from './gemini';

export interface TeamReview {
  verdict: string;
  gamePlan: string;
  leads: Array<{ pair: [string, string]; why: string }>;
  watchOut: Array<{ threat: string; plan: string }>;
  tweaks: string[];
}

const SYSTEM = `You are a friendly, expert Pokémon VGC coach giving a player a quick read on their team.

Use only the report you are given: its typing chart, speed numbers, archetype tags, findings and damage calcs against the format's most used Pokémon. Do not make up damage numbers or claim things the report does not support.

Write for a player who may be new to competitive play: plain words, short sentences, no unexplained jargon, no raw tables. Be honest about weaknesses and specific about fixes (name Pokémon, moves or items).`;

const SCHEMA = {
  type: 'object',
  required: ['verdict', 'gamePlan', 'leads', 'watchOut', 'tweaks'],
  properties: {
    verdict: { type: 'string', description: 'One or two sentences: how good the team looks and why.' },
    gamePlan: { type: 'string', description: 'Two or three sentences on how to win with it.' },
    leads: {
      type: 'array', description: 'Two good opening pairs.',
      items: {
        type: 'object', required: ['pair', 'why'],
        properties: { pair: { type: 'array', items: { type: 'string' } }, why: { type: 'string' } },
      },
    },
    watchOut: {
      type: 'array', description: 'Up to three threats from the report and how to play around each.',
      items: { type: 'object', required: ['threat', 'plan'], properties: { threat: { type: 'string' }, plan: { type: 'string' } } },
    },
    tweaks: { type: 'array', items: { type: 'string' }, description: 'Up to three concrete changes worth trying.' },
  },
};

export async function reviewTeam(team: TeamSet[], report: TeamReport): Promise<TeamReview> {
  const payload = {
    format: report.format,
    team: team.map(s => ({ species: s.species, item: s.item, ability: s.ability, moves: s.moves, teraType: s.teraType })),
    archetype: report.archetype,
    findings: report.findings,
    speed: report.members.map(m => ({ species: m.species, speed: m.stats.spe, underTailwind: m.speed.tailwind })),
    sharedWeaknesses: report.defense.filter(r => r.weak >= 2).map(r => ({ type: r.type, weak: r.weak, resist: r.resist + r.immune })),
    coverageGaps: report.offenseGaps,
    threats: report.threats.map(t => ({ species: t.species, set: t.set, ourBestAnswer: t.answer, itsHitsOnUs: t.threatTo.filter(x => x.maxPct >= 50) })),
    partnerIdeas: report.suggestions.slice(0, 4),
  };
  const { data } = await generateJSON<TeamReview>({
    system: SYSTEM,
    prompt: `Give a quick coach's read on this team. Report:\n\n${JSON.stringify(payload)}`,
    schema: SCHEMA,
    temperature: 0.3,
  });

  // Keep only leads made of Pokémon that are actually on the team.
  const names = new Map(team.map(s => [toID(s.species), s.species]));
  const leads = (data.leads ?? [])
    .map(l => ({ pair: (l.pair ?? []).map(p => names.get(toID(p.replace(/-Mega.*$/, '')))).filter((p): p is string => !!p), why: l.why }))
    .filter(l => l.pair.length === 2 && l.pair[0] !== l.pair[1])
    .map(l => ({ pair: [l.pair[0], l.pair[1]] as [string, string], why: l.why }));
  return { ...data, leads, watchOut: (data.watchOut ?? []).slice(0, 3), tweaks: (data.tweaks ?? []).slice(0, 3) };
}
