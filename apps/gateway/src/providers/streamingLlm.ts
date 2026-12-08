import { readUtf8Lines } from "./streamLines.js";
import type { LlmProvider, LlmStreamInput } from "./types.js";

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
            maxOutputTokens: input.maxOutputTokens ?? 220,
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

export function createOpenAiStreamingLlmProvider(
  config: OpenAiLlmConfig,
): LlmProvider {
  const {
    apiKey,
    model = "gpt-4o-mini",
    baseUrl = "https://api.openai.com/v1",
  } = config;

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
          max_tokens: input.maxOutputTokens ?? 220,
          ...(input.responseFormat === "json"
            ? { response_format: { type: "json_object" } }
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
