import { STAGING_STORIES } from "@/lib/stories/reader";
import { createRoot } from "react-dom/client";
import { Analytics, type BeforeSendEvent } from "@vercel/analytics/react";
import App from "./App.tsx";
import "./index.css";

// Report page paths only. Query strings and fragments can carry OAuth
// codes or session tokens (sign-in redirects) and per-visit params
// (Listen's ?art= / ?collaborator=), none of which belong in analytics.
const stripUrlParams = (event: BeforeSendEvent): BeforeSendEvent => ({
  ...event,
  url: event.url.split(/[?#]/)[0],
});

createRoot(document.getElementById("root")!).render(
  <>
    <App />
    {!STAGING_STORIES && <Analytics beforeSend={stripUrlParams} />}
  </>,
);
