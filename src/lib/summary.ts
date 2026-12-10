/**
 * Draft summary: position assignment, whole-draft win chance, timing, lane
 * matchups, composition and per-hero notes. Pure functions over the stats data,
 * shared by the app and the data pipeline (which calibrates the draft model).
 */
import type { HeroInfo } from '../types';
import { counterDelta, logit, sigmoid, synergyDelta, type ScoringData } from './scoring';

export type Position = 1 | 2 | 3 | 4 | 5;
export type Lane = 'safe' | 'mid' | 'off';

export const POSITIONS: Position[] = [1, 2, 3, 4, 5];
export const POSITION_LANE: Record<Position, Lane> = { 1: 'safe', 2: 'mid', 3: 'off', 4: 'off', 5: 'safe' };
export const POSITION_NAME: Record<Position, string> = {
  1: 'Carry',
  2: 'Mid',
  3: 'Offlane',
  4: 'Soft support',
  5: 'Hard support',
};
export const LANE_NAME: Record<Lane, string> = { safe: 'Safe lane', mid: 'Mid', off: 'Off lane' };
/** The enemy lane you face: your safe lane meets their off lane, and vice versa. */
export const OPPOSING_LANE: Record<Lane, Lane> = { safe: 'off', mid: 'mid', off: 'safe' };
const LANE_INDEX: Record<Lane, number> = { safe: 0, mid: 1, off: 2 };

/** Index into Valve's role_levels array. */
export const ROLE = { carry: 0, support: 1, nuker: 2, disabler: 3, jungler: 4, durable: 5, escape: 6, pusher: 7, initiator: 8 } as const;

export const DEFAULT_DURATION_BUCKETS = [32 * 60, 45 * 60];
/** Pseudo-games a hero's per-bucket win rate is shrunk towards its overall rate with. */
export const DURATION_PRIOR_GAMES = 50;

// ---------------------------------------------------------------- positions

/** Probability-like score (0–1) that a hero is played as a core rather than a support. */
export function coreLikelihood(hero: HeroInfo): number {
  const r = hero.roleLevels;
  if (!r) return 0.5;
  return (r[ROLE.carry] + 1) / (r[ROLE.carry] + r[ROLE.support] + 2);
}

export function laneShares(hero: HeroInfo): number[] | null {
  if (!hero.lanes) return null;
  const total = hero.lanes.reduce((a, b) => a + b, 0);
  return total > 0 ? hero.lanes.map((g) => g / total) : null;
}

/** Log-score of a hero playing a position: lane share plus core/support fit. */
export function positionFit(hero: HeroInfo, pos: Position): number {
  let score = 0;
  const shares = laneShares(hero);
  if (shares) score += Math.log(shares[LANE_INDEX[POSITION_LANE[pos]]] + 0.02);
  const core = coreLikelihood(hero);
  score += Math.log(pos <= 3 ? core : 1 - core);
  return score;
}

/** Best assignment of distinct positions to the team (up to 5 heroes). positions[k] belongs to team[k]. */
export function assignPositions(team: number[], heroes: HeroInfo[]): Position[] {
  let best: Position[] = [];
  let bestScore = -Infinity;
  const current: Position[] = [];
  const used = new Set<Position>();
  const search = (k: number, score: number) => {
    if (k === team.length) {
      if (score > bestScore) {
        bestScore = score;
        best = [...current];
      }
      return;
    }
    for (const pos of POSITIONS) {
      if (used.has(pos)) continue;
      used.add(pos);
      current.push(pos);
      search(k + 1, score + positionFit(heroes[team[k]], pos));
      current.pop();
      used.delete(pos);
    }
  };
  search(0, 0);
  return best;
}

/** Gives `hero` the position `pos`, swapping with whoever had it. */
export function setPosition(positions: Position[], k: number, pos: Position): Position[] {
  const next = [...positions];
  const holder = next.indexOf(pos);
  if (holder !== -1) next[holder] = next[k];
  next[k] = pos;
  return next;
}

// ---------------------------------------------------------------- draft model

export interface DraftModel {
  data: ScoringData;
  beta: ArrayLike<number>;
  /** Calibration multiplier on the draft score. */
  scale: number;
}

/** Uncalibrated log-odds that team A beats team B. Antisymmetric in A and B. */
export function draftScore(data: ScoringData, beta: ArrayLike<number>, a: number[], b: number[]): number {
  let score = 0;
  for (const h of a) score += beta[h];
  for (const h of b) score -= beta[h];
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) score += synergyDelta(data, beta, a[i], a[j]);
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) score -= synergyDelta(data, beta, b[i], b[j]);
  for (const x of a) for (const y of b) score += counterDelta(data, beta, x, y);
  return score;
}

/** Converts a (summed) log-odds effect into calibrated win-% points around 50%. */
export const toPP = (delta: number, scale: number) => (sigmoid(scale * delta) - 0.5) * 100;

// ---------------------------------------------------------------- timing

export function bucketLabels(buckets: number[]): string[] {
  const mins = buckets.map((s) => Math.round(s / 60));
  return [`< ${mins[0]} min`, ...mins.slice(1).map((m, i) => `${mins[i]}–${m} min`), `${mins[mins.length - 1]}+ min`];
}

/** Hero's smoothed win rate (0–1) in each game-length bucket. */
export function heroBucketRates(hero: HeroInfo, beta: number): number[] {
  const overall = sigmoid(beta);
  const { games, wins } = hero.durations ?? { games: [], wins: [] };
  return games.map((g, b) => (wins[b] + DURATION_PRIOR_GAMES * overall) / (g + DURATION_PRIOR_GAMES));
}

/** Log-odds each bucket adds to a team (relative to the heroes' overall strength). */
export function teamTimingDeltas(team: number[], heroes: HeroInfo[], beta: ArrayLike<number>, bucketCount: number): number[] {
  const deltas = new Array(bucketCount).fill(0);
  for (const h of team) {
    const rates = heroBucketRates(heroes[h], beta[h]);
    rates.forEach((r, b) => (deltas[b] += logit(r) - beta[h]));
  }
  return deltas;
}

// ---------------------------------------------------------------- summary

export interface PairEffect {
  a: number;
  b: number;
  pp: number;
}

export interface LaneMatchup {
  lane: Lane;
  allies: number[];
  enemies: number[];
  /** Sum of ally-vs-enemy counter effects in this lane, in win-% points. */
  pp: number;
  verdict: 'favoured' | 'even' | 'tough';
  pairs: PairEffect[];
}

export interface CompositionRow {
  role: string;
  ally: number;
  enemy: number;
}

export interface MyHeroSummary {
  hero: number;
  position: Position;
  lane: Lane;
  laneAllies: number[];
  laneOpponents: PairEffect[];
  playAround: PairEffect | null;
  goodVs: PairEffect[];
  badVs: PairEffect[];
  timing: { label: string; winPct: number }[];
}

export interface DraftSummary {
  winPct: number;
  verdict: 'favoured' | 'even' | 'unfavoured';
  timing: { label: string; winPct: number }[];
  /** Ally pairs, best synergy first. */
  combos: PairEffect[];
  /** Each enemy with your team's summed counter effect against it; worst for you first. */
  threats: { enemy: number; pp: number }[];
  lanes: LaneMatchup[];
  composition: CompositionRow[];
  plan: string[];
  me: MyHeroSummary | null;
}

export interface SummaryInput {
  heroes: HeroInfo[];
  model: DraftModel;
  durationBuckets: number[];
  allies: number[];
  enemies: number[];
  allyPositions: Position[];
  enemyPositions: Position[];
  /** Hero index of the user's own hero (must be in allies), or null. */
  me: number | null;
}

const COMPOSITION_ROLES: { role: string; key: keyof typeof ROLE }[] = [
  { role: 'Initiation', key: 'initiator' },
  { role: 'Disable', key: 'disabler' },
  { role: 'Burst damage', key: 'nuker' },
  { role: 'Durability', key: 'durable' },
  { role: 'Mobility', key: 'escape' },
  { role: 'Pushing', key: 'pusher' },
];

const fmtPP = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;

export function buildSummary(input: SummaryInput): DraftSummary {
  const { heroes, model, allies, enemies, allyPositions, enemyPositions } = input;
  const { data, beta, scale } = model;
  const name = (h: number) => heroes[h].name;
  const pp = (delta: number) => toPP(delta, scale);

  // Whole draft and timing.
  const score = draftScore(data, beta, allies, enemies);
  const winPct = sigmoid(scale * score) * 100;
  const verdict = winPct >= 55 ? 'favoured' : winPct <= 45 ? 'unfavoured' : 'even';
  const labels = bucketLabels(input.durationBuckets);
  const allyTiming = teamTimingDeltas(allies, heroes, beta, labels.length);
  const enemyTiming = teamTimingDeltas(enemies, heroes, beta, labels.length);
  const timing = labels.map((label, b) => ({
    label,
    winPct: sigmoid(scale * (score + allyTiming[b] - enemyTiming[b])) * 100,
  }));

  // Synergy and threats.
  const combos: PairEffect[] = [];
  for (let i = 0; i < allies.length; i++)
    for (let j = i + 1; j < allies.length; j++)
      combos.push({ a: allies[i], b: allies[j], pp: pp(synergyDelta(data, beta, allies[i], allies[j])) });
  combos.sort((x, y) => y.pp - x.pp);

  const threats = enemies
    .map((e) => ({ enemy: e, pp: pp(allies.reduce((s, a) => s + counterDelta(data, beta, a, e), 0)) }))
    .sort((x, y) => x.pp - y.pp);

  // Lanes.
  const inLane = (team: number[], positions: Position[], lane: Lane) => team.filter((_, k) => POSITION_LANE[positions[k]] === lane);
  const lanes: LaneMatchup[] = (['safe', 'mid', 'off'] as Lane[]).map((lane) => {
    const mine = inLane(allies, allyPositions, lane);
    const theirs = inLane(enemies, enemyPositions, OPPOSING_LANE[lane]);
    const pairs: PairEffect[] = [];
    let sum = 0;
    for (const a of mine)
      for (const e of theirs) {
        const d = counterDelta(data, beta, a, e);
        sum += d;
        pairs.push({ a, b: e, pp: pp(d) });
      }
    const lanePP = pp(sum);
    return { lane, allies: mine, enemies: theirs, pp: lanePP, verdict: lanePP >= 2 ? 'favoured' : lanePP <= -2 ? 'tough' : 'even', pairs };
  });

  // Composition from Valve role levels.
  const hasRoles = [...allies, ...enemies].every((h) => heroes[h].roleLevels);
  const sumRole = (team: number[], key: keyof typeof ROLE) => team.reduce((s, h) => s + (heroes[h].roleLevels?.[ROLE[key]] ?? 0), 0);
  const composition: CompositionRow[] = hasRoles
    ? COMPOSITION_ROLES.map(({ role, key }) => ({ role, ally: sumRole(allies, key), enemy: sumRole(enemies, key) }))
    : [];

  // Game plan sentences.
  const plan: string[] = [];
  plan.push(
    verdict === 'favoured'
      ? `Your draft is favoured: ${winPct.toFixed(0)}% estimated win chance.`
      : verdict === 'unfavoured'
        ? `Your draft is the underdog: ${winPct.toFixed(0)}% estimated win chance, so execution matters.`
        : `The drafts are close: ${winPct.toFixed(0)}% estimated win chance.`,
  );
  const early = timing[0];
  const late = timing[timing.length - 1];
  if (early.winPct - late.winPct >= 3) {
    plan.push(
      `Your draft peaks early (${early.winPct.toFixed(0)}% if the game ends ${early.label.replace('<', 'before')}, ${late.winPct.toFixed(0)}% at ${late.label}). Group up, take fights and objectives early, and try to close before the enemy's late game.`,
    );
  } else if (late.winPct - early.winPct >= 3) {
    plan.push(
      `Your draft scales (${late.winPct.toFixed(0)}% at ${late.label} vs ${early.winPct.toFixed(0)}% ${early.label.replace('<', 'before')}). Avoid risky early fights, protect your cores' farm and fight around item timings.`,
    );
  } else {
    plan.push(`No strong timing edge (${early.winPct.toFixed(0)}% in short games, ${late.winPct.toFixed(0)}% in long ones): play to whichever lanes go well.`);
  }
  const top = combos[0];
  if (top && top.pp >= 1) plan.push(`Best combo: ${name(top.a)} + ${name(top.b)} (${fmtPP(top.pp)}pp together). Move and fight together.`);
  const worst = threats[0];
  if (worst && worst.pp <= -1)
    plan.push(`Biggest problem: ${name(worst.enemy)} (your team is ${fmtPP(worst.pp)}pp against it). Plan target priority and items around ${name(worst.enemy)}.`);
  const easiest = threats[threats.length - 1];
  if (easiest && easiest.pp >= 1) plan.push(`Easiest target: ${name(easiest.enemy)} (${fmtPP(easiest.pp)}pp). Punish it early and often.`);
  plan.push(`Lanes: ${lanes.map((l) => `${LANE_NAME[l.lane].toLowerCase()} ${l.verdict} (${fmtPP(l.pp)})`).join(', ')}.`);
  for (const row of composition) {
    const diff = row.ally - row.enemy;
    if (diff >= 3) plan.push(`You have much more ${row.role.toLowerCase()} (${row.ally} vs ${row.enemy}): use it.`);
    else if (diff <= -3) plan.push(`The enemy has much more ${row.role.toLowerCase()} (${row.enemy} vs ${row.ally}): respect it.`);
  }

  // The user's own hero.
  let me: MyHeroSummary | null = null;
  const k = input.me === null ? -1 : allies.indexOf(input.me);
  if (k !== -1) {
    const hero = allies[k];
    const position = allyPositions[k];
    const lane = POSITION_LANE[position];
    const lm = lanes.find((l) => l.lane === lane)!;
    const vs = enemies.map((e) => ({ a: hero, b: e, pp: pp(counterDelta(data, beta, hero, e)) })).sort((x, y) => y.pp - x.pp);
    const withAllies = allies
      .filter((a) => a !== hero)
      .map((a) => ({ a: hero, b: a, pp: pp(synergyDelta(data, beta, hero, a)) }))
      .sort((x, y) => y.pp - x.pp);
    me = {
      hero,
      position,
      lane,
      laneAllies: lm.allies.filter((a) => a !== hero),
      laneOpponents: lm.enemies.map((e) => vs.find((v) => v.b === e)!),
      playAround: withAllies[0] && withAllies[0].pp > 0 ? withAllies[0] : null,
      goodVs: vs.filter((v) => v.pp >= 1),
      badVs: vs.filter((v) => v.pp <= -1).reverse(),
      timing: heroBucketRates(heroes[hero], beta[hero]).map((r, b) => ({ label: labels[b], winPct: r * 100 })),
    };
  }

  return { winPct, verdict, timing, combos, threats, lanes, composition, plan, me };
}
