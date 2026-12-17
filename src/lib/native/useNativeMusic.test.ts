import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AppleMusic } from "./appleMusic";
import { useNativeMusic } from "./useNativeMusic";

vi.mock("./spotifyRemote", () => ({}));
vi.mock("./appleMusic", () => ({
  rememberAppleStorefront: vi.fn(),
  AppleMusic: {
    getStatus: vi.fn().mockResolvedValue({ status: "authorized", canPlay: true }),
    getState: vi.fn().mockResolvedValue({}),
    authorize: vi.fn().mockResolvedValue({ status: "authorized", canPlay: true }),
    getRecommended: vi.fn().mockResolvedValue({ sections: [] }),
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }),
  },
}));

it.each([true, false])("only requests personal music when it can be shown, home=%s", async home => {
  vi.clearAllMocks();
  const { result, unmount } = renderHook(() => useNativeMusic("Apple Music", home));
  await waitFor(() => expect(AppleMusic.getState).toHaveBeenCalledTimes(1));
  expect(AppleMusic.getRecommended).toHaveBeenCalledTimes(home ? 1 : 0);
  act(() => result.current.runSetup());
  await waitFor(() => expect(AppleMusic.getState).toHaveBeenCalledTimes(2));
  expect(AppleMusic.getRecommended).toHaveBeenCalledTimes(home ? 2 : 0);
  unmount();
});

it("does not request listening history before MusicKit authorization", async () => {
  vi.clearAllMocks();
  vi.mocked(AppleMusic.getStatus).mockResolvedValueOnce({ status: "notDetermined", canPlay: false });
  const { result, unmount } = renderHook(() => useNativeMusic("Apple Music", true));
  await waitFor(() => expect(result.current.setup?.kind).toBe("allowAppleMusic"));
  expect(AppleMusic.getRecommended).not.toHaveBeenCalled();
  expect(AppleMusic.getState).not.toHaveBeenCalled();
  unmount();
});
