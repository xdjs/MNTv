import { afterEach, expect, it, vi } from "vitest";
import { switchStoriesEnvironment } from "./environment";
import { requestArtistCoverage } from "./requestArtistCoverage";

const tv = vi.hoisted(() => ({ getSession: vi.fn(), invoke: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: tv, functions: tv } }));
vi.mock("./buildKind", () => ({ INTERNAL_BUILD: true, PUBLIC_BUILD: false }));

const artistId = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const signal = new AbortController().signal;

afterEach(() => {
  switchStoriesEnvironment("staging");
  vi.resetAllMocks();
  localStorage.clear();
});

it("asks the staging relay while the app reads staging", async () => {
  tv.getSession.mockResolvedValue({ data: { session: { user: { id: "listener" } } } });
  tv.invoke.mockResolvedValue({ data: { outcome: "queued" } });
  expect(await requestArtistCoverage(artistId, signal)).toBe("queued");
  expect(tv.invoke).toHaveBeenCalledExactlyOnceWith("artist-coverage", { body: { artistId, environment: "staging" }, signal });
});

it("asks the same relay for production research while the app reads production", async () => {
  switchStoriesEnvironment("production");
  tv.getSession.mockResolvedValue({ data: { session: { user: { id: "listener" } } } });
  tv.invoke.mockResolvedValue({ data: { outcome: "queued" } });
  expect(await requestArtistCoverage(artistId, signal)).toBe("queued");
  expect(tv.invoke).toHaveBeenCalledExactlyOnceWith("artist-coverage", { body: { artistId, environment: "production" }, signal });
});

it("stops when the tester switches while the session is still loading", async () => {
  let ready!: (value: unknown) => void;
  tv.getSession.mockReturnValue(new Promise(resolve => { ready = resolve; }));
  const asking = requestArtistCoverage(artistId, signal);
  switchStoriesEnvironment("production");
  ready({ data: { session: { user: { id: "listener" } } } });
  expect(await asking).toBe("disabled");
  expect(tv.invoke).not.toHaveBeenCalled();
});
