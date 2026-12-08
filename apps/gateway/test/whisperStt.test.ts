import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createProvidersFromEnv } from "../src/providers/createProvidersFromEnv.js";
import {
  type DeepgramWebSocketLike,
  createDeepgramNova3SttProvider,
} from "../src/providers/deepgramStt.js";
import {
  WHISPER_BILINGUAL_PROMPT,
  createWhisperSttProvider,
  hasAudibleSpeech,
  sanitizeWhisperTranscript,
} from "../src/providers/whisperStt.js";

function makeSinePcm16(
  durationSeconds: number,
  sampleRateHz: number,
  amplitude = 0.25,
): Uint8Array {
  const samples = Math.floor(durationSeconds * sampleRateHz);
  const bytes = new Uint8Array(samples * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples; i += 1) {
    const value = Math.round(
      Math.sin((2 * Math.PI * 440 * i) / sampleRateHz) * amplitude * 32_767,
    );
    view.setInt16(i * 2, value, true);
  }
  return bytes;
}

describe("Whisper STT helpers", () => {
  it("rejects empty, ultra-short, and silent PCM buffers", () => {
    expect(hasAudibleSpeech(new Uint8Array(0), 16_000)).toBe(false);
    expect(hasAudibleSpeech(makeSinePcm16(0.05, 16_000), 16_000)).toBe(false);
    expect(hasAudibleSpeech(new Uint8Array(16_000 * 2), 16_000)).toBe(false);
    expect(hasAudibleSpeech(makeSinePcm16(0.5, 16_000, 0.2), 16_000)).toBe(true);
  });

  it("drops high no_speech_prob hallucination segments and prompt echoes", () => {
    expect(
      sanitizeWhisperTranscript({
        text: "ignored when segments present",
        segments: [
          { text: "I want to interview for this role.", no_speech_prob: 0.05 },
          { text: "詞・作曲・編曲 李宗盛", no_speech_prob: 0.94 },
        ],
      }),
    ).toBe("I want to interview for this role.");

    expect(
      sanitizeWhisperTranscript({ text: WHISPER_BILINGUAL_PROMPT }),
    ).toBe("");

    expect(
      sanitizeWhisperTranscript({
        text: "我想問一下這份投資銀行的職缺",
      }),
    ).toBe("我想問一下這份投資銀行的職缺");
  });
});

describe("createWhisperSttProvider", () => {
  it("skips the network call on silent audio and returns an empty transcript", async () => {
    let called = false;
    const provider = createWhisperSttProvider({
      apiKey: "test-key",
      baseUrl: "https://api.groq.com/openai/v1/",
      fetchImpl: (async () => {
        called = true;
        return new Response(JSON.stringify({ text: "should not run" }));
      }) as typeof fetch,
    });

    const stream = await provider.openStream({
      sampleRateHz: 16_000,
      onInterimTranscript() {},
      onError() {},
    });
    stream.sendAudio(new Uint8Array(32_000));
    expect(await stream.finalize()).toBe("");
    expect(called).toBe(false);
  });

  it("uploads a WAV with bilingual prompt and temperature=0, and sanitizes segments", async () => {
    let capturedUrl = "";
    let capturedAuth = "";
    let capturedModel: unknown = null;
    let capturedTemp: unknown = null;
    let capturedFormat: unknown = null;
    let capturedPrompt: unknown = null;
    let uploadedWavSize = 0;

    const provider = createWhisperSttProvider({
      apiKey: "groq-secret",
      baseUrl: "https://api.groq.com/openai/v1/",
      model: "whisper-large-v3-turbo",
      fetchImpl: (async (url, init) => {
        capturedUrl = String(url);
        const headers = init?.headers as Record<string, string>;
        capturedAuth = headers.Authorization ?? "";
        const form = init?.body as FormData;
        capturedModel = form.get("model");
        capturedTemp = form.get("temperature");
        capturedFormat = form.get("response_format");
        capturedPrompt = form.get("prompt");
        const file = form.get("file") as Blob;
        uploadedWavSize = file.size;
        return new Response(
          JSON.stringify({
            text: "I want to interview, 但是我不知道怎麼說。",
            segments: [
              {
                text: "I want to interview, 但是我不知道怎麼說。",
                no_speech_prob: 0.02,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch,
    });

    const stream = await provider.openStream({
      sampleRateHz: 16_000,
      onInterimTranscript() {},
      onError() {},
    });
    const speech = makeSinePcm16(0.6, 16_000);
    stream.sendAudio(speech.subarray(0, 8_000));
    stream.sendAudio(speech.subarray(8_000));
    const transcript = await stream.finalize();

    expect(capturedUrl).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(capturedAuth).toBe("Bearer groq-secret");
    expect(capturedModel).toBe("whisper-large-v3-turbo");
    expect(capturedTemp).toBe("0");
    expect(capturedFormat).toBe("verbose_json");
    expect(capturedPrompt).toBe(WHISPER_BILINGUAL_PROMPT);
    expect(uploadedWavSize).toBe(speech.byteLength + 44);
    expect(transcript).toBe("I want to interview, 但是我不知道怎麼說。");
  });
});

describe("createProvidersFromEnv STT selection", () => {
  it("automatically uses Groq Whisper when OPENAI_BASE_URL points to Groq", () => {
    const resolved = createProvidersFromEnv({
      OPENAI_API_KEY: "gsk-test",
      OPENAI_BASE_URL: "https://api.groq.com/openai/v1",
      INWORLD_API_KEY: "inworld-test",
    });
    expect(resolved.providerMode).toBe("live");
    expect(resolved.sttProvider).toBe("whisper");
  });

  it("respects explicit STT_PROVIDER=deepgram even when Groq is configured", () => {
    const resolved = createProvidersFromEnv({
      STT_PROVIDER: "deepgram",
      DEEPGRAM_API_KEY: "dg-test",
      OPENAI_API_KEY: "gsk-test",
      OPENAI_BASE_URL: "https://api.groq.com/openai/v1",
      INWORLD_API_KEY: "inworld-test",
    });
    expect(resolved.providerMode).toBe("live");
    expect(resolved.sttProvider).toBe("deepgram");
  });

  it("falls back to Deepgram when OPENAI_BASE_URL is not Groq", () => {
    const resolved = createProvidersFromEnv({
      DEEPGRAM_API_KEY: "dg-test",
      OPENAI_API_KEY: "sk-test",
      INWORLD_API_KEY: "inworld-test",
    });
    expect(resolved.providerMode).toBe("live");
    expect(resolved.sttProvider).toBe("deepgram");
  });
});

describe("createDeepgramNova3SttProvider", () => {
  it("sends en/zh language hints and flushes all segments via CloseStream without early truncation", async () => {
    let seenUrl = "";
    const receivedControls: string[] = [];

    class FakeDeepgramSocket
      extends EventEmitter
      implements DeepgramWebSocketLike
    {
      readyState: number = WebSocket.OPEN;

      send(data: string | Uint8Array) {
        if (typeof data !== "string") return;
        const msg = JSON.parse(data) as { type?: string };
        if (msg.type) receivedControls.push(msg.type);
        if (msg.type === "CloseStream") {
          queueMicrotask(() => {
            this.emit(
              "message",
              JSON.stringify({
                type: "Results",
                is_final: true,
                from_finalize: true,
                channel: {
                  alternatives: [{ transcript: "I want to interview" }],
                },
              }),
            );
            this.emit(
              "message",
              JSON.stringify({
                type: "Results",
                is_final: true,
                from_finalize: false,
                channel: {
                  alternatives: [{ transcript: "但是我不知道怎麼說" }],
                },
              }),
            );
            this.readyState = WebSocket.CLOSED;
            this.emit("close");
          });
        }
      }

      terminate() {
        this.readyState = WebSocket.CLOSED;
      }
    }

    const provider = createDeepgramNova3SttProvider({
      apiKey: "dg-secret",
      createWebSocket(url) {
        seenUrl = url;
        return new FakeDeepgramSocket();
      },
    });
    const stream = await provider.openStream({
      sampleRateHz: 16_000,
      onInterimTranscript() {},
      onError() {},
    });
    stream.sendAudio(makeSinePcm16(0.2, 16_000));
    const transcript = await stream.finalize();

    expect(seenUrl).toContain("language=multi");
    expect(seenUrl).toContain("language_hint=en");
    expect(seenUrl).toContain("language_hint=zh");
    expect(receivedControls).toEqual(["CloseStream"]);
    expect(transcript).toBe("I want to interview 但是我不知道怎麼說");
  });
});
