/**
 * Fits the engine's tunable numbers to real games and writes them to src/lib/engine/fitted.json.
 *
 *   npx tsx scripts/calibrate.ts [--format <id>] [--n 200] [--dry]
 *
 * 1. Downloads public replays of the format from replay.pokemonshowdown.com into data/replays/
 *    (cached; re-runs only fetch what is missing).
 * 2. Splits them 80/20 by replay id; everything is fitted on the 80% and scored on the 20%.
 * 3. Fits, in order:
 *    - a win-probability model (logistic regression on board features) — the value scale;
 *    - the belief-update floor ε, scored on items that got revealed later in the game;
 *    - the opponent model (softmax sharpness, KO weight, Protect habits, Fake Out), scored on
 *      what players actually clicked;
 *    - the blend between that population model and game-theory (QRE) play.
 * 4. Prints before/after held-out scores and writes the fitted values (unless --dry).
 *
 * Using later reveals and final results as *labels* is fine: they score the model on other games,
 * never feed the analysis of the game being graded.
 */
import fs from 'fs';
import path from 'path';
import { CURRENT_FORMAT, resolveFormat } from '../src/lib/formats';
import { getUsage } from '../src/lib/usage';
import { loadReplay } from '../src/lib/replay/fetch';
import { parseReplay, type RawReplay } from '../src/lib/replay/parser';
import type { ParsedBattle, SideID } from '../src/lib/replay/types';
import type { CalibrationSink, SlotFeatures } from '../src/lib/engine/analyze';
import { analyzeBattle, foeBeliefsAt, ownBeliefsFor, policyFromFeatures } from '../src/lib/engine/analyze';
import type { EngineParams } from '../src/lib/engine/params';
import { DEFAULT_PARAMS, params, setParams } from '../src/lib/engine/params';
import { WIN_FEATURES, fitLogistic, sigmoid, winFeatures } from '../src/lib/engine/valueModel';

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

const args = process.argv.slice(2);
const arg = (name: string, dflt: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const FORMAT = resolveFormat(arg('format', CURRENT_FORMAT.id)) ?? (() => { throw new Error('Not a Champions VGC format'); })();
const N = Number(arg('n', '200'));
const DRY = args.includes('--dry');
const DIR = path.join(process.cwd(), 'data', 'replays', FORMAT.id);
const OUT = path.join(process.cwd(), 'src', 'lib', 'engine', 'fitted.json');

const log = (...a: unknown[]) => console.log(...a);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

// ---------------------------------------------------------------------------------------------
// 1. Replays
// ---------------------------------------------------------------------------------------------

async function fetchReplays(): Promise<RawReplay[]> {
  fs.mkdirSync(DIR, { recursive: true });
  const have = new Set(fs.readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)));
  const ids: string[] = [...have];
  let before: number | null = null;
  while (ids.length < N) {
    const url = `https://replay.pokemonshowdown.com/search.json?format=${FORMAT.id}${before ? `&before=${before}` : ''}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'vgc-analyzer' } });
    if (!res.ok) { log(`search returned ${res.status}; continuing with ${ids.length} replays`); break; }
    const page = (await res.json()) as Array<{ id: string; uploadtime: number; private?: number }>;
    if (!page.length) break;
    for (const r of page) if (!r.private && !have.has(r.id) && !ids.includes(r.id)) ids.push(r.id);
    before = page[page.length - 1].uploadtime;
    if (page.length < 50) break;
    await sleep(300);
  }
  const out: RawReplay[] = [];
  let fetched = 0;
  for (const id of ids.slice(0, N)) {
    const file = path.join(DIR, `${id}.json`);
    if (fs.existsSync(file)) { out.push(JSON.parse(fs.readFileSync(file, 'utf8'))); continue; }
    try {
      const raw = await loadReplay(id);
      fs.writeFileSync(file, JSON.stringify(raw));
      out.push(raw);
      fetched++;
      await sleep(150);
    } catch (e) { log(`  skip ${id}: ${e instanceof Error ? e.message : e}`); }
  }
  log(`replays: ${out.length} (${fetched} downloaded, rest cached) in ${path.relative(process.cwd(), DIR)}`);
  return out;
}

/** Stable 80/20 split by id, so the held-out set never changes between runs. */
function isTest(id: string): boolean {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 5) === 0;
}

// ---------------------------------------------------------------------------------------------
// 2. Win-probability model
// ---------------------------------------------------------------------------------------------

function winRows(games: ParsedBattle[]) {
  const X: number[][] = [], y: number[] = [];
  for (const g of games) {
    if (!g.winner) continue;
    for (const t of g.turns) for (const me of ['p1', 'p2'] as SideID[]) {
      X.push(winFeatures(t.before, me));
      y.push(g.winner === me ? 1 : 0);
    }
  }
  return { X, y };
}

function logLossBinary(p: number[], y: number[]) {
  let s = 0;
  p.forEach((pi, i) => { const q = Math.min(1 - 1e-6, Math.max(1e-6, pi)); s -= y[i] ? Math.log(q) : Math.log(1 - q); });
  return s / Math.max(1, p.length);
}

function fitWin(train: ParsedBattle[], test: ParsedBattle[]) {
  const tr = winRows(train), te = winRows(test);
  const w = fitLogistic(tr.X, tr.y);
  const predict = (X: number[][], weights: number[]) => X.map(x => sigmoid(x.reduce((a, v, i) => a + v * weights[i], 0)));
  // Baseline: the old hand-set value (HP + 0.5 per KO) as a one-number score, with only its scale fitted.
  const old = (X: number[][]) => X.map(x => [x[1] + 0.5 * x[0]]);
  const wOld = fitLogistic(old(tr.X), tr.y);
  const acc = (p: number[], y: number[]) => p.filter((pi, i) => (pi > 0.5) === (y[i] === 1)).length / Math.max(1, p.length);
  const pNew = predict(te.X, w), pOld = predict(old(te.X), wOld);
  log('\nWin model (held-out turns):', te.X.length);
  log(`  coin flip      log-loss ${r4(Math.log(2))}`);
  log(`  old HP+0.5·KO  log-loss ${r4(logLossBinary(pOld, te.y))}  accuracy ${r4(acc(pOld, te.y))}`);
  log(`  fitted model   log-loss ${r4(logLossBinary(pNew, te.y))}  accuracy ${r4(acc(pNew, te.y))}`);
  log('  weights', Object.fromEntries(WIN_FEATURES.map((f, i) => [f, r4(w[i])])));
  const iHp = WIN_FEATURES.indexOf('hp');
  log(`  => a KO is worth ${r4(w[WIN_FEATURES.indexOf('mons')] / w[iHp])} on top of its HP; Tailwind up is worth ${r4(w[WIN_FEATURES.indexOf('tailwind')] / w[iHp])}`);
  return {
    win: { features: [...WIN_FEATURES], weights: w.map(r4) },
    report: { heldOutTurns: te.X.length, logLossOld: r4(logLossBinary(pOld, te.y)), logLossFitted: r4(logLossBinary(pNew, te.y)) },
  };
}

// ---------------------------------------------------------------------------------------------
// 3. Belief floor ε, scored on items revealed later
// ---------------------------------------------------------------------------------------------

/**
 * Log-loss of the belief on items revealed later. Only items the belief could represent count
 * (ε re-weights candidates, it can't add new ones); `coverage` is the share that could.
 */
async function itemLogLoss(games: ParsedBattle[], usage: Awaited<ReturnType<typeof getUsage>>): Promise<{ loss: number; n: number; coverage: number }> {
  let s = 0, n = 0, missed = 0;
  for (const g of games) {
    for (const foe of ['p1', 'p2'] as SideID[]) {
      const revealed = g.ownSets[foe];
      let own;
      try { own = ownBeliefsFor(g, FORMAT, usage, foe === 'p1' ? 'p2' : 'p1'); } catch { continue; }
      // Only turns after the first damage could have sharpened the belief; skip turn 1.
      for (let idx = 1; idx < g.turns.length; idx++) {
        const view = g.turns[idx].before.sides[foe];
        const hidden = Object.values(view.mons).filter(m => !m.item && !m.lostItem && revealed[m.key]?.item);
        if (!hidden.length) continue;
        let beliefs;
        try { beliefs = foeBeliefsAt(g, FORMAT, usage, idx, foe, own); } catch { continue; }
        for (const m of hidden) {
          const b = beliefs.get(m.key);
          if (!b) continue;
          const item = revealed[m.key].item!;
          if (!b.candidates.some(c => c.set.item === item)) { missed++; continue; }
          const p = b.candidates.reduce((a, c) => a + (c.set.item === item ? c.p : 0), 0);
          s -= Math.log(Math.max(1e-4, p));
          n++;
        }
      }
    }
  }
  return { loss: n ? s / n : 0, n, coverage: n + missed ? n / (n + missed) : 0 };
}

async function fitEps(train: ParsedBattle[], test: ParsedBattle[], usage: Awaited<ReturnType<typeof getUsage>>) {
  const grid = [0.005, 0.01, 0.02, 0.04, 0.08, 0.15, 0.3];
  let best = { eps: DEFAULT_PARAMS.beliefEps, loss: Infinity };
  log('\nBelief floor ε (train item log-loss):');
  for (const eps of grid) {
    setParams({ beliefEps: eps });
    const { loss, n } = await itemLogLoss(train, usage);
    log(`  ε=${eps}  ${r4(loss)}  (n=${n})`);
    if (loss < best.loss) best = { eps, loss };
  }
  setParams({ beliefEps: DEFAULT_PARAMS.beliefEps });
  const before = await itemLogLoss(test, usage);
  setParams({ beliefEps: best.eps });
  const after = await itemLogLoss(test, usage);
  log(`  held-out: ε=${DEFAULT_PARAMS.beliefEps} ${r4(before.loss)} → ε=${best.eps} ${r4(after.loss)} (n=${after.n})`);
  log(`  coverage: the revealed item was among the belief's candidates ${Math.round(after.coverage * 100)}% of the time`);
  return { beliefEps: best.eps, report: { heldOutItems: after.n, logLossBefore: r4(before.loss), logLossAfter: r4(after.loss), coverage: r4(after.coverage) } };
}

// ---------------------------------------------------------------------------------------------
// 4. Opponent model
// ---------------------------------------------------------------------------------------------

type Rec = CalibrationSink['foe'][number] & { test: boolean };

function collect(games: ParsedBattle[], usage: Awaited<ReturnType<typeof getUsage>>, eqTemps: number[]): Rec[] {
  const out: Rec[] = [];
  for (const g of games) {
    const sink: CalibrationSink = { foe: [], eqTemps };
    try { analyzeBattle(g, FORMAT, usage, { collect: sink }); } catch { continue; }
    for (const r of sink.foe) out.push({ ...r, test: isTest(g.id) });
  }
  return out;
}

const FLOOR = 0.03, OTHER = 10;
/** Probability the model gave the actual click, smoothed so unmodelled clicks aren't infinitely bad. */
const smooth = (p: number) => (1 - FLOOR) * p + FLOOR / OTHER;

function popDist(f: SlotFeatures, prm: EngineParams): Record<string, number> {
  const d: Record<string, number> = {};
  for (const o of policyFromFeatures(f, prm)) d[o.label] = (d[o.label] ?? 0) + o.p;
  return d;
}

function blend(r: Rec, prm: EngineParams): Record<string, number> {
  const pop = popDist(r.features, prm);
  const eq = r.eq[String(prm.eqTemp)];
  if (!eq || prm.popWeight >= 1) return pop;
  const d: Record<string, number> = {};
  for (const [k, v] of Object.entries(pop)) d[k] = (d[k] ?? 0) + prm.popWeight * v;
  for (const [k, v] of Object.entries(eq)) d[k] = (d[k] ?? 0) + (1 - prm.popWeight) * v;
  return d;
}

function score(recs: Rec[], prm: EngineParams, dist = blend) {
  let ll = 0, brier = 0, hit = 0, covered = 0;
  for (const r of recs) {
    const d = dist(r, prm);
    const p = d[r.actual] ?? 0;
    if (r.actual in d) covered++;
    ll -= Math.log(smooth(p));
    let b = (1 - p) ** 2;
    for (const [k, v] of Object.entries(d)) if (k !== r.actual) b += v * v;
    brier += b;
    const top = Object.entries(d).sort((a, c) => c[1] - a[1])[0]?.[0];
    if (top === r.actual) hit++;
  }
  const n = Math.max(1, recs.length);
  return { logLoss: r4(ll / n), brier: r4(brier / n), top1: r4(hit / n), covered: r4(covered / n), n: recs.length };
}

const POP_GRID: Partial<Record<keyof EngineParams, number[]>> = {
  foeTemp: [0.5, 1, 2, 3, 4, 6, 8],
  foeKo: [0, 0.25, 0.5, 0.75, 1, 1.5],
  protectBase: [0, 0.05, 0.1, 0.15, 0.2, 0.3],
  protectThreat: [0, 0.15, 0.3, 0.45, 0.6, 0.8],
  protectCap: [0.35, 0.45, 0.55, 0.65, 0.8],
  protectChain: [0.05, 0.15, 0.25, 0.4, 0.6],
  fakeOutBoost: [1, 2, 3, 5, 8],
};

/** Coordinate descent: sweep one parameter at a time over its grid, a few passes. */
function fitPop(train: Rec[], start: EngineParams): EngineParams {
  let cur = { ...start, popWeight: 1 };
  let curLoss = score(train, cur).logLoss;
  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (const [key, grid] of Object.entries(POP_GRID) as Array<[keyof EngineParams, number[]]>) {
      for (const v of grid) {
        const cand = { ...cur, [key]: v };
        const l = score(train, cand).logLoss;
        if (l < curLoss - 1e-5) { cur = cand; curLoss = l; improved = true; }
      }
    }
    if (!improved) break;
  }
  return cur;
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

async function main() {
  log(`Calibrating on ${FORMAT.name} (${FORMAT.id}), target ${N} replays${DRY ? ' (dry run)' : ''}`);
  const usage = await getUsage(FORMAT);
  if (!usage) log('warning: no usage stats for this format; beliefs fall back to generic spreads');
  const raws = await fetchReplays();
  const games: ParsedBattle[] = [];
  for (const r of raws) { try { games.push(parseReplay(r)); } catch { /* unparsable */ } }
  const train = games.filter(g => !isTest(g.id)), test = games.filter(g => isTest(g.id));
  log(`parsed ${games.length}: ${train.length} train, ${test.length} held out`);
  if (games.length < 20) throw new Error('Too few replays to fit anything meaningful.');

  // Value scale first: the opponent model's records depend on it.
  const win = fitWin(train, test);
  setParams({ win: win.win });

  const eps = await fitEps(train, test, usage);
  setParams({ beliefEps: eps.beliefEps });

  log('\nOpponent model: collecting what each foe could do and what it did...');
  const t0 = Date.now();
  const recsA = collect(games, usage, []);
  log(`  ${recsA.length} foe choices in ${Math.round((Date.now() - t0) / 1000)}s`);
  const before = score(recsA.filter(r => r.test), { ...DEFAULT_PARAMS, popWeight: 1 });
  const pop = fitPop(recsA.filter(r => !r.test), params);
  const afterPop = score(recsA.filter(r => r.test), pop);
  log('  fitted', Object.fromEntries(Object.keys(POP_GRID).map(k => [k, pop[k as keyof EngineParams]])));
  setParams({ ...Object.fromEntries(Object.keys(POP_GRID).map(k => [k, pop[k as keyof EngineParams]])) });

  log('\nBlend with game-theory play: re-collecting with equilibrium marginals...');
  const temps = [2, 4, 8, 16];
  const t1 = Date.now();
  const recsB = collect(games, usage, temps);
  log(`  done in ${Math.round((Date.now() - t1) / 1000)}s`);
  let bestB = { popWeight: 1, eqTemp: params.eqTemp, loss: Infinity };
  const trainB = recsB.filter(r => !r.test);
  for (const eqTemp of temps) {
    for (const popWeight of [0, 0.2, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
      const l = score(trainB, { ...params, popWeight, eqTemp }).logLoss;
      if (l < bestB.loss) bestB = { popWeight, eqTemp, loss: l };
    }
  }
  const final = { ...params, popWeight: bestB.popWeight, eqTemp: bestB.eqTemp };
  const afterAll = score(recsB.filter(r => r.test), final);
  log(`  fitted popWeight ${bestB.popWeight}, eqTemp ${bestB.eqTemp}`);

  log('\nOpponent model on held-out clicks (lower log-loss / Brier is better):');
  log('  hand-set (before)        ', before);
  log('  fitted population model  ', afterPop);
  log('  fitted blend (final)     ', afterAll);

  const fitted = {
    fittedOn: `${FORMAT.id}: ${games.length} replays (${test.length} held out), ${new Date().toISOString().slice(0, 10)}`,
    params: {
      beliefEps: eps.beliefEps,
      ...Object.fromEntries(Object.keys(POP_GRID).map(k => [k, pop[k as keyof EngineParams]])),
      popWeight: bestB.popWeight,
      eqTemp: bestB.eqTemp,
      win: win.win,
    },
    report: {
      win: win.report,
      items: eps.report,
      opponent: { before, population: afterPop, final: afterAll },
    },
  };
  if (DRY) log('\n--dry: not writing', path.relative(process.cwd(), OUT));
  else {
    fs.writeFileSync(OUT, JSON.stringify(fitted, null, 2) + '\n');
    log('\nwrote', path.relative(process.cwd(), OUT));
  }
}

main().catch(e => { console.error(e); process.exit(1); });
