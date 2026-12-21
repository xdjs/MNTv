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
// claims at most one Stories phase for this artist, and a worker that already
// holds the job turns a second caller away. Never retry a lost or unsuccessful
// response.
async function runStoryPhases(
  origin: string,
  artistId: string,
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
        typeof result.done !== "boolean" ||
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
  // The title of the song being played, with its Spotify track ID. An artist
  // with stories but none about this song gets the song researched (Pete,
  // 2026-12-21). The API checks the title against Spotify's record of that
  // track and that the artist is on it, so no made-up title is researched.
  const track = input?.track;
  // A song is named by its Spotify track ID or, for a listener on another
  // service, by its recording's ISRC: the API follows either to the credit.
  const byIsrc = typeof song === "string" &&
    /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(song);
  const validSong = byIsrc ||
    typeof song === "string" && /^[A-Za-z0-9]{22}$/.test(song);
  const named = byIsrc ? { isrc: song } : { song };
  if (
    typeof id !== "string" || !uuid.test(id) ||
    !Object.hasOwn(origins, environment) ||
    (linking ? !validSong || track !== undefined : input?.link !== undefined ||
      (song !== undefined) !== (track !== undefined)) ||
    (track !== undefined &&
      (!validSong || typeof track !== "string" || !track.trim() ||
        track.length > 200 || /[\u0000-\u001f]/.test(track))) ||
    Object.keys(input).some((k) =>
      k !== "artistId" && k !== "environment" && k !== "song" &&
      k !== "link" && k !== "track"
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
        body: JSON.stringify(named),
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(7000),
      });
      return linked.ok ? reply(200, "linked") : reply(503);
    }

    // Do not rely on a client saying the feed is empty. A second player
    // may have already started the job or a story may have landed.
    const read = await send(
      track ? path + "?track=" + encodeURIComponent(track) : path,
      {
        method: "GET",
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!read.ok) return reply(503);
    const feed = await read.json();
    if (
      feed?.status !== "ok" || feed.artistId !== id ||
      typeof feed.generating !== "boolean"
    ) return reply(503);
    const { track: aboutSong, album, artist } = feed.stories ?? {};
    if (![aboutSong, album, artist].every(Array.isArray)) return reply(503);
    // The artist's own stories. The song's never stand in for them.
    const noArtist = isStoryCoverageGap({
      track: track ? [] : aboutSong,
      album,
      artist,
    });
    // The song comes first (Pete, 2026-12-21): a song with no stories about
    // it is researched before the artist. When nothing can be researched
    // about it, the same request goes on to the artist.
    const noSong = !!track &&
      !aboutSong.some((row: unknown) =>
        !!row && typeof row === "object" && "kind" in row &&
        row.kind === "track"
      );
    if (!noArtist && !noSong) return reply(200, "covered");
    if (feed.generating) return reply(200, "busy");

    // A POST that names the song asks for stories about it; one with no
    // target asks for artist stories. Only these requests carry the app key.
    // The API deduplicates simultaneous submissions.
    const ask = (song: boolean) =>
      send(path, {
        method: "POST",
        headers: song
          ? { "x-api-key": key, "content-type": "application/json" }
          : { "x-api-key": key },
        ...(song
          ? { body: JSON.stringify({ track, about: "song", ...named }) }
          : {}),
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(5000),
      });
    // The API answers every POST with the saved stories (MusicNerdAPI#187):
    // 202 when research started or is running, 200 when none started.
    let result = noSong ? await ask(true) : await ask(false);
    // A song with nothing more to give (already researched, or just finished:
    // 200) or one the API can't confirm (400): the artist is next, when they
    // have no stories.
    if (noSong && (result.status === 200 || result.status === 400)) {
      if (!noArtist) return reply(200, "covered");
      result = await ask(false);
    }
    // Nothing was started: a run just finished, or the day's allowance is used.
    if (result.status === 200) return reply(200, "covered");
    if (result.status !== 202) {
      console.warn("Stories rejected Generate", environment, result.status);
      return reply(503);
    }
    const started = await result.json();
    if (
      started?.status !== "ok" || started.artistId !== id ||
      typeof started.generating !== "boolean"
    ) return reply(503);
    waitUntil(runStoryPhases(origin, id, send));
    return reply(202, "queued");
  } catch {
    return reply(503);
  }
}
