import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { splitClaims, verifyFactSources } from "../../supabase/functions/_shared/verifyFactSources";
import { hasFactEvidence } from "../../supabase/functions/_shared/hasFactEvidence";
const url = "https://agency.example/news/doggone";
const excerpt = "doggone signed with Primary Talent International in March 2026.";
const fact = { headline: "doggone signs with Primary Talent", text: excerpt, source: { url } };
const page = { url, title: "Agency announcement", text: excerpt };
const reply = (checks: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ checks }) }] } }] }));
beforeEach(() => vi.stubGlobal("AbortSignal", { timeout: () => new AbortController().signal }));
afterEach(() => vi.unstubAllGlobals());
describe("source evidence", () => {
  it("binds support to the exact headline, body, source URL and retrieved passage", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply([{ index: 0, supported: true, excerpt }])));
    const [verified] = await verifyFactSources([fact], { googleKey: "test", pages: [page] });
    expect(hasFactEvidence(verified, verified.source)).toBe(true);
    expect(verified.source.title).toBe(page.title);
    expect(hasFactEvidence({ ...verified, text: "A different claim" }, verified.source)).toBe(false);
    expect(hasFactEvidence({ ...verified, headline: "A different headline" }, verified.source)).toBe(false);
    expect(hasFactEvidence(verified, { ...verified.source, url: "https://wrong.example" })).toBe(false);
    expect(hasFactEvidence(fact, { url, verified: true })).toBe(false);
  });
  it.each([
    { index: 0, supported: false, excerpt },
    { index: 0, supported: true, excerpt: "An invented quotation which does not appear anywhere in the actual source." },
    { index: 7, supported: true, excerpt },
    { index: 0, supported: true, excerpt: "too short" },
  ])("withholds unsupported or fabricated evidence: %j", async check => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply([check])));
    expect(await verifyFactSources([fact], { googleKey: "test", pages: [page] })).toEqual([]);
  });
  it("does not treat a Spotify song page as support for an editorial claim", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(await verifyFactSources([{ ...fact, source: { url: "https://open.spotify.com/track/William" } }], { googleKey: "test" })).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("fetches the selected URL rather than guessing another search result", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ results: [page] })))
      .mockResolvedValueOnce(reply([{ index: 0, supported: true, excerpt }]));
    vi.stubGlobal("fetch", fetcher);
    expect(await verifyFactSources([fact], { googleKey: "test", exaKey: "test" })).toHaveLength(1);
    expect(JSON.parse(fetcher.mock.calls[0][1].body).ids).toEqual([url]);
  });
  it("rejects content returned for a different URL", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [{ ...page, url: "https://other.example" }] })));
    vi.stubGlobal("fetch", fetcher);
    expect(await verifyFactSources([fact], { googleKey: "test", exaKey: "test" })).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("fails closed on missing credentials, network failure or malformed output", async () => {
    expect(await verifyFactSources([fact], { pages: [page] })).toEqual([]);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    expect(await verifyFactSources([fact], { googleKey: "test", pages: [page] })).toEqual([]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not json")));
    expect(await verifyFactSources([fact], { googleKey: "test", pages: [page] })).toEqual([]);
  });
});
it("does not start verification after the shared deadline", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  expect(await verifyFactSources([fact], { googleKey: "test", pages: [page], deadline: Date.now() - 1 })).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
});
it("caps each request to remaining shared time and skips verification when retrieval exhausts it", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  const timeout = vi.fn(() => new AbortController().signal);
  vi.stubGlobal("AbortSignal", { timeout });
  const fetcher = vi.fn().mockImplementation(async () => { clock.mockReturnValue(3000); return new Response(JSON.stringify({ results: [page] })); });
  vi.stubGlobal("fetch", fetcher);
  expect(await verifyFactSources([fact], { googleKey: "test", exaKey: "test", deadline: 2500 })).toEqual([]);
  expect(timeout).toHaveBeenCalledWith(1500);
  expect(fetcher).toHaveBeenCalledTimes(1);
  clock.mockRestore();
});
it("bounds retrieved and verifier document sizes for companion submissions", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ results: [{ ...page, text: "x".repeat(10000) }] })))
    .mockResolvedValueOnce(reply([]));
  vi.stubGlobal("fetch", fetcher);
  await verifyFactSources([fact], { googleKey: "test", exaKey: "test", maxDocumentCharacters: 4000 });
  expect(JSON.parse(fetcher.mock.calls[0][1].body).text.maxCharacters).toBe(4000);
  const prompt = JSON.parse(fetcher.mock.calls[1][1].body).contents[0].parts[0].text;
  expect(prompt).toContain("x".repeat(4000));
  expect(prompt).not.toContain("x".repeat(4001));
});
describe("typographic punctuation", () => {
  it("accepts a real quote whose curly quotes, dashes or ellipses were retyped plainly", async () => {
    const curly = "Rushen said, “I’d been arranging for Sheena — it was a dream job…” in a 1984 interview.";
    const plain = "Rushen said, \"I'd been arranging for Sheena - it was a dream job...\" in a 1984 interview.";
    const f = { headline: "Rushen arranged for Sheena Easton", text: "Rushen arranged for Sheena Easton.", source: { url } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply([{ index: 0, supported: true, excerpt: plain }])));
    const [verified] = await verifyFactSources([f], { googleKey: "test", pages: [{ url, text: curly }] });
    expect(verified?.source.verified).toBe(true);
  });
  it("logs why each fact was withheld", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply([{ index: 0, supported: true, excerpt: "An invented quotation which does not appear anywhere in the actual source." }])));
    await verifyFactSources([fact], { googleKey: "test", pages: [page] });
    expect(log.mock.calls.flat().join(" ")).toMatch(/excerpt not in document/);
    log.mockRestore();
  });
});
describe("reporting withheld facts", () => {
  it("names a fact with no checkable link instead of dropping it silently", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const onWithheld = vi.fn();
    const noLink = { ...fact, source: {} as { url?: string } };
    expect(await verifyFactSources([noLink], { googleKey: "test", pages: [page], onWithheld })).toEqual([]);
    expect(onWithheld).toHaveBeenCalledWith(noLink, "no checkable source link");
  });
  it("names a fact whose source page could not be retrieved", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [] }))));
    const onWithheld = vi.fn();
    expect(await verifyFactSources([fact], { googleKey: "test", exaKey: "test", onWithheld })).toEqual([]);
    expect(onWithheld).toHaveBeenCalledWith(fact, "source page unavailable");
  });
  it("passes the check's reason for an unsupported fact", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply([{ index: 0, supported: false, excerpt: "" }])));
    const onWithheld = vi.fn();
    await verifyFactSources([fact], { googleKey: "test", pages: [page], onWithheld });
    expect(onWithheld).toHaveBeenCalledWith(fact, "not supported");
  });
});

describe("per-sentence evidence", () => {
  const doc = "Patrice Rushen was musical director for Janet Jackson's janet. tour, 1994. She also directed the Emmy Awards broadcasts in 1991 and 1992.";
  const p = { url: "https://bio.example/rushen", title: "Bio", text: doc };
  const story = { headline: "Patrice Rushen led the band on the janet. tour", text: "She was musical director for Janet Jackson's janet. tour in 1994. She also directed the Emmy Awards broadcasts.", source: { url: p.url } };
  it("splits a story into its headline and sentences", () => {
    expect(splitClaims(`${story.headline}\n${story.text}`)).toEqual([
      "Patrice Rushen led the band on the janet. tour",
      "She was musical director for Janet Jackson's janet. tour in 1994.",
      "She also directed the Emmy Awards broadcasts.",
    ]);
  });
  it("does not split at titles, abbreviations or initials", () => {
    expect(splitClaims("Black Radio Exclusive nicknamed her Ms. Piano. Producer J. Y. Park and Dr. Freeze agreed.")).toEqual([
      "Black Radio Exclusive nicknamed her Ms. Piano.",
      "Producer J. Y. Park and Dr. Freeze agreed.",
    ]);
  });
  const yes = (excerpt: string) => ({ supported: true, excerpt });
  const no = { supported: false, excerpt: "" };
  it("keeps a story whose headline and sentences all have quotes in the page", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply([{ index: 0, claims: [
      yes("musical director for Janet Jackson's janet. tour"),
      yes("musical director for Janet Jackson's janet. tour, 1994"),
      yes("She also directed the Emmy Awards broadcasts"),
    ] }])));
    const [ok] = await verifyFactSources([story], { googleKey: "test", pages: [p], perSentence: true });
    expect(ok.text).toBe(story.text);
    expect(hasFactEvidence(ok, ok.source)).toBe(true);
  });
  it("removes a body sentence without a real quote and binds evidence to what remains", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply([{ index: 0, claims: [
      yes("musical director for Janet Jackson's janet. tour"),
      yes("musical director for the janet. tour from 1993 to 1995"), // not in the page
      yes("She also directed the Emmy Awards broadcasts"),
    ] }])));
    const [ok] = await verifyFactSources([story], { googleKey: "test", pages: [p], perSentence: true });
    expect(ok.text).toBe("She also directed the Emmy Awards broadcasts.");
    expect(hasFactEvidence(ok, ok.source)).toBe(true);
    expect(hasFactEvidence(story, ok.source)).toBe(false);
  });
  it("withholds a story whose headline is not supported", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply([{ index: 0, claims: [no, yes("musical director for Janet Jackson's janet. tour, 1994"), no] }])));
    const onWithheld = vi.fn();
    expect(await verifyFactSources([story], { googleKey: "test", pages: [p], perSentence: true, onWithheld })).toEqual([]);
    expect(onWithheld).toHaveBeenCalledWith(story, "headline not supported");
  });
  it("withholds a story with no supported body sentence", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply([{ index: 0, claims: [yes("musical director for Janet Jackson's janet. tour"), no, no] }])));
    expect(await verifyFactSources([story], { googleKey: "test", pages: [p], perSentence: true })).toEqual([]);
  });
});
