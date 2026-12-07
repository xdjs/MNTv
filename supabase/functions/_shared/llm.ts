// All LLM calls go through the Vercel AI Gateway via the AI SDK.
//
// Why an adapter instead of rewriting every call site: the edge functions
// were written against Gemini's REST shape (contents/parts in,
// candidates/groundingMetadata out) and carry a lot of parsing, retry and
// validation logic built around it. `geminiGenerate` accepts that same
// request body and returns a Response whose JSON is Gemini-shaped, so each
// call site only swaps its `fetch(generativelanguage…)` line.
//
// Models: Google shut down gemini-2.5-flash / 2.5-pro on 2026-12-01 and
// 2.0-flash before that. Callers pass a logical tier (MODELS.*), never a
// raw provider id, so the next retirement is a one-line change here.

import { createGateway, generateText, Output } from "npm:ai@7.1.1";
import { google } from "npm:@ai-sdk/google@4.0.133";
import { toGeminiFinishReason, toMessages, type GeminiRequestBody } from "./llmShape.ts";
export type { GeminiContent, GeminiPart, GeminiRequestBody } from "./llmShape.ts";

/** Gateway model ids. Google's own replacements for the retired 2.5 models. */
export const MODELS = {
  /** Was gemini-2.5-flash / 2.0-flash. */
  fast: "google/gemini-3.5-flash-lite",
  /** Was gemini-2.5-pro. */
  pro: "google/gemini-3.8-flash",
} as const;

let cachedGateway: ReturnType<typeof createGateway> | null = null;
function getGateway() {
  if (!cachedGateway) {
    const apiKey = Deno.env.get("AI_GATEWAY_API_KEY");
    if (!apiKey) throw new Error("AI_GATEWAY_API_KEY is not configured");
    cachedGateway = createGateway({ apiKey });
  }
  return cachedGateway;
}

function wantsGoogleSearch(tools: GeminiRequestBody["tools"]): boolean {
  return (tools ?? []).some((t) => t && ("google_search" in t || "googleSearch" in t));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Drop-in replacement for `fetch(<gemini generateContent url>, { body })`.
 * Resolves to a Response: 200 with `{ candidates: [...] }` on success, or the
 * upstream status (429 stays 429 so existing retry loops keep working).
 */
export async function geminiGenerate(
  model: string,
  body: GeminiRequestBody | string,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<Response> {
  const req: GeminiRequestBody = typeof body === "string" ? JSON.parse(body) : body;
  const cfg = req.generationConfig ?? {};
  const search = wantsGoogleSearch(req.tools);
  const system = req.systemInstruction?.parts?.map((p) => p.text).join("\n") || undefined;

  try {
    const result = await generateText({
      model: getGateway()(model),
      system,
      messages: toMessages(req.contents),
      temperature: cfg.temperature,
      maxOutputTokens: cfg.maxOutputTokens,
      topP: cfg.topP,
      // Gemini rejects JSON mode combined with tools, matching the REST API.
      ...(cfg.responseMimeType === "application/json" && !search ? { output: Output.json() } : {}),
      ...(search ? { tools: { google_search: google.tools.googleSearch({}) } } : {}),
      ...(cfg.thinkingConfig ? { providerOptions: { google: { thinkingConfig: cfg.thinkingConfig } } } : {}),
      maxRetries: 0, // callers own retry policy
      abortSignal: opts.signal
        ? AbortSignal.any([opts.signal, AbortSignal.timeout(opts.timeoutMs ?? 120_000)])
        : AbortSignal.timeout(opts.timeoutMs ?? 120_000),
    });

    // deno-lint-ignore no-explicit-any
    const googleMeta = (result.providerMetadata?.google ?? {}) as any;
    let groundingMetadata = googleMeta.groundingMetadata ?? undefined;
    if (!groundingMetadata && result.sources?.length) {
      groundingMetadata = {
        groundingChunks: result.sources
          // deno-lint-ignore no-explicit-any
          .filter((s: any) => s.sourceType === "url")
          // deno-lint-ignore no-explicit-any
          .map((s: any) => ({ web: { uri: s.url, title: s.title ?? "" } })),
      };
    }

    return jsonResponse({
      candidates: [{
        content: { role: "model", parts: [{ text: result.text }] },
        finishReason: toGeminiFinishReason(result.finishReason, googleMeta.finishReason),
        ...(groundingMetadata ? { groundingMetadata } : {}),
      }],
      modelVersion: model,
    });
  } catch (err) {
    // deno-lint-ignore no-explicit-any
    const e = err as any;
    const status = typeof e?.statusCode === "number" ? e.statusCode : 502;
    const message = e?.message ?? String(err);
    console.error(`[llm] ${model} failed (${status}):`, message);
    // Gemini 2.5's `thinkingBudget` is not accepted by every Gemini 3 model.
    // Retry once without thinking options rather than failing the call.
    if (status === 400 && cfg.thinkingConfig) {
      const { thinkingConfig: _drop, ...restCfg } = cfg;
      return geminiGenerate(model, { ...req, generationConfig: restCfg }, opts);
    }
    return jsonResponse({ error: { code: status, message } }, status);
  }
}
