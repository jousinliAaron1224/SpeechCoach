import WebSocket from "ws";
import type { SttProvider, SttStreamOptions } from "./types.js";

export interface DeepgramSttConfig {
  apiKey: string;
  endpointUrl?: string;
  finalizeTimeoutMs?: number;
}

interface DeepgramTranscriptMessage {
  type?: string;
  is_final?: boolean;
  from_finalize?: boolean;
  channel?: {
    alternatives?: Array<{
      transcript?: string;
    }>;
  };
}

export function createDeepgramNova3SttProvider(
  config: DeepgramSttConfig,
): SttProvider {
  const {
    apiKey,
    endpointUrl = "wss://api.deepgram.com/v1/listen",
    finalizeTimeoutMs = 450,
  } = config;

  return {
    async openStream(options: SttStreamOptions) {
      const url = new URL(endpointUrl);
      url.searchParams.set("model", "nova-3");
      url.searchParams.set("language", "multi");
      url.searchParams.set("smart_format", "true");
      url.searchParams.set("interim_results", "true");
      url.searchParams.set("encoding", "linear16");
      url.searchParams.set("sample_rate", String(options.sampleRateHz));
      url.searchParams.set("channels", "1");

      const ws = new WebSocket(url.toString(), {
        headers: {
          Authorization: `Token ${apiKey}`,
        },
      });

      const pendingChunks: Uint8Array[] = [];
      const finalSegments: string[] = [];
      let latestInterim = "";
      let closed = false;
      let finalizeRequested = false;
      let resolveFinalize: ((transcript: string) => void) | null = null;

      const buildTranscript = () =>
        [...finalSegments, latestInterim]
          .map((part) => part.trim())
          .filter((part) => part.length > 0)
          .join(" ")
          .trim();

      const flushPendingControlIfFinalizing = () => {
        if (!finalizeRequested || ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({ type: "Finalize" }));
        ws.send(JSON.stringify({ type: "CloseStream" }));
      };

      ws.on("open", () => {
        while (pendingChunks.length > 0 && ws.readyState === WebSocket.OPEN) {
          const chunk = pendingChunks.shift()!;
          ws.send(chunk);
        }
        flushPendingControlIfFinalizing();
      });

      ws.on("message", (raw) => {
        let payload: DeepgramTranscriptMessage;
        try {
          payload = JSON.parse(raw.toString("utf8")) as DeepgramTranscriptMessage;
        } catch {
          return;
        }

        if (payload.type === "Results") {
          const text = payload.channel?.alternatives?.[0]?.transcript?.trim() ?? "";
          if (payload.is_final) {
            if (text.length > 0) {
              finalSegments.push(text);
            }
            latestInterim = "";
          } else {
            latestInterim = text;
          }

          const preview = buildTranscript();
          if (preview.length > 0 && !finalizeRequested) {
            options.onInterimTranscript(preview);
          }

          if (payload.from_finalize && resolveFinalize) {
            const done = resolveFinalize;
            resolveFinalize = null;
            done(buildTranscript());
          }
        }
      });

      ws.on("close", () => {
        closed = true;
        if (resolveFinalize) {
          const done = resolveFinalize;
          resolveFinalize = null;
          done(buildTranscript());
        }
      });

      ws.on("error", (err) => {
        if (resolveFinalize) {
          const done = resolveFinalize;
          resolveFinalize = null;
          done(buildTranscript());
          return;
        }
        options.onError(err instanceof Error ? err : new Error(String(err)));
      });

      return {
        sendAudio(pcmChunk: Uint8Array) {
          if (closed || finalizeRequested || pcmChunk.byteLength === 0) return;
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(pcmChunk);
          } else if (ws.readyState === WebSocket.CONNECTING) {
            pendingChunks.push(pcmChunk);
          }
        },

        finalize(): Promise<string> {
          if (closed) {
            return Promise.resolve(buildTranscript());
          }
          finalizeRequested = true;
          return new Promise<string>((resolve) => {
            const timer = setTimeout(() => {
              if (resolveFinalize) {
                resolveFinalize = null;
                resolve(buildTranscript());
              }
            }, finalizeTimeoutMs);

            resolveFinalize = (transcript) => {
              clearTimeout(timer);
              resolve(transcript);
            };

            flushPendingControlIfFinalizing();
          });
        },

        close() {
          if (closed) return;
          closed = true;
          pendingChunks.length = 0;
          if (
            ws.readyState === WebSocket.OPEN ||
            ws.readyState === WebSocket.CONNECTING
          ) {
            ws.terminate();
          }
        },
      };
    },
  };
}
