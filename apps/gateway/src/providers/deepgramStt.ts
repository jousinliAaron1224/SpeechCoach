import WebSocket from "ws";
import type { SttProvider, SttStreamOptions } from "./types.js";

export interface DeepgramWebSocketLike {
  readonly readyState: number;
  send(data: string | Uint8Array): void;
  on(event: "open", listener: () => void): unknown;
  on(event: "message", listener: (data: WebSocket.RawData) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
  terminate(): void;
}

export interface DeepgramSttConfig {
  apiKey: string;
  endpointUrl?: string;
  finalizeTimeoutMs?: number;
  keepAliveIntervalMs?: number;
  createWebSocket?: (
    url: string,
    headers: Record<string, string>,
  ) => DeepgramWebSocketLike;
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
    finalizeTimeoutMs = 6_000,
    keepAliveIntervalMs = 5_000,
    createWebSocket = (url, headers) => new WebSocket(url, { headers }),
  } = config;

  return {
    async openStream(options: SttStreamOptions) {
      const url = new URL(endpointUrl);
      url.searchParams.set("model", "nova-3");
      url.searchParams.set("language", "multi");
      url.searchParams.append("language_hint", "en");
      url.searchParams.append("language_hint", "zh");
      url.searchParams.set("smart_format", "true");
      url.searchParams.set("interim_results", "true");
      url.searchParams.set("encoding", "linear16");
      url.searchParams.set("sample_rate", String(options.sampleRateHz));
      url.searchParams.set("channels", "1");

      const ws: DeepgramWebSocketLike = createWebSocket(url.toString(), {
        Authorization: `Token ${apiKey}`,
      });

      const pendingChunks: Uint8Array[] = [];
      const finalSegments: string[] = [];
      let latestInterim = "";
      let closed = false;
      let finalizeRequested = false;
      let finalizeSent = false;
      let lastAudioSentAt = 0;
      let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
      let streamError: Error | null = null;
      let settleFinalize:
        | {
            resolve: (transcript: string) => void;
            reject: (error: Error) => void;
          }
        | null = null;

      const stopKeepAlive = () => {
        if (keepAliveTimer !== null) {
          clearInterval(keepAliveTimer);
          keepAliveTimer = null;
        }
      };

      const startKeepAlive = () => {
        stopKeepAlive();
        if (keepAliveIntervalMs <= 0) return;
        // Deepgram closes idle WebSockets after ~10s without audio; Expo Go buffers
        // audio until button release, so KeepAlive keeps long turns alive indefinitely.
        keepAliveTimer = setInterval(() => {
          if (closed || finalizeRequested || ws.readyState !== WebSocket.OPEN) {
            stopKeepAlive();
            return;
          }
          if (Date.now() - lastAudioSentAt >= keepAliveIntervalMs - 500) {
            ws.send(JSON.stringify({ type: "KeepAlive" }));
          }
        }, keepAliveIntervalMs);
      };

      const buildTranscript = () =>
        [...finalSegments, latestInterim]
          .map((part) => part.trim())
          .filter((part) => part.length > 0)
          .join(" ")
          .trim();

      const sendFinalizeControlIfReady = () => {
        if (!finalizeRequested || finalizeSent || ws.readyState !== WebSocket.OPEN) {
          return;
        }
        stopKeepAlive();
        finalizeSent = true;
        // CloseStream flushes every buffered utterance (including burst audio from
        // Expo Go) before Deepgram closes the socket, avoiding early truncation on
        // the first `from_finalize` frame.
        ws.send(JSON.stringify({ type: "CloseStream" }));
      };

      const finishFinalize = (error?: Error) => {
        stopKeepAlive();
        if (!settleFinalize) return;
        const pending = settleFinalize;
        settleFinalize = null;
        const transcript = buildTranscript();
        if (error && transcript.length === 0) {
          pending.reject(error);
        } else {
          pending.resolve(transcript);
        }
      };

      ws.on("open", () => {
        while (pendingChunks.length > 0 && ws.readyState === WebSocket.OPEN) {
          const chunk = pendingChunks.shift()!;
          lastAudioSentAt = Date.now();
          ws.send(chunk);
        }
        if (!finalizeRequested) {
          startKeepAlive();
        }
        sendFinalizeControlIfReady();
      });

      ws.on("message", (raw) => {
        let payload: DeepgramTranscriptMessage;
        try {
          const textPayload =
            typeof raw === "string"
              ? raw
              : Buffer.isBuffer(raw)
                ? raw.toString("utf8")
                : String(raw);
          payload = JSON.parse(textPayload) as DeepgramTranscriptMessage;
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
        }
      });

      ws.on("close", () => {
        closed = true;
        stopKeepAlive();
        finishFinalize(streamError ?? undefined);
      });

      ws.on("error", (err) => {
        stopKeepAlive();
        const normalized = err instanceof Error ? err : new Error(String(err));
        streamError = normalized;
        if (settleFinalize) {
          finishFinalize(normalized);
          return;
        }
        options.onError(normalized);
      });

      return {
        sendAudio(pcmChunk: Uint8Array) {
          if (closed || finalizeRequested || pcmChunk.byteLength === 0) return;
          if (ws.readyState === WebSocket.OPEN) {
            lastAudioSentAt = Date.now();
            ws.send(pcmChunk);
          } else if (ws.readyState === WebSocket.CONNECTING) {
            pendingChunks.push(pcmChunk);
          }
        },

        finalize(): Promise<string> {
          stopKeepAlive();
          if (streamError && buildTranscript().length === 0) {
            return Promise.reject(streamError);
          }
          if (closed) {
            return Promise.resolve(buildTranscript());
          }
          finalizeRequested = true;
          return new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "CloseStream" }));
              }
              finishFinalize(streamError ?? undefined);
            }, finalizeTimeoutMs);

            settleFinalize = {
              resolve(transcript) {
                clearTimeout(timer);
                resolve(transcript);
              },
              reject(error) {
                clearTimeout(timer);
                reject(error);
              },
            };

            sendFinalizeControlIfReady();
          });
        },

        close() {
          stopKeepAlive();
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
