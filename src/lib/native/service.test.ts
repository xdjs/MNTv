import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const stopOwned = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./appleMusic", () => ({ AppleMusic: { stopOwned } }));
const disconnect = vi.hoisted(() => vi.fn());
vi.mock("./spotifyRemote", () => ({ isNativeApp: () => true, disconnectSpotifyRemote: disconnect }));

afterEach(() => {
  stopOwned.mockClear();
  disconnect.mockClear();
  cleanup();
  vi.restoreAllMocks();
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
});

it("keeps the active service and guest choice if iOS clears website data mid-session", async () => {
  const service = await import("./service");
  const home = renderHook(() => service.useChosenService());
  expect(home.result.current).toBeNull();
  act(() => service.saveChosenService("Apple Music"));
  expect(home.result.current).toBe("Apple Music");
  service.setSkippedLogin(true);
  localStorage.clear();
  sessionStorage.clear();
  home.rerender();
  expect(home.result.current).toBe("Apple Music");
  const player = renderHook(() => service.useChosenService());
  expect(player.result.current).toBe("Apple Music");
  expect(service.hasSkippedLogin()).toBe(true);
  act(() => service.saveChosenService("Spotify"));
  expect(player.result.current).toBe("Spotify");
  expect(home.result.current).toBe("Spotify");
  service.setSkippedLogin(false);
  expect(service.hasSkippedLogin()).toBe(false);
});

it("uses remembered choices on launch and tolerates unavailable storage", async () => {
  localStorage.setItem("mntv.musicService", "Apple Music");
  const service = await import("./service");
  expect(service.readChosenService()).toBe("Apple Music");
  localStorage.clear();
  expect(service.readChosenService()).toBe("Apple Music");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable"); });
  service.saveChosenService("Spotify");
  service.setSkippedLogin(true);
  expect(service.readChosenService()).toBe("Spotify");
  expect(service.hasSkippedLogin()).toBe(true);
});

it("stops just MNTV's Apple queue on a change of provider", async () => {
  const service = await import("./service");
  service.saveChosenService("Spotify");
  service.saveChosenService("Apple Music");
  service.saveChosenService("Apple Music");
  expect(stopOwned).not.toHaveBeenCalled();
  expect(disconnect).toHaveBeenCalledOnce();
  service.saveChosenService("Spotify");
  service.saveChosenService("Spotify");
  expect(stopOwned).toHaveBeenCalledOnce();
});
