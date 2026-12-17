# Reviewing the current Stories feed

The TV staging site and Vercel preview builds read published stories from the existing Music Nerd staging API. For a local check, run `npm run dev -- --mode staging` on localhost with normal public client settings. Regular development and production use the existing TV story pipeline. The release workflow and production approval are unchanged.

## Walkthrough

Sign in, open **Browse**, and scroll to **Demo Tracks**. Each selection uses real catalog metadata and makes a fresh API read. There are no story fixtures in the player.

| Recording | Expected at initial staging check | Apple song | Spotify track | ISRC |
| --- | --- | --- | --- | --- |
| Dutchyyy • No Time to Be Sad | Two artist stories with vault citations | 1441031896 | 4j5qfBJ1qhXh5bXSoNmjs8 | QZES61847820 |
| Fleetwood Mac • Dreams | One song story | 594061856 | 5TDZyWDfbQFQJabbPwImVY | USWB10400046 |
| Fleetwood Mac • Go Your Own Way | One song story | 594061859 | 07GvNcU1WdyZJq3XxP0kZa | USWB10400050 |
| Turnover • Dizzy On the Comedown | No stories yet | 1493927292 | 3vkj94FiLgUz3ysZcmIXPx | QMCE71300249 |

On mobile, swipe up to read, use the heart to save the ID for the session and use **Tell me more** to visit the original citation. Change songs while a request is in flight. The previous artist's text and links should disappear immediately. Return from a hidden tab to recheck publication. The API can change independently of the TV build.

## Identity and selection

1. Check the playback URI, artist, title and available album against the provider credit. Use a matching single Spotify credit from playback or the provider catalog. The current artist lookup has no general Apple ID resolution. Apple playback uses a short reviewed set in `src/lib/stories/stagingCatalog.ts`. The Dutchyyy Apple link is ambiguous on staging, so only the exact reviewed song is mapped. For the two verified Rumours recordings above, send the title without Spotify's remaster suffix. Preserve edition text elsewhere.
2. Use `GET /api/artists?name=<encoded provider reference>&readOnly=true` on `https://musicnerd-api-staging.vercel.app`. Send a Spotify artist URI or Deezer artist URL. Require a single existing Music Nerd UUID with the matching provider ID and artist label. Never use a bare name to create or infer an artist.
3. Request `GET /api/artist/{uuid}/stories?track=Dreams&album=Rumours` for playback. Artist surfaces omit both parameters. Use the default grouped response and check its artist UUID. Only send public lookup data, without listener credentials.
4. Use the first group with readable, cited cards in song, album, artist, then discovery order. Keep support actions separate from editorial cards. Missing identity or content yields an empty state. A failed Stories request has its own error state. There was no populated album example in the initial staging check, so test that fallback with the reader tests.

## Scope

The review path bypasses nugget generation, old story caches, the companion generator, listening-history writes for nuggets and Vercel Analytics. Authentication and music playback retain their existing provider flows. It does not trigger research, create stories, sync bookmarks, generate follow-ups or publish QR pages. Provider lookups, account access and regional catalog availability can still limit playback.

A general rollout needs persistent provider-to-artist and recording/release links, broader published coverage and shared story IDs for saves and follow-ups. Keep the reader independent of that work. No backend deployment or migration accompanies this change.
