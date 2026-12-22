import { it, expect } from "vitest";
import { getDemoTrackById, getSeedListenNuggets } from "@/data/seedNuggets";
import { DEMO_TILES } from "@/data/demoRecording";
import { pickNextTrack } from "@/lib/skipCascade";
import type { UserProfile } from "@/mock/types";

const recordings = [
  ["Daft Punk", "Around the World", "Homework", "Homework (25th Anniversary Edition)", "1pKYYY0dkg23sQQXi0Q5zN", "1609438415"],
  ["Radiohead", "Weird Fishes / Arpeggi", "In Rainbows", "In Rainbows", "4wajJ1o7jWIg62YqpkHC7S", "1109715168"],
  ["Pete Rango", "Oms at Play", "Savage Planet", "Savage Planet - Single", "7mYphBaMfblb6iu1saj3MC", "1649816935"],
  ["Jamee Cornelia", "SLACK", "HARVEST", "HARVEST (Album)", "5bU8cB57AfhTtO0qj9zy3X", "1871405273"],
  ["Kendrick Lamar", "HUMBLE.", "DAMN.", "DAMN.", "7KXjTSCq5nL1LoYtL7XAwS", "1440882165"],
  ["Billie Eilish", "bad guy", "WHEN WE ALL FALL ASLEEP, WHERE DO WE GO?", "WHEN WE ALL FALL ASLEEP, WHERE DO WE GO?",
    "2Fxmhks0bxGSBdJ92vM42m", "1450695739"],
] as const;

for (const streamingService of ["Apple Music", "Spotify"] as const) {
  const apple = streamingService === "Apple Music";
  for (const [artist, title, album, appleAlbum, trackId, songId] of recordings) {
    it(`picks the exact ${streamingService} edition for ${title} when other options run out`, async () => {
      const pick = await pickNextTrack({
        track: { artist: "Previous", title: "One" }, trackUri: undefined, spotifyAlbumUri: null,
        profile: { streamingService } as UserProfile, isAppleMusicUser: apple,
        isInSessionHistory: name => name !== artist, invoke: async () => ({ data: null }),
      });
      expect(pick).toEqual({ artist, title, album: apple ? appleAlbum : album,
        uri: apple ? "apple:song:" + songId : "spotify:track:" + trackId });
    });
  }
}

it("uses the same metadata and artwork when a Browse tile is opened", () => {
  expect(DEMO_TILES).toHaveLength(recordings.length);
  expect(new Set(DEMO_TILES.map(t => t.id)).size).toBe(recordings.length);
  for (const tile of DEMO_TILES) {
    const url = new URL(tile.href, "https://example.org");
    const demo = getDemoTrackById(url.pathname.slice("/listen/".length));
    expect(demo).toMatchObject({ id: tile.id, artist: tile.subtitle, title: tile.title, coverArtUrl: tile.imageUrl });
    expect(url.searchParams.get("art")).toBe(tile.imageUrl);
  }
});

it("keeps the original Radiohead seed available under both exact title spellings", async () => {
  const seed = (title: string) => getSeedListenNuggets("Radiohead", title, "casual", 1);
  const original = await seed("Weird Fishes/Arpeggi");
  expect(original?.length).toBeGreaterThan(0);
  expect(await seed("Weird Fishes / Arpeggi")).toEqual(original);
  expect(await seed("Weird Fishes / Arpeggi (Live)")).toBeNull();
});
