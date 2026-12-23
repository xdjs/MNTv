import { supabase } from "@/integrations/supabase/client";
import { clearSpotifyToken } from "@/hooks/useSpotifyToken";
import { ensureSupabaseSession } from "./ensureSupabaseSession";

/** Only used after the user chooses Apple from an unfinished Spotify login. */
export async function switchToAppleGuest(spotifyUserId: string): Promise<void> {
  const { data, error } = await supabase.auth.getSession();
  if (error || data.session?.user.id !== spotifyUserId || data.session.user.app_metadata?.provider !== "spotify") {
    throw new Error("Spotify session changed");
  }
  const result = await supabase.auth.signOut({ scope: "local" });
  if (result.error) throw result.error;
  clearSpotifyToken();
  const guest = await ensureSupabaseSession();
  if (!guest.user.is_anonymous) throw new Error("Apple session changed");
}
