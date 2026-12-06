'use client';
import { useEffect, useId, useState } from 'react';
import { SPREAD_GOALS, SPREAD_GOAL_LABEL, type PlanMon, type SpreadGoal, type TeamPlan } from '@/lib/team/planTypes';
import { ARCHETYPE_LABEL, type ArchetypeId } from '@/lib/knowledge/archetypes';
import { Sprite } from './ui';
import { ItemIcon } from './ItemIcon';

const isMegaName = (s: string) => /-Mega(-[XYZ])?$/.test(s);
const base = (s: string) => s.replace(/-Mega(-[XYZ])?$/, '');

interface SpeciesInfo { moves: string[]; abilities: string[] }

/**
 * "Here's what I understood": the plan read from the brief, as chips the player can fix before
 * anything is built. Also the hand-filled form when there is no brief or no AI key.
 */
export function PlanEditor({ plan, onChange, format, species, items, by, onBuild, onClear, busy, buildLabel = 'Build 3 teams' }: {
  plan: TeamPlan; onChange: (p: TeamPlan) => void; format: string; species: string[]; items: string[];
  by: 'ai' | 'app' | 'hand'; onBuild: () => void; onClear: () => void; busy: boolean; buildLabel?: string;
}) {
  const [info, setInfo] = useState<Record<string, SpeciesInfo>>({});
  const ids = useId();

  // Learnable moves and abilities for each plan Pokémon, fetched once per species.
  const names = plan.mons.map(m => m.species).join('|');
  useEffect(() => {
    for (const name of names.split('|').filter(Boolean)) {
      if (info[name]) continue;
      fetch(`/api/dex?format=${format}&species=${encodeURIComponent(name)}`).then(r => r.json()).then(j =>
        setInfo(x => ({ ...x, [name]: { moves: j.moves ?? [], abilities: j.species?.abilities ?? [] } })));
    }
  }, [names, format]); // eslint-disable-line react-hooks/exhaustive-deps

  const setMon = (i: number, patch: Partial<PlanMon>) => onChange({ ...plan, mons: plan.mons.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const addMon = (name: string) => {
    if (plan.mons.length >= 6 || plan.mons.some(m => base(m.species) === base(name))) return;
    onChange({ ...plan, mons: [...plan.mons, { species: name, moves: [], spread: [], ...(plan.mons.length ? {} : { main: true }) }] });
  };
  const removeMon = (i: number) => {
    const mons = plan.mons.filter((_, j) => j !== i);
    if (mons.length && !mons.some(m => m.main)) mons[0] = { ...mons[0], main: true };
    onChange({ ...plan, mons });
  };
  const toggleGoal = (i: number, g: SpreadGoal) => {
    const cur = plan.mons[i].spread;
    const opposite: Partial<Record<SpreadGoal, SpreadGoal>> = { 'max-speed': 'min-speed', 'min-speed': 'max-speed' };
    setMon(i, { spread: cur.includes(g) ? cur.filter(x => x !== g) : [...cur.filter(x => x !== opposite[g]), g] });
  };

  return (
    <section className="space-y-3 rounded-md border border-accent/40 bg-accent/5 p-3" aria-labelledby={`${ids}-h`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 id={`${ids}-h`} className="font-semibold">{by === 'hand' ? 'Your plan' : 'Here’s what I understood'}</h3>
        {by !== 'hand' && <span className="chip !py-0.5 text-xs text-muted">{by === 'ai' ? 'Read by AI' : 'Read by the app'}</span>}
        <span className="text-xs text-muted">Fix anything wrong, then build. Plan Pokémon and moves are always kept.</span>
      </div>

      {plan.notes.length > 0 && (
        <ul className="space-y-0.5 text-sm text-warn">{plan.notes.map((n, i) => <li key={i}><span aria-hidden>! </span>{n}</li>)}</ul>
      )}

      <ul className="space-y-2">
        {plan.mons.map((m, i) => {
          const learn = info[m.species]?.moves ?? [];
          const abilities = info[m.species]?.abilities ?? [];
          const mega = isMegaName(m.species);
          return (
            <li key={m.species} className="flex gap-3 rounded-md border border-line bg-panel p-2">
              <Sprite species={m.species} size={48} />
              <div className="min-w-0 flex-1 space-y-1.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{m.species}</span>
                  <button type="button" onClick={() => onChange({ ...plan, mons: plan.mons.map((x, j) => ({ ...x, main: j === i })) })}
                    aria-pressed={!!m.main} title="The Pokémon the plan is built around; teammates are picked to protect it"
                    className={`chip !py-0.5 text-xs ${m.main ? 'border-accent text-accent' : 'text-muted hover:border-accent'}`}>
                    {m.main ? '★ Main' : '☆ Make main'}
                  </button>
                  {mega ? (
                    <span className="chip !py-0.5 text-xs">{m.item && <ItemIcon item={m.item} size={18} />}{m.item ?? 'Mega Stone'}</span>
                  ) : (
                    <input className="input !w-40 !py-0.5 text-xs" list={`${ids}-items`} placeholder="Item (optional)" aria-label={`${m.species}'s item`}
                      value={m.item ?? ''} onChange={e => setMon(i, { item: e.target.value || undefined })} />
                  )}
                  {!mega && abilities.length > 1 && (
                    <select className="input !w-auto !py-0.5 text-xs" aria-label={`${m.species}'s ability`} value={m.ability ?? ''}
                      onChange={e => setMon(i, { ability: e.target.value || undefined })}>
                      <option value="">Ability: builder picks</option>
                      {abilities.map(a => <option key={a}>{a}</option>)}
                    </select>
                  )}
                  <button type="button" className="ml-auto px-1 text-muted hover:text-bad" aria-label={`Remove ${m.species} from the plan`} onClick={() => removeMon(i)}>×</button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-14 shrink-0 text-xs text-muted">Moves</span>
                  {m.moves.map(mv => (
                    <span key={mv} className="chip !py-0.5 text-xs">{mv}
                      <button type="button" className="text-muted hover:text-bad" aria-label={`Remove ${mv}`} onClick={() => setMon(i, { moves: m.moves.filter(x => x !== mv) })}>×</button>
                    </span>
                  ))}
                  {m.moves.length < 4 && (
                    <AddInput options={learn.filter(x => !m.moves.includes(x))} placeholder={m.moves.length ? 'Add a move' : 'Moves it must have'} label={`Add a move for ${m.species}`}
                      onAdd={mv => setMon(i, { moves: [...m.moves, mv] })} />
                  )}
                  {!m.moves.length && <span className="text-xs text-muted">(builder picks all four)</span>}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-14 shrink-0 text-xs text-muted">Spread</span>
                  {SPREAD_GOALS.map(g => (
                    <button key={g} type="button" aria-pressed={m.spread.includes(g)} onClick={() => toggleGoal(i, g)}
                      className={`chip !py-0.5 text-xs ${m.spread.includes(g) ? 'border-info bg-info/10 text-info' : 'text-muted hover:border-info'}`}>
                      {SPREAD_GOAL_LABEL[g]}
                    </button>
                  ))}
                  <input className="input !w-44 !py-0.5 text-xs" list={`${ids}-species`} placeholder="Outspeed… (optional)" aria-label={`Pokémon ${m.species} should outspeed`}
                    value={m.outspeed ?? ''} onChange={e => setMon(i, { outspeed: e.target.value || undefined })} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {plan.mons.length < 6 && (
          <span className="flex items-center gap-1.5"><span className="text-muted">Add a Pokémon</span>
            <AddInput options={species.filter(s => !plan.mons.some(m => base(m.species) === base(s)))} placeholder="e.g. Staraptor-Mega" label="Add a Pokémon to the plan" onAdd={addMon} />
          </span>
        )}
        <span className="flex flex-wrap items-center gap-1.5"><span className="text-muted">Avoid</span>
          {plan.avoid.map(a => (
            <span key={a} className="chip !py-0.5 text-xs">{a}
              <button type="button" className="text-muted hover:text-bad" aria-label={`Stop avoiding ${a}`} onClick={() => onChange({ ...plan, avoid: plan.avoid.filter(x => x !== a) })}>×</button>
            </span>
          ))}
          <AddInput options={species.filter(s => !plan.avoid.includes(s))} placeholder="Pokémon to leave out" label="Add a Pokémon to avoid"
            onAdd={a => onChange({ ...plan, avoid: [...plan.avoid, a] })} />
        </span>
        <label className="flex items-center gap-1.5"><span className="text-muted">Style</span>
          <select className="input !w-auto !py-0.5 text-xs" value={plan.style ?? ''} onChange={e => onChange({ ...plan, style: (e.target.value || undefined) as ArchetypeId | undefined })}>
            <option value="">Any</option>
            {(Object.keys(ARCHETYPE_LABEL) as ArchetypeId[]).map(a => <option key={a} value={a}>{ARCHETYPE_LABEL[a]}</option>)}
          </select>
        </label>
      </div>

      <label className="block text-sm"><span className="text-muted">The plan in a line</span>
        <input className="input mt-0.5" value={plan.summary} maxLength={300} placeholder="e.g. Whimsicott uses Tickle and Charm on Staraptor; Contrary turns them into boosts"
          onChange={e => onChange({ ...plan, summary: e.target.value })} />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={busy || (!plan.mons.length && !plan.style)} onClick={onBuild}>{buildLabel}</button>
        <button className="btn-ghost" disabled={busy} onClick={onClear}>Clear the plan</button>
      </div>

      <datalist id={`${ids}-species`}>{species.map(s => <option key={s} value={s} />)}</datalist>
      <datalist id={`${ids}-items`}>{items.map(s => <option key={s} value={s} />)}</datalist>
    </section>
  );
}

/** A text box with suggestions; picking a suggestion or pressing Enter on an exact match adds it. */
function AddInput({ options, placeholder, label, onAdd }: { options: string[]; placeholder: string; label: string; onAdd: (v: string) => void }) {
  const [v, setV] = useState('');
  const id = useId();
  const match = (x: string) => options.find(o => o.toLowerCase() === x.trim().toLowerCase());
  return (
    <>
      <input className="input !w-44 !py-0.5 text-xs" list={id} value={v} placeholder={placeholder} aria-label={label}
        onChange={e => {
          // A suggestion picked from the list (not typed letter by letter) is added at once.
          const ne = e.nativeEvent as Event & { inputType?: string };
          const picked = !ne.inputType || ne.inputType === 'insertReplacementText';
          const hit = match(e.target.value);
          if (hit && picked) { onAdd(hit); setV(''); } else setV(e.target.value);
        }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); const hit = match(v) ?? options.find(o => o.toLowerCase().startsWith(v.trim().toLowerCase())); if (v.trim() && hit) { onAdd(hit); setV(''); } } }} />
      <datalist id={id}>{options.slice(0, 400).map(o => <option key={o} value={o} />)}</datalist>
    </>
  );
}
