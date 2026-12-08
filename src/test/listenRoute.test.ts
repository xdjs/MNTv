import { describe, it, expect } from "vitest";
import { buildListenRoute } from "@/lib/listenRoute";

const BASE = { artist: "lamboverrice", title: "Will Kill", album: "ACT I" };

describe("buildListenRoute", () => {
  it("bakes the Spotify URI in for Spotify users so playback starts without a lookup", () => {
    const route = buildListenRoute({
      ...BASE,
      uri: "spotify:track:abc",
      streamingService: "Spotify",
    });
    expect(route).toBe(
      "/listen/real::lamboverrice::Will%20Kill::ACT%20I::spotify%3Atrack%3Aabc",
    );
  });

  // Handing Listen a Spotify URI locks it onto a track Apple can't play.
  it("withholds the Spotify URI from Apple Music users", () => {
    const route = buildListenRoute({
      ...BASE,
      uri: "spotify:track:abc",
      streamingService: "Apple Music",
    });
    expect(route.endsWith("::")).toBe(true);
    expect(route).not.toContain("spotify");
  });

  it("leaves the URI slot empty when there is no URI", () => {
    expect(buildListenRoute({ ...BASE, streamingService: "Spotify" })).toBe(
      "/listen/real::lamboverrice::Will%20Kill::ACT%20I::",
    );
  });

  // Only spotify:track: URIs are playable by Listen. An album or artist
  // URI in that slot would resolve to something the user didn't ask for.
  it("ignores a non-track Spotify URI", () => {
    const route = buildListenRoute({
      ...BASE,
      uri: "spotify:album:xyz",
      streamingService: "Spotify",
    });
    expect(route).not.toContain("album%3Axyz");
    expect(route.endsWith("::")).toBe(true);
  });

  it("treats an unknown service as non-Apple", () => {
    const route = buildListenRoute({ ...BASE, uri: "spotify:track:abc" });
    expect(route).toContain("spotify%3Atrack%3Aabc");
  });

  it("encodes separators in names so the route still parses", () => {
    const route = buildListenRoute({
      artist: "Tyler, the Creator",
      title: "Weird Fishes/Arpeggi",
      album: "A::B",
      streamingService: "Spotify",
    });
    expect(route.split("::")).toHaveLength(5);
    expect(route).toContain("Weird%20Fishes%2FArpeggi");
  });

  it("handles a missing album", () => {
    const route = buildListenRoute({ artist: "A", title: "B", streamingService: "Spotify" });
    expect(route).toBe("/listen/real::A::B::::");
  });
});
it("preserves an explicit artist ID only for the selected service's exact recording", () => {
  expect(buildListenRoute({ artist: "LIL LIL", artistId: "selected-id", title: "Song", uri: "spotify:track:exact", streamingService: "Spotify" })).toContain("?artistId=selected-id");
  expect(buildListenRoute({ artist: "LIL LIL", artistId: "spotify-id", title: "Song", uri: "spotify:track:exact", streamingService: "Apple Music" })).not.toContain("artistId");
});

describe("buildListenRoute credits and art", () => {
  it("carries collaborators so the player shows every primary artist", () => {
    const route = buildListenRoute({ artist: "Pete Rango", title: "KILL EM", collaborators: ["jnthn"], streamingService: "Apple Music" });
    expect(new URLSearchParams(route.split("?")[1]).getAll("collaborator")).toEqual(["jnthn"]);
  });

  it("drops the primary artist from collaborators", () => {
    const route = buildListenRoute({ artist: "Pete Rango", title: "KILL EM", collaborators: ["Pete Rango", "jnthn"] });
    expect(new URLSearchParams(route.split("?")[1]).getAll("collaborator")).toEqual(["jnthn"]);
  });

  it("carries the track's cover art so Listen never uses the artist photo as the cover", () => {
    const route = buildListenRoute({ artist: "Pete Rango", title: "KILL EM", art: "https://img.example/cover.jpg" });
    expect(new URLSearchParams(route.split("?")[1]).get("art")).toBe("https://img.example/cover.jpg");
  });

  it("ignores unsafe art URLs", () => {
    const route = buildListenRoute({ artist: "A", title: "B", art: "javascript:alert(1)" });
    expect(route).not.toContain("art=");
  });
});
