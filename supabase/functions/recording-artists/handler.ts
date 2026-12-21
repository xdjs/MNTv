const origins = {
  staging: "https://musicnerd-api-staging.vercel.app",
  production: "https://api.musicnerd.net",
};
const isrc = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
const appleId = /^[1-9]\d{0,19}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

type Artist = {
  id: string;
  name: string;
  spotify: string | null;
  deezer: string | null;
};
const artistOf = (value: unknown): Artist | null => {
  const row = (value ?? {}) as Record<string, unknown>;
  const id = (v: unknown, shape: RegExp) =>
    typeof v === "string" && shape.test(v) ? v : null;
  return typeof row.id === "string" && uuid.test(row.id) &&
      typeof row.name === "string" && row.name.trim()
    ? {
      id: row.id,
      name: row.name,
      spotify: id(row.spotify, /^[A-Za-z0-9]{22}$/),
      deezer: id(row.deezer, /^[1-9]\d*$/),
    }
    : null;
};

/**
 * Who made the recording a listener is playing, as Music Nerd knows them: the
 * signed-in TV session is checked here, and the Music Nerd key stays
 * server-side. The API follows its own saved Apple Music links, then the
 * recording's ISRC through Deezer and Spotify, so an Apple Music listener does
 * not depend on Spotify. `apple`, `song` and `storefront` describe the song on
 * Apple Music; the API checks them itself before it saves anything.
 */
export async function recordingArtists(
  request: Request,
  env: (k: string) => string | undefined,
  send: typeof fetch,
) {
  const reply = (status: number, body: unknown = { artists: null }) =>
    Response.json(body, { status, headers });
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== "POST") return reply(405);
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return reply(401);
  const input = await request.json().catch(() => null);
  const environment = input?.environment ?? "staging";
  const apple = input?.apple ?? [];
  if (
    typeof input?.isrc !== "string" || !isrc.test(input.isrc) ||
    !Object.hasOwn(origins, environment) ||
    !Array.isArray(apple) || apple.length > 6 ||
    apple.some((id) => typeof id !== "string" || !appleId.test(id)) ||
    (input.song !== undefined &&
      (typeof input.song !== "string" || !appleId.test(input.song))) ||
    (input.storefront !== undefined &&
      (typeof input.storefront !== "string" ||
        !/^[a-z]{2}$/.test(input.storefront))) ||
    Object.keys(input).some((k) =>
      !["isrc", "environment", "apple", "song", "storefront"].includes(k)
    )
  ) return reply(400);
  const key = env("STORIES_" + environment.toUpperCase() + "_API_KEY");
  const url = env("SUPABASE_URL");
  const anon = env("SUPABASE_ANON_KEY");
  if (!key || !url || !anon) return reply(503);
  try {
    const user = await send(url + "/auth/v1/user", {
      headers: { Authorization: auth, apikey: anon },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    if (!user.ok || !(await user.json()).id) return reply(401);
    const query = new URLSearchParams();
    if (apple.length) query.set("apple", apple.join(","));
    if (input.song) query.set("song", input.song);
    if (input.storefront) query.set("storefront", input.storefront);
    const found = await send(
      origins[environment as keyof typeof origins] + "/api/recordings/" +
        input.isrc + "/artists" + (query.size ? "?" + query : ""),
      {
        headers: { "x-api-key": key },
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(12000),
      },
    );
    // An API without this route yet (404) is "can't say", never "nobody".
    if (!found.ok) return reply(503);
    const body = await found.json();
    if (body?.status !== "ok" || !Array.isArray(body.artists)) {
      return reply(503);
    }
    const artists = body.artists.map(artistOf);
    if (artists.some((artist: Artist | null) => !artist)) return reply(503);
    return reply(200, { artists });
  } catch {
    return reply(503);
  }
}
