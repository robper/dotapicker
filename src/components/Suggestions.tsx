import { useMemo, useState } from 'react';
import type { HeroInfo } from '../types';
import { rankBy, type Suggestion } from '../lib/scoring';

interface Props {
  heroes: HeroInfo[];
  suggestions: Suggestion[];
  teamLabel: string;
  teamFull: boolean;
  hasAllies: boolean;
  hasEnemies: boolean;
  onPick: (heroIdx: number) => void;
}

type Mode = 'win' | 'adv';

/** Index into HeroInfo.lanes, with the positions that usually play there. */
const LANES = [
  { lane: 0, label: 'Safe lane', short: 'safe', positions: '1/5' },
  { lane: 1, label: 'Mid', short: 'mid', positions: '2' },
  { lane: 2, label: 'Off lane', short: 'off', positions: '3/4' },
];
/** A hero is listed under a lane when at least this share of its laned games are played there. */
const LANE_MIN_SHARE = 0.2;
const TOP_N = 20;

function laneShare(hero: HeroInfo, lane: number): number {
  if (!hero.lanes) return 0;
  const total = hero.lanes.reduce((a, b) => a + b, 0);
  return total > 0 ? hero.lanes[lane] / total : 0;
}

const pct = (v: number) => `${v.toFixed(1)}%`;
const pp = (v: number) => {
  const r = Math.round(v * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(1)}`;
};
const tone = (v: number) => (v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : 'neutral');

/** Diverging bar around a center value. */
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

export function Suggestions({ heroes, suggestions, teamLabel, teamFull, hasAllies, hasEnemies, onPick }: Props) {
  const [mode, setMode] = useState<Mode>('win');
  const [lane, setLane] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);

  const hasLanes = useMemo(() => heroes.some((h) => h.lanes), [heroes]);

  // Ranks follow the metric being shown, across all available heroes (before the lane filter).
  const ranked = useMemo(() => rankBy(suggestions, mode === 'win' ? 'winPct' : 'advantagePP'), [suggestions, mode]);

  const filtered = lane === null ? ranked : ranked.filter((s) => laneShare(heroes[s.heroIdx], lane) >= LANE_MIN_SHARE);
  const laneInfo = lane === null ? null : LANES[lane];
  const shown = showAll ? filtered : filtered.slice(0, TOP_N);

  return (
    <section className="panel suggestions" aria-label="Suggested picks">
      <div className="panel-head">
        <h2>
          Best picks <span className="muted">for {teamLabel}</span>
        </h2>
        <div className="segmented" role="group" aria-label="Value shown">
          <button aria-pressed={mode === 'win'} onClick={() => setMode('win')} title="Estimated win rate if picked">
            Win %
          </button>
          <button aria-pressed={mode === 'adv'} onClick={() => setMode('adv')} title="Rank by how much this draft raises or lowers each hero's normal win rate">
            Draft edge
          </button>
        </div>
      </div>

      {hasLanes && (
        <div className="chips" role="group" aria-label="Filter by lane">
          <button className="chip" aria-pressed={lane === null} onClick={() => setLane(null)}>
            All
          </button>
          {LANES.map((l) => (
            <button
              key={l.lane}
              className="chip"
              aria-pressed={lane === l.lane}
              onClick={() => setLane(lane === l.lane ? null : l.lane)}
              title={`Heroes played in the ${l.label.toLowerCase()} in at least ${LANE_MIN_SHARE * 100}% of their games (usually pos ${l.positions})`}
            >
              {l.label} <span className="chip-pos">{l.positions}</span>
            </button>
          ))}
        </div>
      )}

      {!hasAllies && !hasEnemies && <p className="hint">No picks yet: heroes are ranked by their Divine+ win rate alone. Add heroes to the draft to see synergy and counters.</p>}

      <ol className="sugg-list">
        {shown.map((s) => {
          const hero = heroes[s.heroIdx];
          const isOpen = expanded === s.heroIdx;
          const value = mode === 'win' ? s.winPct : s.advantagePP;
          return (
            <li key={s.heroIdx} className={`sugg${isOpen ? ' open' : ''}`}>
              <div className="sugg-row">
                <button
                  className="sugg-main"
                  onClick={() => setExpanded(isOpen ? null : s.heroIdx)}
                  aria-expanded={isOpen}
                  aria-label={`#${s.rank} ${hero.name}, estimated win ${pct(s.winPct)}. Show breakdown`}
                >
                  <span className="rank">#{s.rank}</span>
                  <img className="sugg-img" src={hero.img} alt="" loading="lazy" />
                  <span className="sugg-text">
                    <span className="sugg-name">
                      {hero.name}
                      {laneInfo && (
                        <span className="badge" title={`Share of ${hero.name}'s games played in the ${laneInfo.label.toLowerCase()}`}>
                          {laneInfo.short} · {Math.round(laneShare(hero, laneInfo.lane) * 100)}%
                        </span>
                      )}
                      {s.lowConfidence && (
                        <span className="badge" title="Some of these numbers come from a small sample">
                          low sample
                        </span>
                      )}
                    </span>
                    <span className="sugg-break">
                      <span className="seg">base {pct(s.basePct)}</span>
                      {hasAllies && (
                        <>
                          {' · '}
                          <span className="seg">
                            synergy <span className={tone(s.synergyPP)}>{pp(s.synergyPP)}</span>
                          </span>
                        </>
                      )}
                      {hasEnemies && (
                        <>
                          {' · '}
                          <span className="seg">
                            counters <span className={tone(s.counterPP)}>{pp(s.counterPP)}</span>
                          </span>
                        </>
                      )}
                    </span>
                  </span>
                  <span className="sugg-value">
                    <span className={`value ${mode === 'adv' ? tone(value) : ''}`}>{mode === 'win' ? pct(value) : `${pp(value)}pp`}</span>
                    {mode === 'win' ? <Bar value={value} center={50} range={10} /> : <Bar value={value} center={0} range={6} />}
                  </span>
                </button>
                <button className="pick" onClick={() => onPick(s.heroIdx)} disabled={teamFull} title={teamFull ? `${teamLabel} is full` : `Add to ${teamLabel}`}>
                  Pick
                </button>
              </div>

              {isOpen && (
                <div className="sugg-detail">
                  {hero.lanes && (
                    <p className="muted played-as">
                      Lanes:{' '}
                      {LANES.map((l) => ({ ...l, share: laneShare(hero, l.lane) }))
                        .filter((x) => x.share >= 0.05)
                        .sort((a, b) => b.share - a.share)
                        .map((x) => `${x.short} ${Math.round(x.share * 100)}%`)
                        .join(' · ') || 'no lane data'}
                    </p>
                  )}
                  {s.contributions.length === 0 ? (
                    <p className="muted">
                      {hero.name} wins {pct(s.basePct)} of {s.games.toLocaleString()} Divine+ games this patch.
                    </p>
                  ) : (
                    <table>
                      <tbody>
                        {s.contributions
                          .slice()
                          .sort((a, b) => b.pp - a.pp)
                          .map((c) => {
                            const other = heroes[c.heroIdx];
                            return (
                              <tr key={`${c.side}-${c.heroIdx}`}>
                                <td className="c-side">{c.side === 'ally' ? 'with' : 'vs'}</td>
                                <td className="c-hero">
                                  <img src={other.icon} alt="" />
                                  {other.name}
                                </td>
                                <td className={`c-pp ${tone(c.pp)}`}>{pp(c.pp)}pp</td>
                                <td className="c-raw muted">
                                  {c.rate === null ? 'no games' : `${pct(c.rate * 100)} in ${c.games.toLocaleString()} games`}
                                  {c.lowConfidence && c.rate !== null && ' (small sample)'}
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {filtered.length === 0 && <p className="hint">No available heroes are played in this lane.</p>}
      {filtered.length > TOP_N && (
        <button className="ghost show-all" onClick={() => setShowAll(!showAll)}>
          {showAll ? `Show top ${TOP_N}` : `Show all ${filtered.length}`}
        </button>
      )}
    </section>
  );
}
