import type { HeroInfo } from '../types';

export type Side = 'ally' | 'enemy' | 'ban';

export const SLOT_COUNTS: Record<Side, number> = { ally: 5, enemy: 5, ban: 14 };

/** Hero index per slot, or null when empty. */
export type Draft = Record<Side, (number | null)[]>;

export interface SlotRef {
  side: Side;
  index: number;
}

export const emptyDraft = (): Draft => ({
  ally: Array(SLOT_COUNTS.ally).fill(null),
  enemy: Array(SLOT_COUNTS.enemy).fill(null),
  ban: Array(SLOT_COUNTS.ban).fill(null),
});

export const filled = (slots: (number | null)[]) => slots.filter((x): x is number => x !== null);

export function usedHeroes(draft: Draft): Set<number> {
  return new Set([...filled(draft.ally), ...filled(draft.enemy), ...filled(draft.ban)]);
}

export function firstEmpty(draft: Draft, side: Side): SlotRef | null {
  const index = draft[side].indexOf(null);
  return index === -1 ? null : { side, index };
}

/** Next empty slot after `from`: same side first, then the other team, then nothing. */
export function nextEmpty(draft: Draft, from: SlotRef): SlotRef | null {
  const slots = draft[from.side];
  for (let k = 1; k <= slots.length; k++) {
    const index = (from.index + k) % slots.length;
    if (slots[index] === null) return { side: from.side, index };
  }
  if (from.side === 'ally') return firstEmpty(draft, 'enemy');
  if (from.side === 'enemy') return firstEmpty(draft, 'ally');
  return null;
}

export function setSlot(draft: Draft, ref: SlotRef, hero: number | null): Draft {
  const next = { ...draft, [ref.side]: [...draft[ref.side]] };
  next[ref.side][ref.index] = hero;
  return next;
}

const HASH_KEYS: Record<Side, string> = { ally: 'a', enemy: 'e', ban: 'b' };

/**
 * Draft → "a=1,2&e=3&b=4&m=1" using hero ids, for shareable/reload-safe URLs.
 * `me` is the hero index of the user's own hero (kept only if it's on their team).
 */
export function encodeDraft(draft: Draft, heroes: HeroInfo[], me: number | null = null): string {
  const parts = (Object.keys(HASH_KEYS) as Side[]).map((side) => {
    const ids = filled(draft[side]).map((i) => heroes[i].id);
    return ids.length ? `${HASH_KEYS[side]}=${ids.join(',')}` : '';
  });
  if (me !== null && draft.ally.includes(me)) parts.push(`m=${heroes[me].id}`);
  return parts.filter(Boolean).join('&');
}

/** The user's own hero from the hash, or null if missing or not on their team. */
export function decodeMe(hash: string, idToIdx: Map<number, number>, draft: Draft): number | null {
  const id = Number(new URLSearchParams(hash.replace(/^#/, '')).get('m'));
  const idx = idToIdx.get(id);
  return idx !== undefined && draft.ally.includes(idx) ? idx : null;
}

export function decodeDraft(hash: string, idToIdx: Map<number, number>): Draft {
  const draft = emptyDraft();
  const seen = new Set<number>();
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  for (const side of Object.keys(HASH_KEYS) as Side[]) {
    const ids = (params.get(HASH_KEYS[side]) ?? '').split(',').filter(Boolean).map(Number);
    let slot = 0;
    for (const id of ids) {
      const idx = idToIdx.get(id);
      if (idx === undefined || seen.has(idx) || slot >= SLOT_COUNTS[side]) continue;
      seen.add(idx);
      draft[side][slot++] = idx;
    }
  }
  return draft;
}
