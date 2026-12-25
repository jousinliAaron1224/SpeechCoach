import type { GatewayToClientEvent, SessionDebrief } from "@speechcoach/protocol";
import type {
  AuthenticatedUser,
  MessageAssistCache,
  SessionScenarioRecord,
  SessionStore,
  SessionTelemetry,
} from "./types.js";

export interface SessionRecorder {
  /** Feed every event sent to the client; persistence happens as a side effect. */
  observe(event: GatewayToClientEvent): void;
  /**
   * The database id of this conversation, or null when nothing has been recorded yet
   * (or the session could not be opened). Never opens a session by itself.
   */
  getSessionId(): Promise<string | null>;
  /** Flushes pending writes and marks the session completed if it ever started. */
  close(): Promise<void>;
}

export interface CreateSessionRecorderOptions {
  store: SessionStore;
  user: AuthenticatedUser;
  isChineseRescueEnabled: () => boolean;
  /** The character conversation this session records, when it started from one. */
  scenario?: SessionScenarioRecord;
  now?: () => number;
  onError?: (error: unknown) => void;
}

/**
 * Watches the gateway's outgoing event stream and writes sessions, messages, cached reply
 * audio, bubble help and cost telemetry. Storage problems are reported, never surfaced to
 * the conversation.
 */
export function createSessionRecorder(
  options: CreateSessionRecorderOptions,
): SessionRecorder {
  const {
    store,
    user,
    isChineseRescueEnabled,
    scenario,
    now = () => Date.now(),
    onError,
  } = options;

  let sessionIdPromise: Promise<string> | null = null;
  /** When the user's first utterance of this session was transcribed. */
  let sessionStartedAt: number | null = null;
  let turnCount = 0;
  let estimatedTtsChars = 0;
  let writeQueue: Promise<void> = Promise.resolve();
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
      sessionIdPromise = store.startSession({
        userId: user.userId,
        chineseRescueEnabled: isChineseRescueEnabled(),
        ...(scenario ? { scenario } : {}),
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
    audioByTurn.delete(turnId);
  };

  let storedDebrief: SessionDebrief | null = null;

  /** Bubble help already written (or being written) to its message, by kind and turn. */
  const storedAssist = new Set<string>();

  /**
   * Best effort and off the reply path: the answer already went to the client. Queued
   * behind the turn's own write, so the message row exists by the time this runs.
   */
  const storeAssist = (
    turnId: string,
    role: "user" | "assistant",
    patch: MessageAssistCache,
  ) => {
    const startedSession = sessionIdPromise;
    if (startedSession === null) return;
    const key = `${role}:${turnId}`;
    if (storedAssist.has(key)) return;
    storedAssist.add(key);
    enqueue(async () => {
      try {
        await store.mergeAssistCache({
          sessionId: await startedSession,
          turnId,
          role,
          patch,
        });
      } catch (error) {
        // Not stored: the next tap on the same bubble tries again
        storedAssist.delete(key);
        throw error;
      }
    });
  };

  return {
    observe(event) {
      switch (event.type) {
        case "transcript.final": {
          sessionStartedAt ??= now() - event.sttFinalizeMs;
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
          // The character's opening line (no user text) is not one of the user's turns
          const isOpeningLine = event.userText.length === 0;
          if (!isOpeningLine) turnCount += 1;
          if (isOpeningLine) sessionStartedAt ??= now();
          estimatedTtsChars += event.assistantText.length;
          const sessionId = ensureSession();
          const snapshot = telemetry();
          enqueue(async () => {
            await store.recordTurn({
              sessionId: await sessionId,
              userId: user.userId,
              turnId: event.turnId,
              userText: event.userText,
              // Nobody answers the user's takeaway
              assistantText: event.assistantText.length > 0 ? event.assistantText : null,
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
        case "assist.translation": {
          storeAssist(event.turnId, "assistant", { translation: event.translation });
          break;
        }
        case "assist.rewrite": {
          storeAssist(event.turnId, "user", { rewrite: event.suggestions });
          break;
        }
        case "session.debrief.ready": {
          const startedSession = sessionIdPromise;
          // The same debrief is sent again when it is asked for again
          if (startedSession === null || event.debrief === storedDebrief) break;
          storedDebrief = event.debrief;
          enqueue(async () => {
            await store.saveDebrief({
              sessionId: await startedSession,
              debrief: event.debrief,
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

    async getSessionId() {
      if (sessionIdPromise === null) return null;
      try {
        return await sessionIdPromise;
      } catch {
        return null;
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
