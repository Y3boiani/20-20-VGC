<div align="center">

# 20/20 VGC Analyser

**Grade the click, not the dice.**

![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Tests](https://img.shields.io/badge/tests-vitest-6E9F18?logo=vitest&logoColor=white)
![Gemini free tier](https://img.shields.io/badge/AI-Gemini_free_tier-8E75B2?logo=googlegemini&logoColor=white)
![Format](https://img.shields.io/badge/format-Pok%C3%A9mon_Champions_VGC-E3350D)

Built with Next.js · `@smogon/calc` · `@pkmn/sim` · Smogon usage stats · Pokémon Showdown replays · Limitless tournament lists · Google Gemini

### [Try it live → vgcanalyzer.vercel.app](https://vgcanalyzer.vercel.app)

</div>

---

Most game reviews judge a play by what happened next. If your Protect read was right but the
opponent crit through the other slot, the "result" says you lost, and the review says you misplayed.
20/20 VGC Analyser reviews **Pokémon Showdown VGC replays turn by turn**, and grades each decision
only on what the player could know when they clicked.

> **Core principle:** grade the decision, not the outcome. Every turn is judged with the information
> the player had *before* it: the opponent's likely sets, speeds and habits, learned from earlier
> turns and from thousands of real games. Never from the turn itself or anything after it.

- **Hindsight-free.** Beliefs about the opponent's team only use turns before the one being graded.
  A test (`hindsight.test.ts`) fails if a later turn ever leaks in.
- **Their call and the dice are kept apart.** Each turn reports three separate things: how good
  your choice was, how much the opponent's choice helped or hurt you, and how much luck (crits,
  misses, damage rolls, speed ties) moved the game.
- **Built on real data, refreshed about every 5 hours.** Usage, sets, cores and speed tiers come from
  Smogon's monthly stats blended with ladder games and tournament team lists the app collects itself.

It is made for **Pokémon Champions VGC** (Regulations M-A to M-D, and new ones as Showdown adds
them). Older formats are refused with a clear message, because their mechanics (Tera, EVs,
Dynamax) don't match.

<p align="center"><img src="docs/images/home.png" alt="Home page: an example game with each turn's call, the opponent's call and luck shown apart" width="900"></p>

---

## ⚙️ How It Works

There are two halves: a **data pipeline** that keeps the meta current, and a **review engine** that
grades a replay with that data.

```mermaid
graph TD
    subgraph Sources["Public sources"]
        SD["Pokémon Showdown<br/>ladder replays"]
        SM["Smogon<br/>monthly usage stats"]
        LM["Limitless<br/>tournament team lists"]
        SF["Showdown formats config<br/>new regulations"]
    end

    subgraph Refresh["Meta refresh (GitHub Actions, about every 5 h)"]
        F["Fetch new games<br/>since the last run"]
        T["Tally each day<br/>usage, sets, partners, leads"]
        C["Compact replays older<br/>than 14 days into day totals"]
        S["Rebuild format stats<br/>14-day decay half-life"]
        R["Rebuild the rule book<br/>what sets each team needs"]
        G["Gemini labels<br/>checked against the data"]
    end

    subgraph Store["Object storage (S3-compatible bucket)"]
        B[("stats, day totals,<br/>rule book, regulations")]
    end

    subgraph App["Next.js app (Vercel)"]
        RV["Replay review"]
        MT["Meta"]
        BD["Build a team"]
        BL["Team builder & check"]
    end

    SD --> F --> T --> C --> S
    SM --> S
    LM --> R
    SF --> S
    S --> R
    G --> R
    S --> B
    R --> B
    B --> RV
    B --> MT
    B --> BD
    B --> BL
```

And this is what happens to **one turn** of a replay:

```mermaid
graph LR
    P["Turns before this one"] --> BE["Beliefs<br/>Bayes over each<br/>opposing set"]
    D["Certain deductions<br/>immunities, Choice lock,<br/>Intimidate, status"] --> BE
    BE --> EV["Evaluate every pair<br/>of joint actions<br/>damage, speed, Protect,<br/>Fake Out, redirection"]
    EV --> WM["Win model<br/>what each change<br/>on the board is worth"]
    WM --> GM["Solve the turn<br/>as a simultaneous game<br/>QRE + Nash"]
    GM --> GR["Grade your choice<br/>regret vs the best option"]
    GM --> OP["Their call<br/>vs what they'd usually do"]
    EV --> LK["Luck<br/>crits, misses, rolls"]
```

1. **Beliefs.** Before team preview reveals anything, each opposing Pokémon could be running any of
   the sets real players use. Usage stats give the starting odds. Each earlier turn updates them
   with Bayes' rule: a move that was used, an item that showed, a speed order that was seen,
   damage that was or wasn't taken.
2. **Deductions.** Some things are certain, not likely: a Pokémon that took no damage from a Ground
   move doesn't need to be guessed about. `deduce.ts` locks those in (status, immunities,
   Intimidate, Choice items).
3. **Evaluation.** Every combination of your two actions against their two is scored with
   `@smogon/calc` damage, speed beliefs (including Tailwind, Trick Room and priority), and the
   doubles mechanics that matter: Protect, Fake Out, redirection, spread moves, switching.
4. **Win model.** A logistic model fitted on real ladder games says how much each change on the
   board (HP, a KO, Tailwind, the Mega, status, boosts) is worth right now. Values stay in a
   familiar unit, 1% HP at an even board = 0.01, and shrink as a game gets lopsided, where single
   turns matter less. Parameters are refit by `npm run calibrate` into `src/lib/engine/fitted.json`.
5. **The turn as a game.** Both players choose at once, so each turn is solved as a simultaneous-move
   game. A quantal response equilibrium models a realistic opponent (good players, not perfect
   ones), and a Nash solver (regret matching+ and magnetic mirror descent) gives the theoretical
   best mix.
6. **Grading.** Your choice is graded by its **regret**: how much expected value it gave away
   against your best option. A play the equilibrium itself mixes in often counts as a sound
   guess, not a mistake, even when the read didn't favour it this time.

| Grade | Regret (1.0 ≈ one Pokémon's full HP at an even board) |
|---|---|
| Best call | 0.03 or less |
| Good call | up to 0.10 |
| Slightly off | up to 0.20 |
| Mistake | up to 0.40 |
| Big mistake | more than 0.40 |
| Only option | only one legal choice |
| Not enough info | the choice couldn't be read from the replay |

---

## 📦 Features

### 🔍 Review a game (`/replay`)

- Paste a Showdown replay link. Every turn gets a grade, worked out in about 0.1–0.45 s per game.
- A play-by-play feed of each turn, with what you knew going in (likely sets, who outspeeds whom).
- **Your call, their call, the dice:** each turn says separately what your choice gave away, how
  much the opponent's read swung it, and how much luck did, so a crit doesn't count as a misplay.
- A game strip shows every turn's grade and swings at a glance; your costliest mistakes come first.
- Review either side (`?side=p2`) and link straight to a turn (`#turn-12`).
- Optional AI coach write-up (Gemini). It explains the engine's grades; it never makes them.

<p align="center"><img src="docs/images/review.png" alt="A replay review: decision scores, the turns that mattered most, a short summary and the game strip" width="800"></p>

### 📈 Meta (`/meta`)

- Usage with **sample-size-aware trends**: a Pokémon only shows as rising or falling when the
  number of games supports it.
- How each Pokémon is built: moves, items, abilities, spreads and teammates (`#mon=Name`).
- Speed tiers, roles (speed control, Fake Out, redirection, Intimidate, spread, weather, terrain)
  and archetype mix.
- **Learned cores:** groups of Pokémon that appear together more than chance, found with Louvain
  clustering on a lift graph of real teams.
- A data-health line that says how fresh the data is and warns when a refresh is overdue.

<p align="center"><img src="docs/images/meta.png" alt="The Meta page: rising and falling Pokémon, the usage table and Rillaboom's sets" width="800"></p>

### 🧩 Build a team (`/build`)

- Start from a Pokémon or a core (`?core=A,B`), or **describe an idea in a sentence**
  ("Mega Charizard Y sun with Whimsicott support"). The brief becomes a plan: pinned Pokémon,
  roles to fill, speed goals.
- Guided draft scoring suggests teammates with a reason for each.
- **Finish it for me:** a beam search over the draft scorer builds whole teams, with
  archetype-aware spreads and sets chosen for the team as a whole (Item Clause respected).
- The AI only narrates the teams it's shown. It never picks Pokémon; without a key the app writes
  its own summary.

<p align="center"><img src="docs/images/build.png" alt="Build a team: six slots and popular starting points with usage" width="800"></p>

### 🛠️ Team builder and check (`/builder`)

- Six cards and an editor drawer, with Showdown paste import and export.
- A team report: matchups against the most used Pokémon, speed benchmarks, roles, synergy combos
  with a "why", weather clashes, and warnings (more than two Mega Stones, missing roles).
- Quick damage calc against common sets.
- Share a whole team in one link (`#team=…`); the team lives in the URL, not on a server.

### 💾 My teams (`/teams`)

- Saved teams, favourites and recent reviews stay in your browser's local storage. No accounts.

### 🗓️ Regulations look after themselves

- New regulations are found automatically from Showdown's formats config and adopted.
- A regulation with no Smogon stats yet borrows the previous one's usage, shrunk toward our own
  games as they come in (weight n / (n + 150) games).
- Retired regulations keep their stats forever; their raw day totals are kept for a year.

### 🎨 Themes

- Two Poké Ball themes (Dusk at night, Premier by day) and a Mega Sceptile mascot. Motion stays
  under 300 ms and turns off for reduced-motion users.

---

## 🛠️ Setup

### Prerequisites

- **Node.js 20+** (the refresh workflow uses 22)
- **npm**
- *Optional:* a free [Google Gemini API key](https://aistudio.google.com/apikey) for the AI write-ups

### Install & run

```bash
git clone https://github.com/Y3boiani/20-20-VGC.git
cd 20-20-VGC
npm install
cp .env.example .env.local   # optional: add GEMINI_API_KEY
npm run dev                  # http://localhost:3000
```

Without a Gemini key everything still works: the app writes its own plain summaries instead. The
meta refreshes itself every 6 hours while the server runs (`REFRESH_EVERY_HOURS`, `0` turns it
off). The first run backfills recent games and can take several minutes; the Meta page shows
when one is running.

### Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 3000 |
| `npm run build` / `npm start` | Production build and server |
| `npm test` | Tests (vitest) |
| `npm run typecheck` | TypeScript check |
| `npm run refresh` | One meta refresh: new ladder games, Smogon stats, tournament lists, the rule book. `-- --no-fetch` rebuilds offline |
| `npm run ingest` | A refresh with a backfill of older games (`--days`, `--cap`, `--min-rating`) |
| `npm run calibrate` | Refit the win model and opponent model from cached replays |
| `npm run eval-sets` | Date-split check of set choice against real team sheets |
| `npm run push-data` | Upload this machine's `data/` to the hosting bucket |

### Environment variables

| Variable | Needed for |
|---|---|
| `GEMINI_API_KEY` | AI write-ups (optional, free tier) |
| `STORE_BUCKET` | Use an S3-compatible bucket instead of the local `data/` folder |
| `STORE_REGION` | The bucket's region (AWS e.g. `us-east-1`, R2 `auto`) |
| `STORE_ENDPOINT` | Only for non-AWS providers (B2, R2, MinIO) |
| `STORE_ACCESS_KEY_ID`, `STORE_SECRET_ACCESS_KEY` | A key with read and write access to the bucket |
| `STORE_PREFIX` | Optional folder inside the bucket |
| `REFRESH_EVERY_HOURS` | In-app refresh timer (default 6, `0` = off) |
| `CRON_SECRET` | Protects `/api/cron/refresh` for hosted cron |

### Hosting on Vercel

Vercel serves the site. The data lives in an S3-compatible bucket, and a GitHub Actions workflow
(`.github/workflows/refresh.yml`) refreshes it. The workflow wakes every hour and refreshes once
the data is 5 hours old (otherwise it stops within a minute), because GitHub starts scheduled runs
late or skips them when it's busy. Each run also switches its own schedule back on, since GitHub
turns schedules off in a repository with no commits for 60 days. The refresh runs on GitHub because
catching up on a day of games can take over 10 minutes, and Vercel stops functions after 5.

```mermaid
graph LR
    GA["GitHub Actions<br/>hourly check,<br/>refresh at 5 h old"] -- writes --> BK[("S3 bucket")]
    BK -- reads --> VC["Vercel<br/>vgcanalyzer.vercel.app"]
    GH["git push to main"] -- deploys --> VC
```

1. **Make a private bucket** and a key that can read and write it.
   - **AWS S3:** create the bucket, then an IAM user with a policy allowing `s3:ListBucket` on the
     bucket and `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on its objects. Create an access
     key for that user. No endpoint needed; set the region (e.g. `us-east-1`).
   - **Backblaze B2** (no card needed): a private bucket and an application key (Read and Write).
     The endpoint is on the bucket's card, like `s3.us-east-005.backblazeb2.com`: use `https://`
     plus that, and the middle part (`us-east-005`) as the region.
   - **Cloudflare R2:** an R2 bucket and an API token (Object Read & Write). Endpoint
     `https://<account id>.r2.cloudflarestorage.com`, region `auto`.
2. **Upload today's data** (optional; otherwise the meta is empty until the first refresh). Put the
   `STORE_*` values in `.env.local` and run `npm run push-data`.
3. **Add the secrets on GitHub** (Settings → Secrets and variables → Actions):
   `STORE_BUCKET`, `STORE_REGION`, `STORE_ACCESS_KEY_ID`, `STORE_SECRET_ACCESS_KEY`, plus
   `STORE_ENDPOINT` for B2/R2 and optionally `GEMINI_API_KEY`. `gh secret set -f .env.local` sets
   them all from the file without printing them. Then run "Meta refresh" once from the Actions tab.
4. **Import the repository in Vercel** and add the same variables under Environment Variables.
5. **Deploy.** `/api/data-status` shows how fresh the data is. If the bucket variables are missing,
   the site says so plainly instead of failing.
6. **Add an outside trigger** (recommended). GitHub's own schedule can go hours without firing, so a
   free [cron-job.org](https://cron-job.org) job starts the workflow every hour through the GitHub
   API; the run stops within a minute unless the data is 5 hours old.
   - Create a fine-grained token (GitHub, Settings, Developer settings, Fine-grained tokens) for
     this repository only, with **Actions: Read and write** and nothing else.
   - In cron-job.org, create a job: URL
     `https://api.github.com/repos/<owner>/<repo>/actions/workflows/refresh.yml/dispatches`,
     every hour, method `POST`, headers `Authorization: Bearer <token>`,
     `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`,
     `Content-Type: application/json`, body `{"ref":"main","inputs":{"if_older_than":"5"}}`.
     GitHub answers `204` when the run is queued.
   - The token expires; make a new one before then and paste it into the job.

---

## 🧪 Tests

```bash
npm test            # vitest, 100+ tests across 23 files
npm run typecheck   # tsc --noEmit
npm run eval-sets   # set-choice quality on held-out real team sheets
```

What's covered:

| Area | Tests |
|---|---|
| **Hindsight rule** | `hindsight.test.ts`: changing a later turn must not change an earlier grade |
| Engine | grading, deductions, equilibrium solvers |
| Replays | log parser, play-by-play feed |
| Teams | draft scoring, whole-team builder, plans from briefs, speed, team report (incl. Mega abilities) |
| Knowledge | rule book, synergy |
| Refresh | incremental fetch, compaction, crash recovery, regulation lifecycle, S3 store (retries, locking) |

---

## 🧩 Module Overview

<details>
<summary><b>Click to expand the source map</b></summary>

| Path | What it does |
|---|---|
| `src/app/` | Pages (`/`, `/replay`, `/meta`, `/build`, `/builder`, `/teams`) and API routes |
| `src/app/api/` | `replay`, `meta`, `usage`, `dex`, `calc`, `draft`, `plan`, `ideas`, `team`, `team-review`, `commentary`, `formats`, `data-status`, `cron/refresh` |
| `src/lib/formats.ts`, `registry.ts` | Champions formats (`MAX_SP` 32, `MAX_SP_TOTAL` 66) and the live regulation registry |
| `src/lib/dex.ts` | Damage calc wrapper, types, `makePokemon`, `damage` |
| `src/lib/usage.ts` | Smogon monthly stats, cached and blended with our replay stats |
| `src/lib/replay/` | Replay fetch, log parser, play-by-play feed |
| `src/lib/engine/belief.ts` | Exact Bayes beliefs over each opposing set |
| `src/lib/engine/deduce.ts` | Certain deductions (status, immunities, Intimidate, Choice) |
| `src/lib/engine/evaluate.ts` | One-turn evaluator: damage, speed beliefs, doubles mechanics |
| `src/lib/engine/equilibrium.ts` | QRE and Nash solvers (regret matching+, magnetic mirror descent) |
| `src/lib/engine/valueModel.ts` | Logistic win model |
| `src/lib/engine/analyze.ts` | Puts it together: grades, their call, luck, key mistakes |
| `src/lib/engine/fitted.json` | Parameters fitted by `npm run calibrate` |
| `src/lib/plain.ts` | Plain-language wording for reviews |
| `src/lib/ingest/` | Replay ingest, own usage stats, trends, tournament lists (Limitless) |
| `src/lib/refresh/` | Refresh job, `Store` interface (local folder or S3), compaction, regulations, lock, timer |
| `src/lib/meta.ts` | Meta snapshot: trends, sets, speed, cores, roles |
| `src/lib/knowledge/` | Set-fit needs, learned rule book, synergy, archetypes, core clustering |
| `src/lib/team/` | Team report, draft scoring, set choice, whole-team builder, brief → plan, roles, paste |
| `src/lib/llm/` | Gemini calls: coach reviews, team narration, brief parsing |
| `src/lib/saved.ts`, `share.ts` | Browser-saved teams and share links |
| `scripts/` | `refresh`, `calibrate`, `eval-sets`, `push-data`, sprite generation |
| `.github/workflows/refresh.yml` | The meta refresh (hourly check, refreshes once data is 5 h old) |

</details>

---

## ⚠️ Limitations & Future Outlook

Honest numbers, from the latest calibration and checks:

- **Win model:** log loss **0.584** on 916 held-out turns (0.693 is a coin flip; the previous model
  was 0.623). Useful, but a board state still hides a lot.
- **Opponent model:** the realistic-opponent model puts real weight on the action players actually
  chose **69%** of the time, and ranks it first **28%** of the time. About a third of real choices
  are ones it barely considered, usually unusual double-targets or switches.
- **Set choice:** team-aware set choice matches real team sheets slightly better than "top 4 moves
  by usage" (move recall 80.9% vs 80.7%, item 64.3% vs 63.1%) and never produces a set that breaks
  a strong rule on its team (0% vs 0.5%).
- **One turn at a time.** Each turn is solved on its own with a win model for what follows; there's
  no deep search across turns, so long setups (Trick Room turns, sacrifices to get a switch-in)
  can be undervalued.
- **Champions data is young.** Learnsets are approximated from Scarlet/Violet, and a few
  Champions additions (e.g. Aegislash's Special Order) are missing from `@pkmn` data so far.
- **Replays only show what happened.** A choice that can't be read from the log (a Pokémon that
  fainted before moving) is marked "Not enough info" rather than guessed.

**The bet:** most players learn from results, and results are noisy. A review that separates the
decision from the dice and the opponent's read should teach the right lesson from a single game,
not after fifty. Next up: deeper look-ahead for setup turns, a better opponent model from more
ladder data, and per-player habits across many replays.

---

## Acknowledgements

- [Pokémon Showdown](https://pokemonshowdown.com/) for replays, sprites and the formats config
- [Smogon](https://www.smogon.com/stats/) for monthly usage statistics
- [`@smogon/calc`](https://github.com/smogon/damage-calc) and [`@pkmn`](https://github.com/pkmn/ps) for damage and game data
- [Limitless VGC](https://limitlessvgc.com/) for tournament team lists
- [Google Gemini](https://ai.google.dev/) (free tier) for the optional write-ups

[DESIGN.md](DESIGN.md) describes the look. Pokémon and all related names are trademarks of
Nintendo, Game Freak and The Pokémon Company. This is a fan-made tool with no affiliation.
