let current = "";

/** The story card the listener is on now, by story ID; the story view reports it. */
export function setCurrentCard(storyId: string | undefined) {
  current = storyId ?? "";
}

/** The story the listener is reading, or "" when no card is up. */
export function currentCard(): string {
  return current;
}
