import { coverage } from "./handler.ts";

const stage = "https://musicnerd-api-staging.vercel.app";
const artistId = "6cb3d81a-3d02-4c57-a711-bb7902a9af1b";
const jobId = "11111111-2222-4333-8444-555555555555";
const path = stage + "/api/artist/" + artistId + "/stories";
const empty = {
  artistId,
  status: "ok",
  generating: false,
  stories: { track: [], album: [], artist: [] },
  support: { kind: "support" },
};
const session = { id: "tv-session" };
const slice = {
  status: "ok",
  ran: true,
  kind: "stories_generate",
  artistId,
  jobId,
  done: false,
  progress: "checking",
};

async function run(
  responses: Response[],
  body: unknown = { artistId },
  allowed: string | undefined = artistId,
  extra: Record<string, string> = {},
) {
  const env: Record<string, string> = {
    SUPABASE_URL: "https://auth.example.org",
    SUPABASE_ANON_KEY: "public",
    STORIES_STAGING_API_KEY: "test-key",
    STORIES_PRODUCTION_API_KEY: "live-key",
    ...(allowed === undefined ? {} : { STORIES_STAGING_ARTISTS: allowed }),
    ...extra,
  };
  const requests: Request[] = [];
  const credentials: (RequestCredentials | undefined)[] = [];
  const work: Promise<void>[] = [];
  const result = await coverage(
    new Request("https://fixture.test", {
      method: "POST",
      headers: { authorization: "Bearer test" },
      body: JSON.stringify(body),
    }),
    (key) => env[key],
    (input, init) => {
      credentials.push(
        init && "credentials" in init ? init.credentials : undefined,
      );
      requests.push(new Request(input, init));
      return Promise.resolve(
        responses.shift() ?? new Response(null, { status: 500 }),
      );
    },
    (task) => work.push(task),
    () => Promise.resolve("spotify-app-token"),
  );
  await Promise.all(work);
  return {
    requests,
    credentials,
    status: result.status,
    data: await result.json(),
    tasks: work.length,
  };
}

Deno.test("an empty artist uses the existing Generate request once, without the TV credential or a song target", async () => {
  for (const alreadyRunning of [false, true]) {
    const { requests, credentials, data, tasks } = await run([
      Response.json(session),
      Response.json(empty),
      Response.json({ status: "ok", jobId, alreadyRunning }, { status: 202 }),
      Response.json(slice),
      Response.json({ ...slice, done: true }),
    ]);
    const [auth, read, post] = requests;
    for (const step of requests.slice(3)) {
      if (
        step.url !== stage + "/api/research/advance" ||
        step.method !== "POST" ||
        step.headers.has("x-api-key") || step.headers.has("authorization") ||
        step.headers.has("cookie") ||
        step.headers.get("content-type") !== "application/json" ||
        credentials[requests.indexOf(step)] !== "omit" ||
        await step.text() !==
          JSON.stringify({ artistId, kinds: ["stories_generate"] })
      ) throw Error("Unsafe worker request");
    }
    if (
      tasks !== (alreadyRunning ? 0 : 1) ||
      requests.length !== (alreadyRunning ? 3 : 5) ||
      auth.url !== "https://auth.example.org/auth/v1/user" ||
      auth.headers.get("authorization") !== "Bearer test" ||
      auth.headers.has("x-api-key") ||
      read.url !== path || read.method !== "GET" ||
      read.headers.has("x-api-key") ||
      post.url !== path || post.method !== "POST" || post.body !== null ||
      post.headers.get("x-api-key") !== "test-key" || [read, post].some((r) =>
        r.headers.has("authorization") || r.headers.has("cookie")
      ) ||
      requests.some((r) =>
        r.redirect !== "error"
      ) ||
      JSON.stringify(data) !==
        JSON.stringify({ outcome: alreadyRunning ? "busy" : "queued" })
    ) throw Error("Unexpected request or response");
  }
});

Deno.test("rejects caller-selected origins, extra targets, missing activation and other artists", async () => {
  for (
    const body of [
      null,
      {},
      { artistId: "../x" },
      { artistId, track: "Song" },
      { artistId, track: "", song: "4iV5W9uYEdYUVa79Axb7Rh" },
      { artistId, track: 5, song: "4iV5W9uYEdYUVa79Axb7Rh" },
      { artistId, track: "x".repeat(201), song: "4iV5W9uYEdYUVa79Axb7Rh" },
      { artistId, track: "Song\nInjected", song: "4iV5W9uYEdYUVa79Axb7Rh" },
      { artistId, track: "Song", song: "not a track" },
      { artistId, track: "Song", song: "4iV5W9uYEdYUVa79Axb7Rh", album: "A" },
      {
        artistId,
        track: "Song",
        song: "4iV5W9uYEdYUVa79Axb7Rh",
        about: "song",
      },
      { artistId, track: "Song", song: "4iV5W9uYEdYUVa79Axb7Rh", link: true },
      { artistId, origin: stage },
      { artistId, environment: "preview" },
      { artistId, environment: stage },
    ]
  ) {
    const result = await run([], body);
    if (result.status !== 400 || result.requests.length) {
      throw Error("Unsafe request");
    }
  }
  for (const allowed of ["", jobId]) {
    const result = await run([], { artistId }, allowed);
    if (result.data.outcome !== "disabled" || result.requests.length) {
      throw Error("Gate failed");
    }
  }
});

Deno.test("research is on for every artist by default, and a switch or a list can still limit it", async () => {
  const open = await run([Response.json(session), Response.json(empty)], {
    artistId,
  }, undefined);
  if (open.requests.length !== 3) throw Error("Default should be on");
  const off = await run([], { artistId }, undefined, {
    STORIES_STAGING_RESEARCH: "off",
  });
  if (off.data.outcome !== "disabled" || off.requests.length) {
    throw Error("Switch failed");
  }
  const listed = await run(
    [],
    { artistId, environment: "production" },
    undefined,
    { STORIES_PRODUCTION_ARTISTS: jobId },
  );
  if (listed.data.outcome !== "disabled" || listed.requests.length) {
    throw Error("List failed");
  }
});

Deno.test("a production request goes to the production API with its own key and starts the work there straight away", async () => {
  const api = "https://api.musicnerd.net";
  const live = api + "/api/artist/" + artistId + "/stories";
  const { requests, data, status, tasks } = await run(
    [
      Response.json(session),
      Response.json(empty),
      Response.json({ status: "ok", jobId, alreadyRunning: false }, {
        status: 202,
      }),
      Response.json(slice),
      Response.json({ ...slice, done: true }),
    ],
    { artistId, environment: "production" },
    undefined,
  );
  if (status !== 202 || data.outcome !== "queued" || tasks !== 1) {
    throw Error("Unexpected outcome");
  }
  if (
    requests.length !== 5 || requests[1].url !== live ||
    requests[2].url !== live
  ) throw Error("Wrong API");
  if (requests[2].headers.get("x-api-key") !== "live-key") {
    throw Error("Wrong key");
  }
  for (const step of requests.slice(3)) {
    if (
      step.url !== api + "/api/research/advance" ||
      step.headers.has("x-api-key")
    ) throw Error("Unsafe worker request");
  }
  if (requests.some((r) => r.url.includes("staging"))) {
    throw Error("Reached staging");
  }
});

Deno.test("auth failure, failed reads and unverifiable feeds never reach Generate", async () => {
  const failed = await run([new Response(null, { status: 401 })]);
  if (failed.status !== 401 || failed.requests.length !== 1) {
    throw Error("Auth failure");
  }
  for (
    const response of [
      new Response(null, { status: 500 }),
      Response.json({}),
      Response.json({ ...empty, artistId: jobId }),
      Response.json({ ...empty, stories: { artist: [] } }),
    ]
  ) {
    const result = await run([Response.json(session), response]);
    if (result.status !== 503 || result.requests.length !== 2) {
      throw Error("Unsafe read");
    }
  }
});

Deno.test("rechecks the artist after another listener has requested or received stories", async () => {
  for (const generating of [true, false]) {
    const result = await run([
      Response.json(session),
      Response.json({
        ...empty,
        generating,
        stories: {
          ...empty.stories,
          artist: generating ? [] : [{ kind: "artist" }],
        },
      }),
    ]);
    if (
      result.requests.length !== 2 ||
      result.data.outcome !== (generating ? "busy" : "covered")
    ) throw Error("Unnecessary request");
  }
});

Deno.test("no retries or job identifiers on upstream failures, unexpected responses or rate limits", async () => {
  for (
    const response of [
      new Response(null, { status: 401 }),
      Response.json({ jobId }, { status: 202 }),
      Response.json({ status: "ok", jobId, alreadyRunning: false }),
      new Response(null, { status: 429 }),
    ]
  ) {
    const result = await run([
      Response.json(session),
      Response.json(empty),
      response,
    ]);
    if (
      result.requests.length !== 3 || (response.status === 429
        ? result.data.outcome !== "limited"
        : result.status !== 503) ||
      "jobId" in result.data
    ) {
      throw Error("Bad upstream response");
    }
  }
});

Deno.test("never advances twice after completion, contention, bad IDs, waiting or failure", async () => {
  for (
    const response of [
      Response.json({ ...slice, done: true }),
      Response.json({ status: "ok", ran: false }),
      Response.json({ ...slice, waiting: true }),
      Response.json({ ...slice, jobId: artistId }),
      Response.json({ ...slice, artistId: jobId }),
      Response.json({ ...slice, kind: "source_extract" }),
      Response.json({ ...slice, progress: "failed: write" }),
      Response.json({ ...slice, done: undefined }),
      Response.json({ status: "error", ran: false }),
      new Response(null, { status: 503 }),
      new Response("unexpected"),
    ]
  ) {
    const result = await run([
      Response.json(session),
      Response.json(empty),
      Response.json({ status: "ok", jobId, alreadyRunning: false }, {
        status: 202,
      }),
      response,
    ]);
    if (
      result.status !== 202 || result.data.outcome !== "queued" ||
      result.requests.length !== 4 || result.tasks !== 1
    ) throw Error("Worker repeated");
  }
});

Deno.test("acknowledges before worker completion and cannot loop if both phases return unfinished", async () => {
  const env: Record<string, string> = {
    SUPABASE_URL: "https://auth.example.org",
    SUPABASE_ANON_KEY: "public",
    STORIES_STAGING_API_KEY: "test-key",
    STORIES_STAGING_ARTISTS: artistId,
  };
  const pending = Promise.withResolvers<Response>();
  const responses = [
    Response.json(session),
    Response.json(empty),
    Response.json({ status: "ok", jobId, alreadyRunning: false }, {
      status: 202,
    }),
    pending.promise,
    Response.json(slice),
  ];
  let calls = 0;
  const work: Promise<void>[] = [];
  const reply = await coverage(
    new Request("https://fixture.test", {
      method: "POST",
      headers: { authorization: "Bearer session" },
      body: JSON.stringify({ artistId }),
    }),
    (name) => env[name],
    () => Promise.resolve(responses[calls++]),
    (task) => work.push(task),
  );
  if (reply.status !== 202 || work.length !== 1 || calls !== 4) {
    throw Error("Request blocked on research");
  }
  pending.resolve(Response.json(slice));
  await Promise.all(work);
  if (Number(calls) !== 5) throw Error("Worker exceeded phase limit");
});

Deno.test("link mode names a song to the API with the app key, and never reads the feed or asks for research", async () => {
  const song = "4iV5W9uYEdYUVa79Axb7Rh";
  const { requests, data, status, tasks } = await run([
    Response.json(session),
    Response.json({ status: "ok", linked: 1 }),
  ], { artistId, song, link: true });
  const [, link] = requests;
  if (
    status !== 200 || data.outcome !== "linked" || tasks !== 0 ||
    requests.length !== 2 || link.url !== path + "/credits" ||
    link.method !== "POST" || link.headers.get("x-api-key") !== "test-key" ||
    link.headers.has("authorization") || link.redirect !== "error" ||
    await link.text() !== JSON.stringify({ song })
  ) throw Error("Unexpected link request");

  const failed = await run([
    Response.json(session),
    new Response(null, { status: 500 }),
  ], { artistId, song, link: true });
  if (failed.status !== 503 || failed.requests.length !== 2) {
    throw Error("A failed link was hidden or retried");
  }

  // A song only ever goes with link mode, and nobody names the other artists.
  for (
    const body of [
      { artistId, song },
      { artistId, link: true },
      { artistId, link: true, song: "not a track" },
      { artistId, link: "yes", song },
      { artistId, link: false, song },
      { artistId, link: true, song, with: [artistId] },
    ]
  ) {
    const refused = await run([Response.json(session)], body);
    if (refused.status !== 400 || refused.requests.length) {
      throw Error("Accepted an unsafe body");
    }
  }
});

Deno.test("a story linked from another artist never counts as this artist's coverage", async () => {
  const linkedOnly = {
    ...empty,
    stories: {
      track: [],
      album: [],
      artist: [{
        kind: "artist",
        linked: true,
        id: jobId,
        headline: "Kygo wrote it with Ava Max",
        text: "In a day.",
        source: { url: "https://example.org/a", title: "Interview" },
      }],
    },
  };
  const { data } = await run([
    Response.json(session),
    Response.json(linkedOnly),
    Response.json({ status: "ok", jobId, alreadyRunning: true }, {
      status: 202,
    }),
  ]);
  if (data.outcome !== "busy") throw Error("A linked story hid the gap");
  // Their own artist story still covers them, and a malformed linked row fails closed.
  const own = structuredClone(linkedOnly);
  delete (own.stories.artist[0] as { linked?: boolean }).linked;
  const covered = await run([Response.json(session), Response.json(own)]);
  const bad = structuredClone(linkedOnly);
  (bad.stories.artist[0] as { source?: unknown }).source = {
    url: "javascript:alert(1)",
  };
  const closed = await run([Response.json(session), Response.json(bad)]);
  if (covered.data.outcome !== "covered" || closed.data.outcome !== "covered") {
    throw Error("Coverage rule changed");
  }
});

Deno.test("an artist with stories and none about the song gets the song researched, once it is confirmed with Spotify", async () => {
  const track = "Remind Me to Forget (feat. Miguel)";
  const song = "4iV5W9uYEdYUVa79Axb7Rh";
  const kygo = "23fqKkggKUBHNkbKtXEls4";
  const own = {
    kind: "artist",
    id: jobId,
    headline: "Kygo learned piano at six",
    text: "T",
  };
  const withArtist = {
    ...empty,
    stories: { track: [], album: [], artist: [own] },
  };
  const artist = () =>
    Response.json({ artist: { id: artistId, spotify: kygo } });
  const record = (name = "Remind Me to Forget", by = kygo) =>
    Response.json({ name, artists: [{ id: by }, { id: "x".repeat(22) }] });
  const queued = await run([
    Response.json(session),
    Response.json(withArtist),
    artist(),
    record(),
    Response.json({ status: "ok", jobId, alreadyRunning: false }, {
      status: 202,
    }),
    Response.json({ ...slice, done: true }),
  ], { artistId, track, song });
  const [, read, about, spotify, post] = queued.requests;
  if (
    queued.data.outcome !== "queued" || queued.tasks !== 1 ||
    read.url !== path + "?track=" + encodeURIComponent(track) ||
    about.url !== stage + "/api/artist/" + artistId ||
    about.headers.has("x-api-key") ||
    spotify.url !== "https://api.spotify.com/v1/tracks/" + song ||
    spotify.headers.get("authorization") !== "Bearer spotify-app-token" ||
    spotify.headers.has("x-api-key") ||
    post.url !== path || post.method !== "POST" ||
    post.headers.get("x-api-key") !== "test-key" ||
    // Spotify's own title goes on, never the player's spelling.
    await post.text() !==
      JSON.stringify({ track: "Remind Me to Forget", about: "song", song })
  ) throw Error("Unexpected song request");

  // Not this title, or not this artist's song: nothing is asked of the API.
  for (
    const wrong of [
      record("Stranger Things"),
      record(undefined, "y".repeat(22)),
    ]
  ) {
    const refused = await run([
      Response.json(session),
      Response.json(withArtist),
      artist(),
      wrong,
    ], { artistId, track, song });
    if (refused.data.outcome !== "covered" || refused.requests.length !== 4) {
      throw Error("An unconfirmed song was researched");
    }
  }
  // Spotify can't be read: say so, and research nothing.
  const down = await run([
    Response.json(session),
    Response.json(withArtist),
    artist(),
    new Response(null, { status: 429 }),
  ], { artistId, track, song });
  if (down.status !== 503 || down.requests.length !== 4) {
    throw Error("Researched a song it could not confirm");
  }

  // Already has a story about the song, or already researched: nothing more to do.
  const told = await run([
    Response.json(session),
    Response.json({
      ...withArtist,
      stories: {
        track: [{ ...own, kind: "track" }],
        album: [],
        artist: [own],
      },
    }),
  ], { artistId, track, song });
  const researched = await run([
    Response.json(session),
    Response.json(withArtist),
    artist(),
    record(),
    new Response(null, { status: 409 }),
  ], { artistId, track, song });
  if (
    told.data.outcome !== "covered" || told.requests.length !== 2 ||
    researched.data.outcome !== "covered" || researched.tasks !== 0
  ) throw Error("A covered song was researched");

  // With no stories of their own, the artist comes first: the usual request, with no body.
  const artistFirst = await run([
    Response.json(session),
    Response.json(empty),
    Response.json({ status: "ok", jobId, alreadyRunning: true }, {
      status: 202,
    }),
  ], { artistId, track, song });
  if (
    artistFirst.data.outcome !== "busy" ||
    artistFirst.requests[2].body !== null
  ) throw Error("The song went before the artist");

  // A job already running, and the day's limit, are reported as they are for an artist.
  const busy = await run([
    Response.json(session),
    Response.json({ ...withArtist, generating: true }),
  ], { artistId, track, song });
  const limited = await run([
    Response.json(session),
    Response.json(withArtist),
    artist(),
    record(),
    new Response(null, { status: 429 }),
  ], { artistId, track, song });
  if (busy.data.outcome !== "busy" || limited.data.outcome !== "limited") {
    throw Error("Unexpected outcome");
  }
});
