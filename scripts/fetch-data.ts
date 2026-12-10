/**
 * Builds public/data/stats.json from OpenDota's public match data.
 *
 * Pulls ranked (All Pick / Captains Mode) matches with an average rank tier of
 * Divine or higher (>= 70, which includes Immortal), one day per explorer query,
 * and aggregates per-hero win rates plus same-team and opposing-team pair stats.
 *
 * Lane stats (safe / mid / off) per hero come from OpenDota's laneRoles scenarios,
 * and role levels (carry, support, initiator, …) from Valve's official hero data feed.
 * The most recent day is held out to calibrate the whole-draft win chance before it
 * is added to the totals. No API keys are needed for any of it.
 *
 * Usage: npm run fetch-data [-- --days N] [-- --out path]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { baseLogits, sigmoid, type ScoringData } from '../src/lib/scoring';
import { DEFAULT_DURATION_BUCKETS, draftScore } from '../src/lib/summary';
import type { Attr, DraftModelInfo, HeroInfo, StatsFile } from '../src/types';

const API = 'https://api.opendota.com/api';
const CDN = 'https://cdn.cloudflare.steamstatic.com';
const VALVE_HERODATA = 'https://www.dota2.com/datafeed/herodata?language=english';
const MIN_RANK_TIER = 70;
const DAY = 86_400;
const MAX_DAYS = 30;
const MIN_PATCH_DAYS = 3;
const FALLBACK_DAYS = 7;
/**
 * Pause between explorer queries. OpenDota allows 60 request units per minute and
 * an explorer query costs 10 of them, so keep to ~4–5 queries a minute.
 */
const EXPLORER_GAP_MS = 11_000;
/** How long to back off after a 429, unless the server says otherwise. */
const RATE_LIMIT_WAIT_MS = 61_000;
/** Refuse to write stats if more than this share of days couldn't be fetched. */
const MAX_FAILED_DAY_SHARE = 0.1;
const MIN_MATCHES = 5_000;
/** Game-length bucket boundaries (seconds): <32, 32–45, 45+ minutes. */
const DURATION_BUCKETS = DEFAULT_DURATION_BUCKETS;
/** Skip calibration if the held-out day has fewer matches than this. */
const MIN_CALIBRATION_MATCHES = 2_000;

interface OdPatch {
  name: string;
  date: string;
}
interface OdHero {
  id: number;
  localized_name: string;
  aliases?: string[];
  img: string;
  icon: string;
  primary_attr: Attr;
}
interface OdMatchRow {
  match_id: number;
  radiant_win: boolean;
  radiant_team: number[];
  dire_team: number[];
  duration: number;
}
interface OdExplorerResponse {
  rows?: OdMatchRow[];
  err?: string | null;
}

function parseArgs(argv: string[]) {
  const args: { days?: number; out: string } = { out: 'public/data/stats.json' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--days') args.days = Number(argv[++i]);
    else if (argv[i] === '--out') args.out = argv[++i];
  }
  if (args.days !== undefined && !(args.days > 0)) throw new Error('--days must be a positive number');
  return args;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Errors that retrying won't fix, such as a rejected token. */
class FatalRequestError extends Error {}

class RateLimitError extends Error {
  constructor(readonly waitMs: number) {
    super('HTTP 429: rate limited');
  }
}

async function getJson<T>(url: string, init: RequestInit = {}, attempts = 4): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(120_000) });
      if (res.status === 401 || res.status === 403) {
        throw new FatalRequestError(`HTTP ${res.status}: access denied`);
      }
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after'));
        throw new RateLimitError(retryAfter > 0 ? retryAfter * 1000 : RATE_LIMIT_WAIT_MS);
      }
      const body = (await res.json()) as
        | (T & {
            err?: string | null;
            error?: string;
            errors?: { message: string }[];
          })
        | null;
      if (body === null) throw new Error(`HTTP ${res.status}: empty response`);
      const apiError = body.err ?? body.error ?? body.errors?.map((e) => e.message).join('; ');
      if (!res.ok || apiError) {
        throw new Error(`HTTP ${res.status}: ${apiError ?? res.statusText}`);
      }
      return body;
    } catch (err) {
      if (err instanceof FatalRequestError) throw err;
      lastError = err;
      if (attempt < attempts) {
        const wait = err instanceof RateLimitError ? err.waitMs : 2_000 * 2 ** (attempt - 1);
        console.warn(`  request failed (${(err as Error).message}); retry ${attempt}/${attempts - 1} in ${wait / 1000}s`);
        await sleep(wait);
      }
    }
  }
  throw lastError;
}

function explorerUrl(from: number, to: number) {
  const sql = `SELECT match_id, radiant_win, radiant_team, dire_team, duration FROM public_matches
    WHERE start_time >= ${from} AND start_time < ${to}
      AND avg_rank_tier >= ${MIN_RANK_TIER}
      AND lobby_type = 7 AND game_mode IN (2, 22)`;
  return `${API}/explorer?sql=${encodeURIComponent(sql)}`;
}

interface OdLaneRow {
  hero_id: number;
  lane_role: number;
  games: string;
}

/**
 * Games per hero in the safe lane, mid and off lane, keyed by hero id. Comes from
 * OpenDota's parsed matches across all ranks; one request per lane covers every hero.
 */
async function fetchLanes(): Promise<Map<number, number[]>> {
  const byHero = new Map<number, number[]>();
  for (let lane = 1; lane <= 3; lane++) {
    const rows = await getJson<OdLaneRow[]>(`${API}/scenarios/laneRoles?lane_role=${lane}`);
    for (const row of rows) {
      const counts = byHero.get(row.hero_id) ?? [0, 0, 0];
      counts[lane - 1] += Number(row.games);
      byHero.set(row.hero_id, counts);
    }
  }
  if (byHero.size === 0) throw new Error('OpenDota returned no lane rows');
  return byHero;
}

/** Valve role levels per hero id, fetched one hero at a time (there is no bulk endpoint). */
async function fetchRoleLevels(ids: number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  await fetchRoleLevelsInto(out, ids);
  const missing = ids.filter((id) => !out.has(id));
  if (missing.length > 0) {
    // Valve's feed occasionally returns an empty body; one more pass usually fixes it.
    await sleep(5_000);
    await fetchRoleLevelsInto(out, missing);
  }
  return out;
}

async function fetchRoleLevelsInto(out: Map<number, number[]>, ids: number[]) {
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++];
      try {
        const body = await getJson<{ result?: { data?: { heroes?: { role_levels?: number[] }[] } } }>(
          `${VALVE_HERODATA}&hero_id=${id}`,
          {},
          3,
        );
        const levels = body.result?.data?.heroes?.[0]?.role_levels;
        if (Array.isArray(levels) && levels.length === 9) out.set(id, levels);
      } catch {
        // Counted as missing below.
      }
      await sleep(200);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

interface ParsedMatch {
  rad: number[];
  dire: number[];
  radiantWin: boolean;
  bucket: number;
}

const durationBucket = (seconds: number) => {
  let b = 0;
  while (b < DURATION_BUCKETS.length && seconds >= DURATION_BUCKETS[b]) b++;
  return b;
};

/** Fits the draft-score multiplier on held-out matches by maximum likelihood (grid search). */
function calibrateDraftModel(matches: ParsedMatch[], data: ScoringData): DraftModelInfo {
  const beta = baseLogits(data);
  const scores = matches.map((m) => draftScore(data, beta, m.rad, m.dire));
  const ys = matches.map((m) => (m.radiantWin ? 1 : 0));
  const logLoss = (scale: number) => {
    let sum = 0;
    for (let i = 0; i < scores.length; i++) {
      const p = Math.min(1 - 1e-9, Math.max(1e-9, sigmoid(scale * scores[i])));
      sum -= ys[i] ? Math.log(p) : Math.log(1 - p);
    }
    return sum / scores.length;
  };
  let scale = 1;
  let best = Infinity;
  for (let s = 0.3; s <= 1.5001; s += 0.01) {
    const ll = logLoss(s);
    if (ll < best) {
      best = ll;
      scale = Math.round(s * 100) / 100;
    }
  }

  console.log(`\nDraft model calibration on ${matches.length.toLocaleString()} held-out matches:`);
  console.log(`  log loss: coin flip 0.6931 | unscaled ${logLoss(1).toFixed(4)} | scale ${scale} → ${best.toFixed(4)}`);
  const edges = [0, 0.4, 0.45, 0.5, 0.55, 0.6, 1.0001];
  for (let b = 0; b < edges.length - 1; b++) {
    let n = 0;
    let predicted = 0;
    let actual = 0;
    scores.forEach((x, i) => {
      const p = sigmoid(scale * x);
      if (p >= edges[b] && p < edges[b + 1]) {
        n++;
        predicted += p;
        actual += ys[i];
      }
    });
    if (n > 0) {
      const range = `${(edges[b] * 100).toFixed(0)}–${Math.min(100, edges[b + 1] * 100).toFixed(0)}%`;
      console.log(`  predicted ${range.padEnd(8)} n=${String(n).padStart(6)}  avg predicted ${((predicted / n) * 100).toFixed(1)}%  actual ${((actual / n) * 100).toFixed(1)}%`);
    }
  }
  return { scale, heldOutMatches: matches.length, logLoss: Number(best.toFixed(4)), baselineLogLoss: 0.6931 };
}

const fmtDate = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 16).replace('T', ' ');

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const [patches, odHeroes] = await Promise.all([
    getJson<OdPatch[]>(`${API}/constants/patch`),
    getJson<OdHero[]>(`${API}/heroStats`),
  ]);

  // Lanes are optional: without them the app just hides the lane filter.
  let lanes: Map<number, number[]> | null = null;
  try {
    lanes = await fetchLanes();
    const covered = odHeroes.filter((h) => lanes!.has(h.id)).length;
    console.log(`Lane stats: ${covered}/${odHeroes.length} heroes`);
  } catch (err) {
    console.warn(`Lane stats unavailable (${(err as Error).message}); the lane filter will be hidden.`);
  }
  // Role levels are optional too: without them positions use lanes only and composition is hidden.
  const roleLevels = await fetchRoleLevels(odHeroes.map((h) => h.id));
  const missingRoles = odHeroes.filter((h) => !roleLevels.has(h.id)).map((h) => h.localized_name);
  console.log(`Role levels: ${roleLevels.size}/${odHeroes.length} heroes${missingRoles.length ? ` (missing: ${missingRoles.slice(0, 10).join(', ')})` : ''}`);

  const patch = patches[patches.length - 1];
  const patchStart = Math.floor(Date.parse(patch.date) / 1000);

  const now = Math.floor(Date.now() / 1000);
  let from: number;
  if (args.days) {
    from = now - Math.round(args.days * DAY);
  } else {
    from = Math.max(patchStart, now - MAX_DAYS * DAY);
    if (now - from < MIN_PATCH_DAYS * DAY) from = now - FALLBACK_DAYS * DAY;
  }
  const patchLabel = from >= patchStart ? patch.name : `${patch.name} (incl. earlier patch)`;
  console.log(`Patch ${patch.name} started ${fmtDate(patchStart)}; window ${fmtDate(from)} → ${fmtDate(now)} UTC`);

  odHeroes.sort((a, b) => a.id - b.id);
  const N = odHeroes.length;
  const idToIdx = new Map(odHeroes.map((h, i) => [h.id, i]));

  const heroGames = new Uint32Array(N);
  const heroWins = new Uint32Array(N);
  const withGames = new Uint32Array(N * N);
  const withWins = new Uint32Array(N * N);
  const vsGames = new Uint32Array(N * N);
  const vsWins = new Uint32Array(N * N);
  const B = DURATION_BUCKETS.length + 1;
  const durGames = new Uint32Array(N * B);
  const durWins = new Uint32Array(N * B);

  const seen = new Set<number>();
  let matches = 0;
  let radiantWins = 0;
  let skipped = 0;

  const addTeam = (team: number[], won: boolean, bucket: number) => {
    for (let a = 0; a < 5; a++) {
      const i = team[a];
      heroGames[i]++;
      durGames[i * B + bucket]++;
      if (won) {
        heroWins[i]++;
        durWins[i * B + bucket]++;
      }
      for (let b = a + 1; b < 5; b++) {
        const j = team[b];
        withGames[i * N + j]++;
        withGames[j * N + i]++;
        if (won) {
          withWins[i * N + j]++;
          withWins[j * N + i]++;
        }
      }
    }
  };

  const aggregate = ({ rad, dire, radiantWin: rw, bucket }: ParsedMatch) => {
    addTeam(rad, rw, bucket);
    addTeam(dire, !rw, bucket);
    for (const i of rad) {
      for (const j of dire) {
        vsGames[i * N + j]++;
        vsGames[j * N + i]++;
        if (rw) vsWins[i * N + j]++;
        else vsWins[j * N + i]++;
      }
    }
    matches++;
    if (rw) radiantWins++;
  };

  // The most recent day is held out (not aggregated yet) to calibrate the draft model.
  const heldOut: ParsedMatch[] = [];
  let holdOutStart = -1;

  /** Downloads one day and aggregates it (or holds it out). Returns false if it couldn't be fetched. */
  const processDay = async (start: number): Promise<boolean> => {
    const end = Math.min(start + DAY, now);
    let rows: OdMatchRow[];
    try {
      rows = (await getJson<OdExplorerResponse>(explorerUrl(start, end))).rows ?? [];
    } catch (err) {
      console.warn(`  ${fmtDate(start)}: FAILED (${(err as Error).message})`);
      return false;
    }

    let kept = 0;
    for (const row of rows) {
      if (seen.has(row.match_id)) continue;
      seen.add(row.match_id);
      if (row.radiant_team?.length !== 5 || row.dire_team?.length !== 5) {
        skipped++;
        continue;
      }
      const rad = row.radiant_team.map((id) => idToIdx.get(id) ?? -1);
      const dire = row.dire_team.map((id) => idToIdx.get(id) ?? -1);
      if (rad.includes(-1) || dire.includes(-1) || new Set([...rad, ...dire]).size !== 10) {
        skipped++;
        continue;
      }

      const match: ParsedMatch = { rad, dire, radiantWin: row.radiant_win, bucket: durationBucket(row.duration ?? 0) };
      if (start === holdOutStart) heldOut.push(match);
      else aggregate(match);
      kept++;
    }
    const note = start === holdOutStart ? ' (held out for calibration)' : '';
    console.log(`  ${fmtDate(start)}: ${rows.length} rows, ${kept} kept (total ${matches})${note}`);
    return true;
  };

  const days: number[] = [];
  for (let start = from; start < now; start += DAY) days.push(start);
  if (days.length >= 2) holdOutStart = days[days.length - 1];

  let failed: number[] = [];
  for (const start of days) {
    if (!(await processDay(start))) failed.push(start);
    await sleep(EXPLORER_GAP_MS);
  }
  if (failed.length > 0) {
    console.warn(`Retrying ${failed.length} failed day(s) after a ${RATE_LIMIT_WAIT_MS / 1000}s pause…`);
    await sleep(RATE_LIMIT_WAIT_MS);
    const retry = failed;
    failed = [];
    for (const start of retry) {
      if (!(await processDay(start))) failed.push(start);
      await sleep(EXPLORER_GAP_MS);
    }
  }
  if (failed.length > Math.floor(days.length * MAX_FAILED_DAY_SHARE)) {
    throw new Error(`${failed.length} of ${days.length} days could not be fetched; not writing stats`);
  }

  // Calibrate on the held-out day using every other day, then add it to the totals.
  let draftModel: DraftModelInfo = { scale: 1, heldOutMatches: 0, logLoss: 0.6931, baselineLogLoss: 0.6931 };
  if (heldOut.length >= MIN_CALIBRATION_MATCHES) {
    draftModel = calibrateDraftModel(heldOut, { n: N, heroGames, heroWins, withGames, withWins, vsGames, vsWins });
  } else {
    console.warn(`Only ${heldOut.length} held-out matches: skipping draft calibration (scale 1).`);
  }
  heldOut.forEach(aggregate);

  // Sanity checks: fail loudly rather than publish broken data.
  const sumHeroGames = heroGames.reduce((s, g) => s + g, 0);
  if (sumHeroGames !== matches * 10) throw new Error(`hero games ${sumHeroGames} != 10 × ${matches}`);
  for (let i = 0; i < N; i++) {
    let g = 0;
    let w = 0;
    for (let b = 0; b < B; b++) {
      g += durGames[i * B + b];
      w += durWins[i * B + b];
    }
    if (g !== heroGames[i] || w !== heroWins[i]) throw new Error(`duration buckets don't add up for hero ${odHeroes[i].id}`);
  }
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      if (withGames[i * N + j] !== withGames[j * N + i]) throw new Error('with-matrix not symmetric');
      if (vsWins[i * N + j] + vsWins[j * N + i] !== vsGames[i * N + j]) throw new Error('vs-matrix wins mismatch');
    }
  }
  if (matches < MIN_MATCHES) {
    throw new Error(`only ${matches} matches collected (minimum ${MIN_MATCHES}); not writing stats`);
  }

  const heroes: HeroInfo[] = odHeroes.map((h, i) => ({
    id: h.id,
    name: h.localized_name,
    aliases: h.aliases ?? [],
    img: CDN + h.img.replace(/\?$/, ''),
    icon: CDN + h.icon.replace(/\?$/, ''),
    attr: h.primary_attr,
    lanes: lanes ? (lanes.get(h.id) ?? [0, 0, 0]) : null,
    roleLevels: roleLevels.get(h.id) ?? null,
    durations: {
      games: Array.from(durGames.subarray(i * B, i * B + B)),
      wins: Array.from(durWins.subarray(i * B, i * B + B)),
    },
    games: heroGames[i],
    wins: heroWins[i],
  }));

  const stats: StatsFile = {
    generatedAt: new Date().toISOString(),
    patch: patchLabel,
    from,
    to: now,
    matches,
    minRankTier: MIN_RANK_TIER,
    lanesSource: lanes ? 'OpenDota parsed matches (all ranks)' : null,
    durationBuckets: DURATION_BUCKETS,
    draftModel,
    heroes,
    with: { games: Array.from(withGames), wins: Array.from(withWins) },
    vs: { games: Array.from(vsGames), wins: Array.from(vsWins) },
  };

  const out = resolve(args.out);
  await mkdir(dirname(out), { recursive: true });
  const json = JSON.stringify(stats);
  await writeFile(out, json);

  console.log(`\nMatches: ${matches.toLocaleString()} (skipped ${skipped}, failed days ${failed.length} of ${days.length})`);
  console.log(`Radiant win rate: ${((radiantWins / matches) * 100).toFixed(2)}%`);
  console.log(`Wrote ${out} (${(json.length / 1024).toFixed(0)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
