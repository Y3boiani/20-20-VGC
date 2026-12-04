import { describe, expect, it } from 'vitest';
import { CURRENT_FORMAT, describeFormatId, resolveFormat } from './formats';

describe('resolveFormat', () => {
  it('maps Champions VGC ids, Bo3 variants and new regulations', () => {
    expect(resolveFormat('gen9championsvgc2026regmc')?.id).toBe('gen9championsvgc2026regmc');
    expect(resolveFormat('gen9championsvgc2026regmdbo3')?.id).toBe('gen9championsvgc2026regmd');
    expect(resolveFormat('gen9championsvgc2027regna')).toBe(CURRENT_FORMAT);
  });

  it('refuses older games and non-VGC formats', () => {
    for (const id of ['gen9vgc2025regi', 'gen8vgc2022', 'gen5vgc2013', 'gen9ou', 'gen9championsou']) expect(resolveFormat(id)).toBeNull();
  });

  it('names a refused format readably', () => {
    expect(describeFormatId('gen9vgc2024regh')).toBe('Gen 9 VGC 2024 Reg H');
  });
});
