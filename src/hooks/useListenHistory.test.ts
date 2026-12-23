import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { useListenHistory } from "./useListenHistory";

const db = vi.hoisted(() => ({
  auth: { getSession: vi.fn() }, from: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(),
  insert: vi.fn(), update: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: db }));
vi.mock("@/lib/stories/reader", () => ({ STAGING_STORIES: false, SHARED_STORIES: true }));

const track = { artist: "10cc", title: "Silly Love" };
const session = { data: { session: { user: { id: "signed-in" } } } };
afterEach(() => vi.resetAllMocks());

it("counts a confirmed play once and never counts a late response after a skip", async () => {
  let finish!: (value: typeof session) => void;
  const pending = new Promise<typeof session>(resolve => { finish = resolve; });
  db.auth.getSession.mockReturnValueOnce(pending).mockResolvedValue(session);
  for (const method of [db.from, db.select, db.eq, db.update]) method.mockReturnValue(db);
  db.maybeSingle.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { listen_count: 7 } });
  db.insert.mockResolvedValue({ error: null });
  const { rerender } = renderHook(({ key, seconds, playing }) =>
    useListenHistory(key, track, playing, seconds), { initialProps: { key: "a", seconds: 10, playing: false } });
  rerender({ key: "a", seconds: 4, playing: true });
  expect(db.auth.getSession).not.toHaveBeenCalled();
  rerender({ key: "a", seconds: 5, playing: true });
  rerender({ key: "b", seconds: 5, playing: false });
  await act(async () => finish(session));
  expect(db.from).not.toHaveBeenCalled();
  rerender({ key: "b", seconds: 5, playing: true });
  rerender({ key: "b", seconds: 7, playing: true });
  await waitFor(() => expect(db.insert).toHaveBeenCalledOnce());
  expect(db.insert).toHaveBeenCalledWith(expect.objectContaining({ listen_count: 1, user_id: "signed-in" }));
  rerender({ key: "a", seconds: 5, playing: true });
  await waitFor(() => expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ listen_count: 8 })));
});

it("does not invent an account when there is no session", async () => {
  db.auth.getSession.mockResolvedValue({ data: { session: null } });
  renderHook(() => useListenHistory("a", track, true, 7));
  await act(async () => undefined);
  expect(db.from).not.toHaveBeenCalled();
});
