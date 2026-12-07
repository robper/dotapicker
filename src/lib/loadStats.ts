import type { HeroInfo, StatsFile } from '../types';
import { baseLogits, type ScoringData } from './scoring';

export interface LoadedStats {
  meta: Pick<StatsFile, 'generatedAt' | 'patch' | 'from' | 'to' | 'matches' | 'minRankTier' | 'lanesSource'>;
  heroes: HeroInfo[];
  idToIdx: Map<number, number>;
  data: ScoringData;
  beta: Float64Array;
}

export class MissingStatsError extends Error {}

export async function loadStats(): Promise<LoadedStats> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/stats.json`, { cache: 'no-cache' });
  if (res.status === 404) throw new MissingStatsError('stats.json not found');
  if (!res.ok) throw new Error(`Failed to load stats: HTTP ${res.status}`);
  let file: StatsFile;
  try {
    file = (await res.json()) as StatsFile;
  } catch {
    // Vite's dev server answers unknown paths with index.html.
    throw new MissingStatsError('stats.json is missing or invalid');
  }

  const { heroes } = file;
  const data: ScoringData = {
    n: heroes.length,
    heroGames: heroes.map((h) => h.games),
    heroWins: heroes.map((h) => h.wins),
    withGames: file.with.games,
    withWins: file.with.wins,
    vsGames: file.vs.games,
    vsWins: file.vs.wins,
  };

  return {
    meta: {
      generatedAt: file.generatedAt,
      patch: file.patch,
      from: file.from,
      to: file.to,
      matches: file.matches,
      minRankTier: file.minRankTier,
      lanesSource: file.lanesSource ?? null,
    },
    heroes,
    idToIdx: new Map(heroes.map((h, i) => [h.id, i])),
    data,
    beta: baseLogits(data),
  };
}
