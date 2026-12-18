import { afterEach, expect, it, vi } from "vitest";
import { switchStoriesEnvironment } from "./environment";
import { savedStoryKey } from "./savedStoryKey";

vi.mock("./buildKind", () => ({ INTERNAL_BUILD: true, PUBLIC_BUILD: false }));

afterEach(() => switchStoriesEnvironment("staging"));

it("keeps a session save with the API the story came from", () => {
  expect(savedStoryKey("stories:1")).toBe("mntv:saved:staging:stories:1");
  switchStoriesEnvironment("production");
  expect(savedStoryKey("stories:1")).toBe("mntv:saved:production:stories:1");
});
