import type { Nugget } from "@/mock/types";

/** Keep an open story and the desktop timeline on a feed refresh. Never
 * restore a removed card or reuse another recording's copy or timestamp. */
export function keepReading(cards: Nugget[], active: Nugget | null, open: Nugget | null, shown: Set<string>) {
  const live = (target: Nugget | null) => target &&
    cards.find(card => card.trackId === target.trackId && card.id === target.id);
  if (!active || !live(active)) return;
  const seen = new Set([active.id]);
  const past = new Map<string, Nugget>();
  for (const card of cards) {
    if (card.id !== active.id && shown.has(card.id)) {
      seen.add(card.id);
      past.set(card.id, card);
    }
  }
  return { seen, past, detail: live(open) ?? null };
}
