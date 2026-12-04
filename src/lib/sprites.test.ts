import { describe, expect, it } from 'vitest';
import { baseSpriteId, spriteId } from './sprites';

describe('spriteId', () => {
  it('keeps hyphens that belong to the species name', () => {
    expect(spriteId('Kommo-o')).toBe('kommoo');
    expect(spriteId('Chi-Yu')).toBe('chiyu');
    expect(spriteId('Ho-Oh')).toBe('hooh');
    expect(spriteId('Porygon-Z')).toBe('porygonz');
    expect(spriteId('Kommo-o-Totem')).toBe('kommoo-totem');
    expect(baseSpriteId('Kommo-o-Totem')).toBe('kommoo');
  });

  it('turns formes into Showdown file names', () => {
    expect(spriteId('Charizard-Mega-Y')).toBe('charizard-megay');
    expect(spriteId('Indeedee-F')).toBe('indeedee-f');
    expect(spriteId('Zoroark-Hisui')).toBe('zoroark-hisui');
    expect(spriteId('Mr. Rime')).toBe('mrrime');
    expect(baseSpriteId('Raichu-Mega-Y')).toBe('raichu');
  });
});
