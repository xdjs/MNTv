import { recordingArtists } from "./handler.ts";

const env = (k: string) =>
  ({
    STORIES_STAGING_API_KEY: "test-key",
    STORIES_PRODUCTION_API_KEY: "prod-key",
    SUPABASE_URL: "https://tv.example",
    SUPABASE_ANON_KEY: "anon",
  } as Record<string, string>)[k];
const isrc = "NL8RL2622115";
const mn = "10000000-0000-4000-8000-000000000001";
const artist = {
  id: mn,
  name: "Pete Rango",
  spotify: null,
  deezer: "94933462",
};

async function run(
  responses: Response[],
  body: unknown,
  auth: string | null = "Bearer session",
) {
  const requests: Request[] = [];
  const reply = await recordingArtists(
    new Request("https://tv.example/functions/v1/recording-artists", {
      method: "POST",
      headers: auth ? { authorization: auth } : {},
      body: JSON.stringify(body),
    }),
    env,
    (input, init) => {
      requests.push(new Request(input as string, init));
      return Promise.resolve(responses[requests.length - 1]);
    },
  );
  return { status: reply.status, data: await reply.json(), requests };
}

Deno.test("asks the chosen API who made the recording, with the server's key", async () => {
  const found = await run([
    Response.json({ id: "user" }),
    Response.json({ status: "ok", artists: [artist], via: "deezer" }),
  ], { isrc, apple: ["222"], song: "111", storefront: "us" });
  const [user, api] = found.requests;
  if (
    found.status !== 200 ||
    JSON.stringify(found.data) !== JSON.stringify({ artists: [artist] }) ||
    user.url !== "https://tv.example/auth/v1/user" ||
    api.url !==
      "https://musicnerd-api-staging.vercel.app/api/recordings/" + isrc +
        "/artists?apple=222&song=111&storefront=us" ||
    api.method !== "GET" || api.headers.get("x-api-key") !== "test-key" ||
    api.headers.has("authorization")
  ) throw Error("Unexpected lookup");

  const production = await run([
    Response.json({ id: "user" }),
    Response.json({ status: "ok", artists: [], via: null }),
  ], { isrc, environment: "production" });
  if (
    production.data.artists.length !== 0 ||
    production.requests[1].url !==
      "https://api.musicnerd.net/api/recordings/" + isrc + "/artists" ||
    production.requests[1].headers.get("x-api-key") !== "prod-key"
  ) throw Error("Unexpected production lookup");
});

Deno.test("an unreadable answer is 'can't say', never 'nobody'", async () => {
  for (
    const reply of [
      new Response(null, { status: 404 }),
      new Response(null, { status: 503 }),
      Response.json({ status: "error" }),
      Response.json({ status: "ok", artists: [{ id: "nope", name: "x" }] }),
    ]
  ) {
    const failed = await run([Response.json({ id: "user" }), reply], { isrc });
    if (failed.status !== 503 || failed.data.artists !== null) {
      throw Error("A failure read as an answer");
    }
  }
});

Deno.test("bad input and missing sign-in never reach the API", async () => {
  for (
    const body of [
      {},
      { isrc: "nope" },
      { isrc, apple: ["x"] },
      { isrc, apple: ["1", "2", "3", "4", "5", "6", "7"] },
      { isrc, song: "x" },
      { isrc, storefront: "USA" },
      { isrc, environment: "elsewhere" },
      { isrc, origin: "https://evil.example" },
    ]
  ) {
    const refused = await run([], body);
    if (refused.status !== 400 || refused.requests.length) {
      throw Error("Bad input went on");
    }
  }
  const anonymous = await run([], { isrc }, null);
  const stranger = await run([new Response(null, { status: 401 })], { isrc });
  if (
    anonymous.status !== 401 || anonymous.requests.length ||
    stranger.status !== 401 || stranger.requests.length !== 1
  ) throw Error("An unsigned caller went on");
});
