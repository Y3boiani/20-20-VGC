# Design

The look of 20/20 VGC Analyser, and the rules every page follows. Tokens live in
`src/app/globals.css` (`@theme`); this file says why they are what they are.

## Subject

A review sheet for competitive Pokémon players: people who play the Champions VGC ladder
and tournaments and want to know whether they played well, separately from whether they won.
The site's main job is to turn a Showdown replay link into a turn-by-turn verdict a player trusts.

The design borrows from what players already look at every game: Poké Balls (the two themes),
the in-game HP bar (the grade scale), and the user's favourite Pokémon, Mega Sceptile, as mascot.

## Colour

Two themes, each a Poké Ball. The page background is the ball's shell (a gradient fixed behind the
content); panels sit on it solid, with a hairline.

| Token | Day: Premier Ball | Night: Dusk Ball | Use |
|---|---|---|---|
| background | pearl white sheen, a faint red glow top right | deep forest green glow top left, fading to near-black | `--bg`, fixed behind everything |
| `paper` | #f4f5f8 | #08120d | Base colour under the gradient. |
| `panel` / `panel2` | #ffffff / #eef0f4 | #0f1d16 / #16291f | Panels, inputs, quiet fills. |
| `ink` | #1c1f2a | #e4efe8 | Text, rules, the selected outline. |
| `muted` | #5b6072 | #93ab9e | Secondary text, row labels. |
| `accent` | #d8262e premier red | #ff8f4a ember orange | Actions only: buttons, links on hover, focus, and the band under the top bar. |
| `info` | #2b5fd8 | #6fc3df | Data: charts, what was actually played. |
| `luck` | #7a4fc9 | #b597f2 | Dice and luck, nothing else. |
| `leaf` | #2fae5b | #5fe08a | Mega Sceptile's Leaf Blade (the home entrance) only. |
| `good` / `warn` / `bad` | | | Status, always with an icon or words. |
| `g-best` … `g-blunder` | green → yellow → red | brighter by a step | Grades, on the HP-bar scale in both themes. `g-none` for "nothing to grade". |

The accent is never data and info is never an action. A colour is never the only signal.
The theme switch shows the two balls (`BallIcon.tsx`).

## Type

One family: **Archivo**, using its width axis as the voice.

- `.display`: 125% width, 800 weight, tight leading. One per page: the page's main claim.
- `.heading`: 112% width, 700 weight. Section titles, turn numbers, card titles.
- Body: 100% width, 400 weight, tabular figures everywhere (`tnum`), lines kept under ~65 characters.

Sentence case everywhere. No all-caps labels, no eyebrow labels above headings, no single
highlighted word in a headline.

## Surfaces

- The background gradient belongs to the theme (`--bg`); never add per-section glows.
- Panels are solid: `.card` is a hairline border on `panel`, no shadow.
- Something you can click darkens its hairline to ink on hover (`.lift`); it doesn't jump.
- Only things that float above the page get a shadow (`.float`, popovers, the editor drawer).
- The top bar sits on a 3 px accent band, like the ring around a Poké Ball.
- `.band` tints a full-width strip to group a section. Use it at most once per page.
- Radius: 6 px for panels and controls; 2 px for grade cells, so they read as HP-bar segments.

## The signature

The **game strip** (`GameStrip.tsx`) is the one memorable element: a row of HP-bar-coloured grade
cells, with "their call" and "luck" lanes under it. It appears on the home page (a real game,
`SampleGame.tsx`, built by `scripts/gen-sample-game.ts`) and at the top of every review. Spend
boldness there; keep everything around it quiet.

## The mascot

Mega Sceptile (Showdown's animated sprite, `Mascot.tsx`) stands beside the home headline at 2x with
crisp pixels; on phones it tucks into the headline's top-right corner at 1x. On the first visit of a
session it drops in, a Leaf Blade slash sweeps from it across the hero, and the example strip is
revealed behind the slash (`.intro-*` in globals.css). A head script (`INTRO_SCRIPT`) skips the
entrance on reloads. Hovering makes it hop. The mascot appears on the home page only.

## Motion

Each step under 300 ms and off for reduced motion (everything then shows at once, still). Motion
answers something the person did, with one exception: the home entrance, once per visit.

## Words

Plain words for players, from their seat: "Your call", "Their call", "Luck", "Big mistake".
Buttons say what happens ("Review it", "Open the full review of this game"). Errors say what went
wrong and what to do next. The wording helpers live in `src/lib/plain.ts`.

## Checks

Desktop first, then 375 px: no horizontal page overflow (give every `overflow-x-auto` box
`relative`). Visible keyboard focus (accent outline). Check both Day and Night themes.
