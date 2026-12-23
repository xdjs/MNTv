import { afterEach, expect, it, vi } from "vitest";
import { spotifyRecordingArtist } from "./spotifyRecordingArtist";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
const invoke = vi.mocked(supabase.functions.invoke);
const signal = new AbortController().signal;
afterEach(() => invoke.mockReset());

it("asks the server for the artist of a recording code and remembers the answer", async () => {
  invoke.mockResolvedValue({ data: { artist: { id: "a".repeat(22), name: "Test Artist" } }, error: null });
  expect(await spotifyRecordingArtist("USAAA2000001", signal)).toEqual({ id: "a".repeat(22), name: "Test Artist" });
  expect(await spotifyRecordingArtist("USAAA2000001", signal)).toEqual({ id: "a".repeat(22), name: "Test Artist" });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("spotify-recording", { body: { isrc: "USAAA2000001" }, signal });
});

it("returns nothing for a malformed code, an error, an unusable reply or a cancelled read", async () => {
  expect(await spotifyRecordingArtist("not an isrc", signal)).toBeUndefined();
  expect(invoke).not.toHaveBeenCalled();
  invoke.mockResolvedValueOnce({ data: null, error: new Error("down") });
  expect(await spotifyRecordingArtist("USAAA2000002", signal)).toBeUndefined();
  invoke.mockResolvedValueOnce({ data: { artist: { id: "short", name: "Test Artist" } }, error: null });
  expect(await spotifyRecordingArtist("USAAA2000002", signal)).toBeUndefined();
  invoke.mockResolvedValueOnce({ data: { artist: null }, error: null });
  expect(await spotifyRecordingArtist("USAAA2000002", signal)).toBeUndefined();
  invoke.mockResolvedValueOnce({ data: { artist: { id: "a".repeat(22), name: "Shared", track: "b".repeat(22),
    others: [{ id: "incomplete" }] } }, error: null });
  expect(await spotifyRecordingArtist("USAAA2000004", signal)).toBeUndefined();
  const stopped = new AbortController();
  invoke.mockImplementationOnce(async () => {
    stopped.abort();
    return { data: { artist: { id: "b".repeat(22), name: "Late" } }, error: null };
  });
  expect(await spotifyRecordingArtist("USAAA2000003", stopped.signal)).toBeUndefined();
});
