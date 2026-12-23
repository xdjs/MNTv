import { z } from "zod";
import type { StoryRequest } from "./reader";

const label = z.string().trim().min(1).max(200).refine(value => !value.includes("\0"));
const credit = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("spotify"), id: z.string().regex(/^[a-zA-Z0-9]{22}$/), name: label }),
  z.object({ provider: z.literal("deezer"), id: z.string().regex(/^[1-9]\d{0,19}$/), name: label }),
]);

// Save just the public inputs for a fresh GET. No API origin, source URL,
// publisher copy, credential, or user identity can cross this boundary.
const reference = z.object({
  id: z.string().uuid(),
  request: z.object({
    credit,
    others: z.array(credit).max(5).optional(),
    track: label,
    album: label.optional(),
    song: z.string().regex(/^(?:[a-zA-Z0-9]{22}|[A-Z]{2}[A-Z0-9]{3}\d{7})$/).optional(),
  }),
});
const source = z.object({ id: z.string().optional(), storyRef: reference });
export type StoryReference = { id: string; request: StoryRequest & { track: string } };

export function storyReference(value: unknown) {
  const parsed = source.safeParse(value).data;
  if (parsed && (!parsed.id || parsed.id === parsed.storyRef.id)) return parsed.storyRef as StoryReference;
}
