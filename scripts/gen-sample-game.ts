/**
 * Writes src/lib/sampleGame.json: one real ladder game, analysed by the engine, cut down to what
 * the home page shows. Re-run after engine changes: npx tsx scripts/gen-sample-game.ts
 */
import fs from 'fs';
import { parseReplay } from '../src/lib/replay/parser';
import { analyzeBattle } from '../src/lib/engine/analyze';
import { resolveFormat } from '../src/lib/formats';
import { getUsage } from '../src/lib/usage';
import { effect, foeSentence, goodLine, plainAction, whyLine } from '../src/lib/plain';

const FILE = 'src/lib/__fixtures__/champions-regmd-commander.json';
const SIDE = 'p2' as const;

(async () => {
  const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const parsed = parseReplay(raw);
  const format = resolveFormat(parsed.formatId)!;
  const g = analyzeBattle(parsed, format, await getUsage(format), { perspectives: [SIDE] });
  const s = g.summary[SIDE];
  const turns = g.turns.map(t => ({
    turn: t.turn,
    grade: t.grade,
    chosen: t.chosen,
    readSwing: t.readSwing,
    luckSwing: t.luckSwing,
    you: plainAction(t.chosen),
    better: t.best !== t.chosen && (t.regret ?? 0) > 0.1 && !t.mixed ? plainAction(t.best) : null,
    why: (t.regret ?? 0) > 0.1 && !t.mixed ? whyLine(t) : goodLine(t),
    mine: t.slots.map(x => x.species),
    foes: t.foes.map(f => ({ species: f.species, did: foeSentence(f).did })),
    /** The engine had no choice of yours to grade (every Pokémon was knocked out or flinched first). */
    hidden: !t.slots.some(x => !/Hidden/.test(x.chosen)),
    read: effect(t.readSwing).text,
    luck: t.luck.length ? `${t.luck[0].detail}.` : null,
    luckEffect: effect(t.luckSwing).text,
  }));
  const out = {
    replay: raw.id, side: SIDE, format: format.short,
    best: s.grades.Best, graded: turns.length, luckBalance: s.luckBalance, won: false,
    turns,
  };
  fs.writeFileSync('src/lib/sampleGame.json', JSON.stringify(out, null, 1) + '\n');
  console.log(`wrote ${turns.length} turns; best ${s.grades.Best}, luck ${s.luckBalance}`);
})();
