import type { GatewayToClientEvent } from "@speechcoach/protocol";
import type {
  AuthenticatedUser,
  SessionStore,
  SessionTelemetry,
} from "./types.js";

export interface SessionRecorder {
  /** Feed every event sent to the client; persistence happens as a side effect. */
  observe(event: GatewayToClientEvent): void;
  /** Flushes pending writes and marks the session completed if it ever started. */
  close(): Promise<void>;
}

export interface CreateSessionRecorderOptions {
  store: SessionStore;
  user: AuthenticatedUser;
  isChineseRescueEnabled: () => boolean;
  now?: () => number;
  onError?: (error: unknown) => void;
}

/**
 * Watches the gateway's outgoing event stream and writes sessions, messages, cached reply
 * audio and cost telemetry. Storage problems are reported, never surfaced to the conversation.
 */
export function createSessionRecorder(
  options: CreateSessionRecorderOptions,
): SessionRecorder {
  const { store, user, isChineseRescueEnabled, now = () => Date.now(), onError } = options;

  let sessionIdPromise: Promise<string> | null = null;
  let sessionStartedAt: number | null = null;
  let turnCount = 0;
  let estimatedTtsChars = 0;
  let writeQueue: Promise<void> = Promise.resolve();
  const userTextByTurn = new Map<string, string>();
  const audioByTurn = new Map<string, { chunks: Uint8Array[]; sampleRateHz: number }>();

  const telemetry = (): SessionTelemetry => ({
    durationSeconds:
      sessionStartedAt === null
        ? 0
        : Math.max(0, Math.round((now() - sessionStartedAt) / 1000)),
    turnCount,
    estimatedTtsChars,
  });

  const ensureSession = (): Promise<string> => {
    if (sessionIdPromise === null) {
      sessionStartedAt = now();
      sessionIdPromise = store.startSession({
        userId: user.userId,
        chineseRescueEnabled: isChineseRescueEnabled(),
      });
      // A failed start is retried by the next turn
      sessionIdPromise.catch(() => {
        sessionIdPromise = null;
      });
    }
    return sessionIdPromise;
  };

  const enqueue = (write: () => Promise<void>) => {
    writeQueue = writeQueue.then(write).catch((error) => {
      onError?.(error);
    });
  };

  const takeAudio = (turnId: string) => {
    const audio = audioByTurn.get(turnId);
    audioByTurn.delete(turnId);
    if (!audio || audio.chunks.length === 0) return null;
    return {
      pcmBytes: new Uint8Array(Buffer.concat(audio.chunks)),
      sampleRateHz: audio.sampleRateHz,
    };
  };

  const forgetTurn = (turnId: string) => {
    userTextByTurn.delete(turnId);
    audioByTurn.delete(turnId);
  };

  return {
    observe(event) {
      switch (event.type) {
        case "transcript.final": {
          userTextByTurn.set(event.turnId, event.text);
          break;
        }
        case "assistant.audio.chunk": {
          const audio = audioByTurn.get(event.turnId) ?? {
            chunks: [],
            sampleRateHz: event.sampleRateHz,
          };
          audio.chunks.push(Buffer.from(event.pcmBase64, "base64"));
          audioByTurn.set(event.turnId, audio);
          break;
        }
        case "turn.completed": {
          const assistantAudio = takeAudio(event.turnId);
          forgetTurn(event.turnId);
          turnCount += 1;
          estimatedTtsChars += event.assistantText.length;
          const sessionId = ensureSession();
          const snapshot = telemetry();
          enqueue(async () => {
            await store.recordTurn({
              sessionId: await sessionId,
              userId: user.userId,
              turnId: event.turnId,
              userText: event.userText,
              assistantText: event.assistantText,
              isRescueTurn: false,
              assistantAudio,
              telemetry: snapshot,
            });
          });
          break;
        }
        case "rescue.suggestions": {
          forgetTurn(event.turnId);
          const sessionId = ensureSession();
          const snapshot = telemetry();
          enqueue(async () => {
            await store.recordTurn({
              sessionId: await sessionId,
              userId: user.userId,
              turnId: event.turnId,
              userText: event.userText,
              assistantText: null,
              isRescueTurn: true,
              assistantAudio: null,
              telemetry: snapshot,
            });
          });
          break;
        }
        case "turn.error": {
          if (event.turnId) forgetTurn(event.turnId);
          break;
        }
        default:
          break;
      }
    },

    async close() {
      const startedSession = sessionIdPromise;
      if (startedSession !== null) {
        const finalTelemetry = telemetry();
        enqueue(async () => {
          await store.completeSession({
            sessionId: await startedSession,
            telemetry: finalTelemetry,
          });
        });
      }
      await writeQueue;
    },
  };
}
