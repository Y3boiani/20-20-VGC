# 20/20 VGC Analyser

Hindsight is 20/20. Most reviews judge a play by what happened next. This one judges every turn of a
Pokémon Showdown VGC game by what the player could know when they chose, and keeps the opponent's
calls and the dice rolls apart from the decisions.

Built for **Pokémon Champions VGC** (Regulations M-A to M-D, and new ones as Showdown adds them).

## What it does

- **Review a game.** Paste a Showdown replay link. Every turn gets a grade from "Best call" to "Big
  mistake", worked out only from what you could see before that turn (your opponent's likely sets,
  speed, items, and how people usually play). It also says what their choice and the dice did
  to you, so a crit doesn't count as a misplay.
- **See the meta.** Usage trends, how each Pokémon is built, speed tiers, common cores and roles,
  from Smogon's monthly stats blended with ladder games and tournament team lists the app collects itself.
- **Build a team.** Start from a Pokémon, or describe an idea in a sentence ("Mega Staraptor with
  Whimsicott support"). The builder suggests teammates with reasons and fills in sets.
- **Check a team.** Paste a team to see its matchups, speed benchmarks and roles against the most
  used Pokémon, with a quick damage calc.
- **My teams.** Saved teams, favourites and recent reviews stay in your browser. Share a team with one link.

## How the grading works, briefly

- What you know about each opposing Pokémon is updated turn by turn with Bayes' rule, starting
  from usage stats. Only earlier turns are used, never the one being graded.
- Each turn is solved as a simultaneous-move game against a realistic opponent (quantal response
  equilibrium), with damage from `@smogon/calc`.
- Outcomes are valued with a win-probability model fitted on real ladder games (`npm run calibrate`).
- A play is graded by how much it gave away against the best option you had. Separately, the
  review measures how much the opponent's actual choice and the luck (crits, misses, rolls)
  moved the game.

## Run it locally

Needs Node 20+.

```bash
npm install
cp .env.example .env.local   # optional: add a free Gemini key for the AI write-ups
npm run dev                  # http://localhost:3000
```

Without a Gemini key everything still works; the app writes its own plain summaries instead.
The meta refreshes itself every 6 hours while the server runs (`REFRESH_EVERY_HOURS`). A run that
catches up on a long gap takes several minutes; the Meta page says when one is running.

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 3000 |
| `npm test` / `npm run typecheck` | Tests (vitest) and type check |
| `npm run refresh` | One meta refresh: new ladder games, Smogon stats, tournament lists, the rule book |
| `npm run ingest` | A refresh with a backfill of older games (`--days`, `--cap`, `--min-rating`) |
| `npm run calibrate` | Refit the win model from cached replays |
| `npm run eval-sets` | Check how well the set choice matches real team sheets |
| `npm run push-data` | Upload this machine's `data/` to the hosting bucket |

## Hosting on Vercel

Vercel serves the site. The data lives in an S3-compatible bucket (the free tiers of Backblaze B2
or Cloudflare R2 are enough; B2 doesn't ask for a card), and a GitHub Actions workflow refreshes it
every 6 hours. The refresh runs on GitHub
rather than on Vercel because catching up on a day of games can take over 10 minutes, and
Vercel stops functions after 5.

1. **Make a private bucket** (for example `vgc-analyser`) and a key with read and write access to it.
   - Backblaze B2: Buckets, then Create a Bucket (Private). Application Keys, then Add a New
     Application Key for that bucket (Read and Write). The endpoint is on the bucket's card, like
     `s3.us-east-005.backblazeb2.com`: use `https://` plus that, and the middle part
     (`us-east-005`) as the region.
   - Cloudflare R2: an R2 bucket and an R2 API token (Object Read & Write). Endpoint
     `https://<account id>.r2.cloudflarestorage.com`, region `auto`.
2. **Upload today's data** (optional, but the meta is empty until the first refresh otherwise). Put
   the `STORE_*` values in `.env.local`, then run `npm run push-data`. Remove them again afterwards
   if you want local runs to keep using `data/`.
3. **Add the refresh secrets on GitHub.** In the repository, open Settings, then Secrets and
   variables, then Actions, and add `STORE_BUCKET`, `STORE_ENDPOINT`, `STORE_ACCESS_KEY_ID`,
   `STORE_SECRET_ACCESS_KEY`, `STORE_REGION` and (optional) `GEMINI_API_KEY`
   (`gh secret set -f .env.local` sets them all from the file). Then open the Actions tab, pick
   "Meta refresh" and choose "Run workflow" once to check it works. After that it runs every 6 hours.
4. **Import the repository in Vercel** and set these environment variables:

   | Variable | Value |
   |---|---|
   | `STORE_BUCKET` | the bucket name |
   | `STORE_ENDPOINT` | the bucket's S3 endpoint |
   | `STORE_REGION` | B2: the region in the endpoint (`us-east-005`); R2: `auto` |
   | `STORE_ACCESS_KEY_ID`, `STORE_SECRET_ACCESS_KEY` | B2: keyID and applicationKey; R2: the API token's keys |
   | `GEMINI_API_KEY` | optional, for the AI write-ups |

5. **Deploy.** `/api/data-status` shows how fresh the data is, and the Meta page warns when the
   last refresh is more than 12 hours old.

## Under the hood

Next.js 16 (App Router), React 19, Tailwind CSS 4, TypeScript. Game data and damage come from
`@pkmn/dex`, `@pkmn/sim` and `@smogon/calc`; usage stats from Smogon; replays from Pokémon
Showdown; tournament team lists from Limitless. AI write-ups use Google Gemini's free tier and
never choose Pokémon or grades. [DESIGN.md](DESIGN.md) describes the look.

## Credits

Pokémon and all related names are trademarks of Nintendo, Game Freak and The Pokémon Company. This
is a fan-made tool with no affiliation. Sprites are served by Pokémon Showdown. Thanks to Smogon
for the usage statistics and to Limitless for the tournament data.
