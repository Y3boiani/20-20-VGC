/**
 * Writes src/lib/itemSprites.json: item name → its index on Showdown's item icon sheet
 * (https://play.pokemonshowdown.com/sprites/itemicons-sheet.png, 16 icons of 24 px per row).
 * Re-run after updating @pkmn/sim:  npx tsx scripts/gen-item-sprites.ts
 */
import fs from 'fs';
import { Dex } from '@pkmn/sim';

const out: Record<string, number> = {};
for (const it of Dex.items.all()) if (typeof it.spritenum === 'number') out[it.name] = it.spritenum;
fs.writeFileSync('src/lib/itemSprites.json', JSON.stringify(out));
console.log(`${Object.keys(out).length} items`);
