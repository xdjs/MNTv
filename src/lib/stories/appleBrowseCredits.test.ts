import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appleBrowseCredits } from "./appleBrowseCredits";
import { recordingArtists } from "./recordingArtists";
import { updatesForCredit } from "./reader";

vi.mock("./recordingArtists", () => ({ recordingArtists: vi.fn() }));
vi.mock("@/hooks/useAppleMusicToken", () => ({ fetchAppleDeveloperToken: async () => "developer" }));

const known = vi.mocked(recordingArtists);
const lloyd = { id: "3181085", name: "Lloyd" };
const boyz = { id: "256514", name: "Boyz II Men" };
const picks = [lloyd, boyz];
const own = (pick = lloyd, artist = pick.id) => ({
  type: "songs", id: "1443217169", attributes: { artistName: pick.name, isrc: "USABC1234567" },
  relationships: { artists: { data: [{ id: artist, type: "artists" }] } },
});
const catalog = (pick = lloyd, data: unknown[] = [own(pick)]) => ({
  type: "artists", id: pick.id, attributes: { name: pick.name }, views: { "top-songs": { data } },
});
const artist = { provider: "deezer", id: "7319", name: lloyd.name } as const;
const controller = () => new AbortController();

beforeEach(() => {
  known.mockReset();
  known.mockResolvedValue(artist);
});
afterEach(() => vi.unstubAllGlobals());

it("fetches one catalog batch only for the requested artists and omits the Apple song needed to persist a new link", async () => {
  const get = vi.fn().mockResolvedValue(Response.json({ data: [catalog(boyz), catalog()] }));
  vi.stubGlobal("fetch", get);
  const signal = controller().signal;
  const read = appleBrowseCredits(picks, "us", signal);
  expect(get).not.toHaveBeenCalled();
  known.mockImplementation(async (_, request) => request.artists[0] === lloyd.id ? artist : { ...artist, id: "799", name: boyz.name });
  const answer = await Promise.all(picks.map(p => read(p.name, p.id, signal)));
  expect(answer.map(row => row?.name)).toEqual(picks.map(p => p.name));
  expect(get).toHaveBeenCalledOnce();
  const url = new URL(get.mock.calls[0][0]);
  expect(url.origin + url.pathname).toBe("https://api.music.apple.com/v1/catalog/us/artists");
  expect(url.searchParams.get("ids")).toBe(picks.map(p => p.id).join(","));
  expect(url.searchParams.get("include[songs]")).toBe("artists");
  expect(known).toHaveBeenCalledWith("USABC1234567", { artists: [lloyd.id], storefront: "us" }, signal);
});

it.each([
  [catalog(boyz)], [catalog(), catalog()], [catalog(lloyd, [own(lloyd, boyz.id)])],
  [catalog(lloyd, [{ ...own(), relationships: { artists: { data: [...own().relationships.artists.data, ...own(boyz).relationships.artists.data] } } }])],
  [catalog(lloyd, [{ ...own(), type: "music-videos" }])], [catalog(lloyd, [own(boyz)])],
  [catalog(lloyd, [null, {}, { ...own(), attributes: { artistName: "Lloyd" } }])],
].map(data => ({ data })))("skips ambiguous, shared, incomplete or mismatched song credits", async response => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(response)));
  const signal = controller().signal;
  expect(await appleBrowseCredits(picks, "us", signal)(lloyd.name, lloyd.id, signal)).toBeUndefined();
  expect(known).not.toHaveBeenCalled();
});

it("never takes a namesake, an unrequested artist or a late result", async () => {
  const fetch = vi.fn().mockImplementation(async () => Response.json({ data: [catalog()] }));
  vi.stubGlobal("fetch", fetch);
  const parent = controller(), signal = controller().signal;
  const read = appleBrowseCredits(picks, "us", parent.signal);
  expect(await read(lloyd.name, "999", signal)).toBeUndefined();
  expect(await read(boyz.name, lloyd.id, signal)).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  known.mockResolvedValueOnce({ ...artist, name: "Other" });
  expect(await read(lloyd.name, lloyd.id, signal)).toBeUndefined();
  known.mockImplementationOnce(async () => { parent.abort(); return artist; });
  expect(await read(lloyd.name, lloyd.id, signal)).toBeUndefined();
});

it("retains the Apple profile link and asks only for saved artist stories", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const card = { id, kind: "artist", headline: "Recording", text: "Studio", source: { url: "https://example.org/story" } };
  const get = vi.fn()
    .mockResolvedValueOnce(Response.json({ artists: [{ name: "Lloyd", id, deezer: artist.id, isExternalOnly: false }] }))
    .mockResolvedValueOnce(Response.json({ status: "ok", artistId: id, generating: false, stories: { track: [], album: [], artist: [card] } }));
  vi.stubGlobal("fetch", get);
  expect(await updatesForCredit(lloyd.name, lloyd.id, artist, controller().signal))
    .toMatchObject([{ artistId: lloyd.id, artistName: lloyd.name, headline: card.headline }]);
  expect(get).toHaveBeenCalledTimes(2);
  expect(new URL(get.mock.calls[0][0]).searchParams.get("readOnly")).toBe("true");
  expect(get.mock.calls[1][0]).toMatch("/api/artist/" + id + "/stories");
  expect(new URL(get.mock.calls[1][0]).search).toBe("");
});
