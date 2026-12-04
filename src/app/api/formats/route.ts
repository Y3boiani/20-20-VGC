import { NextResponse } from 'next/server';
import { FORMATS } from '@/lib/formats';

export function GET() {
  return NextResponse.json(FORMATS.map(f => ({ id: f.id, name: f.name, gen: f.gen, champions: f.champions, current: !!f.current, gimmicks: f.gimmicks })));
}
