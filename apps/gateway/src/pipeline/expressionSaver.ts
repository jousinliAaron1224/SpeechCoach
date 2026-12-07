import {
  DEFAULT_TTS_SPEED,
  type ExpressionRegister,
  type GatewayToClientEvent,
} from "@speechcoach/protocol";
import type {
  SavedExpressionAudio,
  SavedExpressionStore,
} from "../persistence/types.js";
import type { TtsProvider, VoiceOutputOptions } from "../providers/types.js";

/** Everything a client may be shown in `expression.failed`. */
export const EXPRESSION_FAILURE_MESSAGES = {
  emptyExpression: "這句話是空的，選一句想收藏的說法再試一次。",
  tooLong: "這句話有點長，挑短一點的說法再收藏看看。",
  signInRequired: "現在還不能收藏，登入後再試一次看看。",
  sessionLimitReached: "這場對話已經收藏很多句了，先複習一下，下一場再繼續收藏吧。",
  unavailable: "收藏暫時沒有成功，稍後再試一次看看。",
} as const;

/** A saved expression is one spoken sentence; the cap also bounds what TTS is paid for. */
export const MAX_SAVED_ENGLISH_CHARS = 300;
export const MAX_SAVED_NOTE_CHARS = 300;
/**
 * Saves one connection may make. A conversation offers a few dozen sentences worth
 * keeping at most; the cap only stops a client that loops.
 */
export const DEFAULT_MAX_SAVES_PER_SESSION = 100;
export const DEFAULT_SAVE_TTS_TIMEOUT_MS = 20_000;

export interface SaveExpressionRequest {
  requestId: string;
  english: string;
  chineseNote: string;
  register?: ExpressionRegister;
  sourceTurnId?: string;
}

/** The signed-in user's collection, available once sign-in has been verified. */
export interface ExpressionSaverAccount {
  userId: string;
  store: SavedExpressionStore;
  /**
   * Database id of the conversation `turnId` belongs to, or null when the turn is not
   * a recorded turn of this connection.
   */
  resolveSourceSessionId(turnId: string): Promise<string | null>;
}

export interface CreateExpressionSaverOptions {
  tts: TtsProvider;
  /** The session's current voice; saved audio always uses normal speed. */
  getVoice: () => VoiceOutputOptions | undefined;
  /** null while nobody is signed in or no account storage is configured. */
  getAccount: () => ExpressionSaverAccount | null;
  onEvent: (event: GatewayToClientEvent) => void;
  onInternalError?: (context: {
    stage: "store" | "audio";
    error: unknown;
  }) => void;
  ttsTimeoutMs?: number;
  maxSavesPerSession?: number;
}

export interface ExpressionSaver {
  /** Always answers with exactly one event carrying `requestId`, unless closed meanwhile. */
  handleSave(request: SaveExpressionRequest): Promise<void>;
  /**
   * Nothing is sent afterwards. Saves already accepted are still written, and audio
   * already being made is still attached; resolves once that is done.
   */
  close(): Promise<void>;
}

/**
 * Adds expressions to the user's collection and caches their audio once, so replaying
 * a saved sentence never calls TTS again.
 *
 * The row is written first and the audio attached afterwards: a save is never lost to
 * a voice outage. An entry left without audio is completed the next time the same
 * sentence is saved.
 */
export function createExpressionSaver(
  options: CreateExpressionSaverOptions,
): ExpressionSaver {
  const {
    tts,
    getVoice,
    getAccount,
    onEvent,
    onInternalError,
    ttsTimeoutMs = DEFAULT_SAVE_TTS_TIMEOUT_MS,
    maxSavesPerSession = DEFAULT_MAX_SAVES_PER_SESSION,
  } = options;

  let acceptedSaves = 0;
  let closed = false;
  // One at a time, so a double tap finds the first save instead of repeating it
  let saveQueue: Promise<void> = Promise.resolve();

  const synthesize = async (english: string): Promise<SavedExpressionAudio> => {
    const abortController = new AbortController();
    // Raced rather than only signalled: a provider that ignores the signal must not
    // leave the user's save unanswered.
    const aborted = new Promise<never>((_, reject) => {
      abortController.signal.addEventListener(
        "abort",
        () => reject(abortController.signal.reason),
        { once: true },
      );
    });
    aborted.catch(() => {});
    const timer = setTimeout(
      () => abortController.abort(new Error("Saved expression audio timed out")),
      ttsTimeoutMs,
    );
    const collect = (async () => {
      const chunks: Uint8Array[] = [];
      let sampleRateHz: number | null = null;
      for await (const chunk of tts.synthesizeStream({
        text: english,
        voice: { ...getVoice(), speakingRate: DEFAULT_TTS_SPEED },
        signal: abortController.signal,
      })) {
        if (abortController.signal.aborted) break;
        sampleRateHz ??= chunk.sampleRateHz;
        chunks.push(chunk.pcmBytes);
      }
      const pcmBytes = new Uint8Array(Buffer.concat(chunks));
      if (sampleRateHz === null || pcmBytes.byteLength === 0) {
        throw new Error("Saved expression audio came back empty");
      }
      return { pcmBytes, sampleRateHz };
    })();
    collect.catch(() => {});
    try {
      return await Promise.race([collect, aborted]);
    } finally {
      clearTimeout(timer);
    }
  };

  const save = async (
    account: ExpressionSaverAccount,
    request: SaveExpressionRequest,
    english: string,
    chineseNote: string,
  ) => {
    let expression;
    try {
      const sourceSessionId = request.sourceTurnId
        ? await account.resolveSourceSessionId(request.sourceTurnId)
        : null;
      expression = await account.store.findOrCreateSavedExpression({
        userId: account.userId,
        english,
        chineseNote,
        register: request.register ?? null,
        // A turn id means nothing without its conversation, so both or neither
        sourceSessionId,
        sourceTurnId: sourceSessionId !== null ? (request.sourceTurnId ?? null) : null,
      });
    } catch (error) {
      onInternalError?.({ stage: "store", error });
      if (closed) return;
      onEvent({
        type: "expression.failed",
        requestId: request.requestId,
        message: EXPRESSION_FAILURE_MESSAGES.unavailable,
      });
      return;
    }

    // After the connection is gone, saves still waiting are kept but not spoken
    if (!expression.hasAudio && !closed) {
      try {
        const audio = await synthesize(english);
        await account.store.attachSavedExpressionAudio({
          userId: account.userId,
          expressionId: expression.id,
          audio,
        });
      } catch (error) {
        // The expression itself is saved; its audio is filled in on a later save
        onInternalError?.({ stage: "audio", error });
      }
    }

    if (closed) return;
    onEvent({
      type: "expression.saved",
      requestId: request.requestId,
      expressionId: expression.id,
    });
  };

  return {
    handleSave(request) {
      const fail = (message: string) => {
        if (closed) return;
        onEvent({ type: "expression.failed", requestId: request.requestId, message });
      };

      const english = request.english.trim();
      const chineseNote = request.chineseNote.trim();
      if (english.length === 0) {
        fail(EXPRESSION_FAILURE_MESSAGES.emptyExpression);
        return Promise.resolve();
      }
      if (
        english.length > MAX_SAVED_ENGLISH_CHARS ||
        chineseNote.length > MAX_SAVED_NOTE_CHARS
      ) {
        fail(EXPRESSION_FAILURE_MESSAGES.tooLong);
        return Promise.resolve();
      }
      const account = getAccount();
      if (!account) {
        fail(EXPRESSION_FAILURE_MESSAGES.signInRequired);
        return Promise.resolve();
      }
      if (acceptedSaves >= maxSavesPerSession) {
        fail(EXPRESSION_FAILURE_MESSAGES.sessionLimitReached);
        return Promise.resolve();
      }
      acceptedSaves += 1;

      saveQueue = saveQueue
        .then(() => save(account, request, english, chineseNote))
        .catch((error) => {
          onInternalError?.({ stage: "store", error });
        });
      return saveQueue;
    },

    close() {
      closed = true;
      return saveQueue;
    },
  };
}
