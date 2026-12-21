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

Deno.test("a song with several artists is named to the API, which links shared stories and reads the credit itself", async () => {
  const song = "4iV5W9uYEdYUVa79Axb7Rh";
  const covered = {
    ...empty,
    stories: {
      track: [],
      album: [],
      artist: [{ kind: "artist", id: jobId, headline: "H", text: "T" }],
    },
  };
  // Covered: the link request still goes, with the app key, and nothing is generated.
  const linkOnly = await run([
    Response.json(session),
    Response.json(covered),
    Response.json({ status: "ok", linked: 1 }),
  ], { artistId, song });
  const [, , link] = linkOnly.requests;
  if (
    linkOnly.requests.length !== 3 || linkOnly.data.outcome !== "covered" ||
    link.url !== path + "/credits" || link.method !== "POST" ||
    link.headers.get("x-api-key") !== "test-key" ||
    link.headers.has("authorization") ||
    await link.text() !== JSON.stringify({ song })
  ) throw Error("Unexpected link request");

  // A gap: linked first, then Generate carries the song and nothing about who is on it.
  const queued = await run([
    Response.json(session),
    Response.json(empty),
    new Response(null, { status: 500 }), // a failed link never blocks research
    Response.json({ status: "ok", jobId, alreadyRunning: true }, {
      status: 202,
    }),
  ], { artistId, song });
  const post = queued.requests[3];
  if (
    queued.data.outcome !== "busy" || post.url !== path ||
    post.method !== "POST" || await post.text() !== JSON.stringify({ song })
  ) throw Error("Unexpected generate request");

  // Only a Spotify track ID is accepted, and a caller can never name the other artists.
  for (
    const body of [
      { artistId, song: "not a track" },
      { artistId, song: 5 },
      { artistId, with: [artistId] },
      { artistId, song, with: [artistId] },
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
