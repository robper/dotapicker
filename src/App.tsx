import { useEffect, useMemo, useState } from 'react';
import { DraftBoard } from './components/DraftBoard';
import { HeroGrid } from './components/HeroGrid';
import { Suggestions } from './components/Suggestions';
import {
  decodeDraft,
  emptyDraft,
  encodeDraft,
  filled,
  firstEmpty,
  nextEmpty,
  setSlot,
  usedHeroes,
  type Draft,
  type SlotRef,
} from './lib/draft';
import { loadStats, MissingStatsError, type LoadedStats } from './lib/loadStats';
import { suggestPicks } from './lib/scoring';

type LoadState = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; stats: LoadedStats };

const SIDE_LABEL = { ally: 'your team', enemy: 'the enemy team', ban: 'bans' } as const;

function relativeTime(iso: string) {
  const hours = (Date.now() - Date.parse(iso)) / 3_600_000;
  if (hours < 1) return 'less than an hour ago';
  if (hours < 48) return `${Math.round(hours)} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

const fmtDay = (unix: number) => new Date(unix * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export default function App() {
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });

  useEffect(() => {
    loadStats()
      .then((stats) => setLoad({ status: 'ready', stats }))
      .catch((err) =>
        setLoad(err instanceof MissingStatsError ? { status: 'missing' } : { status: 'error', message: String(err.message ?? err) }),
      );
  }, []);

  if (load.status === 'loading') return <div className="center-msg">Loading hero statistics…</div>;
  if (load.status === 'missing')
    return (
      <div className="center-msg">
        <h1>No data yet</h1>
        <p>
          Run <code>npm run fetch-data</code> to download Divine &amp; Immortal match statistics, then reload.
        </p>
      </div>
    );
  if (load.status === 'error')
    return (
      <div className="center-msg">
        <h1>Couldn't load statistics</h1>
        <p>{load.message}</p>
      </div>
    );
  return <Picker stats={load.stats} />;
}

function Picker({ stats }: { stats: LoadedStats }) {
  const { heroes, idToIdx, data, beta, meta } = stats;
  const [draft, setDraft] = useState<Draft>(() => decodeDraft(window.location.hash, idToIdx));
  const [active, setActive] = useState<SlotRef | null>(() => firstEmpty(draft, 'ally') ?? firstEmpty(draft, 'enemy'));
  const [perspective, setPerspective] = useState<'ally' | 'enemy'>('ally');

  // Keep the draft in the URL so it survives reloads and can be shared.
  useEffect(() => {
    const hash = encodeDraft(draft, heroes);
    history.replaceState(null, '', hash ? `#${hash}` : window.location.pathname + window.location.search);
  }, [draft, heroes]);

  const used = useMemo(() => usedHeroes(draft), [draft]);
  const other = perspective === 'ally' ? 'enemy' : 'ally';
  const allies = filled(draft[perspective]);
  const enemies = filled(draft[other]);

  const suggestions = useMemo(
    () =>
      suggestPicks(
        data,
        { allies: filled(draft[perspective]), enemies: filled(draft[perspective === 'ally' ? 'enemy' : 'ally']), banned: filled(draft.ban) },
        beta,
      ),
    [data, beta, draft, perspective],
  );

  const place = (ref: SlotRef, heroIdx: number) => {
    const next = setSlot(draft, ref, heroIdx);
    setDraft(next);
    setActive(nextEmpty(next, ref));
  };

  const pickHero = (heroIdx: number) => {
    if (used.has(heroIdx)) return;
    const target = active ?? firstEmpty(draft, 'ally') ?? firstEmpty(draft, 'enemy');
    if (target) place(target, heroIdx);
  };

  const pickSuggestion = (heroIdx: number) => {
    const target = firstEmpty(draft, perspective);
    if (target) place(target, heroIdx);
  };

  const clear = (ref: SlotRef) => {
    setDraft(setSlot(draft, ref, null));
    setActive(ref);
  };

  const reset = () => {
    const fresh = emptyDraft();
    setDraft(fresh);
    setActive({ side: 'ally', index: 0 });
  };

  return (
    <div className="app">
      <header className="top">
        <h1>
          Dota Picker <span className="muted">draft helper</span>
        </h1>
        <p className="meta">
          Patch {meta.patch} · {meta.matches.toLocaleString()} Divine &amp; Immortal ranked matches · {fmtDay(meta.from)} – {fmtDay(meta.to)} ·
          updated <time dateTime={meta.generatedAt}>{relativeTime(meta.generatedAt)}</time>
        </p>
      </header>

      <main className="layout">
        <div className="col-left">
          <DraftBoard
            heroes={heroes}
            draft={draft}
            active={active}
            perspective={perspective}
            onActivate={setActive}
            onClear={clear}
            onPerspective={setPerspective}
            onReset={reset}
          />
          <HeroGrid heroes={heroes} used={used} activeLabel={active ? SIDE_LABEL[active.side] : null} onPick={pickHero} />
        </div>
        <div className="col-right">
          <Suggestions
            heroes={heroes}
            suggestions={suggestions}
            teamLabel={SIDE_LABEL[perspective]}
            teamFull={firstEmpty(draft, perspective) === null}
            hasAllies={allies.length > 0}
            hasEnemies={enemies.length > 0}
            onPick={pickSuggestion}
          />
        </div>
      </main>

      <footer className="foot">
        Win rates come from public ranked All Pick and Captains Mode matches with an average rank of Divine or higher, using data from{' '}
        <a href="https://www.opendota.com" target="_blank" rel="noreferrer">
          OpenDota
        </a>
        {meta.lanesSource && ' (lane stats come from its parsed matches across all ranks)'}
        . The estimate adds up the hero's own win rate, its synergy with your picks and how it does against the enemy picks. Pairs with few games count for less. Treat it as a guide, not a guarantee.
      </footer>
    </div>
  );
}
