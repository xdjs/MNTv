import { coverage } from "./handler.ts";
import { getSpotifyAppToken } from "../_shared/spotify-token.ts";
declare const EdgeRuntime: { waitUntil(work: Promise<void>): void };
Deno.serve((request) =>
  coverage(
    request,
    (name) => Deno.env.get(name),
    fetch,
    (work) => EdgeRuntime.waitUntil(work),
    getSpotifyAppToken,
  )
);
