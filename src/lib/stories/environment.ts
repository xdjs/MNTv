import { INTERNAL_BUILD, PUBLIC_BUILD } from "./buildKind";

export type StoriesEnvironment = "staging" | "production";
/** One Music Nerd API. `switched` aborts when an internal tester picks the other. */
export type StoriesApi = { environment: StoriesEnvironment; origin: string; switched?: AbortSignal };

const storageKey = "mntv:stories-environment";
// Public GET routes only. Neither API gets a key or a session from the app.
const origins: Record<StoriesEnvironment, string> = {
  staging: PUBLIC_BUILD ? "" : "https://musicnerd-api-staging.vercel.app",
  production: PUBLIC_BUILD || INTERNAL_BUILD ? "https://api.musicnerd.net" : "",
};

const listeners = new Set<() => void>();
let controller = new AbortController();
let current: StoriesApi | undefined;

// Staging is the default, as in the earlier fixed build. Only an internal build reads a saved choice.
function saved(): StoriesEnvironment {
  if (PUBLIC_BUILD) return "production";
  if (INTERNAL_BUILD) {
    try {
      if (localStorage.getItem(storageKey) === "production") return "production";
    } catch { /* storage is unavailable */ }
  }
  return "staging";
}

function open(environment: StoriesEnvironment): StoriesApi {
  return { environment, origin: origins[environment], ...(INTERNAL_BUILD && { switched: controller.signal }) };
}

/** The API every new Stories read belongs to, from its artist lookup to its links. */
export function storiesApi() {
  return current ??= open(saved());
}

/** Internal build only. Requests to the previous API are cancelled before anyone hears of the change. */
export function switchStoriesEnvironment(environment: StoriesEnvironment) {
  if (!INTERNAL_BUILD || environment === storiesApi().environment) return;
  try {
    localStorage.setItem(storageKey, environment);
  } catch { /* the choice still holds until the app closes */ }
  const previous = controller;
  controller = new AbortController();
  current = open(environment);
  previous.abort();
  listeners.forEach(listener => listener());
}

export function watchStoriesEnvironment(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
