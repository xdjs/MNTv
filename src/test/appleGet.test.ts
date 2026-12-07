import { describe, it, expect, vi, afterEach } from "vitest";
import { appleGet } from "../../supabase/functions/_shared/apple-utils";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(res: Response) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));
}

describe("appleGet", () => {
  it("treats 204 No Content as an empty result, not a failure", async () => {
    stubFetch(new Response(null, { status: 204 }));
    expect(await appleGet("/me/history/heavy-rotation", "dev", "mut")).toEqual({ data: [] });
  });

  it("treats an empty 200 body as an empty result", async () => {
    stubFetch(new Response("", { status: 200 }));
    expect(await appleGet("/me/recent/played/tracks", "dev", "mut")).toEqual({ data: [] });
  });

  it("parses JSON on 200", async () => {
    stubFetch(new Response(JSON.stringify({ data: [{ id: "1" }] }), { status: 200 }));
    expect(await appleGet("/me/recent/played/tracks", "dev", "mut")).toEqual({ data: [{ id: "1" }] });
  });

  it("returns null on non-2xx and on non-JSON bodies", async () => {
    stubFetch(new Response("nope", { status: 403 }));
    expect(await appleGet("/me/recent/played/tracks", "dev", "mut")).toBeNull();
    stubFetch(new Response("<html>", { status: 200 }));
    expect(await appleGet("/me/recent/played/tracks", "dev", "mut")).toBeNull();
  });
});
