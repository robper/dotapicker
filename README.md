# Dota Picker

A Dota 2 draft helper. Enter the heroes picked so far (your team, the enemy team and bans) and it ranks every remaining hero as your next pick. Each suggestion gets an **estimated win %**, based on recent **Divine and Immortal** ranked matches.

## Quick start

```sh
npm install
npm run fetch-data   # downloads current-patch Divine+ matches (a few minutes), writes public/data/stats.json
npm run dev          # http://localhost:5173
```

Other scripts: `npm test` (unit tests), `npm run build` / `npm run preview` (static production build in `dist/`).

## Using it

- Click a draft slot, then click a hero, or type in the search box and press **Enter**. Aliases work, e.g. `am`, `wr`, `es`. After each hero the next empty slot is selected for you.
- Filter suggestions by **lane**: Safe lane (usually pos 1/5), Mid (pos 2) or Off lane (pos 3/4). A hero is listed under a lane when at least 20% of its games are played there. Expand a row to see the hero's full lane split.
- Suggestions update live. Click a row to see how much each ally and enemy pairing adds or takes away. Click **Pick** to add that hero to the team you're suggesting for.
- **Suggest for: Enemy** swaps the two sides so you can see what the enemy is likely to want.
- **Win %** shows the estimated win rate for the pick. **Draft edge** shows how much this draft moves it compared with the hero's normal win rate.
- The draft is saved in the URL (`#a=…&e=…&b=…&m=…`), so reloading keeps it and you can share the link.

## Draft summary

Once both teams have five heroes, the **Summary** tab opens (or tap **Draft summary**). Tap ☆ on your own hero in the draft to get the personal section. The summary has:

- **Win chance** for the whole draft, plus how it changes if the game ends early (< 32 min), mid (32–45) or late (45+).
- **Game plan**: whether to play early or scale, your best hero pair, the enemy hero your team struggles with most, the easiest target, lane verdicts and composition gaps.
- **Your hero**: your lane opponents, which ally to play around, good and bad matchups, and your hero's win rate by game length.
- **Positions** for both teams, suggested from lane stats and Valve's role ratings. Change any with its dropdown; the lanes update.
- **Lanes**: safe lane vs their off lane, mid vs mid, off lane vs their safe lane. These are whole-game matchup effects, not laning results.
- **Composition**: summed initiation, disable, burst, durability, mobility and pushing ratings for each team.
- **Coaching from AI**: copy or share a ready-made prompt with the draft and all these numbers to Claude or ChatGPT for item builds, ability use and positioning. Nothing is sent anywhere by the app itself.

## Data

`scripts/fetch-data.ts` uses the [OpenDota](https://www.opendota.com) explorer to query the `public_matches` table one day at a time. It keeps:

- ranked matchmaking (`lobby_type = 7`) in All Pick or Captains Mode (`game_mode IN (2, 22)`)
- `avg_rank_tier >= 70`, which is Divine 1 and above, including Immortal

By default it uses everything since the current patch was released, capped at 30 days. If the patch is less than 3 days old it uses the last 7 days instead. Use `npm run fetch-data -- --days N` to choose a different window. No API key is needed. Each explorer query costs 10 of OpenDota's 60 requests per minute and 3,000 per day. The script therefore waits 11 s between queries: a 16-day window takes about 4 minutes and a 30-day window about 7, using at most ~300 of the daily requests. On a rate limit it waits a minute and retries, and failed days get a second attempt at the end. If more than 10% of days still fail, it stops without overwriting the existing stats.

### Game length, role ratings and the draft model

- Each match's duration puts it in a game-length bucket (< 32, 32–45, 45+ minutes), giving every hero a Divine+ win rate per bucket.
- Role ratings (carry, support, initiator, disabler, …, 0–3 each) come from Valve's official hero data feed, one request per hero. If it fails, positions use lane stats only and the composition section is hidden.
- The whole-draft win chance adds both teams' hero strengths, synergies within each team and all 25 cross-team matchups. Summing that many effects overstates certainty, so every refresh holds the most recent day out, scores those matches with the other days' data, and fits one scaling factor that makes the predictions match the real results. The log shows the fit and a reliability table. The held-out day is then added to the totals.

### Lanes

OpenDota doesn't record positions 1–5 for public matches, but its `scenarios/laneRoles` endpoint has games per hero in each lane, from its parsed matches. The script makes one request per lane, three in total. Lanes can't tell pos 1 from pos 5 (both safe lane) or pos 3 from pos 4 (both off lane), and they cover all ranks, not only Divine and Immortal. If the request fails, the app hides the lane filter.

Nothing in the pipeline needs an API key or a login.

### Output

The output, `public/data/stats.json` (~330 KB, ~130 KB gzipped), contains each hero's games and wins, plus two N×N matrices: games together on the same team, and games against each other.

## How picks are scored

The model adds up log-odds, with L = logit and σ = sigmoid:

```
β_c          = L(hero c's win rate)                      (base strength)
synergy(c,a) = L(rate c+a win together) − L(σ(β_c + β_a))    for each ally a
counter(c,e) = L(rate c beats e)        − L(σ(β_c − β_e))    for each enemy e
win%         = σ(β_c + Σ synergy + Σ counter)
```

Each pair's rate is shrunk towards the "no interaction" expectation using 100 pseudo-games. A pair seen only a handful of times therefore barely moves the result. Rows that rely on fewer than 50 games for any pair are marked **low sample**. The code is in `src/lib/scoring.ts`.

## Daily refresh

`.github/workflows/refresh-data.yml` runs every day at 06:00 UTC, when started by hand, and on every push to `main`. It fetches fresh data, builds the site and deploys it to GitHub Pages. The snapshot is never committed, so the daily run doesn't add commits. To set it up:

1. Push this repo to GitHub.
2. Go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.

GitHub turns off scheduled workflows after 60 days with no activity in the repo. If that happens, re-enable the workflow in the Actions tab.

To refresh a local copy instead, add a cron job (`crontab -e`):

```
0 7 * * * cd /path/to/dotapicker && /usr/local/bin/npm run fetch-data >> fetch.log 2>&1
```
