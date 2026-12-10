import { describe, expect, it } from 'vitest';
import type { HeroInfo } from '../types';
import { buildAiPrompt } from './aiPrompt';
import { baseLogits, type ScoringData } from './scoring';
import { assignPositions, buildSummary, draftScore, setPosition, type DraftModel, type Position } from './summary';

/** Deterministic pseudo-random numbers in [0, 1). */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function hero(i: number, overrides: Partial<HeroInfo> = {}): HeroInfo {
  return {
    id: i + 1,
    name: `Hero${i}`,
    aliases: [],
    img: '',
    icon: '',
    attr: 'str',
    lanes: [100, 100, 100],
    roleLevels: [1, 1, 1, 1, 0, 1, 1, 1, 1],
    durations: { games: [1000, 1000, 1000], wins: [500, 500, 500] },
    games: 3000,
    wins: 1500,
    ...overrides,
  };
}

/** Random but internally consistent pair data for n heroes, all with 50% base rate. */
function randomData(n: number, seed = 7): ScoringData {
  const r = rng(seed);
  const withGames = new Array(n * n).fill(0);
  const withWins = new Array(n * n).fill(0);
  const vsGames = new Array(n * n).fill(0);
  const vsWins = new Array(n * n).fill(0);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const g = 500 + Math.floor(r() * 2000);
      const w = Math.round(g * (0.42 + r() * 0.16));
      withGames[i * n + j] = withGames[j * n + i] = g;
      withWins[i * n + j] = withWins[j * n + i] = w;
      const vg = 500 + Math.floor(r() * 2000);
      const vw = Math.round(vg * (0.42 + r() * 0.16));
      vsGames[i * n + j] = vsGames[j * n + i] = vg;
      vsWins[i * n + j] = vw;
      vsWins[j * n + i] = vg - vw;
    }
  return { n, heroGames: new Array(n).fill(3000), heroWins: new Array(n).fill(1500), withGames, withWins, vsGames, vsWins };
}

describe('assignPositions', () => {
  // Clear-cut heroes: 0 carry, 1 mid, 2 offlane, 3 soft support, 4 hard support.
  const heroes = [
    hero(0, { lanes: [95, 3, 2], roleLevels: [3, 0, 0, 0, 0, 0, 2, 0, 0] }),
    hero(1, { lanes: [5, 90, 5], roleLevels: [2, 0, 2, 1, 0, 0, 1, 0, 0] }),
    hero(2, { lanes: [3, 3, 94], roleLevels: [1, 0, 0, 2, 0, 3, 0, 0, 3] }),
    hero(3, { lanes: [10, 5, 85], roleLevels: [0, 2, 1, 2, 0, 0, 0, 0, 2] }),
    hero(4, { lanes: [85, 5, 10], roleLevels: [0, 3, 2, 2, 0, 0, 0, 0, 0] }),
  ];

  it('gives clear-cut heroes their natural positions, in any order', () => {
    const team = [4, 2, 0, 3, 1];
    const positions = assignPositions(team, heroes);
    expect(team.map((h, k) => [h, positions[k]])).toEqual([
      [4, 5],
      [2, 3],
      [0, 1],
      [3, 4],
      [1, 2],
    ]);
  });

  it('uses each position once', () => {
    const positions = assignPositions([0, 1, 2, 3, 4], heroes.map((h) => ({ ...h, lanes: null, roleLevels: null })));
    expect([...positions].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('setPosition swaps with the current holder', () => {
    expect(setPosition([1, 2, 3, 4, 5], 0, 5)).toEqual([5, 2, 3, 4, 1]);
  });
});

describe('draftScore', () => {
  const data = randomData(10);
  const beta = baseLogits(data);

  it('is exactly antisymmetric between the teams', () => {
    const a = [0, 1, 2, 3, 4];
    const b = [5, 6, 7, 8, 9];
    expect(draftScore(data, beta, a, b)).toBeCloseTo(-draftScore(data, beta, b, a), 12);
    expect(draftScore(data, beta, a, b)).not.toBeCloseTo(0, 3);
  });

  it('is 0 for neutral heroes with no pair effects', () => {
    const n = 10;
    const neutral: ScoringData = {
      n,
      heroGames: new Array(n).fill(1000),
      heroWins: new Array(n).fill(500),
      withGames: new Array(n * n).fill(1000),
      withWins: new Array(n * n).fill(500),
      vsGames: new Array(n * n).fill(1000),
      vsWins: new Array(n * n).fill(500),
    };
    expect(draftScore(neutral, baseLogits(neutral), [0, 1, 2, 3, 4], [5, 6, 7, 8, 9])).toBeCloseTo(0, 12);
  });
});

describe('buildSummary', () => {
  const n = 10;
  const data = randomData(n);
  const model: DraftModel = { data, beta: baseLogits(data), scale: 1 };
  const allies = [0, 1, 2, 3, 4];
  const enemies = [5, 6, 7, 8, 9];
  const positions: Position[] = [1, 2, 3, 4, 5];

  // Allies win short games, enemies win long ones.
  const heroes = Array.from({ length: n }, (_, i) =>
    hero(i, {
      durations: i < 5 ? { games: [1000, 1000, 1000], wins: [600, 500, 400] } : { games: [1000, 1000, 1000], wins: [400, 500, 600] },
    }),
  );
  const input = { heroes, model, durationBuckets: [1920, 2700], allies, enemies, allyPositions: positions, enemyPositions: positions, me: 0 };

  it('reads the timing curve and advises an early game', () => {
    const s = buildSummary(input);
    expect(s.timing).toHaveLength(3);
    expect(s.timing[0].winPct).toBeGreaterThan(s.timing[2].winPct + 10);
    expect(s.plan.join(' ')).toContain('peaks early');
  });

  it('matches my lane against the opposing lane', () => {
    const s = buildSummary(input);
    // Pos 1 (safe lane) with pos 5 faces enemy pos 3 and pos 4 (off lane).
    expect(s.me?.lane).toBe('safe');
    expect(s.me?.laneAllies).toEqual([4]);
    expect(s.me?.laneOpponents.map((o) => o.b).sort()).toEqual([7, 8]);
    const safe = s.lanes.find((l) => l.lane === 'safe')!;
    expect(safe.enemies.sort()).toEqual([7, 8]);
    expect(s.lanes.find((l) => l.lane === 'mid')!.enemies).toEqual([6]);
  });

  it('orders threats from worst to best and combos from best to worst', () => {
    const s = buildSummary(input);
    expect(s.threats.map((t) => t.pp)).toEqual([...s.threats.map((t) => t.pp)].sort((a, b) => a - b));
    expect(s.combos.map((c) => c.pp)).toEqual([...s.combos.map((c) => c.pp)].sort((a, b) => b - a));
    expect(s.combos).toHaveLength(10);
  });

  it('omits the personal section when no hero is marked', () => {
    expect(buildSummary({ ...input, me: null }).me).toBeNull();
  });

  it('builds an AI prompt with both lineups and my hero', () => {
    const summary = buildSummary(input);
    const prompt = buildAiPrompt({ heroes, patch: '7.42', allies, enemies, allyPositions: positions, enemyPositions: positions, summary });
    expect(prompt).toContain('patch 7.42');
    expect(prompt).toContain('- Pos 1 (Carry): Hero0');
    expect(prompt).toContain('- Pos 5 (Hard support): Hero9');
    expect(prompt).toContain("I'm playing **Hero0** as pos 1");
    expect(prompt).toContain('How to play Hero0');
  });
});
