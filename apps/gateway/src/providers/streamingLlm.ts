import { readUtf8Lines } from "./streamLines.js";
import type { LlmProvider, LlmStreamInput } from "./types.js";

/**
 * Shared reply cap for every LLM provider. It is a truncation guard only: the
 * system prompts keep spoken replies to a few short sentences (well under 200
 * tokens), so this never cuts a normal reply. It is generous because Gemini
 * counts any thinking tokens (thinkingLevel MINIMAL may still use a few)
 * against maxOutputTokens, and a cut-off reply would end mid-sentence in TTS.
 */
export const LLM_MAX_REPLY_TOKENS = 800;

export interface GeminiFlashConfig {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

export function createGeminiFlashLlmProvider(
  config: GeminiFlashConfig,
): LlmProvider {
  const {
    apiKey,
    model = "gemini-3.5-flash-lite",
    baseUrl = "https://generativelanguage.googleapis.com/v1beta",
  } = config;

  return {
    async *streamReply(input: LlmStreamInput): AsyncIterable<string> {
      const url = `${baseUrl}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: input.systemPrompt }],
          },
          contents: input.messages.map((msg) => ({
            role: msg.role === "assistant" ? "model" : "user",
            parts: [{ text: msg.content }],
          })),
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: input.maxOutputTokens ?? LLM_MAX_REPLY_TOKENS,
            ...(input.responseFormat === "json"
              ? { responseMimeType: "application/json" }
              : {}),
            thinkingConfig: model.startsWith("gemini-3")
              ? { thinkingLevel: "MINIMAL" }
              : { thinkingBudget: 0 },
          },
        }),
        signal: input.signal,
      });

      if (!response.ok || !response.body) {
        const bodyText = await response.text().catch(() => "");
        throw new Error(
          `Gemini Flash stream failed (${response.status}): ${bodyText.slice(0, 200)}`,
        );
      }

      for await (const sseData of readSseDataPayloads(response.body)) {
        if (sseData === "[DONE]") break;
        const parsed = JSON.parse(sseData) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        };
        const parts = parsed.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.text && part.text.length > 0) {
            yield part.text;
          }
        }
      }
    },
  };
}

export interface OpenAiLlmConfig {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1";

/** Blank or missing falls back to OpenAI; a trailing slash is dropped so paths join cleanly. */
export function resolveOpenAiBaseUrl(baseUrl: string | undefined): string {
  const trimmed = baseUrl?.trim().replace(/\/+$/, "");
  return trimmed ? trimmed : OPENAI_DEFAULT_BASE_URL;
}

export function createOpenAiStreamingLlmProvider(
  config: OpenAiLlmConfig,
): LlmProvider {
  const { apiKey, model = "gpt-4o-mini" } = config;
  const baseUrl = resolveOpenAiBaseUrl(config.baseUrl);

  return {
    async *streamReply(input: LlmStreamInput): AsyncIterable<string> {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          stream: true,
          temperature: 0.7,
          max_tokens: input.maxOutputTokens ?? LLM_MAX_REPLY_TOKENS,
          ...(input.responseFormat === "json"
            ? { response_format: { type: "json_object" } }
            : {}),
          ...(input.lightReasoning && /gpt-oss/i.test(model)
            ? { reasoning_effort: "low" }
            : {}),
          messages: [
            { role: "system", content: input.systemPrompt },
            ...input.messages.map((m) => ({
              role: m.role,
              content: m.content,
            })),
          ],
        }),
        signal: input.signal,
      });

      if (!response.ok || !response.body) {
        const bodyText = await response.text().catch(() => "");
        throw new Error(
          `OpenAI stream failed (${response.status}): ${bodyText.slice(0, 200)}`,
        );
      }

      for await (const sseData of readSseDataPayloads(response.body)) {
        if (sseData === "[DONE]") break;
        const parsed = JSON.parse(sseData) as {
          choices?: Array<{ delta?: { content?: string } }>;
        };
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta && delta.length > 0) {
          yield delta;
        }
      }
    },
  };
}

async function* readSseDataPayloads(
  stream: ReadableStream<Uint8Array>,
): AsyncIterable<string> {
  for await (const line of readUtf8Lines(stream)) {
    if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (payload.length > 0) {
        yield payload;
      }
    }
  }
}
