// Staging and TestFlight Stories target. Uses the real NativeHome, Listen and native
// Apple Music engine with no account initialization or legacy story writes.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { PlayerProvider } from "@/contexts/PlayerContext";
import { STAGING_STORIES } from "@/lib/stories/reader";
import NativeHome from "./pages/NativeHome";
import Listen from "./pages/Listen";
import ArtistProfile from "./pages/ArtistProfile";
import AlbumDetail from "./pages/AlbumDetail";

const client = new QueryClient();
export default function StoryReview() {
  if (!STAGING_STORIES) return null;
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <Toaster />
        <MemoryRouter>
          <PlayerProvider>
            <Routes>
              <Route path="/artist/:artistId" element={<ArtistProfile />} />
              <Route path="/album/:albumId" element={<AlbumDetail />} />
              <Route path="/listen/*" element={<Listen />} />
              <Route path="*" element={<NativeHome />} />
            </Routes>
          </PlayerProvider>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
