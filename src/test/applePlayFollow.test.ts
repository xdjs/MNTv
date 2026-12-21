import { describe, expect, it } from "vitest";
import { appleFollow, noteBrowsedPath } from "@/lib/native/applePlayFollow";

describe("appleFollow", () => {
  it("follows the page the song was picked from, ignoring the player page", () => {
    expect(appleFollow()).toBe("similar");
    noteBrowsedPath("/artist/apple::1::Kygo");
    noteBrowsedPath("/listen/real::Kygo::Firestone");
    expect(appleFollow()).toBe("artist");
    noteBrowsedPath("/album/apple::2");
    expect(appleFollow()).toBe("album");
    noteBrowsedPath("/browse");
    expect(appleFollow()).toBe("similar");
  });
});
