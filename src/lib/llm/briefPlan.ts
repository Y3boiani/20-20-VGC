/**
 * Brief → plan. Gemini reads the player's idea ("Mega Staraptor + Whimsicott Tickle/Charm,
 * Staraptor max Speed and bulk, spams Close Combat") into a fixed-shape plan: the Pokémon it must
 * have, moves to pin, items, abilities, spread goals, a one-line plan and Pokémon to avoid. It only
 * writes down what the player asked for; the builder still picks everything else.
 *
 * Every plan is checked against the dex (`checkPlan`) before the player sees it. Without a key, or
 * when Gemini fails, the app reads the brief's words itself (`planFromText`).
 */
import type { VGCFormat } from '../formats';
import { ARCHETYPE_LABEL } from '../knowledge/archetypes';
import { checkPlan, planFromText, SPREAD_GOALS, type RawPlan, type TeamPlan } from '../team/plan';
import { generateJSON, llmConfigured, toLLMError } from './gemini';

const SYSTEM = `You read a Pokémon VGC (doubles) player's team idea and write it down as a structured plan.

Write down only what the player asked for or clearly implied. Do not add Pokémon, moves or items they did not mention: other software fills in the rest of the team.
- "Mega X" or X holding its Mega Stone: set mega true. If the Pokémon has two Megas (Charizard, Mewtwo), set megaForme to the one named ("Mega Charizard Y" = Y).
- A move named next to a Pokémon belongs to that Pokémon ("Whimsicott Tickle/Charm" = Whimsicott has Tickle and Charm). A move used on a partner still belongs to the Pokémon that uses it.
- Spread goals: max-speed, min-speed (for Trick Room), max-attack (its main attacking stat), physical-bulk, special-bulk, bulk (both). "Outspeed X" goes in outspeed.
- main: the one Pokémon the plan is built around (usually the attacker the others support).
- style: only if the player names a style (Trick Room, Tailwind, rain, ...).
- summary: the plan in one plain sentence, naming who does what.
Use official English names.`;

const SCHEMA = {
  type: 'object',
  required: ['mons', 'avoid', 'summary'],
  properties: {
    mons: {
      type: 'array',
      items: {
        type: 'object',
        required: ['species', 'moves', 'spread'],
        properties: {
          species: { type: 'string', description: 'Species name without "Mega", e.g. "Staraptor".' },
          mega: { type: 'boolean' },
          megaForme: { type: 'string', enum: ['X', 'Y'], description: 'Only for Pokémon with two Megas: which one the player named.' },
          item: { type: 'string', description: 'Only if the player named one.' },
          ability: { type: 'string', description: 'Only if the player named one.' },
          moves: { type: 'array', items: { type: 'string' } },
          spread: { type: 'array', items: { type: 'string', enum: [...SPREAD_GOALS] } },
          outspeed: { type: 'string', description: 'A Pokémon it should be faster than, if the player said so.' },
          main: { type: 'boolean' },
        },
      },
    },
    avoid: { type: 'array', items: { type: 'string' }, description: 'Pokémon the player does not want.' },
    style: { type: 'string', enum: Object.keys(ARCHETYPE_LABEL) },
    summary: { type: 'string' },
  },
};

/** "Charizard Mega Y", "Mega Charizard Y", "Charizardite Y" in the brief → Y for Charizard. */
export function megaFormeInBrief(text: string, species: string): 'X' | 'Y' | undefined {
  const name = species.replace(/-Mega.*$/i, '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Charizard's stones are "Charizardite X/Y"; Mewtwo's are "Mewtwonite X/Y".
  const re = new RegExp(`(?:\\bmega[\\s-]+${name}[\\s-]+|\\b${name}[\\s-]+mega[\\s-]+|\\b${name}n?ite\\s+)([xy])\\b`, 'i');
  return re.exec(text)?.[1].toUpperCase() as 'X' | 'Y' | undefined;
}

/** The player's own words decide X or Y; the AI only fills it in when they didn't say. */
function withMegaFormes(raw: RawPlan, text: string): RawPlan {
  return {
    ...raw,
    mons: raw.mons?.map(m => {
      if (!m?.species) return m;
      const base = m.species.replace(/-Mega.*$/i, '').replace(/^mega\s+/i, '').replace(/\s+[XY]$/i, '').trim();
      const forme = megaFormeInBrief(text, base) ?? m.megaForme;
      if (!forme || !/^[XY]$/i.test(forme)) return m;
      const up = forme.toUpperCase() as 'X' | 'Y';
      // A stone for the other forme loses to the player's words.
      const item = m.item && /ite\s+[XY]$/i.test(m.item.trim()) && !m.item.trim().toUpperCase().endsWith(up) ? undefined : m.item;
      return { ...m, species: base, mega: true, megaForme: up, item };
    }),
  };
}

export interface ReadBrief { plan: TeamPlan; by: 'ai' | 'app'; note?: string }

export async function readBrief(format: VGCFormat, brief: string): Promise<ReadBrief> {
  const text = brief.trim().slice(0, 600);
  if (!text) return { plan: await checkPlan(format, {}), by: 'app' };
  let note: string | undefined;
  if (llmConfigured()) {
    try {
      const { data } = await generateJSON<RawPlan>({
        system: SYSTEM,
        prompt: `Format: ${format.name} (Pokémon Champions: Stat Points instead of EVs, no Terastallization, one Mega Evolution per game).\n\nThe player's idea: """${text}"""`,
        schema: SCHEMA,
        temperature: 0.2,
        // The app can read the brief itself, so don't keep the player waiting on a busy free tier.
        timeoutMs: 15_000,
      });
      const plan = await checkPlan(format, withMegaFormes(data, text));
      if (plan.mons.length || !(await planFromText(format, text)).mons?.length) return { plan, by: 'ai' };
      note = 'AI found no Pokémon in your idea, so the app read it instead.';
    } catch (e) {
      note = `${toLLMError(e).message} The app read your idea itself instead.`;
    }
  }
  return { plan: await checkPlan(format, withMegaFormes(await planFromText(format, text), text)), by: 'app', note };
}
