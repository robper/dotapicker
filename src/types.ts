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
  heroes: HeroInfo[];
  /** Same team: wins[i*N+j] = games i and j won together (symmetric). */
  with: PairMatrix;
  /** Opposing teams: wins[i*N+j] = games i won while facing j. */
  vs: PairMatrix;
}
