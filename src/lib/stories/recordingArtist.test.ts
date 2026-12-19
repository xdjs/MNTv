import { expect, it } from "vitest";
import { recordingArtist } from "../../../supabase/functions/_shared/recordingArtist";

const isrc = "USVI20000529";
const artist = { id: "336vr2M3Va0FjyvB55lJEd", name: "D'Angelo" };
const track = (artists = [artist], code = isrc) => ({ external_ids: { isrc: code }, artists });
const found = (...items: unknown[]) => ({ tracks: { items } });

it("returns the one artist credited on every edition of the recording", () => {
  expect(recordingArtist(found(track(), track()), isrc)).toEqual(artist);
  expect(recordingArtist(found(track(), track([artist], "USVI20000530")), isrc)).toEqual(artist);
  expect(recordingArtist(found(track([artist], isrc.toLowerCase())), isrc)).toEqual(artist);
});

it("returns the artist credited first when a band or guest is credited after them", () => {
  const band = { id: "c".repeat(22), name: "The Vanguard" };
  expect(recordingArtist(found(track([artist, band])), isrc)).toEqual(artist);
  expect(recordingArtist(found(track([artist, band]), track()), isrc)).toEqual(artist);
  expect(recordingArtist(found(track([band, artist]), track()), isrc)).toBeNull();
});

it("returns nothing when the credit is disputed, absent or malformed", () => {
  const other = { id: "b".repeat(22), name: "Someone Else" };
  expect(recordingArtist(found(track([])), isrc)).toBeNull();
  expect(recordingArtist(found(track(), track([other])), isrc)).toBeNull();
  expect(recordingArtist(found(track([artist], "USVI20000530")), isrc)).toBeNull();
  expect(recordingArtist(found(), isrc)).toBeNull();
  expect(recordingArtist(found(track([{ id: "bad", name: "D'Angelo" }])), isrc)).toBeNull();
  expect(recordingArtist(null, isrc)).toBeNull();
});
