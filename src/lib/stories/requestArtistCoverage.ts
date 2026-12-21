import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { storiesApi } from "./environment";

const response = z.object({
  outcome: z.enum(["busy", "covered", "queued", "disabled", "limited"]),
});
export type Outcome = z.infer<typeof response>["outcome"];

/** The TV session goes only to the TV relay. The Music Nerd keys stay server-side. */
export async function requestArtistCoverage(artistId: string, signal: AbortSignal): Promise<Outcome> {
  // An artist ID belongs to one API. A switch mid-request abandons it.
  const { environment } = storiesApi();
  const switched = () => storiesApi().environment !== environment;
  if (signal.aborted || !z.string().uuid().safeParse(artistId).success) return "disabled";
  // Both clients establish their TV session during onboarding.
  const { data: { session } } = await supabase.auth.getSession();
  if (switched() || !session?.user?.id || signal.aborted) return "disabled";
  const result = await supabase.functions.invoke("artist-coverage", { body: { artistId, environment }, signal });
  if (result.error) throw result.error;
  return response.parse(result.data).outcome;
}
