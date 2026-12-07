import { describe, expect, it } from 'vitest';
import { pairDelta, rankBy, sigmoid, suggestPicks, type ScoringData } from './scoring';

/** Builds a dataset of n heroes where every pairing performs exactly as expected. */
function neutralData(baseRates: number[], gamesPerHero = 10_000, gamesPerPair = 2_000): ScoringData {
  const n = baseRates.length;
  const withGames = new Array(n * n).fill(0);
  const withWins = new Array(n * n).fill(0);
  const vsGames = new Array(n * n).fill(0);
  const vsWins = new Array(n * n).fill(0);
  const logit = (p: number) => Math.log(p / (1 - p));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      withGames[i * n + j] = gamesPerPair;
      withWins[i * n + j] = gamesPerPair * sigmoid(logit(baseRates[i]) + logit(baseRates[j]));
      vsGames[i * n + j] = gamesPerPair;
      vsWins[i * n + j] = gamesPerPair * sigmoid(logit(baseRates[i]) - logit(baseRates[j]));
    }
  }
  return {
    n,
    heroGames: baseRates.map(() => gamesPerHero),
    heroWins: baseRates.map((p) => p * gamesPerHero),
    withGames,
    withWins,
    vsGames,
    vsWins,
  };
}

const noDraft = { allies: [], enemies: [], banned: [] };

describe('suggestPicks', () => {
  it('ranks by base win rate when nothing is picked', () => {
    const data = neutralData([0.48, 0.53, 0.5, 0.51]);
    const ranked = suggestPicks(data, noDraft);
    expect(ranked.map((s) => s.heroIdx)).toEqual([1, 3, 2, 0]);
    expect(ranked.map((s) => s.rank)).toEqual([1, 2, 3, 4]);
    expect(ranked[0].winPct).toBeCloseTo(53, 0);
    expect(ranked[0].advantagePP).toBeCloseTo(0, 5);
  });

  it('promotes a hard counter to the enemy pick', () => {
    const data = neutralData([0.5, 0.52, 0.49, 0.5, 0.5]);
    const n = data.n;
    const vsGames = Array.from(data.vsGames);
    const vsWins = Array.from(data.vsWins);
    // Hero 2 crushes hero 4: 62% over 3000 games.
    vsGames[2 * n + 4] = 3000;
    vsWins[2 * n + 4] = 1860;
    const ranked = suggestPicks({ ...data, vsGames, vsWins }, { allies: [], enemies: [4], banned: [] });
    expect(ranked[0].heroIdx).toBe(2);
    expect(ranked[0].counterPP).toBeGreaterThan(5);
    expect(ranked[0].synergyPP).toBeCloseTo(0, 5);
  });

  it('promotes a strong synergy with an ally', () => {
    const data = neutralData([0.5, 0.5, 0.5, 0.51]);
    const n = data.n;
    const withGames = Array.from(data.withGames);
    const withWins = Array.from(data.withWins);
    withGames[1 * n + 0] = withGames[0 * n + 1] = 5000;
    withWins[1 * n + 0] = withWins[0 * n + 1] = 2900;
    const ranked = suggestPicks({ ...data, withGames, withWins }, { allies: [0], enemies: [], banned: [] });
    expect(ranked[0].heroIdx).toBe(1);
    expect(ranked[0].synergyPP).toBeGreaterThan(5);
  });

  it('excludes picked and banned heroes', () => {
    const data = neutralData([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
    const ranked = suggestPicks(data, { allies: [0], enemies: [1, 2], banned: [5] });
    expect(ranked.map((s) => s.heroIdx).sort()).toEqual([3, 4]);
  });

  it('breakdown adds up to the estimate', () => {
    const data = neutralData([0.47, 0.55, 0.5, 0.52, 0.49]);
    const n = data.n;
    const vsWins = Array.from(data.vsWins);
    vsWins[3 * n + 1] += 150;
    const [top] = suggestPicks({ ...data, vsWins }, { allies: [0], enemies: [1], banned: [] });
    expect(top.basePct + top.synergyPP + top.counterPP).toBeCloseTo(top.winPct, 8);
    expect(top.contributions).toHaveLength(2);
  });
});

describe('pairDelta', () => {
  it('is ~0 for a pair seen in a single game', () => {
    expect(Math.abs(pairDelta(1, 1, 0.5))).toBeLessThan(0.02);
    expect(Math.abs(pairDelta(0, 1, 0.5))).toBeLessThan(0.02);
  });

  it('approaches the raw deviation with many games', () => {
    const delta = pairDelta(60_000, 100_000, 0.5);
    expect(delta).toBeCloseTo(Math.log(0.6 / 0.4), 2);
  });

  it('is 0 when the pair performs exactly as expected', () => {
    expect(pairDelta(540, 1000, 0.54)).toBeCloseTo(0, 10);
  });
});

describe('rankBy', () => {
  it('re-sorts by draft edge and renumbers ranks', () => {
    // Hero 0 is strongest overall; hero 2 is weak overall but hard-counters enemy 3.
    const data = neutralData([0.56, 0.5, 0.47, 0.5]);
    const n = data.n;
    const vsWins = Array.from(data.vsWins);
    // Expected 47% vs hero 3; actually wins 52%: a big edge, but not enough to beat hero 0's 56%.
    vsWins[2 * n + 3] = data.vsGames[2 * n + 3] * 0.52;
    const byWin = suggestPicks({ ...data, vsWins }, { allies: [], enemies: [3], banned: [] });
    expect(byWin[0].heroIdx).toBe(0);

    const byEdge = rankBy(byWin, 'advantagePP');
    expect(byEdge[0].heroIdx).toBe(2);
    expect(byEdge.map((s) => s.rank)).toEqual([1, 2, 3]);
    expect(byEdge[0].advantagePP).toBeGreaterThan(byEdge[1].advantagePP);
  });

  it('falls back to win % when edges tie', () => {
    const data = neutralData([0.48, 0.53, 0.5]);
    const byEdge = rankBy(suggestPicks(data, noDraft), 'advantagePP');
    expect(byEdge.map((s) => s.heroIdx)).toEqual([1, 2, 0]);
  });
});
