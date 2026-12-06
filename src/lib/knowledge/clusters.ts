/**
 * Learned cores: groups of Pokémon that real teams bring together, found without being told what
 * the archetypes are. Each Pokémon is a node; two are linked by how often they share a team,
 * weighted by lift (c_ab × log(lift), so a pair must be both common and more than chance).
 * Louvain community detection splits the graph into groups that are dense inside and sparse
 * between. The named rules in archetypes.ts then put a name on each group.
 */
import type { Generation } from '../dex';
import type { UsageData } from '../usage';
import { archetypeMix } from './archetypes';
import type { SynergyMon } from './synergy';

export interface TeamSample { species: string[]; won: boolean | null }

export interface Core {
  /** "Trick Room: Indeedee-F, Torkoal, Ursaluna". */
  name: string;
  archetype: string;
  /** Members, most used first. */
  members: string[];
  /** Share of teams with at least `need` members of this core. */
  share: number;
  teams: number;
  /** Win rate of those teams (null when no results are known). */
  winRate: number | null;
  /** Members a team needs to count as running the core. */
  need: number;
}

type Graph = Map<number, Map<number, number>>;

/**
 * Louvain: move nodes to the neighbouring community that most raises modularity until nothing
 * moves, then merge each community into one node and repeat. Returns a community id per node.
 */
export function louvain(n: number, edges: Array<[number, number, number]>, maxLevels = 6): number[] {
  let graph: Graph = new Map();
  for (let i = 0; i < n; i++) graph.set(i, new Map());
  for (const [a, b, w] of edges) {
    if (a === b || w <= 0) continue;
    graph.get(a)!.set(b, (graph.get(a)!.get(b) ?? 0) + w);
    graph.get(b)!.set(a, (graph.get(b)!.get(a) ?? 0) + w);
  }
  let membership = Array.from({ length: n }, (_, i) => i); // original node -> current super-node

  for (let level = 0; level < maxLevels; level++) {
    const nodes = [...graph.keys()];
    const k = new Map<number, number>(nodes.map(v => [v, [...graph.get(v)!.values()].reduce((a, b) => a + b, 0)]));
    const m2 = [...k.values()].reduce((a, b) => a + b, 0);
    if (m2 === 0) break;
    const comm = new Map<number, number>(nodes.map(v => [v, v]));
    const tot = new Map<number, number>(nodes.map(v => [v, k.get(v)!]));
    let moved = true, anyMove = false, guard = 0;
    while (moved && guard++ < 50) {
      moved = false;
      for (const v of nodes) {
        const cv = comm.get(v)!;
        const kv = k.get(v)!;
        // Weight from v into each neighbouring community.
        const into = new Map<number, number>();
        for (const [u, w] of graph.get(v)!) if (u !== v) into.set(comm.get(u)!, (into.get(comm.get(u)!) ?? 0) + w);
        tot.set(cv, tot.get(cv)! - kv);
        let best = cv;
        let bestGain = (into.get(cv) ?? 0) - (tot.get(cv)! * kv) / m2;
        for (const [c, w] of into) {
          const gain = w - (tot.get(c)! * kv) / m2;
          if (gain > bestGain + 1e-12) { bestGain = gain; best = c; }
        }
        tot.set(best, tot.get(best)! + kv);
        if (best !== cv) { comm.set(v, best); moved = true; anyMove = true; }
      }
    }
    if (!anyMove) break;
    // Aggregate: one node per community.
    const ids = new Map<number, number>();
    for (const c of comm.values()) if (!ids.has(c)) ids.set(c, ids.size);
    const next: Graph = new Map();
    for (let i = 0; i < ids.size; i++) next.set(i, new Map());
    for (const [v, nbrs] of graph) {
      const a = ids.get(comm.get(v)!)!;
      for (const [u, w] of nbrs) {
        const b = ids.get(comm.get(u)!)!;
        // Inside a community the weight stays as a self-loop, so its degree (and modularity) is kept.
        next.get(a)!.set(b, (next.get(a)!.get(b) ?? 0) + w);
      }
    }
    membership = membership.map(s => ids.get(comm.get(s)!)!);
    graph = next;
  }
  return membership;
}

/** A usage entry as the rule engine sees it. */
function synergyMon(usage: UsageData | null, name: string): SynergyMon {
  const u = usage?.mons[name];
  return { species: name, ability: u?.abilities[0]?.[0], moves: (u?.moves ?? []).filter(([m, p]) => m && p >= 0.3).map(([m]) => m) };
}

/** Learned cores from a list of teams, named by the archetype rules. */
export function findCores(gen: Generation, teams: TeamSample[], usage: UsageData | null, opt: { minShare?: number; maxCores?: number } = {}): Core[] {
  const minShare = opt.minShare ?? 0.03;
  const N = teams.length;
  if (N < 20) return [];
  const count = new Map<string, number>();
  for (const t of teams) for (const s of new Set(t.species)) count.set(s, (count.get(s) ?? 0) + 1);
  const nodes = [...count.entries()].filter(([, c]) => c / N >= minShare && c >= 5).sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const idx = new Map(nodes.map((s, i) => [s, i]));
  const pair = new Map<string, number>();
  for (const t of teams) {
    const xs = [...new Set(t.species)].filter(s => idx.has(s)).map(s => idx.get(s)!).sort((a, b) => a - b);
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) pair.set(`${xs[i]},${xs[j]}`, (pair.get(`${xs[i]},${xs[j]}`) ?? 0) + 1);
  }
  const edges: Array<[number, number, number]> = [];
  for (const [key, c] of pair) {
    const [a, b] = key.split(',').map(Number);
    const lift = (c * N) / (count.get(nodes[a])! * count.get(nodes[b])!);
    if (lift > 1 && c >= 3) edges.push([a, b, c * Math.log(lift)]);
  }
  const comm = louvain(nodes.length, edges);

  const groups = new Map<number, string[]>();
  comm.forEach((c, i) => groups.set(c, [...(groups.get(c) ?? []), nodes[i]]));
  const cores: Core[] = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const need = Math.min(3, members.length);
    const set = new Set(members);
    const running = teams.filter(t => t.species.filter(s => set.has(s)).length >= need);
    if (running.length < Math.max(10, N * 0.01)) continue;
    const decided = running.filter(t => t.won !== null);
    const mix = archetypeMix(gen, members.map(m => synergyMon(usage, m)));
    const top = mix.find(m => m.id !== 'balance') && (mix[0].id !== 'balance' || mix[0].share < 0.5) ? mix.find(m => m.id !== 'balance')! : mix[0];
    const shown = members.slice(0, 4);
    cores.push({
      name: `${top.label}: ${shown.join(', ')}${members.length > 4 ? ` +${members.length - 4}` : ''}`,
      archetype: top.label,
      members,
      share: running.length / N,
      teams: running.length,
      winRate: decided.length >= 5 ? decided.filter(t => t.won).length / decided.length : null,
      need,
    });
  }
  return cores.sort((a, b) => b.share - a.share).slice(0, opt.maxCores ?? 8);
}
