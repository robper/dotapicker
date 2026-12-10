import type { HeroInfo } from '../types';
import { LANE_NAME, POSITION_NAME, type DraftSummary, type Position } from './summary';

export interface PromptContext {
  heroes: HeroInfo[];
  patch: string;
  allies: number[];
  enemies: number[];
  allyPositions: Position[];
  enemyPositions: Position[];
  summary: DraftSummary;
}

const pp = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}pp`;

/** A self-contained prompt for Claude/ChatGPT with the draft and the stats behind the summary. */
export function buildAiPrompt(ctx: PromptContext): string {
  const { heroes, summary: s } = ctx;
  const name = (h: number) => heroes[h].name;
  const lineup = (team: number[], positions: Position[]) =>
    team
      .map((h, k) => ({ h, pos: positions[k] }))
      .sort((a, b) => a.pos - b.pos)
      .map(({ h, pos }) => `- Pos ${pos} (${POSITION_NAME[pos]}): ${name(h)}`)
      .join('\n');

  const lines: string[] = [];
  lines.push(
    `I'm playing a ranked Dota 2 match (patch ${ctx.patch}, Divine/Immortal bracket). The draft is complete. Please coach me based on the draft and the statistics below.`,
  );
  lines.push('', '## My team', lineup(ctx.allies, ctx.allyPositions));
  lines.push('', '## Enemy team', lineup(ctx.enemies, ctx.enemyPositions));
  if (s.me) lines.push('', `## Me`, `I'm playing **${name(s.me.hero)}** as pos ${s.me.position} (${POSITION_NAME[s.me.position]}, ${LANE_NAME[s.me.lane].toLowerCase()}).`);

  lines.push('', '## Statistics (Divine+ public matches this patch)');
  lines.push(`- Estimated win chance for my team: ${s.winPct.toFixed(0)}%`);
  lines.push(`- Win chance by game length: ${s.timing.map((t) => `${t.label}: ${t.winPct.toFixed(0)}%`).join(', ')}`);
  lines.push(`- Best synergies on my team: ${s.combos.slice(0, 3).map((c) => `${name(c.a)} + ${name(c.b)} ${pp(c.pp)}`).join('; ')}`);
  lines.push(`- How my team does against each enemy (summed): ${s.threats.map((t) => `${name(t.enemy)} ${pp(t.pp)}`).join(', ')}`);
  for (const l of s.lanes) {
    lines.push(
      `- ${LANE_NAME[l.lane]}: ${l.allies.map(name).join(' + ') || '(nobody)'} vs ${l.enemies.map(name).join(' + ') || '(nobody)'}: ${l.verdict} (${pp(l.pp)})`,
    );
  }
  if (s.composition.length) {
    lines.push(`- Team composition (Valve role levels, mine vs theirs): ${s.composition.map((c) => `${c.role} ${c.ally} vs ${c.enemy}`).join(', ')}`);
  }
  if (s.me) {
    lines.push(`- ${name(s.me.hero)} against each enemy: ${[...s.me.goodVs, ...s.me.badVs].map((v) => `${name(v.b)} ${pp(v.pp)}`).join(', ') || 'no strong matchups'}`);
    if (s.me.playAround) lines.push(`- ${name(s.me.hero)}'s best ally synergy: ${name(s.me.playAround.b)} ${pp(s.me.playAround.pp)}`);
    if (s.me.timing.length) lines.push(`- ${name(s.me.hero)}'s win rate by game length: ${s.me.timing.map((t) => `${t.label}: ${t.winPct.toFixed(0)}%`).join(', ')}`);
  }
  lines.push('', 'Positive numbers favour my team. Matchup numbers are whole-game win rates, not lane results.');

  lines.push('', '## What I want');
  lines.push('1. A team game plan: win condition, timings to play around, which enemy heroes to focus or avoid, and how to use our lane matchups.');
  if (s.me) {
    lines.push(
      `2. How to play ${name(s.me.hero)} in this specific game: laning against ${s.me.laneOpponents.map((o) => name(o.b)).join(' and ') || 'my lane opponents'}, item build and timings against this enemy lineup, key ability usage, and positioning in fights.`,
    );
  } else {
    lines.push('2. Key item and positioning advice for each of my teammates against this enemy lineup.');
  }
  lines.push('3. The biggest mistakes to avoid in this matchup.');
  lines.push('', 'Keep it concise and practical: bullet points, no general Dota basics.');
  return lines.join('\n');
}
