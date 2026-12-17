/** The router may already have decoded labels such as "100%". Decode a service URI strictly. */
export function listenMetadata(raw: string) {
  try {
    const route = /^real%3a%3a/i.test(raw) ? decodeURIComponent(raw) : raw;
    const parts = route.split("::");
    if (parts[0] !== "real" || !parts[1] || !parts[2] || parts.length > 5) return null;
    const decodeLabel = (part: string) => {
      try { return decodeURIComponent(part); }
      catch { return part; }
    };
    return {
      artist: decodeLabel(parts[1]),
      title: decodeLabel(parts[2]),
      album: decodeLabel(parts[3] ?? "") || undefined,
      trackUri: decodeURIComponent(parts[4] ?? "") || undefined,
    };
  } catch {
    return null;
  }
}
