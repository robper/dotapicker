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
}

const ROWS: { side: Side; label: string }[] = [
  { side: 'ally', label: 'Your team' },
  { side: 'enemy', label: 'Enemy team' },
  { side: 'ban', label: 'Bans' },
];

export function DraftBoard({ heroes, draft, active, perspective, onActivate, onClear, onPerspective, onReset }: Props) {
  return (
    <section className="panel draft" aria-label="Draft">
      <div className="panel-head">
        <h2>Draft</h2>
        <div className="draft-actions">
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
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
