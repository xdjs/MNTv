import { describe, it, expect, vi } from "vitest";
import {
  imageIdentityKey,
  ImageKeySet,
  pickVerifiedArticleImage,
  mayReuseArtistPhoto,
} from "../../supabase/functions/_shared/nuggetImageFallback";

const APPLE = "https://is1-ssl.mzstatic.com/image/thumb/AMCArtistImages211/v4/df/6a/7d/abc/ami-identity-x_cropped.png";

describe("imageIdentityKey", () => {
  it("treats two Apple renditions of one photo as the same image", () => {
    expect(imageIdentityKey(`${APPLE}/1200x630cw.png`)).toBe(imageIdentityKey(`${APPLE}/600x600bb.jpg`));
  });

  it("treats a Wikimedia thumbnail and its original as the same image", () => {
    expect(imageIdentityKey("https://upload.wikimedia.org/wikipedia/commons/thumb/e/ee/Xxxtentacion_%28cropped%29.jpg/500px-Xxxtentacion_%28cropped%29.jpg?utm_source=x"))
      .toBe(imageIdentityKey("https://upload.wikimedia.org/wikipedia/commons/e/ee/Xxxtentacion_%28cropped%29.jpg"));
  });

  it("ignores WordPress size suffixes, query strings and stray whitespace", () => {
    expect(imageIdentityKey(" https://voyagemia.com/wp-content/uploads/2019/01/photo-1000x600.jpg?resize=1"))
      .toBe(imageIdentityKey("https://voyagemia.com/wp-content/uploads/2019/01/photo.jpg"));
  });

  it("keeps different photos apart", () => {
    expect(imageIdentityKey("https://a.com/one.jpg")).not.toBe(imageIdentityKey("https://a.com/two.jpg"));
  });
});

describe("ImageKeySet", () => {
  it("reports a different rendition of a used photo as used", () => {
    const used = new ImageKeySet();
    used.add(`${APPLE}/1200x630cw.png`);
    expect(used.has(`${APPLE}/600x600bb.jpg`)).toBe(true);
  });
});

describe("mayReuseArtistPhoto", () => {
  it("lets an artist nugget repeat the artist photo", () => {
    const used = new ImageKeySet([`${APPLE}/600x600bb.jpg`]);
    expect(mayReuseArtistPhoto("artist", `${APPLE}/1200x630cw.png`, used)).toBe(true);
  });

  it("keeps a track nugget off an artist photo already on screen, so it shows the cover instead", () => {
    const used = new ImageKeySet([`${APPLE}/600x600bb.jpg`]);
    expect(mayReuseArtistPhoto("track", `${APPLE}/1200x630cw.png`, used)).toBe(false);
  });

  it("allows the artist photo once for any nugget", () => {
    expect(mayReuseArtistPhoto("discovery", `${APPLE}/1200x630cw.png`, new ImageKeySet())).toBe(true);
  });
});

describe("pickVerifiedArticleImage", () => {
  const img = { mimeType: "image/jpeg", base64: "x" };

  it("skips a dead link", async () => {
    const fetchImage = vi.fn(async (url: string) => (url.includes("dead") ? null : img));
    const picked = await pickVerifiedArticleImage(["https://a.com/dead.jpg", "https://a.com/live.jpg"], new ImageKeySet(), {
      fetchImage,
      samePerson: async () => true,
      reference: img,
    });
    expect(picked).toBe("https://a.com/live.jpg");
  });

  it("rejects an article photo of someone else", async () => {
    const picked = await pickVerifiedArticleImage(["https://arkive.co/Cherele.jpg"], new ImageKeySet(), {
      fetchImage: async () => img,
      samePerson: async () => false,
      reference: img,
    });
    expect(picked).toBeNull();
  });

  it("uses nothing it cannot verify when there is no reference photo", async () => {
    const samePerson = vi.fn(async () => true);
    const picked = await pickVerifiedArticleImage(["https://a.com/live.jpg"], new ImageKeySet(), {
      fetchImage: async () => img,
      samePerson,
      reference: null,
    });
    expect(picked).toBeNull();
    expect(samePerson).not.toHaveBeenCalled();
  });

  it("skips images already used and caps how many it checks", async () => {
    const fetchImage = vi.fn(async () => img);
    const used = new ImageKeySet(["https://a.com/0.jpg"]);
    const urls = ["https://a.com/0.jpg", "https://a.com/1.jpg", "https://a.com/2.jpg", "https://a.com/3.jpg", "https://a.com/4.jpg"];
    const picked = await pickVerifiedArticleImage(urls, used, { fetchImage, samePerson: async () => false, reference: img });
    expect(picked).toBeNull();
    expect(fetchImage).toHaveBeenCalledTimes(3);
    expect(fetchImage).not.toHaveBeenCalledWith("https://a.com/0.jpg");
  });

  it("treats a failed check as a rejection", async () => {
    const picked = await pickVerifiedArticleImage(["https://a.com/1.jpg"], new ImageKeySet(), {
      fetchImage: async () => img,
      samePerson: async () => { throw new Error("timeout"); },
      reference: img,
    });
    expect(picked).toBeNull();
  });
});
