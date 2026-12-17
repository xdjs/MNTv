import { expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import AlbumDetail from "@/pages/AlbumDetail";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));

function Destination() {
  const { pathname, search } = useLocation();
  return <output>{decodeURIComponent(pathname)} {new URLSearchParams(search).get("art")}</output>;
}

it.each(["apple", "spotify"])("carries the %s album cover into playback", async service => {
  const imageUrl = "https://example.org/art.jpg";
  const artist = { name: "Turnover", id: "442727465" };
  const name = "Peripheral Vision";
  const uri = service === "apple" ? "apple:song:1493927292" : "spotify:track:3vkj94FiLgUz3ysZcmIXPx";
  const track = { title: "Dizzy On the Comedown", artist: artist.name, album: name,
    uri, imageUrl: "", durationMs: 225000, trackNumber: 5 };
  vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
    data: { found: true, album: { name, artist, imageUrl, albumType: "album",
      releaseDate: "2015-05-04", totalTracks: 1 }, tracks: [track] }, error: null,
  });
  const view = render(
    <MemoryRouter initialEntries={["/album/" + service + "::987654321::Turnover::442727465"]}>
      <Routes>
        <Route path="/album/:albumId" element={<AlbumDetail />} />
        <Route path="/listen/*" element={<Destination />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(await view.findByText(track.title));
  expect(view.getByRole("status").textContent).toContain(uri + " " + imageUrl);
});
