import { describe, it, expect } from "vitest";
import { toGeminiFinishReason, toMessages } from "../../supabase/functions/_shared/llmShape";

describe("toMessages", () => {
  it("maps Gemini roles and joins text parts", () => {
    expect(toMessages([
      { role: "user", parts: [{ text: "a" }, { text: "b" }] },
      { role: "model", parts: [{ text: "c" }] },
    ])).toEqual([
      { role: "user", content: "ab" },
      { role: "assistant", content: "c" },
    ]);
  });

  it("treats a missing role as user", () => {
    expect(toMessages([{ parts: [{ text: "x" }] }])).toEqual([{ role: "user", content: "x" }]);
  });

  it("turns inlineData into file parts, keeping order", () => {
    expect(toMessages([{ role: "user", parts: [
      { text: "look" },
      { inlineData: { mimeType: "image/jpeg", data: "QUJD" } },
    ] }])).toEqual([{ role: "user", content: [
      { type: "text", text: "look" },
      { type: "file", data: "QUJD", mediaType: "image/jpeg" },
    ] }]);
  });
});

describe("toGeminiFinishReason", () => {
  it("maps AI SDK reasons to Gemini's vocabulary", () => {
    expect(toGeminiFinishReason("stop")).toBe("STOP");
    expect(toGeminiFinishReason("length")).toBe("MAX_TOKENS");
    expect(toGeminiFinishReason("content-filter")).toBe("SAFETY");
    expect(toGeminiFinishReason("weird")).toBe("OTHER");
  });

  it("prefers Google's raw reason so RECITATION still triggers retries", () => {
    expect(toGeminiFinishReason("content-filter", "recitation")).toBe("RECITATION");
  });
});
