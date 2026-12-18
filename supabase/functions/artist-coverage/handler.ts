import { isStoryCoverageGap } from "../_shared/isStoryCoverageGap.ts";

const stage = "https://musicnerd-api-staging.vercel.app";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

// The staging deployment doesn't get the production scheduler. Each call
// claims at most one Stories phase for this artist. Only the listener that
// queued a new job may drive it. Never retry a lost or unsuccessful response.
async function runStoryPhases(
  artistId: string,
  jobId: string,
  send: typeof fetch,
) {
  try {
    for (let phase = 0; phase < 2; phase++) {
      const response = await send(stage + "/api/research/advance", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ artistId, kinds: ["stories_generate"] }),
        signal: AbortSignal.timeout(63000),
      });
      if (response.status !== 200) {
        console.warn(
          "Staging Stories worker rejected request",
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
        console.warn("Staging Stories worker did not confirm progress");
        return;
      }
      if (result.done) return;
    }
    console.warn("Staging Stories worker still pending after two phases");
  } catch {
    console.warn("Staging Stories worker unavailable");
  }
}

/** Authenticate at TV and call the existing artist-only Generate action on staging. */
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
  if (
    typeof id !== "string" || !uuid.test(id) || Object.keys(input).length !== 1
  ) return reply(400);
  // A staging trial is opt-in by artist. Missing configuration cannot enable it.
  const allowed = env("STORIES_STAGING_ARTISTS")?.split(",").map((s) =>
    s.trim()
  );
  if (!allowed?.includes(id)) return reply(200, "disabled");
  const key = env("STORIES_STAGING_API_KEY");
  const url = env("SUPABASE_URL");
  const anon = env("SUPABASE_ANON_KEY");
  if (!key || !url || !anon) return reply(503);
  const path = stage + "/api/artist/" + id + "/stories";
  try {
    const user = await send(url + "/auth/v1/user", {
      headers: { Authorization: auth, apikey: anon },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    if (!user.ok || !(await user.json()).id) return reply(401);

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
      console.warn("Staging Stories rejected Generate", result.status);
      return reply(503);
    }
    const { status, jobId, alreadyRunning } = await result.json();
    if (
      status !== "ok" || typeof jobId !== "string" || !uuid.test(jobId) ||
      typeof alreadyRunning !== "boolean"
    ) return reply(503);
    if (alreadyRunning) return reply(200, "busy");
    waitUntil(runStoryPhases(id, jobId, send));
    return reply(202, "queued");
  } catch {
    return reply(503);
  }
}
