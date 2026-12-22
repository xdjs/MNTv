import { afterEach, expect, it, vi } from "vitest";
import { watchSpotifyRemote } from "./watchSpotifyRemote";

const api = vi.hoisted(() => ({ addListener: vi.fn(), getState: vi.fn() }));
vi.mock("./spotifyRemote", () => ({ SpotifyRemote: api, configureSpotifyRemote: vi.fn() }));
afterEach(() => vi.resetAllMocks());

it("ignores a connection snapshot that crosses a reconnect and removes both listeners", async () => {
  const state = vi.fn(), connection = vi.fn(), remove = vi.fn();
  let finish!: (value: unknown) => void;
  api.getState.mockImplementationOnce(() => new Promise(done => { finish = done; }));
  api.addListener.mockResolvedValue({ remove });
  const watch = watchSpotifyRemote({ state, connection });
  await vi.waitFor(() => expect(api.getState).toHaveBeenCalledOnce());
  const emit = api.addListener.mock.calls[1][1];
  emit({ status: "disconnected" });
  emit({ status: "connected" });
  finish({ connected: true, state: { uri: "old" } });
  await watch.ready;
  expect(state).not.toHaveBeenCalled();
  expect(connection).toHaveBeenCalledTimes(2);
  watch.stop();
  expect(remove).toHaveBeenCalledTimes(2);
  api.addListener.mock.calls[0][1]({ uri: "late" });
  expect(state).not.toHaveBeenCalled();
});

it("reports an already connected player and gets its current song exactly once", async () => {
  const state = vi.fn(), connection = vi.fn(), installed = vi.fn();
  api.getState.mockResolvedValue({ connected: true, installed: true, state: { uri: "song" } });
  api.addListener.mockResolvedValue({ remove: vi.fn() });
  const watch = watchSpotifyRemote({ state, connection, installed });
  await watch.ready;
  expect(state).toHaveBeenCalledExactlyOnceWith({ uri: "song" });
  expect(connection).toHaveBeenCalledExactlyOnceWith("connected");
  expect(installed).toHaveBeenCalledWith(true);
  watch.stop();
});
