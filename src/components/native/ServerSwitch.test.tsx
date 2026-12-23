import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { storiesApi, switchStoriesEnvironment } from "@/lib/stories/environment";
import ServerSwitch from "./ServerSwitch";

vi.mock("@/lib/stories/buildKind", () => ({ INTERNAL_BUILD: true, PUBLIC_BUILD: false }));

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  switchStoriesEnvironment("staging");
  localStorage.clear();
});

it("shows which API the app is reading and switches when the tester picks the other", () => {
  render(<ServerSwitch />);
  expect(screen.getByText("API environment")).toBeVisible();
  expect(screen.getByRole("button", { name: "Staging" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status")).toHaveTextContent("Staging · musicnerd-api-staging.vercel.app");

  fireEvent.click(screen.getByRole("button", { name: "Production" }));
  expect(screen.getByRole("button", { name: "Production" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Staging" })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("status")).toHaveTextContent("Production · api.musicnerd.net · Playback can request research");
  expect(storiesApi().environment).toBe("production");
  expect(localStorage.getItem("mntv:stories-environment")).toBe("production");
});

it("reports the build's research stop setting on either API", () => {
  vi.stubEnv("VITE_AUTO_ARTIST_STORIES", "false");
  render(<ServerSwitch />);
  expect(screen.getByRole("status")).toHaveTextContent("Research requests are off");
  fireEvent.click(screen.getByRole("button", { name: "Production" }));
  expect(screen.getByRole("status")).toHaveTextContent("Research requests are off");
});
