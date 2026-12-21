import { isStoryCoverageGap } from "../_shared/isStoryCoverageGap.ts";

const stage = "https://musicnerd-api-staging.vercel.app";
const origins = { staging: stage, production: "https://api.musicnerd.net" };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

// Start the job now. Staging has no scheduler, and production's runs once a
// minute, which left a listener waiting a minute for nothing. Each call
// claims at most one Stories phase for this artist. Only the listener that
// queued a new job may drive it. Never retry a lost or unsuccessful response.
async function runStoryPhases(
  origin: string,
  artistId: string,
  jobId: string,
  send: typeof fetch,
) {
  try {
    for (let phase = 0; phase < 2; phase++) {
      const response = await send(origin + "/api/research/advance", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ artistId, kinds: ["stories_generate"] }),
        signal: AbortSignal.timeout(63000),
      });
      if (response.status !== 200) {
        console.warn(
          "Stories worker rejected request",
          response.status,
        );
        return;
      }
      const result = await response.json();
      if (result?.status === "ok" && result.ran === false) return; // Another worker has the lease.
      if (
        result?.status !== "ok" || result.ran !== true ||
        result.kind !== "stories_generate" || result.artistId !== artistId ||
        result.jobId !== jobId || typeof result.done !== "boolean" ||
        result.waiting || typeof result.progress !== "string" ||
        !result.progress.trim() ||
        result.progress.startsWith("failed:")
      ) {
        console.warn("Stories worker did not confirm progress");
        return;
      }
      if (result.done) return;
    }
    console.warn("Stories worker still pending after two phases");
  } catch {
    console.warn("Stories worker unavailable");
  }
}

/** Authenticate at TV and call the existing artist-only Generate action on the chosen API. */
export async function coverage(
  request: Request,
  env: (k: string) => string | undefined,
  send: typeof fetch,
  waitUntil: (work: Promise<void>) => void,
) {
  const reply = (status: number, outcome = "unavailable") =>
    Response.json({ outcome }, { status, headers });
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== "POST") return reply(405);
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return reply(401);
  const input = await request.json().catch(() => null);
  const id = input?.artistId;
  const environment = input?.environment ?? "staging";
  // `link` with a `song` (a Spotify track ID) only links the stories that
  // song's artists share. The API reads the credit from Spotify itself: no
  // caller says who is on a song. It never reads the feed or asks for research.
  const linking = input?.link === true;
  const song = input?.song;
  if (
    typeof id !== "string" || !uuid.test(id) ||
    !Object.hasOwn(origins, environment) ||
    (linking
      ? typeof song !== "string" || !/^[A-Za-z0-9]{22}$/.test(song)
      : song !== undefined || input?.link !== undefined) ||
    Object.keys(input).some((k) =>
      k !== "artistId" && k !== "environment" && k !== "song" && k !== "link"
    )
  ) return reply(400);
  // Research is on for every artist. Each API can be switched off, or held
  // to a list of artists. The caller picks an API by name, never by address.
  const name = environment.toUpperCase();
  if (env("STORIES_" + name + "_RESEARCH") === "off") {
    return reply(200, "disabled");
  }
  const listed = env("STORIES_" + name + "_ARTISTS");
  if (
    listed !== undefined && !listed.split(",").map((s) => s.trim()).includes(id)
  ) return reply(200, "disabled");
  const key = env("STORIES_" + name + "_API_KEY");
  const url = env("SUPABASE_URL");
  const anon = env("SUPABASE_ANON_KEY");
  if (!key || !url || !anon) return reply(503);
  const origin = origins[environment as keyof typeof origins];
  const path = origin + "/api/artist/" + id + "/stories";
  try {
    const user = await send(url + "/auth/v1/user", {
      headers: { Authorization: auth, apikey: anon },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    if (!user.ok || !(await user.json()).id) return reply(401);

    if (linking) {
      const linked = await send(path + "/credits", {
        method: "POST",
        headers: { "x-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ song }),
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(7000),
      });
      return linked.ok ? reply(200, "linked") : reply(503);
    }

    // Do not rely on a client saying the feed is empty. A second player
    // may have already started the job or a story may have landed.
    const read = await send(path, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    if (!read.ok) return reply(503);
    const feed = await read.json();
    if (
      feed?.status !== "ok" || feed.artistId !== id ||
      typeof feed.generating !== "boolean"
    ) return reply(503);
    const { track, album, artist } = feed.stories ?? {};
    if (![track, album, artist].every(Array.isArray)) return reply(503);
    if (!isStoryCoverageGap({ track, album, artist })) {
      return reply(200, "covered");
    }
    if (feed.generating) return reply(200, "busy");

    // A POST with no target asks for artist stories. Only this request
    // carries the app key. The API deduplicates simultaneous submissions.
    const result = await send(path, {
      method: "POST",
      headers: { "x-api-key": key },
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(5000),
    });
    if (result.status === 429) return reply(200, "limited");
    if (result.status !== 202) {
      console.warn("Stories rejected Generate", environment, result.status);
      return reply(503);
    }
    const { status, jobId, alreadyRunning } = await result.json();
    if (
      status !== "ok" || typeof jobId !== "string" || !uuid.test(jobId) ||
      typeof alreadyRunning !== "boolean"
    ) return reply(503);
    if (alreadyRunning) return reply(200, "busy");
    waitUntil(runStoryPhases(origin, id, jobId, send));
    return reply(202, "queued");
  } catch {
    return reply(503);
  }
}
