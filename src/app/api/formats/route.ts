import { NextResponse } from 'next/server';
import { FORMATS } from '@/lib/formats';

export function GET() {
  return NextResponse.json(FORMATS.map(f => ({ id: f.id, name: f.name, short: f.short, current: !!f.current })));
}
