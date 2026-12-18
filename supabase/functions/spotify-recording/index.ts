import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { clearSpotifyAppToken, getSpotifyAppToken } from "../_shared/spotify-token.ts";
import { recordingArtist } from "../_shared/recordingArtist.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// Who is credited on this recording? Takes an ISRC, the code a recording keeps
// on every service, and returns its one Spotify artist or null. Read-only.
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const { isrc } = await req.json();
    if (typeof isrc !== "string" || !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) return json({ artist: null });
    const url = "https://api.spotify.com/v1/search?type=track&limit=10&q=" + encodeURIComponent("isrc:" + isrc);
    const search = async () => fetch(url, { headers: { Authorization: "Bearer " + await getSpotifyAppToken() } });
    let res = await search();
    if (res.status === 401) {
      clearSpotifyAppToken();
      res = await search();
    }
    if (!res.ok) throw new Error("Spotify search failed: " + res.status);
    return json({ artist: recordingArtist(await res.json(), isrc) });
  } catch (err) {
    console.error("spotify-recording error:", err);
    return json({ error: "Recording lookup unavailable" }, 500);
  }
});
