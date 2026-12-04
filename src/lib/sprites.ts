/**
 * Showdown sprite file names. A sprite is the species id plus an optional "-forme" id
 * ("Charizard-Mega-Y" → "charizard-megay"), but some species have a hyphen in the name itself
 * ("Kommo-o" → "kommoo", "Chi-Yu" → "chiyu"), so the first hyphen can't be read as a forme blindly.
 */
const id = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Species whose own name contains a hyphen. */
const HYPHENATED = ['Ho-Oh', 'Porygon-Z', 'Jangmo-o', 'Hakamo-o', 'Kommo-o', 'Wo-Chien', 'Chien-Pao', 'Ting-Lu', 'Chi-Yu', 'Nidoran-F', 'Nidoran-M'];

function split(species: string): [string, string] {
  const name = species.trim();
  const base = HYPHENATED.find(b => name.toLowerCase() === b.toLowerCase() || name.toLowerCase().startsWith(`${b.toLowerCase()}-`));
  if (base) return [base, name.slice(base.length).replace(/^-/, '')];
  const [b, ...rest] = name.split('-');
  return [b, rest.join('')];
}

/** "Charizard-Mega-Y" → "charizard-megay"; "Kommo-o" → "kommoo". */
export function spriteId(species: string): string {
  const [base, forme] = split(species);
  return `${id(base)}${forme ? `-${id(forme)}` : ''}`;
}

/** The base species' sprite id, the fallback when a forme has no sprite of its own. */
export function baseSpriteId(species: string): string {
  return id(split(species)[0]);
}
