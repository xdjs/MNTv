# Browser sign-in checks

Run against a preview using a signed-out browser profile. Use your own subscriber accounts. Never post callback URLs, user IDs, listening history or provider tokens in an issue.

## Spotify

Confirm the destination before asking someone to sign in. The client requests its own origin followed by `/preparing`. The [Supabase redirect list](https://supabase.com/docs/guides/auth/redirect-urls) must accept that entire destination. A manual preview can have a different hostname from a Git preview. Reaching Spotify’s sign-in form does not prove that the callback will return to the same site.

1. Check the Supabase site's default and existing redirects. For an approved temporary preview, use an exact HTTPS return path. Keep the site default and all other entries unchanged.
2. Open Connect from the approved host, choose Spotify and check that the host is unchanged on return. A new account can pass through Connect once during setup.
3. Verify the Spotify label, songs and full playback. Refresh. Test Next twice on an album. On failure the Connect buttons should remain usable.
4. Test a cached Apple Music profile, a Spotify sign-in on another device and switching accounts. Never copy browser credentials between origins. Only the active user and provider may receive the library write.
5. Retire a temporary redirect with the deployment as a separate approved change.

## Apple Music

Check the original tab after consent. A successful authorization can still be followed by a failed history read. The normal server response supplies enriched artist information. The authorized MusicKit instance can recover [recent tracks](https://developer.apple.com/documentation/applemusicapi/get-v1-me-recent-played-tracks), heavy rotation and [library songs](https://developer.apple.com/documentation/applemusicapi/get-all-library-songs). A library ID alone does not identify a catalog recording.

- Check a personal song, its artist and playback. Test an album and Next twice. Verify no Spotify label or saves appear.
- In an isolated test, simulate a failed or stalled history request. If MusicKit can supply songs, Browse should show them. When every source fails, try again from Connect and from Browse without a second login.
- With an empty library, Continue should open Browse without waiting for artist updates. Search must remain available. An empty read must not blank a saved library.
- Run the checks in Chromium and Safari. Use a separate playback check on a physical iPhone for native changes.
