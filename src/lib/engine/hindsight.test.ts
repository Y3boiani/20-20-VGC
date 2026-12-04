/**
 * The core guarantee: what the analyzer believes about the opponent at turn N must not depend on
 * anything that happened at or after turn N. We analyse the full replay, then re-analyse a copy cut
 * off at the moment turn N's choices were locked in, and require identical opponent beliefs and
 * predictions.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { parseReplay } from '../replay/parser';
import { analyzeBattle } from './analyze';
import { resolveFormat } from '../formats';
import { getUsage } from '../usage';
import type { FullSet, SideID } from '../replay/types';

for (const file of ['src/lib/__fixtures__/champions-regmd.json', 'src/lib/__fixtures__/champions-regmd-commander.json']) {
  describe(`no hindsight leakage: ${file}`, () => {
    it('opponent beliefs at each turn ignore the future', async () => {
      if (!fs.existsSync(file)) return;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const full = parseReplay(raw);
      const format = resolveFormat(full.formatId)!;
      const usage = await getUsage(format);
      // Pin each player's own sets so only opponent knowledge can differ between the two runs.
      const teams: Partial<Record<SideID, FullSet[]>> = {
        p1: Object.values(full.ownSets.p1), p2: Object.values(full.ownSets.p2),
      };
      const fullA = analyzeBattle(full, format, usage, { teams });
      const lines: string[] = raw.log.split('\n');
      for (const t of full.turns) {
        const cut = lines.findIndex((l: string) => l === `|turn|${t.turn}`);
        const truncated = parseReplay({ ...raw, log: lines.slice(0, cut + 1).join('\n') });
        truncated.brought = full.brought; // a player knows which four they brought
        truncated.ownSets = full.ownSets;
        // The choices being locked in (incl. Mega/Tera) are the players' own, known at decision time.
        truncated.turns[truncated.turns.length - 1].actions = t.actions;
        const partial = analyzeBattle(truncated, format, usage, { teams });
        for (const side of ['p1', 'p2'] as SideID[]) {
          const a = fullA.turns.find(x => x.turn === t.turn && x.perspective === side);
          const b = partial.turns.find(x => x.turn === t.turn && x.perspective === side);
          expect(!!a).toBe(!!b);
          if (!a || !b) continue;
          expect(b.foes.map(f => ({ ...f, actual: null, actualP: null })))
            .toEqual(a.foes.map(f => ({ ...f, actual: null, actualP: null })));
          expect(b.topJoint).toEqual(a.topJoint);
          expect(b.bestEV).toEqual(a.bestEV);
        }
      }
    });
  });
}
