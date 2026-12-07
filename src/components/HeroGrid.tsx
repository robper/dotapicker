import { useMemo, useState } from 'react';
import type { Attr, HeroInfo } from '../types';

interface Props {
  heroes: HeroInfo[];
  used: Set<number>;
  activeLabel: string | null;
  onPick: (heroIdx: number) => void;
}

const GROUPS: { attr: Attr; label: string }[] = [
  { attr: 'str', label: 'Strength' },
  { attr: 'agi', label: 'Agility' },
  { attr: 'int', label: 'Intelligence' },
  { attr: 'all', label: 'Universal' },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function matches(hero: HeroInfo, q: string) {
  if (!q) return true;
  const name = norm(hero.name);
  return name.includes(q) || hero.aliases.some((a) => norm(a).startsWith(q));
}

export function HeroGrid({ heroes, used, activeLabel, onPick }: Props) {
  const [query, setQuery] = useState('');
  const q = norm(query);

  const groups = useMemo(
    () =>
      GROUPS.map((g) => ({
        ...g,
        heroes: heroes
          .map((hero, idx) => ({ hero, idx }))
          .filter(({ hero }) => hero.attr === g.attr)
          .sort((a, b) => a.hero.name.localeCompare(b.hero.name)),
      })),
    [heroes],
  );

  const firstMatch = () => {
    if (!q) return undefined;
    const candidates = heroes.map((hero, idx) => ({ hero, idx })).filter(({ hero, idx }) => !used.has(idx) && matches(hero, q));
    // Prefer exact alias / name-prefix hits, e.g. "am" → Anti-Mage.
    return (
      candidates.find(({ hero }) => hero.aliases.some((a) => norm(a) === q)) ??
      candidates.find(({ hero }) => norm(hero.name).startsWith(q)) ??
      candidates[0]
    );
  };

  return (
    <section className="panel heroes" aria-label="Heroes">
      <div className="panel-head">
        <h2>Heroes</h2>
        <input
          className="search"
          type="search"
          placeholder="Search hero (Enter adds the best match)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const hit = firstMatch();
              if (hit) {
                onPick(hit.idx);
                setQuery('');
              }
            } else if (e.key === 'Escape') {
              setQuery('');
            }
          }}
          aria-label="Search heroes"
        />
      </div>
      <p className="hint">{activeLabel ? <>Click a hero to add it to <strong>{activeLabel}</strong>.</> : 'Select an empty slot in the draft first.'}</p>
      {groups.map((g) => (
        <div key={g.attr} className="hero-group">
          <h3 className={`attr attr-${g.attr}`}>{g.label}</h3>
          <div className="hero-grid">
            {g.heroes.map(({ hero, idx }) => {
              const isUsed = used.has(idx);
              const isMatch = matches(hero, q);
              return (
                <button
                  key={hero.id}
                  className={`hero-tile${isUsed ? ' used' : ''}${q && !isMatch ? ' dim' : ''}${q && isMatch && !isUsed ? ' match' : ''}`}
                  disabled={isUsed}
                  onClick={() => onPick(idx)}
                  title={hero.name}
                  aria-label={hero.name}
                >
                  <img src={hero.img} alt="" loading="lazy" />
                  <span className="hero-tile-name">{hero.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
