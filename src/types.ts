/** Shape of public/data/stats.json, written by scripts/fetch-data.ts. */

export type Attr = 'str' | 'agi' | 'int' | 'all';

export interface HeroInfo {
  id: number;
  name: string;
  aliases: string[];
  /** Full URL to the landscape portrait. */
  img: string;
  /** Full URL to the small square icon. */
  icon: string;
  attr: Attr;
  /** Games played in [safe lane, mid, off lane] (OpenDota, all ranks), or null when unavailable. */
  lanes: number[] | null;
  /**
   * Valve's role levels (0–3) in the order [carry, support, nuker, disabler, jungler,
   * durable, escape, pusher, initiator], or null when unavailable.
   */
  roleLevels: number[] | null;
  /** Divine+ games and wins per game-length bucket (see StatsFile.durationBuckets). */
  durations: { games: number[]; wins: number[] };
  games: number;
  wins: number;
}

export interface PairMatrix {
  /** N×N row-major: entry [i*N + j]. */
  games: number[];
  wins: number[];
}

export interface StatsFile {
  generatedAt: string;
  patch: string;
  /** Unix seconds, inclusive. */
  from: number;
  /** Unix seconds, exclusive. */
  to: number;
  matches: number;
  minRankTier: number;
  /** Where lane data came from, or null if it wasn't fetched. */
  lanesSource: string | null;
  /** Game-length bucket boundaries in seconds: [32 min, 45 min] gives <32, 32–45, 45+. */
  durationBuckets: number[];
  /** Calibration of the whole-draft win chance, fitted on held-out matches. */
  draftModel: DraftModelInfo;
  heroes: HeroInfo[];
  /** Same team: wins[i*N+j] = games i and j won together (symmetric). */
  with: PairMatrix;
  /** Opposing teams: wins[i*N+j] = games i won while facing j. */
  vs: PairMatrix;
}

export interface DraftModelInfo {
  /** Multiplier on the draft score before the sigmoid (1 = uncalibrated). */
  scale: number;
  /** Matches held out to fit the scale (0 when calibration was skipped). */
  heldOutMatches: number;
  /** Mean log loss on the held-out matches with the fitted scale. */
  logLoss: number;
  /** Mean log loss of always predicting 50%. */
  baselineLogLoss: number;
}
