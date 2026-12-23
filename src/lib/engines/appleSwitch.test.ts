import { expect, it, vi } from "vitest";
import { AppleNativePlaybackEngine } from "./AppleNativePlaybackEngine";
import { AppleMusic } from "../native/appleMusic";

vi.mock("../native/appleMusic", () => ({
  rememberAppleStorefront: vi.fn(),
  AppleMusic: {
    getStatus: vi.fn().mockResolvedValue({ status: "authorized", canPlay: true }),
    play: vi.fn(),
  },
}));

it("reports an actual failure, never a superseded pick", async () => {
  const onError = vi.fn();
  const player = new AppleNativePlaybackEngine({ onError });
  let reject!: (error: Error) => void;
  const first = new Promise<void>((_, fail) => { reject = fail; });
  vi.mocked(AppleMusic.play).mockReturnValueOnce(first).mockResolvedValueOnce()
    .mockRejectedValueOnce(new Error("No access"));
  const load = player.loadTrack("apple:song:1");
  await vi.waitFor(() => expect(AppleMusic.play).toHaveBeenCalledOnce());
  await player.loadTrack("apple:song:2");
  reject(new Error("Too late"));
  await load;
  expect(onError).not.toHaveBeenCalled();
  await player.loadTrack("apple:song:3");
  expect(onError).toHaveBeenCalledExactlyOnceWith("No access");
});
