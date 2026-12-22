import { beforeEach, expect, it, vi } from "vitest";

const build = vi.hoisted(() => ({ INTERNAL_BUILD: true, PUBLIC_BUILD: false }));
vi.mock("./buildKind", () => build);

const key = "mntv:stories-environment";
const coldStart = () => {
  vi.resetModules();
  return import("./environment");
};

beforeEach(() => {
  localStorage.clear();
  Object.assign(build, { INTERNAL_BUILD: true, PUBLIC_BUILD: false });
});

it("starts an internal build on staging", async () => {
  const { storiesApi } = await coldStart();
  expect(storiesApi()).toMatchObject({ environment: "staging", origin: "https://musicnerd-api-staging.vercel.app" });
});

it("restores the tester's choice on a cold start and ignores an unknown value", async () => {
  localStorage.setItem(key, "production");
  expect((await coldStart()).storiesApi()).toMatchObject({ environment: "production", origin: "https://api.musicnerd.net" });
  localStorage.setItem(key, "https://elsewhere.example");
  expect((await coldStart()).storiesApi().environment).toBe("staging");
});

it("switches once, saves the choice, tells subscribers and cancels the previous API's requests", async () => {
  const { storiesApi, switchStoriesEnvironment, watchStoriesEnvironment } = await coldStart();
  const staging = storiesApi();
  const changed = vi.fn();
  const stop = watchStoriesEnvironment(changed);
  switchStoriesEnvironment("production");
  switchStoriesEnvironment("production");
  expect(changed).toHaveBeenCalledOnce();
  expect(staging.switched?.aborted).toBe(true);
  expect(storiesApi()).toMatchObject({ environment: "production", origin: "https://api.musicnerd.net" });
  expect(storiesApi().switched?.aborted).toBe(false);
  expect(localStorage.getItem(key)).toBe("production");
  stop();
  switchStoriesEnvironment("staging");
  expect(changed).toHaveBeenCalledOnce();
});

it("has no switch outside the internal build, whatever is in storage", async () => {
  build.INTERNAL_BUILD = false;
  localStorage.setItem(key, "production");
  const { storiesApi, switchStoriesEnvironment } = await coldStart();
  switchStoriesEnvironment("production");
  expect(storiesApi()).toEqual({ environment: "staging", origin: "https://musicnerd-api-staging.vercel.app" });
});

it("pins public playback to production even over a prior tester install", async () => {
  Object.assign(build, { INTERNAL_BUILD: false, PUBLIC_BUILD: true });
  localStorage.setItem(key, "staging");
  const { storiesApi, switchStoriesEnvironment } = await coldStart();
  switchStoriesEnvironment("staging");
  expect(storiesApi()).toEqual({ environment: "production", origin: "https://api.musicnerd.net" });
});
