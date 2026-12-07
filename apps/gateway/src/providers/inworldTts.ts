import { stripWavHeaderIfPresent } from "@speechcoach/protocol";
import type { TtsAudioChunk, TtsProvider, TtsSynthesizeInput } from "./types.js";

export interface InworldTtsConfig {
  apiKey: string;
  modelId?: string;
  defaultVoiceId?: string;
  sampleRateHz?: number;
  baseUrl?: string;
}

interface InworldStreamChunkPayload {
  result?: {
    audioContent?: string;
  };
  audioContent?: string;
}

export function createInworldRealtimeTtsProvider(
  config: InworldTtsConfig,
): TtsProvider {
  const {
    apiKey,
    modelId = "inworld-tts-2-flash",
    defaultVoiceId = "Ashley",
    sampleRateHz = 24_000,
    baseUrl = "https://api.inworld.ai",
  } = config;

  return {
    async *synthesizeStream(
      input: TtsSynthesizeInput,
    ): AsyncIterable<TtsAudioChunk> {
      const response = await fetch(`${baseUrl}/tts/v1/voice:stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Basic ${apiKey}`,
        },
        body: JSON.stringify({
          text: input.text,
          voiceId: input.voiceId ?? defaultVoiceId,
          modelId,
          audioConfig: {
            audioEncoding: "LINEAR16",
            sampleRateHertz: sampleRateHz,
            speakingRate: input.speakingRate ?? 1.0,
          },
        }),
        signal: input.signal,
      });

      if (!response.ok || !response.body) {
        const errorText = await response.text().catch(() => "");
        throw new Error(
          `Inworld TTS stream failed (${response.status}): ${errorText.slice(0, 200)}`,
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let lineBuffer = "";
      let isFirstChunk = true;
      let trailingOddByte: number | null = null;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          lineBuffer += decoder.decode(value, { stream: true });

          let newlineIndex = lineBuffer.indexOf("\n");
          while (newlineIndex !== -1) {
            const line = lineBuffer.slice(0, newlineIndex).trim();
            lineBuffer = lineBuffer.slice(newlineIndex + 1);
            newlineIndex = lineBuffer.indexOf("\n");

            const chunk = decodeInworldNdjsonLine(
              line,
              isFirstChunk,
              trailingOddByte,
              sampleRateHz,
            );
            if (chunk) {
              isFirstChunk = false;
              trailingOddByte = chunk.nextOddByte;
              if (chunk.pcmBytes.byteLength > 0) {
                yield { pcmBytes: chunk.pcmBytes, sampleRateHz };
              }
            }
          }
        }

        const remainingLine = lineBuffer.trim();
        if (remainingLine.length > 0) {
          const chunk = decodeInworldNdjsonLine(
            remainingLine,
            isFirstChunk,
            trailingOddByte,
            sampleRateHz,
          );
          if (chunk && chunk.pcmBytes.byteLength > 0) {
            yield { pcmBytes: chunk.pcmBytes, sampleRateHz };
          }
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
}

function decodeInworldNdjsonLine(
  line: string,
  isFirstChunk: boolean,
  carryByte: number | null,
  _sampleRateHz: number,
): { pcmBytes: Uint8Array; nextOddByte: number | null } | null {
  if (line.length === 0) return null;
  const parsed = JSON.parse(line) as InworldStreamChunkPayload;
  const base64Audio = parsed.result?.audioContent ?? parsed.audioContent;
  if (!base64Audio) return null;

  const decoded = new Uint8Array(Buffer.from(base64Audio, "base64"));
  const rawBytes = isFirstChunk ? stripWavHeaderIfPresent(decoded) : decoded;

  let combined: Uint8Array;
  if (carryByte !== null) {
    combined = new Uint8Array(rawBytes.byteLength + 1);
    combined[0] = carryByte;
    combined.set(rawBytes, 1);
  } else {
    combined = rawBytes;
  }

  if (combined.byteLength % 2 === 1) {
    const lastByte = combined[combined.byteLength - 1]!;
    return {
      pcmBytes: combined.subarray(0, combined.byteLength - 1),
      nextOddByte: lastByte,
    };
  }

  return { pcmBytes: combined, nextOddByte: null };
}
