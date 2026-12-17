import { STAGING_STORIES } from "@/lib/stories/reader";
import { createRoot } from "react-dom/client";
import { Analytics, type BeforeSendEvent } from "@vercel/analytics/react";
import App from "./App.tsx";
import StoryReview from "./StoryReview";
import "./index.css";
import { isNativeApp } from "@/lib/native/spotifyRemote";

// PROTOTYPE (iOS shell): draw edge to edge and pad with the safe-area insets,
// so full-height screens fit the phone exactly. The web build keeps its
// viewport untouched.
if (isNativeApp()) {
  document.documentElement.classList.add("mntv-native");
  document.querySelector('meta[name="viewport"]')
    ?.setAttribute("content", "width=device-width, initial-scale=1.0, viewport-fit=cover");
}

// Report page paths only. Query strings and fragments can carry OAuth
// codes or session tokens (sign-in redirects) and per-visit params
// (Listen's ?art= / ?collaborator=), none of which belong in analytics.
const stripUrlParams = (event: BeforeSendEvent): BeforeSendEvent => ({
  ...event,
  url: event.url.split(/[?#]/)[0],
});

createRoot(document.getElementById("root")!).render(
  <>
    {isNativeApp() && STAGING_STORIES ? <StoryReview /> : <App />}
    {!STAGING_STORIES && <Analytics beforeSend={stripUrlParams} />}
  </>,
);
