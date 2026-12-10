/**
 * Next-pick scoring.
 *
 * Additive log-odds model: a candidate's estimated win chance is its own base
 * strength plus, for every ally, how much better (or worse) the pair does
 * together than their individual win rates predict, plus, for every enemy, how
 * much better the candidate does against that hero than expected.
 *
 * Pair rates are shrunk towards the "no interaction" expectation with K
 * pseudo-games, so pairs with few games contribute close to nothing.
 */

export interface ScoringData {
  n: number;
  heroGames: ArrayLike<number>;
  heroWins: ArrayLike<number>;
  withGames: ArrayLike<number>;
  withWins: ArrayLike<number>;
  vsGames: ArrayLike<number>;
  vsWins: ArrayLike<number>;
}

export interface DraftInput {
  /** Hero indices on the team we're picking for. */
  allies: number[];
  /** Hero indices on the opposing team. */
  enemies: number[];
  /** Hero indices that can't be picked (bans). Allies/enemies are excluded automatically. */
  banned: number[];
}

export interface Contribution {
  heroIdx: number;
  side: 'ally' | 'enemy';
  /** Log-odds delta from this pairing. */
  delta: number;
  /** Delta expressed in win-% points on top of the candidate's base win rate. */
  pp: number;
  games: number;
  /** Raw observed win rate for the pairing (0–1), or null with no games. */
  rate: number | null;
  lowConfidence: boolean;
}

export interface Suggestion {
  heroIdx: number;
  rank: number;
  /** Estimated win % for this pick in the current draft (0–100). */
  winPct: number;
  /** Hero's own win % in the bracket (0–100). */
  basePct: number;
  /** winPct − basePct. */
  advantagePP: number;
  synergyPP: number;
  counterPP: number;
  games: number;
  lowConfidence: boolean;
  contributions: Contribution[];
}

/** Pseudo-games each pair rate is shrunk with. */
export const PAIR_PRIOR_GAMES = 100;
/** Pseudo-games (half wins) for a hero's base rate. */
export const BASE_PRIOR_GAMES = 20;
/** Pairs with fewer games than this are flagged as low confidence. */
export const LOW_CONFIDENCE_PAIR_GAMES = 50;
/** Heroes with fewer games than this are flagged as low confidence. */
export const LOW_CONFIDENCE_HERO_GAMES = 300;

export const logit = (p: number) => Math.log(p / (1 - p));
export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Log-odds a pair deviates from `expected`, after shrinkage. */
export function pairDelta(wins: number, games: number, expected: number, k = PAIR_PRIOR_GAMES): number {
  const smoothed = (wins + k * expected) / (games + k);
  return logit(smoothed) - logit(expected);
}

export function baseLogits(data: ScoringData): Float64Array {
  const half = BASE_PRIOR_GAMES / 2;
  const beta = new Float64Array(data.n);
  for (let i = 0; i < data.n; i++) {
    beta[i] = logit((data.heroWins[i] + half) / (data.heroGames[i] + BASE_PRIOR_GAMES));
  }
  return beta;
}

/** Log-odds a and b gain (or lose) by playing on the same team, beyond their base strengths. */
export function synergyDelta(data: ScoringData, beta: ArrayLike<number>, a: number, b: number): number {
  const idx = a * data.n + b;
  return pairDelta(data.withWins[idx], data.withGames[idx], sigmoid(beta[a] + beta[b]));
}

/**
 * Log-odds hero a gains (or loses) when facing e, beyond their base strengths.
 * Antisymmetric: counterDelta(a, e) === -counterDelta(e, a).
 */
export function counterDelta(data: ScoringData, beta: ArrayLike<number>, a: number, e: number): number {
  const idx = a * data.n + e;
  return pairDelta(data.vsWins[idx], data.vsGames[idx], sigmoid(beta[a] - beta[e]));
}

export function suggestPicks(data: ScoringData, draft: DraftInput, beta = baseLogits(data)): Suggestion[] {
  const { n } = data;
  const unavailable = new Set([...draft.allies, ...draft.enemies, ...draft.banned]);
  const results: Omit<Suggestion, 'rank'>[] = [];

  for (let c = 0; c < n; c++) {
    if (unavailable.has(c)) continue;
    const base = beta[c];
    const basePct = sigmoid(base) * 100;
    const contributions: Contribution[] = [];

    const pairing = (other: number, side: 'ally' | 'enemy') => {
      const idx = c * n + other;
      const games = side === 'ally' ? data.withGames[idx] : data.vsGames[idx];
      const wins = side === 'ally' ? data.withWins[idx] : data.vsWins[idx];
      const delta = side === 'ally' ? synergyDelta(data, beta, c, other) : counterDelta(data, beta, c, other);
      contributions.push({
        heroIdx: other,
        side,
        delta,
        pp: (sigmoid(base + delta) - sigmoid(base)) * 100,
        games,
        rate: games > 0 ? wins / games : null,
        lowConfidence: games < LOW_CONFIDENCE_PAIR_GAMES,
      });
      return delta;
    };

    let synergy = 0;
    for (const a of draft.allies) synergy += pairing(a, 'ally');
    let counter = 0;
    for (const e of draft.enemies) counter += pairing(e, 'enemy');

    const winPct = sigmoid(base + synergy + counter) * 100;
    const afterSynergyPct = sigmoid(base + synergy) * 100;
    const games = data.heroGames[c];

    results.push({
      heroIdx: c,
      winPct,
      basePct,
      advantagePP: winPct - basePct,
      synergyPP: afterSynergyPct - basePct,
      counterPP: winPct - afterSynergyPct,
      games,
      lowConfidence: games < LOW_CONFIDENCE_HERO_GAMES || contributions.some((x) => x.lowConfidence),
      contributions,
    });
  }

  results.sort((a, b) => b.winPct - a.winPct);
  return results.map((r, i) => ({ ...r, rank: i + 1 }));
}

export type RankBy = 'winPct' | 'advantagePP';

/** Re-sorts suggestions by the given metric (ties broken by win %) and renumbers ranks. */
export function rankBy(suggestions: Suggestion[], by: RankBy): Suggestion[] {
  return [...suggestions]
    .sort((a, b) => b[by] - a[by] || b.winPct - a.winPct)
    .map((s, i) => ({ ...s, rank: i + 1 }));
}
