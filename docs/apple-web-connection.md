# Connecting Apple Music in the browser

[Issue 177](https://github.com/xdjs/MNTv/issues/177) concerns a listener signed out of Apple. The original tab owns setup. Only [MusicKit's authorize method](https://js-cdn.music.apple.com/musickit/v3/docs/iframe.html?path=%2Fstory%2Fuser-authorization--page) can supply the music user token. The popup can signal its return without supplying credentials.

- Open the service window on the user's click. Load the SDK and developer token together. Create or restore the TV session only after Apple grants access.
- The service window name is an implementation detail of MusicKit JS v3. Check it on a new SDK version. Mark only the window opened for this attempt. If it lands back on MNTV, skip the app there. A fresh, origin-scoped channel for that attempt can signal the return even when the browser clears the opener and name. When the channel is unavailable, check both the exact originating window and origin. The original tab can resume authorization once in the existing window after the Apple sign-in redirect.
- Cancel, a blocked popup, or leaving Connect must leave onboarding incomplete. Do not reopen a window after the listener closes it. Clear failed SDK loads so the listener can try again.

Use an isolated signed-out profile for the browser check. Confirm the form is Apple's, the original tab stays on Connect, and cancel restores the button. For acceptance, sign in with a consenting subscriber, grant access once, and verify the popup closes, the original tab goes to Preparing, and music plays. Test Safari and Chromium. Keep window URLs, tokens, Apple IDs and account data out of logs and screenshots. On an empty library, expect the existing explanatory Continue step.
