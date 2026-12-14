# Roster Management App

Manage the Chicago Bears depth chart and full roster (active 53, practice squad, reserve lists), with every player enriched by PFF Pro data: grades and league rank, snaps, bio, college and draft.

## How it works

| Piece | What it is |
|---|---|
| `data/bears-roster.json` | **The roster you manage.** Players, statuses, Ourlads acquisition codes, depth chart and coaching staff. First transcribed from Ourlads; edited through the app from then on. Committed to git, so every change has history. |
| `data/pff-cache/` | PFF data from the last sync (git-ignored, since PFF data is licensed). |
| `server/` | Express API. `GET/PUT /api/roster` reads and saves the roster; `POST /api/pff/sync` refreshes PFF. Serves the built front end. |
| `src/` | React front end (Vite). |

PFF is not the source of truth for roster status, because its API has no practice-squad or reserve-list data. Your roster file decides who is on the team and where they sit on the depth chart; PFF adds grades and stats to each player.

## Setup

Needs Node 22+.

```sh
npm install
cp .env.example .env    # add your PFF Pro API key (PFF_API_KEY)
npm run sync:pff        # pull PFF data into data/pff-cache/
npm run refresh         # everything: PFF reports, careers, contracts, market, prospects, free-agent and prospect careers, then rebuild
npm run dev             # app on http://localhost:5173, API on :3001
```

For a production-style run: `npm run build && npm start`, then open http://localhost:3001.

In the Claude Code cloud environment no `.env` is needed: the network proxy adds the saved PFF key to requests to `api.pff.com`.

## Using the app

- **Depth chart**: offense, defense and special teams, plus the practice squad and reserves. Player colours follow Ourlads: returning (blue), new for 2026 (orange), 2026 draft pick (magenta), 2026 undrafted rookie (teal). Each player shows their PFF grade, coloured by PFF's grade bands.
  Turn on **Edit depth chart** to drag players: reorder within a spot or drop them on another spot, including an empty one (on a phone, press and hold, then drag). ✕ takes a player off a spot; "+ Add…" adds one.
- **Full roster**: every player in one sortable table, filtered by active, practice squad or reserves, and by position or name.
- **PFF comparison**: your depth chart next to PFF's, position by position. It flags different starters, players PFF lists at a position where you don't (and where you have them), backups who outgrade the starter by 5+ points, and PFF depth-chart players who aren't on your active roster. Your slot names map to PFF's (RB→HB, NB→SCB, TE→TE-L/TE-R, LDE→DLE…). PFF-only slots such as SLB appear at the bottom.
- **Player panel**: click any player for their profile, every PFF team report they appear in (passing, receiving, pass rush, coverage, returns and so on; key stats first, with "show all" for the full set), and an edit form for status, jersey, position, acquisition, availability and notes. Moving a player from active to a reserve list takes them off the depth chart.
- **Grades: This season / NFL career / NFL + college / NFL preseason**: switch the grade shown everywhere (depth chart, roster, comparison). Career grades are the snap-weighted average of PFF's season grades, Σ(grade × snaps) ÷ Σ snaps, shown with a **C** (NFL), **C+** (NFL + college) or **P** (preseason) mark. NFL career counts regular season and playoffs only; preseason is kept separate as its own grade. "NFL + college" is mainly for young players with little NFL time. Override one player from the small toggle in the roster table's grade column, or from the player panel. Overrides are saved in your browser.
- **Career**: the player panel lists every NFL and college season PFF has (team, snaps, grade, position stats), with career totals. Players are graded on their unit's overall grade (offense or defense); kickers, punters and long snappers on their own grade. Preseason seasons are hidden unless you tick **Show preseason**. (PFF's unfiltered career data mixes preseason in, so the app requests NFL weeks 1–18 plus playoffs and preseason weeks separately.)
- **Sync careers** (or `npm run sync:careers`) fetches career history for anyone missing it or last fetched over a day ago. PFF limits reads per minute; the app waits out the limit, so a full refresh takes a few minutes.
- **Autosave**: every change (depth chart moves, roster moves, edits) saves about half a second later, to `data/bears-roster.json` locally or the artifact database on claude.ai. The header shows the save status; **Undo** steps back through recent changes.
- **Navigation**: tabs and player pages have their own addresses (`#roster`, `#player-cole-kmet`), so the browser or phone Back gesture works, and player pages have a Back button.
- **Sync PFF** refreshes grades and stats, including all 19 PFF team reports (this takes a few minutes; PFF's reports are slow). A report that times out keeps its previous copy and is listed as a warning. Players are matched to PFF by name (with a same-team, first-initial fallback for nicknames). If a match is wrong, set the PFF player id in the player panel.

## PFF CLI

The same API is available from the terminal through [Restish](https://rest.sh), e.g. `restish pff team-roster nfl chicago-bears -o json`. See developer.pff.com for setup.

## 2027 offseason simulator

The **2027 offseason** tab plays out the offseason without touching the real roster:

- **Cap baseline** (`data/offseason-2027.json`): OverTheCap's Bears calculator, 2027 tab, transcribed from screenshots: team cap $329,114,912, 43 contracts totalling $351,273,983 (−$22,159,071 of space), each player's base, prorated bonus, guarantees, cap hit, dead money and savings, plus the pending free agents with their UFA/RFA/ERFA type. A $366,334 gap between OverTheCap's total and the itemized contracts is carried as other liabilities (most likely dead money from released players).
- **Cuts**: pre–June 1 uses OverTheCap's dead money; post–June 1 keeps this year's prorated bonus and guaranteed pay in 2027 and moves the rest to 2028.
- **Re-sign / tender / let walk** pending free agents, and **add signings** (free-agent targets or anyone). A new deal's 2027 cap hit is its signing bonus prorated over up to five years plus an even share of the rest. Only the top 51 cap hits count.
- **Contract estimates** (`npm run sync:market`): for each pending free agent, the closest comparable veteran contracts signed 2024–26 at the same PFF position, matched on the season-before PFF grade, snaps and age (PFF league-wide leaderboards + nflverse contracts), scaled to a ≈$330M 2027 cap. Each estimate shows its comparables.
- **2027 depth chart and roster completeness**: each scenario has its own depth chart, starting from today's. Cut players and free agents who walk drop off; undecided free agents show as "FA?"; place new signings with Edit. Above it: players on the 2027 roster (of 53), starting spots filled (offense + defense), the spots that need a starter, and each position group against a typical 53-man roster. Undoing a cut puts the player back in his spot.
- **2027 free-agent browser** (New signings → Browse 2027 free agents): players around the league whose contracts end after 2026 (as of today; some will be extended or tagged), the top 30 at each position by PFF grade over 2025–26, each with an estimated contract from the comparable-contracts model and its comparables. Filter by position, unrestricted only, or search; Sign adds the player at his estimate, and the terms (years, per year, total, bonus, guarantees, or a 2027 cap-hit override) stay editable.
- **2027 draft**: the Bears' picks (ownership in `data/offseason-2027.json` → `draftPicks`; the 1st-rounder is traded away) at the slot projected from current records (worst record first; playoffs and compensatory picks not modeled), editable for trades, with each rookie's 2027 cap hit from the 2026 rookie contract at the same slot scaled to the 2027 cap (about 90% of a quarter of the deal, checked against the Bears' 2026 picks). Give a pick a position (and optionally a prospect name) to put the rookie on the 2027 depth chart. No prospect rankings: there's no open big board to draw on.
- **Scenarios** are named, duplicated and autosaved (`data/offseason-scenarios.json` locally, the artifact database on claude.ai).

## Contracts

`npm run sync:contracts` downloads nflverse's copy of OverTheCap contract data (`historical_contracts.parquet` from the nflverse-data `contracts` release) and matches it to the roster by name, then draft year, college and position. Each player page shows the current deal, cap by season and contract history; the roster table has a sortable cap-hit column. The data is cached in `data/pff-cache/contracts.json` (git-ignored). It can lag OverTheCap by days, and the CSV version of the same release stopped updating in 2022, so the app reads the Parquet file.

## Mobile / claude.ai artifact

`npm run build:artifact` bundles the app into one page, `dist/artifact.html`, with a snapshot of the roster, PFF data, team reports and career history built in. Published as a private claude.ai artifact, it works on a phone while you're signed in to Claude. Roster edits there save to the artifact's own database (document `app/roster`, writable only by the owner and editors), not to this repo; ask Claude to pull them back into `data/bears-roster.json`. The artifact can't call PFF, so refreshing its data means rebuilding and republishing. `dist/` is git-ignored because the snapshot contains licensed PFF data.
