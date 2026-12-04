import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { parseReplay } from '../replay/parser';
import { analyzeBattle } from './analyze';
import { resolveFormat } from '../formats';
import { getUsage } from '../usage';

describe('analyzeBattle', () => {
  it('analyses a Champions replay turn by turn', async () => {
    const raw = JSON.parse(fs.readFileSync('' + (process.env.REPLAY ?? 'src/lib/__fixtures__/champions-regmd.json') + '', 'utf8'));
    const parsed = parseReplay(raw);
    const format = resolveFormat(parsed.formatId)!;
    const usage = await getUsage(format);
    expect(usage).not.toBeNull();
    const t0 = Date.now();
    const g = analyzeBattle(parsed, format, usage);
    console.log('ms', Date.now() - t0);
    for (const t of g.turns) {
      console.log(`T${t.turn} ${t.perspective} [${t.grade}] chose: ${t.chosen} (${t.chosenEV}) | best: ${t.best} (${t.bestEV}) | read ${t.readSwing} luck ${t.luckSwing} real ${t.realized}`);
      for (const f of t.foes) console.log(`   foe ${f.species}: ${f.predicted.slice(0,3).map(p => `${p.label} ${Math.round(p.p*100)}%`).join(', ')} | actual ${f.actual} (${f.actualP}) | items ${f.belief.items.map(i=>i.join(' ')).join(', ')} | ${f.speed} | ${f.belief.notes.join('; ')}`);
    }
    console.log(JSON.stringify(g.summary, null, 1));
    console.log(g.turns[2]?.facts);
    for (const t of g.turns.slice(0, 4)) for (const s of t.slots) console.log('T'+t.turn, t.perspective, s.species, s.grade, 'chosen', s.chosen, s.chosenEV, JSON.stringify(s.options));
    expect(g.turns.length).toBeGreaterThan(4);
  });
});
