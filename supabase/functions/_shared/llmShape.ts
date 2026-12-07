// Pure Gemini-REST <-> AI SDK shape translation used by llm.ts.
// Kept free of npm:/Deno imports so Vitest can test it from Node.

export type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export interface GeminiContent {
  role?: string;
  parts: GeminiPart[];
}

export interface GeminiRequestBody {
  contents: GeminiContent[];
  systemInstruction?: { parts: { text: string }[] };
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
    topP?: number;
    responseMimeType?: string;
    thinkingConfig?: { thinkingBudget?: number; thinkingLevel?: string; includeThoughts?: boolean };
  };
  // deno-lint-ignore no-explicit-any
  tools?: any[];
}

/** Translate Gemini `contents` into AI SDK messages. */
export function toMessages(contents: GeminiContent[]) {
  return contents.map((c) => {
    const role = c.role === "model" ? "assistant" : "user";
    const hasMedia = c.parts.some((p) => "inlineData" in p);
    if (role === "assistant" || !hasMedia) {
      const text = c.parts.map((p) => ("text" in p ? p.text : "")).join("");
      return { role, content: text } as const;
    }
    return {
      role: "user" as const,
      content: c.parts.map((p) =>
        "inlineData" in p
          ? { type: "file" as const, data: p.inlineData.data, mediaType: p.inlineData.mimeType }
          : { type: "text" as const, text: p.text }
      ),
    };
  });
}

const FINISH_REASON_MAP: Record<string, string> = {
  stop: "STOP",
  length: "MAX_TOKENS",
  "content-filter": "SAFETY",
  "tool-calls": "STOP",
};

/** Map an AI SDK finish reason to Gemini's vocabulary. Prefers Google's raw
 *  reason (e.g. RECITATION) when the provider reports it. */
export function toGeminiFinishReason(sdkReason: string, rawReason?: unknown): string {
  if (typeof rawReason === "string" && rawReason) return rawReason.toUpperCase();
  return FINISH_REASON_MAP[sdkReason] ?? "OTHER";
}

