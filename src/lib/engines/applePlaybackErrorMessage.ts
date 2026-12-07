// Turns a MusicKit setQueue/play rejection into a message for the listener.
export function applePlaybackErrorMessage(err: unknown): string {
  const code = (err as { errorCode?: string; name?: string } | null)?.errorCode ?? (err as { name?: string } | null)?.name;
  if (code === "CONTENT_RESTRICTED") {
    return "Apple Music won't play this song because it's marked explicit and your account restricts explicit content.";
  }
  return "Apple Music couldn't play this song. Please try again.";
}
