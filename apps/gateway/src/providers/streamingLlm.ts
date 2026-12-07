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
    model = "gemini-2.5-flash",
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
            maxOutputTokens: 220,
            // Explicitly disable thinking mode for < 450 ms first-sentence latency
            thinkingConfig: {
              thinkingBudget: 0,
            },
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
          max_tokens: 220,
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
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const rawLine = buffer.slice(0, newlineIndex).trim();
        buffer = buffer.slice(newlineIndex + 1);
        if (rawLine.startsWith("data:")) {
          const payload = rawLine.slice(5).trim();
          if (payload.length > 0) {
            yield payload;
          }
        }
        newlineIndex = buffer.indexOf("\n");
      }
    }

    const tail = buffer.trim();
    if (tail.startsWith("data:")) {
      const payload = tail.slice(5).trim();
      if (payload.length > 0) {
        yield payload;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
