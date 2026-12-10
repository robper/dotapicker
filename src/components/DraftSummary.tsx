import { useState } from 'react';
import type { DraftModelInfo, HeroInfo } from '../types';
import { LANE_NAME, POSITION_NAME, POSITIONS, type DraftSummary as Summary, type PairEffect, type Position } from '../lib/summary';

interface Props {
  heroes: HeroInfo[];
  summary: Summary;
  allies: number[];
  enemies: number[];
  allyPositions: Position[];
  enemyPositions: Position[];
  onChangePosition: (side: 'ally' | 'enemy', k: number, pos: Position) => void;
  prompt: string;
  draftModel: DraftModelInfo;
}

const pp = (v: number) => {
  const r = Math.round(v * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(1)}`;
};
const tone = (v: number) => (v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : 'neutral');

function Bar({ value, center, range }: { value: number; center: number; range: number }) {
  const d = Math.max(-1, Math.min(1, (value - center) / range));
  const width = Math.abs(d) * 50;
  return (
    <div className="bar" aria-hidden>
      <div className={`bar-fill ${tone(value - center)}`} style={{ left: d >= 0 ? '50%' : `${50 - width}%`, width: `${width}%` }} />
      <div className="bar-center" />
    </div>
  );
}

function HeroChip({ hero }: { hero: HeroInfo }) {
  return (
    <span className="hero-chip">
      <img src={hero.icon} alt="" />
      {hero.name}
    </span>
  );
}

export function DraftSummary({ heroes, summary: s, allies, enemies, allyPositions, enemyPositions, onChangePosition, prompt, draftModel }: Props) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const name = (h: number) => heroes[h].name;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied('copied');
    } catch {
      setCopied('failed');
    }
    setTimeout(() => setCopied('idle'), 2500);
  };

  const share = () => {
    navigator.share({ title: 'Dota draft coaching', text: prompt }).catch(() => {
      // The user closed the share sheet; nothing to do.
    });
  };

  const positionsTable = (side: 'ally' | 'enemy', team: number[], positions: Position[]) =>
    team
      .map((h, k) => ({ h, k, pos: positions[k] }))
      .sort((a, b) => a.pos - b.pos)
      .map(({ h, k, pos }) => (
        <li key={h} className={s.me?.hero === h ? 'is-me' : undefined}>
          <select
            value={pos}
            onChange={(e) => onChangePosition(side, k, Number(e.target.value) as Position)}
            aria-label={`Position for ${name(h)}`}
          >
            {POSITIONS.map((p) => (
              <option key={p} value={p}>
                {p} · {POSITION_NAME[p]}
              </option>
            ))}
          </select>
          <HeroChip hero={heroes[h]} />
          {s.me?.hero === h && <span className="badge">you</span>}
        </li>
      ));

  const pairList = (pairs: PairEffect[]) =>
    pairs.map((p) => (
      <span key={`${p.a}-${p.b}`} className="pair">
        {name(p.b)} <span className={tone(p.pp)}>{pp(p.pp)}</span>
      </span>
    ));

  return (
    <section className="panel summary" aria-label="Draft summary">
      <div className="panel-head">
        <h2>Draft summary</h2>
      </div>

      <div className="sum-headline">
        <div className={`sum-win ${tone(s.winPct - 50)}`}>{s.winPct.toFixed(0)}%</div>
        <div>
          <div className="sum-verdict">
            {s.verdict === 'favoured' ? 'Your draft is favoured' : s.verdict === 'unfavoured' ? 'Your draft is the underdog' : 'Close draft'}
          </div>
          <div className="muted small">
            Estimated win chance
            {draftModel.heldOutMatches > 0 && ` · checked against ${draftModel.heldOutMatches.toLocaleString()} recent matches`}
          </div>
        </div>
      </div>

      {s.timing.length > 0 && (
        <div className="sum-timing" aria-label="Win chance by game length">
          {s.timing.map((t) => (
            <div key={t.label} className="sum-timing-row">
              <span className="muted">{t.label}</span>
              <Bar value={t.winPct} center={50} range={15} />
              <span className="value-sm">{t.winPct.toFixed(0)}%</span>
            </div>
          ))}
        </div>
      )}

      <h3 className="sum-h">Game plan</h3>
      <ul className="sum-plan">
        {s.plan.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>

      <h3 className="sum-h">Your hero</h3>
      {s.me ? (
        <div className="sum-me">
          <p>
            <HeroChip hero={heroes[s.me.hero]} /> pos {s.me.position} · {POSITION_NAME[s.me.position]} · {LANE_NAME[s.me.lane].toLowerCase()}
          </p>
          <dl>
            <dt>Lane</dt>
            <dd>
              {s.me.laneAllies.length > 0 && <>with {s.me.laneAllies.map(name).join(' + ')} </>}
              {s.me.laneOpponents.length > 0 ? <>vs {pairList(s.me.laneOpponents)}</> : <span className="muted">no enemy laners assigned</span>}
            </dd>
            {s.me.playAround && (
              <>
                <dt>Play around</dt>
                <dd>{pairList([s.me.playAround])}</dd>
              </>
            )}
            <dt>Good against</dt>
            <dd>{s.me.goodVs.length ? pairList(s.me.goodVs) : <span className="muted">no clear edges</span>}</dd>
            <dt>Careful against</dt>
            <dd>{s.me.badVs.length ? pairList(s.me.badVs) : <span className="muted">no bad matchups</span>}</dd>
            {s.me.timing.length > 0 && (
              <>
                <dt>Win rate by length</dt>
                <dd>{s.me.timing.map((t) => `${t.label}: ${t.winPct.toFixed(0)}%`).join(' · ')}</dd>
              </>
            )}
          </dl>
        </div>
      ) : (
        <p className="hint">Tap ☆ on your hero in the draft to get tips for your own hero.</p>
      )}

      <h3 className="sum-h">Positions</h3>
      <p className="muted small">Suggested from lane stats and Valve's role ratings. Change any position and the lanes update.</p>
      <div className="sum-positions">
        <div>
          <h4 className="team-ally">Your team</h4>
          <ol>{positionsTable('ally', allies, allyPositions)}</ol>
        </div>
        <div>
          <h4 className="team-enemy">Enemy team</h4>
          <ol>{positionsTable('enemy', enemies, enemyPositions)}</ol>
        </div>
      </div>

      <h3 className="sum-h">Lanes</h3>
      <div className="sum-lanes">
        {s.lanes.map((l) => (
          <div key={l.lane} className={`lane-card lane-${l.verdict}`}>
            <div className="lane-head">
              <strong>{LANE_NAME[l.lane]}</strong>
              <span className={tone(l.pp)}>
                {l.verdict} {pp(l.pp)}
              </span>
            </div>
            <div className="lane-teams">
              <span>{l.allies.map(name).join(' + ') || '—'}</span>
              <span className="muted">vs</span>
              <span>{l.enemies.map(name).join(' + ') || '—'}</span>
            </div>
            {l.pairs.length > 0 && (
              <div className="lane-pairs muted small">
                {l.pairs.map((p) => (
                  <span key={`${p.a}-${p.b}`}>
                    {name(p.a)} vs {name(p.b)} <span className={tone(p.pp)}>{pp(p.pp)}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="muted small">Numbers are whole-game matchup effects in win-% points, not lane results.</p>

      {s.composition.length > 0 && (
        <>
          <h3 className="sum-h">Composition</h3>
          <div className="sum-comp">
            {s.composition.map((c) => {
              const max = Math.max(c.ally, c.enemy, 1);
              return (
                <div key={c.role} className="comp-row">
                  <span className="comp-val">{c.ally}</span>
                  <div className="comp-bar ally">
                    <div style={{ width: `${(c.ally / max) * 100}%` }} />
                  </div>
                  <span className="comp-role">{c.role}</span>
                  <div className="comp-bar enemy">
                    <div style={{ width: `${(c.enemy / max) * 100}%` }} />
                  </div>
                  <span className="comp-val">{c.enemy}</span>
                </div>
              );
            })}
          </div>
          <p className="muted small">Summed Valve role ratings (0–3 per hero): your team left, enemy right.</p>
        </>
      )}

      <h3 className="sum-h">Coaching from AI</h3>
      <p className="muted small">
        For item builds, ability use and positioning, send this draft and its stats to Claude or ChatGPT. Copy the prompt, or share it straight to the app on
        your phone.
      </p>
      <div className="ai-actions">
        <button className="primary" onClick={copy}>
          {copied === 'copied' ? 'Copied ✓' : copied === 'failed' ? 'Copy failed' : 'Copy prompt'}
        </button>
        {canShare && (
          <button className="ghost" onClick={share}>
            Share…
          </button>
        )}
      </div>
      <details className="ai-preview">
        <summary>Show prompt</summary>
        <pre>{prompt}</pre>
      </details>
    </section>
  );
}
