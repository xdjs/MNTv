# Reviewing the current Stories feed

Public TV reads published stories from the production Music Nerd API. Vercel previews and staging read the staging API. Run `npm run dev -- --mode staging` on localhost with the normal public client settings. Ordinary local development keeps the legacy path. A production build ignores any stored internal environment and excludes the reviewed catalog bindings. The release workflow and production approval are unchanged.

A verified recording uses song stories first, then album context, collaborations and artist stories. Keep the current card steady as new evidence arrives. A track card can describe a song without repeating the title. Give it an album label only for actual album context. A missing provider binding or failed read never starts research.

On Spotify web, start a song on a different device and open its **Playing on** shortcut. Refresh the listening page, skip on the other device, then interrupt with a non-song item. The recording, stories and progress should follow Spotify. Ads clear the cards. This view leaves transport with the other device until you select **Play here instead** or pick a new song.

On web, pick a song partway through an Apple Music or Spotify album. Next, Previous and the natural end of a song use the catalog order from that album. Leave the listening page and confirm the small player carries on through the album. Selecting another source must not restart that queue. Native playback stays with the device queue.

## Walkthrough

On the web, sign in, open **Browse**, and scroll to **Demo Tracks**. On iPhone, open **Demo Stories** on Home. Each selection uses real catalog metadata and makes a fresh API read. There are no story fixtures in the player.

| Recording | Seen on staging on Dec 17, 2026 | Apple song | Spotify track | ISRC |
| --- | --- | --- | --- | --- |
| Dutchyyy • No Time to Be Sad | Eight artist stories plus a support link | 1441031896 | 4j5qfBJ1qhXh5bXSoNmjs8 | QZES61847820 |
| Fleetwood Mac • Dreams | One song story | 594061856 | 5TDZyWDfbQFQJabbPwImVY | USWB10400046 |
| Fleetwood Mac • Go Your Own Way | One song story | 594061859 | 07GvNcU1WdyZJq3XxP0kZa | USWB10400050 |
| Turnover • Dizzy On the Comedown | Two artist stories | 1493927292 | 3vkj94FiLgUz3ysZcmIXPx | QMCE71300249 |

On mobile, swipe up to read, use the heart to save the ID for the session and tap the publisher to visit the original citation. Change songs while a request is in flight. The previous artist's text and links should disappear immediately. Return from a hidden tab to recheck publication. The API can change independently of the TV build.

## Identity and selection

1. Match the playback URI, artist, title and available album against the provider credit. Spotify can supply a single credit from playback or a full catalog response. Apple Music supplies the song ID, credited artist IDs and ISRC. Check these through `recording-artists` first, then try `spotify-recording` if needed. Accept collaborators only when credited. On Apple artist pages, links and stories share a check of up to three of the artist's own songs against the page ID. Review builds also include a few verified catalog bindings. For the two reviewed Rumours recordings, remove Spotify's remaster suffix from the query. Preserve edition text elsewhere.
2. Use `GET /api/artists?name=<encoded provider reference>&readOnly=true` on the active API. Send a Spotify artist URI or Deezer artist URL. Require a single existing Music Nerd UUID with the matching provider ID and artist label. Never use a bare name to create or infer an artist.
3. Request `GET /api/artist/{uuid}/stories?track=Dreams&album=Rumours` for playback. Artist surfaces omit both parameters. Use the default grouped response and check its artist UUID. Only send public lookup data, without listener credentials.
4. Show cited song and album cards first, followed by stories from the credited artists. Discoveries are a fallback. Keep support actions separate from editorial cards. Missing identity or content yields an empty state. A failed Stories request has its own error state. There was no populated album example in the initial staging check, so test that fallback with the reader tests.

## First play

The app reads public stories immediately. The existing authenticated relay handles first play only after playback advances. The API verifies the artist and title against a Spotify track ID or ISRC before starting song research. It deduplicates requests, limits concurrent jobs per artist and enforces its shared daily cap. The separate artist research experiment stays outside playback. Home reads saved stories by default. A staging review may opt in to the three-artist experiment with `VITE_RESEARCH_ON_HOME=true` when first-play research is enabled. The production API is always read-only on Home.

1. Resolve an exact provider credit and read the grouped feed. Wait for positive playback progress on that same URI before submitting. Browsing, failed reads, unverified credits, and malformed data never start research. Available artist stories stay visible while a verified song is researched. A support button or a recommendation alone still leaves room for an artist story. Keep a recommendation available as a fallback when research is off for that artist or the service declines a request at its limit. It never counts as a completed song, album or artist story.
2. Send the verified Music Nerd artist UUID, the selected environment and, when known, song identifier and title to TV’s `artist-coverage` function. It checks the listener session with Supabase Auth. It repeats a public artist read to catch a job or story that arrived in the meantime. The player and function apply the same rule to recommendations, support and unknown rows.
3. On a confirmed gap, the function calls `POST /api/artist/{id}/stories` on the selected API using its server key. On a verified recording, request the song first. Without a recording, only artist stories are eligible. An accepted job returns HTTP 202 with a job ID and `alreadyRunning`. Never forward the listener session to Music Nerd, put the key in a browser or accept a caller-supplied URL.
4. For a newly queued job, TV starts the API’s existing worker in the background, on staging and on production. Staging has no schedule, and production’s runs once a minute, which added about a minute of waiting to a first play. Each of at most two `POST /api/research/advance` requests specifies only the verified `artistId` and `kinds: ["stories_generate"]`. The API scopes claims by artist and kind, not job ID. Check the returned job ID after the first call. Stop if the lease belongs to someone else, the job completed, paused or failed, or a response is missing or unexpected. Never issue a general queue request or send a credential to the worker.
5. Join work that is in progress, including work started by Web or another player. Keep the song and album on the original grouped GET. Read every five seconds for the first minute, then every ten seconds for at most 18 more reads. Keep waiting through recommendation-only responses. Show a story as soon as it is saved, and keep reading while the job is still running. Stories already on screen keep their place and later ones join behind them. Stop on a completed job, error, hidden page or track change. If the submission reply was lost, make a read to recover the result. Never blindly repeat the POST.
6. Display progress below the cover only after a confirmed request or active feed. Pausing does not cancel a submission. Display only saved editorial content. A completed job can still return zero stories because the existing API checks citations and requires a photo. A signed-out client can follow an existing job but cannot start one.

### Trial controls

- Deploy the TV function separately. It needs the normal TV authentication settings and one Music Nerd key per API: `STORIES_STAGING_API_KEY` and `STORIES_PRODUCTION_API_KEY`. Use a separate, revocable, non-admin account for each key. The function accepts an API by name (`staging` or `production`) and fixes both upstream addresses itself.
- First-play research is on by default for every artist, on whichever API the app is reading (Pete, 2026-12-18). Set `STORIES_STAGING_RESEARCH=off` or `STORIES_PRODUCTION_RESEARCH=off` on the function to stop new requests for that API. Set `STORIES_STAGING_ARTISTS` or `STORIES_PRODUCTION_ARTISTS` to a comma-separated list of artist UUIDs to limit it to those artists. A missing key disables that API.
- A build turns the client side off with `VITE_AUTO_ARTIST_STORIES=false`.
- The function drives the job itself on both APIs. If production's scheduler claims a phase first, the function stops and the scheduler finishes the job.
- The player remembers requests per recording, artist and API while mounted. At most three artists are selected for a shared song. The server's existing job queue deduplicates concurrent requests. The API cap is a job limit, not a dollar budget. Confirm the effective cap and relay settings before release. Confirm the final grouped read, including when zero drafts passed the source check. Do not repeat Generate to force a result.
- Run `npm test` and `deno test --no-lock supabase/functions/artist-coverage` for simulated transports. Before release, confirm a real empty artist, a saved card, a competing request, a failed read and the same ID and citation across Web and playback. Production needs production routing, separate credentials, a production-built candidate and explicit approval.

## Scope

The shared reader bypasses old nugget generation and caches. The public web app keeps production analytics, listening history, bookmarks and the companion. New QR links and saves carry public recording and story identifiers. They reread the current feed and only show a matching, published story with its own citation. They never trigger generation. An old short link can still read the old companion cache. Internal review saves are session-only and separate per API. A frontend deployment does not deploy any functions.

## iPhone app with the shared reader

Use one iPhone app for Home, playback and Stories. Run `npm ci` with
Node 24 and the public TV client settings, then `npm run ios:internal`
for an internal TestFlight archive with the server switch described
below. `npm run ios:stories` still makes a build fixed to the staging
reader, with no switch. Build the App scheme and update **MNTV** in
place. Keep the original bundle ID `net.musicnerd.mntv.prototype`, the
`capacitor://localhost` sign-in origin and the Spotify callback
`mntv-proto://spotify-callback`. Spotify can return with one trailing `/` at this root. Check both forms. Other paths, credentials, hosts and ports must be rejected. The temporary MNTV Stories app is retired.
Someone who only used that install may need to choose a service again.

MNTV uses MusicKit's application player for its own selections, including a song picked from an album. The album queue starts at the chosen recording. Search starts a station after the pick. Artist selections can continue with other songs by that artist. A new selection supersedes any pending one. Changing to Spotify stops only the MNTV queue. The system player continues to report songs started in the Music app. Opening a story preserves playback and position.

When the queue advances, check both the expanded and small player. The new song should start near zero even when the preceding track was longer. Match the cover to the current catalog ID. Apple’s queue can change before the playback position catches up. Recheck after the change, including a natural transition with the player minimized.

On a subscribed phone, test an immediate Next, Previous, pause, seek and natural advance, then background playback, lock screen controls and force quit. Quit should end app-owned playback. Check the Music app separately, including switching back to it while MNTV is paused. Spotify App Remote controls the separate Spotify app. See [the web connection check](apple-web-connection.md) for browser sign-in.

When Apple supplies no recent albums or playlists, Home uses up to 12
playable songs from the already authorized music library. It shows
**Recently played** when play dates exist and **Recently added** otherwise.
The library list and dates stay on the device. **For you** requires Apple's
recommendations. The app leaves that row out if Apple returns none.

Check the following on a phone before distribution.

1. Sign in with Music Nerd or choose **Not now**. Choose Apple Music or
   Spotify. Check that the green Spotify icon has transparent corners on
   both the picker and setup screen. Returning listeners should see their
   chosen service. Clearing WebView storage during playback must leave
   the current service selected until the listener switches.
2. Allow MusicKit access or connect Spotify. Check the current song, personal
   rows, catalog search, artist and album screens and the floating player.
   The player should stay hidden during setup and never double up on Listen.
3. Play an example and a song from your own library. Both should follow the
   same playback rules. Check that Next can leave the examples. A song
   without a verified artist match should still play. Spotify App Remote
   reports a primary artist. Use the native catalog response only for the same active track and verify the full credit, name and album. When that grant is unavailable, the existing album lookup may confirm a saved song by exact active track and album IDs, matching titles and matching primary artist ID and name. This fallback can only read saved stories. Missing evidence or a conflicting catalog reply leaves only the verified artist feed.
   Start from Search with Spotify asleep. Follow the return to MNTV, then pause, resume and skip. Verify the position, cover and song cards without another setup tap. Test a return without a callback, a first connection without a saved session and an explicit rejection. If the callback never arrives, a previously authorized session may reconnect silently. Never reuse that session after a denial. Only a user action may reopen Spotify.
   Leave a different song paused in Music partway through. Pick a new song in MNTV. Until the provider confirms the selection, check that its title never appears with the old cover, clock or seek position. During a Spotify handoff the player should show connection progress and offer a retry if it cannot connect.
4. Switch services in Profile. Check that the player, search and Home all
   switch and that a delayed response from the old service cannot replace
   the new song. Check logout and a second launch. Confirm Spotify sign-in
   returns to the same MNTV app and that only one icon is installed.
5. Skip to a different song in the first two seconds. Pause the second
   song while the first read is still in flight. Its story and source
   must match the second song, even after the first response arrives.
   A delayed report from the old player must never restart the old song.
6. Check a Spotify ad or episode, a local Apple Music item without a
   catalog ID and a cleared Apple Music queue. The old card, source,
   cover and progress should clear together. The app waits for a song
   and offers **Back to Home**. Returning to the song should load its
   current stories without forcing playback or starting research on a pause.

The shared reader uses a single story feed. Saves in this build are local
to the review session. The app uses the existing TV session for protected
routes and keeps the music service on the phone. Research on first play follows the settings
above, on the API the app is reading. A TestFlight upload does not
deploy server code. Use the separate
production build and approval process for a public web release.

## Internal build and the server switch

There are three kinds of build. `src/lib/stories/buildKind.ts` decides at
compile time, so code for one kind is absent from the others.

| Build | Command | Stories reader | Server switch |
| --- | --- | --- | --- |
| Public | `npm run build`, including the Vercel production target | Production API only | Compiled out |
| Staging or preview | Vercel staging and preview targets, `--mode staging`, `npm run ios:stories` | Staging API only | Compiled out |
| Internal | `npm run ios:internal` (`vite build --mode internal`) | Staging or production API | In Profile |

The internal build is an explicit Vite mode. It does not depend on a
debug flag, and its reader only turns on at a localhost origin such as
the app's `capacitor://localhost`. Put its public client settings in
`.env.internal` or `.env`. It keeps the bundle ID, version and signing of
the one MNTV app.

Open **Profile** in an internal build to find **API environment**. It
names the current API and its host, and offers **Staging** and
**Production**. The choice is kept in `localStorage` under
`mntv:stories-environment` and survives a restart. A first launch starts
on staging, the same as the earlier fixed build, because the reviewed
recordings and the research trial live there. The switch reports whether this
build can request first-play research. The server can still decline a request
for either environment.

| | Staging | Production |
| --- | --- | --- |
| Artist lookup and Stories reads | `https://musicnerd-api-staging.vercel.app` | `https://api.musicnerd.net` |
| Article, image and source links | From the staging reply | From the production reply |
| Research request | TV `artist-coverage` relay, under the trial controls above | Production relay controls apply. |

Both APIs are read with the same public GET routes. The app holds no
Music Nerd key, database credential or database connection for either.
TV sign-in, the TV Supabase project, music playback and the profile
photo do not change with the switch. Analytics stay off in this build.

Switching does all of the following at once.

1. Requests still on their way to the previous API are cancelled. A reply
   that arrives anyway is discarded by the reader.
2. Every reader screen clears its cards, links and saved state, then reads
   again. This covers the player, the artist page and the Home rail.
3. The artist is looked up again by provider ID. A Music Nerd artist ID
   from one API is never sent to the other, and a pending refresh for the
   old ID fails instead of running.
4. Session saves are stored per API. Research already asked for is
   remembered per API.

The relay routes to the selected API. Each environment has its own key and stop control. No credentials go to another environment.

`npm run build` and `npm run ios:internal` finish with
`scripts/release/inspectBundle.mjs`. A public bundle fails if it contains
staging hosts, reviewed staging bindings or any part of the switch. The production Stories reader must be present. An
internal bundle fails if the switch or the staging API is missing, so a
public build cannot be archived as internal by mistake. After archiving,
run `node scripts/release/inspectBundle.mjs <App.app>/public internal` on
the archive's `public` folder. For a public archive leave out `internal`.

Check the following on a phone with an internal build.

1. Profile shows the API environment. Switch in both directions during
   playback. The card, source link, save and expansion from the previous
   API disappear together and the new read matches the current song.
2. Switch while a read is in flight on a slow connection. Nothing from
   the previous API appears afterwards.
3. Quit and reopen the app. The chosen API is still selected.
4. Verify production reads use the production API. Check the relay stop control with a simulated transport before any approved live research.
5. Install a public build over it. Profile has no API environment and the
   app uses only the production API.

## Additional listening checks

Review builds only. The existing cross-service review matched these Apple recordings by ISRC,
artist credit, title and duration. On playback, require the exact Apple
song ID, single artist ID and ISRC plus a consistent name and song metadata.
Use the verified Spotify artist ID to look up the public Music Nerd artist
again. Do not extend a match to the rest of a catalog or show saved test
content. No results is a valid response for a matched recording.

| Artist | Song | Apple song | Spotify track | ISRC |
| --- | --- | --- | --- | --- |
| Dutchyyy | RawSauce | 1347421223 | 5PQicsj7iiluIvs9IBdHoq | QZARB1844151 |
| LATASHÁ | Gogo Wyne | 1753189852 | 4RkBLphRZ4zv2xtMyasYOS | USA2P2020314 |
| Sound of Fractures | Meant To Be | 1737327438 | 5pLwwYpKqMzDXpps2eEAIR | GX8LD2499977 |
| Sound of Fractures | Let Go | 1813381532 | 1lMXMRPqStcU3hPu224ypT | FR59R2345763 |
| Pete Rango | Rush | 1880499070 | 0aI82PdzcBiRqjtYo0iHBU | NL8RL2622115 |
| TK | BROKEN BIRDS | 6796128512 | 1UvqiJF85cPfpX6l3uTndx | QZNMZ2473224 |
| TK | GORGEOUS | 1825009045 | 2uJo4d9vKbfizluBTMO28d | QZMWW2587703 |
| Rae Isla | Stones | 1817882147 | 6QbVbqLZglBEQz8bOpdV9x | QZYFZ2418736 |
| Rae Isla | Ezra | 1748885223 | 7776Uv3npGC43Xmh6PaMr2 | USLS52457301 |
