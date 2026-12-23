# After a first-play check

When TV asks for a story for a single artist, the relay can return `covered` without starting a job. Another listener may just have saved a story. The API can also return its saved results when the same request finished recently, no more work is due, or the rolling research threshold has been reached. These cases can share the same answer. Do not report that a job started or that a specific limit was reached without confirmation.

## Listening checks

1. Before playback advances, leave an empty feed quiet. Browsing must never submit a request.
2. If nothing was displayed and the relay answers `covered`, read the same feed immediately. Show an available story or recommendation. If the feed is still empty and idle, show **No verified story found** in the existing status area. A failed request has a separate message.
3. If an artist story was already on screen and the relay answers `covered` for the song, also refresh immediately. Keep the current card in place. A read returning the same stories and no active job should leave the viewer untouched. A change to the text, source or publication status must still take effect. New song stories come next. For a lost response, read once to check for saved or active work. Never repeat the submission merely because the reply went missing.
4. A request for a missing song is reserved before it leaves the player. While the player is mounted, a lost reply or an interrupted tab cannot make a second request for that artist and song. A confirmed busy artist may need a follow-up after the other job finishes. Returning to the tab can still read and join a live job. Reopening the player starts a fresh check.
5. A running job keeps its existing polling interval. Stop on a skip or hidden page. Recheck on return. Retain an empty final status for the same selection until a fresh story, recommendation, job or error replaces it. If the check was pending when the page became hidden and the new read is empty and idle, show the same empty result. A hidden page must still discard story text and actions.

Use [the shared player in #179](https://github.com/xdjs/MNTv/pull/179) for desktop acceptance. The previous desktop player closes an open card whenever its feed changes, including on a scheduled update. The earlier single-artist reader can run the other checks on its own.

Use controlled responses for these checks. The HTTP API, relay settings and research threshold stay the same.
