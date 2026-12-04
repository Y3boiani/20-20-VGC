import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { parseReplay } from './parser';
import { applyEvent, boardFrom, turnFeed } from './feed';

describe('turnFeed', () => {
  const raw = JSON.parse(fs.readFileSync('src/lib/__fixtures__/champions-regmd.json', 'utf8'));
  const parsed = parseReplay(raw);

  it('turns protocol lines into plain sentences from one seat', () => {
    const t = parsed.turns[0];
    const feed = turnFeed(t.log, boardFrom(t.before), 'p1');
    expect(feed.length).toBeGreaterThan(2);
    for (const e of feed) expect(e.text).not.toMatch(/\|/);
    expect(feed.some(e => / used /.test(e.text))).toBe(true);
    // Their Pokémon are named the game's way.
    expect(feed.some(e => e.text.includes('opposing'))).toBe(true);
  });

  it('replaying the feed reproduces the HP and KOs at the end of every turn', () => {
    // Illusion can put two Pokémon with the same nickname (and so the same key) on the field at
    // once; those can't be told apart from the log, so leave them out.
    const disguised = new Set<string>();
    for (const t of parsed.turns) for (const side of ['p1', 'p2'] as const) {
      const [a, b] = t.before.sides[side].active;
      if (a && a === b) disguised.add(a);
    }
    for (const l of (raw.log as string).split('\n')) if (l.startsWith('|replace|')) disguised.add(l.split('|')[2].replace(/^(p[12])[ab]: /, '$1:'));
    let checked = 0;
    for (const t of parsed.turns) {
      if (!t.after) continue;
      const start = boardFrom(t.before);
      const end = turnFeed(t.log, start, 'p1').reduce(applyEvent, start);
      for (const side of ['p1', 'p2'] as const) {
        for (const m of Object.values(t.after.sides[side].mons)) {
          const b = end.mons[m.key];
          if (!b || disguised.has(m.key)) continue;
          expect(b.fainted || b.hp === 0).toBe(m.fainted);
          if (!m.fainted) expect(Math.abs(b.hp - m.hpPct)).toBeLessThanOrEqual(1);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
  });
});
