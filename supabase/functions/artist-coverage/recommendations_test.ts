import { coverage } from "./handler.ts";

const artistId = "11111111-aaaa-4000-8000-111111111111";
const jobId = "11111111-2222-4333-8444-555555555555";
const discovery = {
  kind: "discovery",
  id: jobId,
  headline: "A headline",
  text: "A detail",
  source: { url: "https://example.org/" },
};
const support = { kind: "support" };

async function check(
  artist: unknown[],
  generating = false,
  // Kept for the callers that name the race; the API's reply no longer differs.
  _alreadyRunning = false,
) {
  const env: Record<string, string> = {
    SUPABASE_URL: "https://auth.example.org",
    SUPABASE_ANON_KEY: "anon",
    STORIES_STAGING_API_KEY: "server-only",
    STORIES_STAGING_ARTISTS: artistId,
  };
  const posts: string[] = [];
  const tasks: Promise<void>[] = [];
  const res = await coverage(
    new Request("https://tv.example.org", {
      headers: { authorization: "Bearer session" },
      method: "POST",
      body: JSON.stringify({ artistId }),
    }),
    (key) => env[key],
    async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/v1/user")) {
        return Response.json({ id: "session" });
      }
      if (init && "method" in init && init.method === "GET") {
        return Response.json({
          artistId,
          generating,
          status: "ok",
          stories: { track: [], album: [], artist },
        });
      }
      posts.push(url);
      if (url.endsWith("/advance")) {
        return Response.json({
          status: "ok",
          ran: false,
        });
      }
      // MusicNerdAPI#187: 202 with the stories, whoever queued the job.
      return Response.json({ status: "ok", artistId, generating: true }, {
        status: 202,
      });
    },
    (task) => tasks.push(task),
  );
  await Promise.all(tasks);
  return { posts, outcome: (await res.json()).outcome, tasks: tasks.length };
}

Deno.test("recommendations and support leave a gap, including a race with another listener", async () => {
  for (const rows of [[discovery], [discovery, support], [support]]) {
    const { outcome, posts, tasks } = await check(rows);
    if (outcome !== "queued" || posts.length !== 2 || tasks !== 1) {
      throw Error("Never queued");
    }
    // Another listener queued it a moment earlier. The API no longer says
    // who did, so this one offers to drive it too; the worker that already
    // holds the job turns it away (`ran: false`), and no second job exists.
    const race = await check(rows, false, true);
    if (
      race.outcome !== "queued" || race.posts.length !== 2 || race.tasks !== 1
    ) {
      throw Error("Duplicate work");
    }
    const active = await check(rows, true);
    if (active.outcome !== "busy" || active.posts.length || active.tasks) {
      throw Error("Duplicate job");
    }
  }
});

Deno.test("a later fact or an unrecognized or broken row cannot trigger paid work", async () => {
  for (
    const row of [null, { kind: "artist" }, { kind: "other" }, {
      kind: "discovery",
    }, { ...discovery, source: { url: "javascript:void(0)" } }]
  ) {
    const run = await check([discovery, row]);
    if (run.posts.length || run.tasks || run.outcome === "queued") {
      throw Error("Unsafe submission");
    }
  }
});
