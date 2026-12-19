# Mikibot combat stats

A static website (GitHub Pages) with charts for balancing Mikibot's combat: win rates, pick rates and per-use
numbers for every move, card and stance, plus fights per day, NPC levels, ranks and traits.

The bot fills it in by itself. Once a day (00:15 UTC) it commits the totals of each finished day to `data/`
(`src/combat/dataSite.js` in the bot). Only totals are sent: no player names, Discord ids, fight ids or decks.

## Files

| Path | What it is |
|---|---|
| `index.html`, `style.css`, `app.js` | The site. Plain HTML, CSS and JavaScript, no build step |
| `data/` | Written by the bot. Don't edit it by hand |
| `data/index.json` | The days there are (fights, players, patches); a day still in progress is `"partial": true` |
| `data/meta.json` | Names, emoji and texts of every move, card, stance, tower, trait, persona, NPC level and rank |
| `data/days/YYYY-MM-DD.json` | One UTC day, as sums grouped by patch, mode, team size, who (players / NPC sides) and rank |
| `demo/` | Made-up data from bot-vs-bot fights, shown at `?demo` |

In a day file, each item (`move:jackpot`, `card:spicy`, `stance:root`, `pop:well`) is an array in the order of
`cols`: `n` sides that had it, `w` of those won, `u` sides that used it, `uw` of those won, `deck` Glorps that
had it, then the engine's counters (uses, combos, encores, fizzles, drawn, ✨ paid, damage, heal, self-damage,
✨ made, ✨ drained, lobs, lobs that hit, shifts, turns). Trailing zeros are dropped. Because everything is a
sum, the site adds up any set of days and groups.

## Setting it up (once)

1. Make this a GitHub repo (public: GitHub Pages on a free account only serves public repos) and push these files.
2. **Settings → Pages:** Source "Deploy from a branch", branch `main`, folder `/ (root)`.
3. Make a **fine-grained personal access token**: only this repository, permission **Contents: Read and write**,
   nothing else. Pick an expiry date and note it down: the bot stops sending when it runs out.
4. In the bot's `.env`:
   ```
   STATS_GITHUB_REPO=<owner>/<repo>
   STATS_GITHUB_TOKEN=<the token>
   ```
   Optional: `STATS_GITHUB_BRANCH` (default `main`), `STATS_GUILD_ID` (default: the Mikicord server),
   `STATS_SITE_URL` (default: the Pages address).
5. Restart the bot. It logs `[combat] stats site: …` and sends what it has a minute later. In Discord, a mod can
   send right away with `.combatdata publish`, or rebuild every day with `.combatdata publish all`.

## Working on the site

Look at it locally: `python -m http.server` in this folder, then open http://localhost:8000/?demo

New demo data (from the bot's folder): `node src/combat/tools/siteDemo.js ../combat-stats 3000 35`
(3,000 fights over 35 days).

When the site needs a number the day files don't have yet, add it to `dayFile()` in the bot's
`src/combat/dataSite.js`, then run `.combatdata publish all` so every past day is built again with it.

The bot commits to `main` on its own, so pull before you push.
