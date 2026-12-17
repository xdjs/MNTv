import type { Nugget } from "@/mock/types";

const key = (n: Nugget) =>
  (n.headline || n.text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The generator sometimes writes the same story twice for one song; show it once. */
export function dropRepeatedNuggets(nuggets: Nugget[]): Nugget[] {
  const seen = new Set<string>();
  return nuggets.filter((n) => {
    const k = key(n);
    if (!k || n.visualOnly) return true;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
