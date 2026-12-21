import { recordingArtists } from "./handler.ts";

Deno.serve((request) =>
  recordingArtists(request, (name) => Deno.env.get(name), fetch)
);
