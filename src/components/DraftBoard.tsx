import type { HeroInfo } from '../types';
import type { Draft, Side, SlotRef } from '../lib/draft';

interface Props {
  heroes: HeroInfo[];
  draft: Draft;
  active: SlotRef | null;
  perspective: 'ally' | 'enemy';
  onActivate: (ref: SlotRef) => void;
  onClear: (ref: SlotRef) => void;
  onPerspective: (p: 'ally' | 'enemy') => void;
  onReset: () => void;
  /** Hero index of the user's own hero, marked with a star. */
  me: number | null;
  onToggleMe: (heroIdx: number) => void;
  /** Both teams have five heroes. */
  complete: boolean;
  onShowSummary: () => void;
}

const ROWS: { side: Side; label: string }[] = [
  { side: 'ally', label: 'Your team' },
  { side: 'enemy', label: 'Enemy team' },
  { side: 'ban', label: 'Bans' },
];

export function DraftBoard({
  heroes,
  draft,
  active,
  perspective,
  onActivate,
  onClear,
  onPerspective,
  onReset,
  me,
  onToggleMe,
  complete,
  onShowSummary,
}: Props) {
  return (
    <section className="panel draft" aria-label="Draft">
      <div className="panel-head">
        <h2>Draft</h2>
        <div className="draft-actions">
          {complete && (
            <button className="primary" onClick={onShowSummary}>
              Draft summary
            </button>
          )}
          <div className="segmented" role="group" aria-label="Suggest picks for">
            <span className="segmented-label">Suggest for</span>
            <button aria-pressed={perspective === 'ally'} onClick={() => onPerspective('ally')}>
              Your team
            </button>
            <button aria-pressed={perspective === 'enemy'} onClick={() => onPerspective('enemy')}>
              Enemy
            </button>
          </div>
          <button className="ghost" onClick={onReset}>
            Reset
          </button>
        </div>
      </div>

      {ROWS.map(({ side, label }) => (
        <div key={side} className={`draft-row draft-row-${side}`}>
          <h3>{label}</h3>
          <div className="slots">
            {draft[side].map((heroIdx, index) => {
              const hero = heroIdx === null ? null : heroes[heroIdx];
              const isActive = active?.side === side && active.index === index;
              return (
                <div key={index} className={`slot${isActive ? ' active' : ''}${hero ? ' filled' : ''}`}>
                  <button
                    className="slot-main"
                    onClick={() => onActivate({ side, index })}
                    aria-label={hero ? `${label} slot ${index + 1}: ${hero.name}` : `${label} slot ${index + 1}: empty`}
                  >
                    {hero ? (
                      <>
                        <img src={hero.img} alt="" />
                        <span className="slot-name">{hero.name}</span>
                      </>
                    ) : (
                      <span className="slot-plus" aria-hidden>
                        +
                      </span>
                    )}
                  </button>
                  {hero && (
                    <button className="slot-clear" onClick={() => onClear({ side, index })} aria-label={`Remove ${hero.name}`}>
                      ×
                    </button>
                  )}
                  {hero && heroIdx !== null && side === 'ally' && (
                    <button
                      className={`slot-me${me === heroIdx ? ' on' : ''}`}
                      onClick={() => onToggleMe(heroIdx)}
                      aria-pressed={me === heroIdx}
                      aria-label={me === heroIdx ? `${hero.name} is your hero` : `Mark ${hero.name} as your hero`}
                      title={me === heroIdx ? 'Your hero' : 'Mark as your hero'}
                    >
                      {me === heroIdx ? '★' : '☆'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
