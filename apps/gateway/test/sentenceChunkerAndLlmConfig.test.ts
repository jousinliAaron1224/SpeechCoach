import { afterEach, describe, expect, it, vi } from "vitest";
import { SentenceChunker } from "../src/pipeline/sentenceChunker";
import {
  LLM_MAX_REPLY_TOKENS,
  createGeminiFlashLlmProvider,
  createOpenAiStreamingLlmProvider,
  resolveOpenAiBaseUrl,
} from "../src/providers/streamingLlm";

describe("SentenceChunker comma splitting", () => {
  const longClause = "So the thing I really want to check with you before the meeting today"; // > 60 chars

  it("splits a long opening clause on a comma for the first chunk of a turn", () => {
    const chunker = new SentenceChunker();
    expect(chunker.push(`${longClause}, is the budget ready`)).toEqual([longClause + ","]);
  });

  it("keeps a short opening clause whole until sentence-ending punctuation", () => {
    const chunker = new SentenceChunker();
    expect(chunker.push("Sure, that works for me")).toEqual([]);
    expect(chunker.push(". Next")).toEqual(["Sure, that works for me."]);
  });

  it("splits later chunks only on sentence-ending punctuation", () => {
    const chunker = new SentenceChunker();
    expect(chunker.push("Got it. ")).toEqual(["Got it."]);
    expect(chunker.push(`${longClause}, and then we can talk more`)).toEqual([]);
    expect(chunker.flush()).toBe(`${longClause}, and then we can talk more`);
  });
});

describe("resolveOpenAiBaseUrl", () => {
  it("falls back to OpenAI when unset or blank", () => {
    expect(resolveOpenAiBaseUrl(undefined)).toBe("https://api.openai.com/v1");
    expect(resolveOpenAiBaseUrl("   ")).toBe("https://api.openai.com/v1");
  });

  it("trims whitespace and trailing slashes from a custom endpoint", () => {
    expect(resolveOpenAiBaseUrl(" https://example.test/v1/ ")).toBe("https://example.test/v1");
  });
});

describe("LLM reply token cap", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function captureRequestBody(
    streamReply: () => AsyncIterable<string>,
  ): Promise<Record<string, any>> {
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) => new Response("nope", { status: 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(async () => {
      for await (const _ of streamReply()) {
        // drain
      }
    }).rejects.toThrow();
    const init = fetchMock.mock.calls[0]![1];
    return JSON.parse(init.body as string);
  }

  const input = {
    systemPrompt: "sys",
    messages: [{ role: "user" as const, content: "hi" }],
    signal: new AbortController().signal,
  };

  it("uses the same generous cap for Gemini and OpenAI so replies are never cut mid-sentence", async () => {
    expect(LLM_MAX_REPLY_TOKENS).toBeGreaterThanOrEqual(600);

    const gemini = createGeminiFlashLlmProvider({ apiKey: "test", model: "gemini-3.5-flash-lite" });
    const geminiBody = await captureRequestBody(() => gemini.streamReply(input));
    expect(geminiBody.generationConfig.maxOutputTokens).toBe(LLM_MAX_REPLY_TOKENS);

    const openai = createOpenAiStreamingLlmProvider({ apiKey: "test" });
    const openaiBody = await captureRequestBody(() => openai.streamReply(input));
    expect(openaiBody.max_tokens).toBe(LLM_MAX_REPLY_TOKENS);
  });
});
