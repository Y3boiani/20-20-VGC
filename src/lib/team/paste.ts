/**
 * Showdown team paste import/export. Handles both EV spreads and Champions Stat Points
 * ("SPs:" or "EVs:" lines — Champions values are 0–32 per stat).
 */
export type StatKey = 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe';

export interface TeamSet {
  nickname?: string;
  species: string;
  gender?: string;
  item?: string;
  ability?: string;
  level?: number;
  teraType?: string;
  nature?: string;
  evs: Partial<Record<StatKey, number>>;
  ivs?: Partial<Record<StatKey, number>>;
  moves: string[];
}

const STAT_NAMES: Record<string, StatKey> = { hp: 'hp', atk: 'atk', def: 'def', spa: 'spa', spd: 'spd', spe: 'spe' };
const STAT_LABEL: Record<StatKey, string> = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };

function parseStats(s: string): Partial<Record<StatKey, number>> {
  const out: Partial<Record<StatKey, number>> = {};
  for (const part of s.split('/')) {
    const m = /^\s*(\d+)\s+(\w+)\s*$/.exec(part);
    if (!m) continue;
    const k = STAT_NAMES[m[2].toLowerCase()];
    if (k) out[k] = Number(m[1]);
  }
  return out;
}

export function importTeam(text: string): TeamSet[] {
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  const team: TeamSet[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length || lines[0].startsWith('===')) continue;
    const [head, item] = lines[0].split(' @ ');
    let nickname: string | undefined;
    let species = head.trim();
    let gender: string | undefined;
    const g = /\s\((M|F)\)$/.exec(species);
    if (g) { gender = g[1]; species = species.slice(0, -4).trim(); }
    const nick = /^(.*)\s\(([^()]+)\)$/.exec(species);
    if (nick) { nickname = nick[1].trim(); species = nick[2].trim(); }
    const set: TeamSet = { nickname, species, gender, item: item?.trim() || undefined, evs: {}, moves: [] };
    for (const line of lines.slice(1)) {
      if (line.startsWith('- ')) set.moves.push(line.slice(2).replace(/\s*\[.*\]$/, '').trim());
      else if (/^Ability:/i.test(line)) set.ability = line.split(':')[1].trim();
      else if (/^Level:/i.test(line)) set.level = Number(line.split(':')[1]);
      else if (/^Tera Type:/i.test(line)) set.teraType = line.split(':')[1].trim();
      else if (/^(EVs|SPs):/i.test(line)) set.evs = parseStats(line.split(':')[1]);
      else if (/^IVs:/i.test(line)) set.ivs = parseStats(line.split(':')[1]);
      else if (/ Nature$/.test(line)) set.nature = line.replace(/ Nature$/, '').trim();
    }
    team.push(set);
  }
  return team;
}

export function exportTeam(team: TeamSet[], champions: boolean): string {
  return team.map(s => {
    const lines: string[] = [];
    const name = s.nickname && s.nickname !== s.species ? `${s.nickname} (${s.species})` : s.species;
    lines.push(`${name}${s.gender ? ` (${s.gender})` : ''}${s.item ? ` @ ${s.item}` : ''}`);
    if (s.ability) lines.push(`Ability: ${s.ability}`);
    lines.push(`Level: ${s.level ?? 50}`);
    if (s.teraType && !champions) lines.push(`Tera Type: ${s.teraType}`);
    const evs = (Object.keys(STAT_LABEL) as StatKey[]).filter(k => s.evs[k]).map(k => `${s.evs[k]} ${STAT_LABEL[k]}`);
    if (evs.length) lines.push(`${champions ? 'SPs' : 'EVs'}: ${evs.join(' / ')}`);
    if (s.nature) lines.push(`${s.nature} Nature`);
    const ivs = s.ivs ? (Object.keys(STAT_LABEL) as StatKey[]).filter(k => s.ivs![k] !== undefined && s.ivs![k] !== 31).map(k => `${s.ivs![k]} ${STAT_LABEL[k]}`) : [];
    if (ivs.length && !champions) lines.push(`IVs: ${ivs.join(' / ')}`);
    for (const m of s.moves) if (m) lines.push(`- ${m}`);
    return lines.join('\n');
  }).join('\n\n');
}
