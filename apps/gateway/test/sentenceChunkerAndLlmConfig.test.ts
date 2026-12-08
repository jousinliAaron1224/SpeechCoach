import { describe, expect, it } from "vitest";
import { SentenceChunker } from "../src/pipeline/sentenceChunker";
import { resolveOpenAiBaseUrl } from "../src/providers/streamingLlm";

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
