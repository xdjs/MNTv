import { vi } from "vitest";
import "@testing-library/jest-dom";

// jsdom implements neither of these on Element, so any component that
// scrolls a container programmatically (e.g. the immersive view's
// swipe-up cue) throws an uncaught TypeError mid-test. Real browsers
// have both — stub them rather than guarding product code for jsdom.
if (!Element.prototype.scrollTo) {
  Element.prototype.scrollTo = () => {};
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// Edge functions reach the LLM through supabase/functions/_shared/llm.ts,
// which imports the AI SDK via Deno `npm:` specifiers that Node can't load.
// Stand in a pass-through that sends the same Gemini-shaped request body to
// global fetch, so edge tests can keep stubbing fetch and asserting on the
// exact prompt/body they send. llmShape.ts (the translation logic) is pure
// and tested directly in llmShape.test.ts.
vi.mock("../../supabase/functions/_shared/llm.ts", () => ({
  MODELS: { fast: "google/test-fast", pro: "google/test-pro" },
  geminiGenerate: (model: string, body: unknown, opts: { signal?: AbortSignal } = {}) =>
    fetch(`https://llm.test/${model}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
      signal: opts.signal,
    }),
}));
