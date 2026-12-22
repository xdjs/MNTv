import { storyReference } from "@/lib/stories/storyReference";
import { bookmarkToStore } from "@/lib/stories/bookmarkToStore";
import { useAuth } from "@/contexts/AuthContext";
import { STAGING_STORIES } from "@/lib/stories/reader";
import { hasFactEvidence } from "../../supabase/functions/_shared/hasFactEvidence";
import { useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useSpotifyToken } from "./useSpotifyToken";
import { useAppleMusicToken } from "./useAppleMusicToken";
import { readAppleStorefront } from "@/lib/appleStorefront";
import { getPrivyAuth, usePrivyAuth } from "@/lib/native/privyStore";

// Single source of truth for bookmark data shape returned by the
// bookmark-nugget edge function. Mirrors the DB schema.
export interface Bookmark {
  id: string;
  service: "spotify" | "apple" | "musicnerd";
  track_id: string;
  artist: string;
  title: string;
  album: string | null;
  nugget_kind: string;
  headline: string;
  body: string;
  source: unknown;
  image_url: string | null;
  created_at: string;
}

// Minimal payload the client sends to the edge function for a new
// bookmark. The edge function reads only these fields.
export interface BookmarkPayload {
  trackId: string;
  artist: string;
  title: string;
  album?: string;
  kind: "artist" | "track" | "discovery" | "context" | string;
  headline: string;
  body: string;
  source?: unknown;
  imageUrl?: string;
}

const empty: Bookmark[] = [];

// Build the service-identity portion of the edge function payload. The
// edge function accepts either a Spotify access token (preferred for
// Spotify users) or an Apple Music user token + storefront. We try
// Spotify first because it's the more common streaming service in this
// app; Apple is the fallback. Returns null if neither service is
// authenticated — callers must treat this as "not signed in."
async function resolveServiceAuth(
  getSpotifyToken: () => Promise<string | null>,
  hasSpotifyToken: boolean,
  hasAppleToken: boolean,
): Promise<Record<string, string> | null> {
  // MusicNerd login (Privy, iOS shell) is the durable identity: it carries
  // across MusicNerd apps, so prefer it when present.
  const privy = getPrivyAuth();
  if (privy.authenticated) {
    const privyToken = await privy.getAccessToken();
    if (privyToken) return { privyToken };
  }
  if (hasSpotifyToken) {
    const spotifyToken = await getSpotifyToken();
    if (spotifyToken) return { spotifyToken };
  }
  if (hasAppleToken) {
    try {
      const raw = localStorage.getItem("apple_music_token");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.musicUserToken) {
          return {
            appleUserToken: parsed.musicUserToken,
            appleStorefront: readAppleStorefront(),
          };
        }
      }
    } catch {
      // fall through to null
    }
  }
  return null;
}

export function useBookmarks() {
  const { hasSpotifyToken, getValidToken } = useSpotifyToken();
  const { hasMusicToken: hasAppleToken } = useAppleMusicToken();
  const qc = useQueryClient();

  const { authenticated: hasMusicNerdLogin, email } = usePrivyAuth();
  const { user } = useAuth();
  const QUERY_KEY = ["bookmarks", user?.id, hasMusicNerdLogin ? email ?? "privy" : hasSpotifyToken ? "spotify" : "apple"];
  const isSignedIn = hasMusicNerdLogin || hasSpotifyToken || hasAppleToken;

  const listQuery = useQuery<Bookmark[]>({
    queryKey: QUERY_KEY,
    enabled: isSignedIn && !STAGING_STORIES,
    staleTime: 60_000,
    queryFn: async () => {
      const auth = await resolveServiceAuth(getValidToken, hasSpotifyToken, hasAppleToken);
      if (!auth) return [];
      const { data, error } = await supabase.functions.invoke("bookmark-nugget", {
        body: { action: "list", ...auth },
      });
      if (error) throw new Error(error.message || "list failed");
      return (data?.bookmarks as Bookmark[]) || [];
    },
  });

  const addMutation = useMutation({
    mutationFn: async (nugget: BookmarkPayload) => {
      const auth = await resolveServiceAuth(getValidToken, hasSpotifyToken, hasAppleToken);
      if (!auth) throw new Error("Not signed in to Spotify or Apple Music");
      const { data, error } = await supabase.functions.invoke("bookmark-nugget", {
        body: { action: "add", nugget: bookmarkToStore(nugget), ...auth },
      });
      if (error) throw new Error(error.message || "add failed");
      return data;
    },
    // Optimistic — heart fills before the server confirms. If the server
    // rejects, onError rolls back. A background refetch after settle
    // reconciles with server truth (inserts/updates DB-assigned UUIDs).
    onMutate: async (nugget) => {
      await qc.cancelQueries({ queryKey: QUERY_KEY });
      const prev = qc.getQueryData<Bookmark[]>(QUERY_KEY);
      const optimistic: Bookmark = {
        id: `optimistic-${Date.now()}`,
        service: hasSpotifyToken ? "spotify" : "apple",
        track_id: nugget.trackId,
        artist: nugget.artist,
        title: nugget.title,
        album: nugget.album ?? null,
        nugget_kind: nugget.kind,
        headline: nugget.headline,
        body: nugget.body,
        source: nugget.source ?? null,
        image_url: nugget.imageUrl ?? null,
        created_at: new Date().toISOString(),
      };
      qc.setQueryData<Bookmark[]>(QUERY_KEY, (old) => [optimistic, ...(old || [])]);
      return { prev };
    },
    onError: (err, _nugget, ctx) => {
      if (ctx?.prev) qc.setQueryData(QUERY_KEY, ctx.prev);
      // Surface the failure so the user doesn't see the heart fill
      // briefly then silently empty with no indication of what went
      // wrong (Pete's report: "Save button isn't working").
      const message = err instanceof Error ? err.message : "Couldn't save";
      console.error("[bookmark add] failed:", err);
      toast.error("Couldn't save nugget", { description: message });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });

  const removeMutation = useMutation({
    mutationFn: async (bookmarkId: string) => {
      const auth = await resolveServiceAuth(getValidToken, hasSpotifyToken, hasAppleToken);
      if (!auth) throw new Error("Not signed in to Spotify or Apple Music");
      const { data, error } = await supabase.functions.invoke("bookmark-nugget", {
        body: { action: "remove", bookmarkId, ...auth },
      });
      if (error) throw new Error(error.message || "remove failed");
      return data;
    },
    onMutate: async (bookmarkId) => {
      await qc.cancelQueries({ queryKey: QUERY_KEY });
      const prev = qc.getQueryData<Bookmark[]>(QUERY_KEY);
      qc.setQueryData<Bookmark[]>(QUERY_KEY, (old) =>
        (old || []).filter((b) => b.id !== bookmarkId),
      );
      return { prev };
    },
    onError: (err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(QUERY_KEY, ctx.prev);
      const message = err instanceof Error ? err.message : "Couldn't remove";
      console.error("[bookmark remove] failed:", err);
      toast.error("Couldn't remove bookmark", { description: message });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });

  const bookmarks = isSignedIn && !STAGING_STORIES ? listQuery.data ?? empty : empty;
  const supportedBookmarks = useMemo(() => bookmarks.filter(b =>
    storyReference(b.source) || hasFactEvidence(b, b.source)), [bookmarks]);

  const findBookmark = useMemo(() =>
    (headline: string, trackId: string, kind: string, source?: unknown) => {
      const ref = storyReference(source);
      return supportedBookmarks.find(b => {
        if (b.track_id !== trackId || b.nugget_kind !== kind) return false;
        const stored = storyReference(b.source);
        return ref ? ref.id === stored?.id : !stored && b.headline === headline;
      });
    }, [supportedBookmarks]);

  function isBookmarked(headline: string, trackId: string, kind: string, source?: unknown) {
    return !!findBookmark(headline, trackId, kind, source);
  }

  function toggle(nugget: BookmarkPayload) {
    if (STAGING_STORIES) return;
    // Wait for a real server ID before allowing removal of an optimistic row.
    if (addMutation.isPending || removeMutation.isPending) return;
    const existing = findBookmark(nugget.headline, nugget.trackId, nugget.kind, nugget.source);
    if (existing?.id.startsWith("optimistic-")) return;
    if (existing) {
      removeMutation.mutate(existing.id);
    } else {
      addMutation.mutate(nugget);
    }
  }

  return {
    bookmarks: supportedBookmarks,
    withheldCount: bookmarks.length - supportedBookmarks.length,
    loading: listQuery.isLoading,
    signedIn: isSignedIn,
    isBookmarked,
    findBookmark,
    toggle,
    adding: addMutation.isPending,
    removing: removeMutation.isPending,
  };
}
