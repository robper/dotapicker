import { describe, expect, it } from 'vitest';
import type { HeroInfo } from '../types';
import { decodeDraft, decodeMe, emptyDraft, encodeDraft, nextEmpty, setSlot, usedHeroes } from './draft';

const heroes = [1, 2, 5, 12, 97, 145].map((id) => ({ id, name: `H${id}` }) as HeroInfo);
const idToIdx = new Map(heroes.map((h, i) => [h.id, i]));

describe('draft', () => {
  it('advances to the next empty slot on the same side, then the other team', () => {
    let d = emptyDraft();
    expect(nextEmpty(d, { side: 'ally', index: 0 })).toEqual({ side: 'ally', index: 1 });
    for (let i = 0; i < 5; i++) d = setSlot(d, { side: 'ally', index: i }, i);
    expect(nextEmpty(d, { side: 'ally', index: 4 })).toEqual({ side: 'enemy', index: 0 });
  });

  it('wraps around within a side to fill earlier gaps', () => {
    let d = emptyDraft();
    d = setSlot(d, { side: 'enemy', index: 3 }, 1);
    d = setSlot(d, { side: 'enemy', index: 4 }, 2);
    expect(nextEmpty(d, { side: 'enemy', index: 4 })).toEqual({ side: 'enemy', index: 0 });
  });

  it('round-trips through the URL hash using hero ids', () => {
    let d = emptyDraft();
    d = setSlot(d, { side: 'ally', index: 0 }, 4); // id 97
    d = setSlot(d, { side: 'enemy', index: 2 }, 3); // id 12
    d = setSlot(d, { side: 'ban', index: 0 }, 5); // id 145
    const hash = encodeDraft(d, heroes);
    expect(hash).toBe('a=97&e=12&b=145');
    const back = decodeDraft(`#${hash}`, idToIdx);
    expect(usedHeroes(back)).toEqual(new Set([4, 3, 5]));
    expect(back.ally[0]).toBe(4);
    expect(back.enemy[0]).toBe(3);
  });

  it('keeps my hero in the hash only while it is on my team', () => {
    let d = emptyDraft();
    d = setSlot(d, { side: 'ally', index: 0 }, 4); // id 97
    d = setSlot(d, { side: 'enemy', index: 0 }, 3); // id 12
    const hash = encodeDraft(d, heroes, 4);
    expect(hash).toBe('a=97&e=12&m=97');
    expect(decodeMe(`#${hash}`, idToIdx, decodeDraft(`#${hash}`, idToIdx))).toBe(4);
    expect(encodeDraft(d, heroes, 3)).toBe('a=97&e=12'); // an enemy can't be "me"
    expect(decodeMe('#a=97&m=12', idToIdx, d)).toBeNull();
  });

  it('ignores unknown and duplicate heroes in the hash', () => {
    const d = decodeDraft('#a=1,999,1&e=1,2', idToIdx);
    expect(d.ally.slice(0, 2)).toEqual([0, null]);
    expect(d.enemy.slice(0, 2)).toEqual([1, null]);
  });
});
