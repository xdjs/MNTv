// MusicKit JS starts with `restrictedEnabled` true on the web even when the
// listener's Apple account allows explicit music, so explicit songs fail
// with CONTENT_RESTRICTED. The account's real setting is the
// `restrictions.music` rating from `v1/me/account`: "explicit" when explicit
// music is allowed. Anything else, including a missing or malformed
// response, keeps the restriction (fails closed).
export function allowsExplicitMusic(accountResponse: unknown): boolean {
  const body = (accountResponse as { data?: { data?: Array<{ attributes?: { restrictions?: { music?: unknown } } }> } } | undefined)?.data;
  return body?.data?.[0]?.attributes?.restrictions?.music === "explicit";
}
