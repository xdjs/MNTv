// Turns a MusicKit setQueue/play rejection into a message for the listener.
export function applePlaybackErrorMessage(err: unknown): string {
  const code = (err as { errorCode?: string; name?: string } | null)?.errorCode ?? (err as { name?: string } | null)?.name;
  if (code === "CONTENT_RESTRICTED") {
    return "This song is explicit, and your Apple ID restricts explicit music. Allow explicit content in your Apple Music account settings to play it.";
  }
  return "Apple Music couldn't play this song. Please try again.";
}
