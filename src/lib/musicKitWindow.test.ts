import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authorizeInMusicWindow } from "./musicKitWindow";

const authorize = vi.fn();
const popup = { closed: false, close: vi.fn(), sessionStorage: { setItem: vi.fn() } };
let received: ((event: { data: string }) => void) | null = null;
const closeChannel = vi.fn();
const prepare = vi.fn(async () => ({ authorize, isAuthorized: false }));
const open = () => authorizeInMusicWindow(prepare);
const signal = (source: unknown = popup, origin = location.origin) => {
  const event = new MessageEvent("message", { data: "mntv:music-return", origin });
  Object.defineProperty(event, "source", { value: source });
  window.dispatchEvent(event);
};

beforeEach(() => {
  popup.closed = false;
  received = null;
  vi.stubGlobal("BroadcastChannel", class {
    set onmessage(cb: typeof received) { received = cb; }
    close = closeChannel;
  });
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetAllMocks(); vi.useRealTimers(); });

it("opens on the click before any network response and accepts only an SDK result", async () => {
  authorize.mockResolvedValue("authorized");
  const pending = open();
  expect(window.open).toHaveBeenCalledWith("about:blank", "apple-music-service-view", expect.any(String));
  expect(await pending).toBe("authorized");
  expect(popup.close).toHaveBeenCalledOnce();
});

it("resumes a returning Apple sign-in once, ignoring other tabs, origins and message payloads", async () => {
  authorize.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce("sdk-result");
  const pending = open();
  await vi.waitFor(() => expect(authorize).toHaveBeenCalledOnce());
  signal({}, location.origin);
  signal(popup, "https://not-the-app.example");
  expect(authorize).toHaveBeenCalledOnce();
  signal();
  expect(await pending).toBe("sdk-result");
  signal();
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(popup.close).toHaveBeenCalledOnce();
});

it("never retries manual cancellation, a blocked window or a popup closed during setup", async () => {
  authorize.mockRejectedValueOnce(new Error("cancel"));
  expect(await open()).toBeNull();
  popup.closed = true;
  expect(await open()).toBeNull();
  vi.mocked(window.open).mockReturnValue(null);
  expect(await open()).toBeNull();
  expect(authorize).toHaveBeenCalledOnce();
});

it("abandons an old click when the listener leaves Connect", async () => {
  const cancel = new AbortController();
  const pending = authorizeInMusicWindow(prepare, cancel.signal);
  cancel.abort();
  expect(await pending).toBeNull();
  expect(popup.close).toHaveBeenCalledOnce();
  expect(authorize).not.toHaveBeenCalled();
});

it("resumes the same attempt even if Apple cleared window.opener", async () => {
  authorize.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce("active-tab-only");
  const pending = open();
  await vi.waitFor(() => expect(authorize).toHaveBeenCalledOnce());
  expect(received).toBeTypeOf("function");
  received?.({ data: "not an authorization" });
  expect(authorize).toHaveBeenCalledOnce();
  received?.({ data: "mntv:music-return" });
  expect(await pending).toBe("active-tab-only");
  expect(closeChannel).toHaveBeenCalledOnce();
});

it("releases Connect even if the SDK never rejects a closed second attempt", async () => {
  vi.useFakeTimers();
  authorize.mockReturnValue(new Promise(() => {}));
  const result = vi.fn();
  void open().then(result);
  await vi.advanceTimersByTimeAsync(1);
  signal();
  expect(authorize).toHaveBeenCalledTimes(2);
  popup.closed = true;
  await vi.advanceTimersByTimeAsync(6000);
  expect(result).toHaveBeenCalledWith(null);
  expect(vi.getTimerCount()).toBe(0);
});
