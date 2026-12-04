'use client';
import { FORMATS } from '@/lib/formats';

export function FormatSelect({ value, onChange, id }: { value: string; onChange: (id: string) => void; id?: string }) {
  return (
    <select id={id} className="input" value={value} onChange={e => onChange(e.target.value)}>
      {FORMATS.map(f => <option key={f.id} value={f.id}>{f.name}{f.current ? ' (current)' : ''}</option>)}
    </select>
  );
}
