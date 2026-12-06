# Design

The look of 20/20 VGC Analyser, and the rules every page follows. Tokens live in
`src/app/globals.css` (`@theme`); this file says why they are what they are.

## Subject

A coach's review sheet for competitive Pokémon players: people who play the Champions VGC ladder
and tournaments and want to know whether they played well, separately from whether they won.
The site's main job is to turn a Showdown replay link into a turn-by-turn verdict a player trusts.

The design borrows from two things players already read every game: the in-game HP bar (the grade
scale) and a coach's marked-up sheet (navy ink on cool paper, one red pen).

## Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `paper` | #f2f4f7 | #121a33 | Page background. Flat: no glows, no dot grid. |
| `panel` / `panel2` | #ffffff / #e9edf2 | #1a2342 / #232d52 | Panels, inputs, quiet fills. |
| `ink` | #17203a | #e6eaf5 | Text, rules, the selected outline. Navy, not black. |
| `muted` | #59637a | #9aa5c4 | Secondary text, row labels. |
| `accent` | #d33a1a | #ff7a5c | Capture-ball red: actions only (buttons, links on hover, focus). |
| `info` | #2b4fd8 | #8fa8ff | Data: charts, what was actually played. |
| `luck` | #7a4fc9 | #b597f2 | Dice and luck, nothing else. |
| `good` / `warn` / `bad` | | | Status, always with an icon or words. |
| `g-best` … `g-blunder` | green → yellow → red | | Grades, on the HP-bar scale. `g-none` grey for "nothing to grade". |

Red is never data and blue is never an action. A colour is never the only signal.

## Type

One family: **Archivo**, using its width axis as the voice.

- `.display`: 125% width, 800 weight, tight leading. One per page: the page's main claim.
- `.heading`: 112% width, 700 weight. Section titles, turn numbers, card titles.
- Body: 100% width, 400 weight, tabular figures everywhere (`tnum`), lines kept under ~65 characters.

Sentence case everywhere. No all-caps labels, no eyebrow labels above headings, no single
highlighted word in a headline.

## Surfaces

- Panels are flat: `.card` is a hairline border on `panel`, no shadow.
- Something you can click darkens its hairline to ink on hover (`.lift`); it doesn't jump.
- Only things that float above the page get a shadow (`.float`, popovers, the editor drawer).
- `.band` tints a full-width strip to group a section. Use it at most once per page.
- Radius: 6 px for panels and controls; 2 px for grade cells, so they read as HP-bar segments.

## The signature

The **game strip** (`GameStrip.tsx`) is the one memorable element: a row of HP-bar-coloured grade
cells, with "their call" and "luck" lanes under it. It appears on the home page (a real game,
`SampleGame.tsx`, built by `scripts/gen-sample-game.ts`) and at the top of every review. Spend
boldness there; keep everything around it quiet.

## Motion

Under 300 ms and off for reduced motion. Motion answers something the person did (a popover opens,
a Pokémon joins the team, a drawer slides in). Nothing animates on page load.

## Words

Plain words for players, from their seat: "Your call", "Their call", "Luck", "Big mistake".
Buttons say what happens ("Review it", "Open the full review of this game"). Errors say what went
wrong and what to do next. The wording helpers live in `src/lib/plain.ts`.

## Checks

Desktop first, then 375 px: no horizontal page overflow (give every `overflow-x-auto` box
`relative`). Visible keyboard focus (accent outline). Check both Day and Night themes.
