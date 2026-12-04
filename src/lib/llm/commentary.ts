/**
 * Turns the engine's numbers into short coaching notes with Gemini.
 *
 * The model never sees the raw replay. It gets, per turn, only the pre-turn facts the engine
 * computed (beliefs, predicted opponent options, option values) plus a clearly separated
 * "outcome" block. The prompt forbids judging a decision by its outcome, so the prose stays as
 * hindsight-free as the numbers.
 */
import { generateJSON } from './gemini';
import type { GameAnalysis, TurnAnalysis } from '../engine/analyze';
import type { SideID } from '../replay/types';

export interface Commentary {
  overview: string;
  turns: Array<{ turn: number; note: string }>;
  takeaways: string[];
}

const SYSTEM = `You are an expert Pokémon VGC (doubles) coach reviewing a game for one player.

Hard rule — hindsight-free coaching:
- Judge every decision ONLY from the "decision" data: what the player could know before choosing (their own sets, the opponent's revealed info, usage-based beliefs, the predicted opponent options, and the engine's option values).
- The "outcome" data (what the opponent actually did, crits, misses, rolls) may be mentioned only to explain results, never as a reason a decision was good or bad. A good play that lost to a crit is still a good play. A bad play that got lucky is still a bad play.
- Never mention a Pokémon's move, item, ability or spread as something the player "should have known" unless it appears in the decision data.

Style: write like a friendly coach talking to a player, not like an engine. Plain words, short sentences. Name Pokémon, moves and targets. The engine's values are in "Pokémon-equivalents" (0.01 = 1% HP on an even board; KOs weigh extra): use them to decide what matters, but never print raw numbers, grades as codes, or terms like EV, regret or swing. Say "a big mistake", "a close call", "unlucky crit" instead. No filler, no generic advice. If the engine's verdict looks driven by a modelling limitation (noted in warnings or generic beliefs), say so briefly instead of repeating it.`;

function turnPayload(t: TurnAnalysis) {
  return {
    turn: t.turn,
    decision: {
      grade: t.grade,
      chosen: t.chosen,
      chosenValue: t.chosenEV,
      bestOption: t.best,
      bestValue: t.bestEV,
      regret: t.regret,
      alternatives: t.topJoint.slice(0, 4),
      perPokemon: t.slots.map(s => ({ mon: s.species, chosen: s.chosen, best: s.best, grade: s.grade, options: s.options.slice(0, 4) })),
      opponentModel: t.foes.map(f => ({
        mon: f.species, likelyActions: f.predicted.slice(0, 4), items: f.belief.items, spreads: f.belief.spreads.slice(0, 2),
        inferences: f.belief.notes, speed: f.speed,
      })),
      calcs: t.facts,
    },
    outcome: {
      opponentActual: t.foes.map(f => ({ mon: f.species, did: f.actual, modelProbability: f.actualP })),
      readSwing: t.readSwing,
      luckSwing: t.luckSwing,
      luckEvents: t.luck.map(l => `${l.detail}${l.forYou ? ' (in your favour)' : ' (against you)'}`),
    },
    warnings: t.warnings,
  };
}

export async function generateCommentary(game: GameAnalysis, side: SideID): Promise<Commentary> {
  const turns = game.turns.filter(t => t.perspective === side);
  const payload = {
    player: game.players[side],
    opponent: game.players[side === 'p1' ? 'p2' : 'p1'],
    format: game.formatName,
    result: game.winner ? (game.winner === side ? 'won' : 'lost') : 'unknown',
    summary: game.summary[side],
    turns: turns.map(turnPayload),
  };
  const { data } = await generateJSON<Commentary>({
    system: SYSTEM,
    prompt: `Review this game for ${payload.player}. Engine data:

${JSON.stringify(payload)}`,
    temperature: 0.3,
    schema: {
      type: 'object',
      required: ['overview', 'turns', 'takeaways'],
      properties: {
        overview: { type: 'string', description: '3-4 plain sentences on how the player played, keeping decision quality apart from luck.' },
        turns: {
          type: 'array',
          description: 'One note per turn worth talking about; skip routine turns.',
          items: {
            type: 'object', required: ['turn', 'note'],
            properties: { turn: { type: 'integer' }, note: { type: 'string', description: '1-2 plain sentences on this turn.' } },
          },
        },
        takeaways: { type: 'array', items: { type: 'string' }, description: '2-4 concrete lessons for next time.' },
      },
    },
  });
  return data;
}
