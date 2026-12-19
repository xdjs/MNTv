import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { storiesApi, switchStoriesEnvironment } from "@/lib/stories/environment";
import ServerSwitch from "./ServerSwitch";

vi.mock("@/lib/stories/buildKind", () => ({ INTERNAL_BUILD: true, PUBLIC_BUILD: false }));

afterEach(() => {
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
  expect(screen.getByRole("status")).toHaveTextContent("Production · api.musicnerd.net · read-only, research requests are off");
  expect(storiesApi().environment).toBe("production");
  expect(localStorage.getItem("mntv:stories-environment")).toBe("production");
});
