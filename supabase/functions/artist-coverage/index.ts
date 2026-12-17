import { coverage } from "./handler.ts";
declare const EdgeRuntime: { waitUntil(work: Promise<void>): void };
Deno.serve((request) =>
  coverage(
    request,
    (name) => Deno.env.get(name),
    fetch,
    (work) => EdgeRuntime.waitUntil(work),
  )
);
