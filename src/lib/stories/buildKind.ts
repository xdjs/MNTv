// Vite replaces both expressions while building, so the branches they
// guard are removed from the other builds. See docs/current-stories.md.

/** The public release: production mode outside Vercel's staging and preview targets. */
export const PUBLIC_BUILD = import.meta.env.MODE === "production" &&
  import.meta.env.MNTV_BUILD_TARGET !== "staging" && import.meta.env.MNTV_BUILD_TARGET !== "preview";

/** The signed internal TestFlight archive from `npm run ios:internal`. */
export const INTERNAL_BUILD = import.meta.env.MODE === "internal";
