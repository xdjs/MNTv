import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

const response = z.object({
  outcome: z.enum(["busy", "covered", "queued", "disabled", "limited"]),
});
export type Outcome = z.infer<typeof response>["outcome"];

/** The TV session goes only to the TV relay. The Music Nerd key stays server-side. */
export async function requestArtistCoverage(artistId: string, signal: AbortSignal): Promise<Outcome> {
  if (signal.aborted || !z.string().uuid().safeParse(artistId).success) return "disabled";
  // Both clients establish their TV session during onboarding.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id || signal.aborted) return "disabled";
  const result = await supabase.functions.invoke("artist-coverage", { body: { artistId }, signal });
  if (result.error) throw result.error;
  return response.parse(result.data).outcome;
}
