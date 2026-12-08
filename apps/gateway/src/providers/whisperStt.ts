import { encodePcm16MonoWav } from "@speechcoach/protocol";
import { resolveOpenAiBaseUrl } from "./streamingLlm.js";
import type { SttProvider, SttStreamOptions } from "./types.js";

/**
 * Bilingual prompt steering Whisper toward English and Traditional Chinese so
 * Mandarin-accented English or code-switching never drifts into unrelated
 * scripts (Arabic, Thai, Malay, etc.).
 */
export const WHISPER_BILINGUAL_PROMPT =
  "繁體中文與英文對話。English and Traditional Chinese.";

const DEFAULT_WHISPER_MODEL = "whisper-large-v3-turbo";
const DEFAULT_TIMEOUT_MS = 10_000;
/** Cap buffered PCM per turn (~5 minutes at 16 kHz mono 16-bit). */
const MAX_BUFFERED_PCM_BYTES = 16_000 * 2 * 300;
const MIN_SPEECH_DURATION_SECONDS = 0.15;
const MIN_SPEECH_RMS = 0.004;
const MIN_SPEECH_PEAK = 0.02;
const MAX_NO_SPEECH_PROB = 0.85;

export interface WhisperSttConfig {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  prompt?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface WhisperVerboseSegment {
  text?: string;
  no_speech_prob?: number;
}

export interface WhisperVerboseResponse {
  text?: string;
  segments?: WhisperVerboseSegment[];
}

/**
 * Rejects empty, ultra-short, or silent PCM16 buffers before hitting Whisper,
 * avoiding Whisper's well-known silence hallucinations (lyrics, captions, etc.).
 */
export function hasAudibleSpeech(
  pcmBytes: Uint8Array,
  sampleRateHz: number,
): boolean {
  const sampleCount = Math.floor(pcmBytes.byteLength / 2);
  if (sampleCount === 0 || sampleRateHz <= 0) return false;
  if (sampleCount / sampleRateHz < MIN_SPEECH_DURATION_SECONDS) return false;

  const view = new DataView(
    pcmBytes.buffer,
    pcmBytes.byteOffset,
    sampleCount * 2,
  );
  let sumSquares = 0;
  let peak = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const normalized = Math.abs(view.getInt16(i * 2, true)) / 32_768;
    sumSquares += normalized * normalized;
    if (normalized > peak) peak = normalized;
  }
  const rms = Math.sqrt(sumSquares / sampleCount);
  return rms >= MIN_SPEECH_RMS || peak >= MIN_SPEECH_PEAK;
}

/**
 * Extracts clean spoken text from a Whisper `verbose_json` payload, dropping
 * high-`no_speech_prob` hallucination segments and verbatim prompt echoes.
 */
export function sanitizeWhisperTranscript(
  payload: WhisperVerboseResponse,
  prompt: string = WHISPER_BILINGUAL_PROMPT,
): string {
  let text: string;
  if (Array.isArray(payload.segments) && payload.segments.length > 0) {
    const kept = payload.segments
      .filter(
        (segment) =>
          typeof segment.no_speech_prob !== "number" ||
          segment.no_speech_prob <= MAX_NO_SPEECH_PROB,
      )
      .map((segment) => (segment.text ?? "").trim())
      .filter((part) => part.length > 0);
    text = kept.join(" ").trim();
  } else {
    text = (payload.text ?? "").trim();
  }

  if (text.length === 0) return "";

  const normalized = text.replace(/\s+/g, " ").trim();
  const normalizedPrompt = prompt.replace(/\s+/g, " ").trim();
  if (
    normalizedPrompt.length > 0 &&
    (normalized === normalizedPrompt ||
      normalized === "繁體中文與英文對話。" ||
      normalized === "English and Traditional Chinese.")
  ) {
    return "";
  }
  return text;
}

function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
  const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function createWhisperSttProvider(
  config: WhisperSttConfig,
): SttProvider {
  const {
    apiKey,
    model = DEFAULT_WHISPER_MODEL,
    prompt = WHISPER_BILINGUAL_PROMPT,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = fetch,
  } = config;
  const baseUrl = resolveOpenAiBaseUrl(config.baseUrl);

  return {
    async openStream(options: SttStreamOptions) {
      const chunks: Uint8Array[] = [];
      let bufferedBytes = 0;
      let closed = false;
      let abortController: AbortController | null = null;

      return {
        sendAudio(pcmChunk: Uint8Array) {
          if (closed || pcmChunk.byteLength === 0) return;
          const remaining = MAX_BUFFERED_PCM_BYTES - bufferedBytes;
          if (remaining <= 0) return;
          const copy =
            pcmChunk.byteLength <= remaining
              ? new Uint8Array(pcmChunk)
              : new Uint8Array(pcmChunk.subarray(0, remaining));
          chunks.push(copy);
          bufferedBytes += copy.byteLength;
        },

        async finalize(): Promise<string> {
          if (closed) return "";
          const pcmBytes = concatUint8Arrays(chunks);
          chunks.length = 0;
          bufferedBytes = 0;

          if (!hasAudibleSpeech(pcmBytes, options.sampleRateHz)) {
            return "";
          }

          const wavBytes = encodePcm16MonoWav(pcmBytes, options.sampleRateHz);
          const form = new FormData();
          form.append(
            "file",
            new Blob([new Uint8Array(wavBytes)], { type: "audio/wav" }),
            "turn.wav",
          );
          form.append("model", model);
          form.append("temperature", "0");
          form.append("response_format", "verbose_json");
          if (prompt.trim().length > 0) {
            form.append("prompt", prompt);
          }

          const controller = new AbortController();
          abortController = controller;
          const timer = setTimeout(() => controller.abort(), timeoutMs);

          try {
            const response = await fetchImpl(`${baseUrl}/audio/transcriptions`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${apiKey}`,
              },
              body: form,
              signal: controller.signal,
            });

            if (!response.ok) {
              const bodyText = await response.text().catch(() => "");
              throw new Error(
                `Whisper STT failed (${response.status}): ${bodyText.slice(0, 200)}`,
              );
            }

            const payload = (await response.json()) as WhisperVerboseResponse;
            return sanitizeWhisperTranscript(payload, prompt);
          } finally {
            clearTimeout(timer);
            if (abortController === controller) {
              abortController = null;
            }
          }
        },

        close() {
          closed = true;
          chunks.length = 0;
          bufferedBytes = 0;
          abortController?.abort();
          abortController = null;
        },
      };
    },
  };
}
