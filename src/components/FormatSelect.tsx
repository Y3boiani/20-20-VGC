'use client';
import { useFormats } from '@/lib/hooks/useFormats';

export function FormatSelect({ value, onChange, id }: { value: string; onChange: (id: string) => void; id?: string }) {
  const { formats, current } = useFormats();
  return (
    <select id={id} className="input" value={value} onChange={e => onChange(e.target.value)}>
      {formats.map(f => <option key={f.id} value={f.id}>{f.name}{f.id === current ? ' (current)' : ''}</option>)}
    </select>
  );
}
