import type {
  GatewayToClientEvent,
  RescueSuggestion,
  VoiceErrorCode,
} from "@speechcoach/protocol";
import type {
  ConversationMessage,
  SttStream,
  TtsAudioChunk,
  VoiceOutputOptions,
  VoiceProviders,
} from "../providers/types.js";
import {
  MIN_RESCUE_SUGGESTIONS,
  RESCUE_SYSTEM_PROMPT,
  containsChinese,
  parseRescueSuggestions,
} from "./chineseRescue.js";
import { SentenceChunker } from "./sentenceChunker.js";

const DEFAULT_COACH_SYSTEM_PROMPT = [
  "You are SpeechCoach, a warm, concise, workplace-savvy English conversation partner for Mandarin speakers.",
  "Keep replies natural, spoken, and 1 to 3 short sentences so the user gets plenty of speaking turns.",
  "Never judge or label the user's English level; keep the conversation flowing naturally.",
].join(" ");

const USER_FACING_ERROR_MESSAGES: Record<
  Extract<VoiceErrorCode, "STT_FAILED" | "LLM_FAILED" | "TTS_FAILED">,
  string
> = {
  STT_FAILED: "剛剛沒聽清楚，請再說一次。",
  LLM_FAILED: "AI 夥伴目前連線較忙，請稍後再試一次。",
  TTS_FAILED: "聲音暫時播不出來，請再試一次。",
};

export interface SessionSoftLimit {
  maxTurns: number;
  maxDurationMs: number;
}

export const DEFAULT_SESSION_SOFT_LIMIT: SessionSoftLimit = {
  maxTurns: 15,
  maxDurationMs: 12 * 60_000,
};

const SOFT_LIMIT_MESSAGE =
  "這場已經聊得很充實了，想休息的話隨時可以停下來。";

/**
 * The prompt of a character conversation (Ticket 06). Built per reply so a turn anchor
 * can be appended every time.
 */
export interface ConversationPrompt {
  /** Sent as the user message of the opening line; never shown or stored. */
  openingCue: string;
  /** When to suggest wrapping up, if not at the session's usual length. */
  softLimit?: SessionSoftLimit;
  /** For long prompts: a reasoning model could otherwise think until there is no reply left. */
  lightReasoning?: boolean;
  systemPromptFor(context: {
    /** 1 for the opening line, then one more for every reply. */
    turnNumber: number;
    /** What the learner just said; null for the opening line. */
    userText: string | null;
    /** Everything both sides said before that, oldest first. */
    said: readonly string[];
  }): string;
  /** The reply to the last `systemPromptFor` was given in full. */
  replyGiven?(): void;
}

/** What was said in this conversation, for a look back at its end. */
export interface ConversationTranscript {
  lines: ReadonlyArray<{ speaker: "learner" | "partner"; text: string }>;
  /** The learner's unscripted takeaway, once given; also the last learner line. */
  takeaway: string | null;
}

export interface CreateVoiceTurnSessionOptions {
  providers: VoiceProviders;
  onEvent: (event: GatewayToClientEvent) => void;
  systemPrompt?: string;
  voice?: VoiceOutputOptions;
  chineseRescueEnabled?: boolean;
  softLimit?: SessionSoftLimit;
  now?: () => number;
  onInternalError?: (context: {
    turnId: string;
    code: VoiceErrorCode;
    error: unknown;
  }) => void;
}

export interface VoiceTurnSession {
  startTurn(input: { turnId: string; sampleRateHz: number }): Promise<void>;
  pushAudio(turnId: string, pcmChunk: Uint8Array): void;
  stopTurn(input: { turnId: string }): Promise<void>;
  cancelTurn(turnId: string): void;
  setChineseRescueEnabled(enabled: boolean): void;
  isChineseRescueEnabled(): boolean;
  /** Changes the voice and/or speaking rate for everything synthesized from now on. */
  setVoiceOutput(change: VoiceOutputOptions): void;
  /** The voice and speaking rate currently in effect. */
  getVoiceOutput(): VoiceOutputOptions | undefined;
  /**
   * Starts a new conversation: the turn in progress and the history are dropped, and
   * every reply from now on uses `prompt` (null goes back to the default partner).
   */
  resetConversation(prompt: ConversationPrompt | null): void;
  /**
   * The AI speaks first with an empty user text, through the normal assistant stream
   * (`assistant.text.delta`, `assistant.audio.chunk`, `turn.completed`).
   */
  speakOpening(input: { turnId: string }): Promise<void>;
  /**
   * The AI says `invitation` word for word, then only listens: the user's next turn is
   * transcribed and completes with an empty reply.
   */
  startTakeaway(input: { turnId: string; invitation: string }): Promise<void>;
  getTranscript(): ConversationTranscript;
  /** Resolves once the AI is done with a line it is saying unprompted. */
  openingSettled(): Promise<void>;
  /** The conversation is under way, even if the user has not spoken in it yet. */
  noteStarted(): void;
  auditionRescueSuggestion(input: {
    requestId: string;
    turnId: string;
    suggestionIndex: number;
  }): Promise<void>;
  close(): Promise<void>;
}

interface RescueTurnState {
  turnId: string;
  suggestions: RescueSuggestion[];
  auditionAudioCache: Map<number, TtsAudioChunk[]>;
}

interface ActiveTurnState {
  turnId: string;
  sttStream: SttStream;
  abortController: AbortController;
}

export function createVoiceTurnSession(
  options: CreateVoiceTurnSessionOptions,
): VoiceTurnSession {
  const {
    providers,
    onEvent,
    systemPrompt = DEFAULT_COACH_SYSTEM_PROMPT,
    now = () => performance.now(),
    onInternalError,
  } = options;

  const history: ConversationMessage[] = [];
  let conversationPrompt: ConversationPrompt | null = null;
  /** Replies the AI has given in this conversation, the opening line included. */
  let assistantReplyCount = 0;
  let transcript: Array<ConversationTranscript["lines"][number]> = [];
  let takeaway: string | null = null;
  /** The next turn the user finishes is their takeaway. */
  let awaitingTakeaway = false;
  let activeTurn: ActiveTurnState | null = null;
  let voice: VoiceOutputOptions | undefined = options.voice;
  let chineseRescueEnabled = options.chineseRescueEnabled ?? false;
  let latestRescueTurn: RescueTurnState | null = null;
  let auditionAbortController: AbortController | null = null;
  const defaultSoftLimit = options.softLimit ?? DEFAULT_SESSION_SOFT_LIMIT;
  let completedTurnCount = 0;
  let firstTurnStartedAt: number | null = null;
  let softLimitNotified = false;
  let opening: { turnId: string; abortController: AbortController; done: Promise<void> } | null =
    null;

  const systemPromptFor = (userText: string | null) =>
    conversationPrompt
      ? conversationPrompt.systemPromptFor({
          turnNumber: assistantReplyCount + 1,
          userText,
          said: transcript.map((line) => line.text),
        })
      : systemPrompt;

  const notifySoftLimitIfReached = () => {
    if (softLimitNotified || firstTurnStartedAt === null) return;
    const softLimit = conversationPrompt?.softLimit ?? defaultSoftLimit;
    const reason =
      completedTurnCount >= softLimit.maxTurns
        ? "turns"
        : now() - firstTurnStartedAt >= softLimit.maxDurationMs
          ? "duration"
          : null;
    if (reason === null) return;
    softLimitNotified = true;
    onEvent({ type: "session.soft_limit", reason, message: SOFT_LIMIT_MESSAGE });
  };

  const stopAudition = () => {
    auditionAbortController?.abort();
    auditionAbortController = null;
  };

  const teardownActiveTurn = () => {
    if (!activeTurn) return;
    activeTurn.abortController.abort();
    activeTurn.sttStream.close();
    activeTurn = null;
  };

  const abortOpening = () => {
    opening?.abortController.abort();
    opening = null;
  };

  const emitRecoverableFailure = (
    turnId: string,
    code: "STT_FAILED" | "LLM_FAILED" | "TTS_FAILED",
    error: unknown,
  ) => {
    onInternalError?.({ turnId, code, error });
    onEvent({
      type: "turn.error",
      turnId,
      code,
      message: USER_FACING_ERROR_MESSAGES[code],
      recoverable: true,
    });
  };

  type ReplyOutcome =
    | {
        status: "completed";
        assistantText: string;
        llmFirstTokenAt: number | null;
        llmFirstSentenceAt: number | null;
        ttsFirstAudioAt: number | null;
      }
    | { status: "aborted" }
    | { status: "failed"; code: "LLM_FAILED" | "TTS_FAILED"; error: unknown };

  /** Streams one AI reply as text deltas and sentence-by-sentence audio. */
  const streamAssistantReply = async (input: {
    turnId: string;
    /** Opens the text of the reply: the model's answer, or a fixed line. */
    openText: (signal: AbortSignal) => AsyncIterable<string>;
    abortController: AbortController;
  }): Promise<ReplyOutcome> => {
    const { turnId, abortController } = input;
    const chunker = new SentenceChunker();
    let assistantSnapshot = "";
    let llmFirstTokenAt: number | null = null;
    let llmFirstSentenceAt: number | null = null;
    let ttsFirstAudioAt: number | null = null;

    interface QueuedSentenceTts {
      index: number;
      text: string;
      iterator: AsyncIterator<{ pcmBytes: Uint8Array; sampleRateHz: number }>;
      firstResultPromise: Promise<IteratorResult<{ pcmBytes: Uint8Array; sampleRateHz: number }>>;
    }

    const sentenceQueue: QueuedSentenceTts[] = [];
    let nextSentenceIndex = 0;
    let notifySentenceQueued: (() => void) | null = null;
    let llmFinished = false;
    let failure: {
      code: "LLM_FAILED" | "TTS_FAILED";
      error: unknown;
    } | null = null;

    const wakeTtsQueue = () => {
      const wake = notifySentenceQueued;
      if (wake) {
        notifySentenceQueued = null;
        wake();
      }
    };

    const recordFailure = (
      code: "LLM_FAILED" | "TTS_FAILED",
      error: unknown,
    ) => {
      if (failure !== null) return;
      failure = { code, error };
      abortController.abort();
    };

    const enqueueSentence = (sentenceText: string) => {
      if (llmFirstSentenceAt === null) {
        llmFirstSentenceAt = now();
      }
      const index = nextSentenceIndex;
      nextSentenceIndex += 1;
      const stream = providers.tts.synthesizeStream({
        text: sentenceText,
        voice,
        signal: abortController.signal,
      });
      const iterator = stream[Symbol.asyncIterator]();
      const firstResultPromise = iterator.next();
      firstResultPromise.catch(() => {});
      sentenceQueue.push({ index, text: sentenceText, iterator, firstResultPromise });
      wakeTtsQueue();
    };

    const emitAudioChunk = (
      sentenceIndex: number,
      chunkIndex: number,
      sentenceText: string,
      audioChunk: { pcmBytes: Uint8Array; sampleRateHz: number },
    ) => {
      if (ttsFirstAudioAt === null) {
        ttsFirstAudioAt = now();
      }
      onEvent({
        type: "assistant.audio.chunk",
        turnId,
        sentenceIndex,
        chunkIndex,
        pcmBase64: Buffer.from(audioChunk.pcmBytes).toString("base64"),
        sampleRateHz: audioChunk.sampleRateHz,
        text: sentenceText,
      });
    };

    const drainTtsTask = (async () => {
      try {
        let cursor = 0;
        while (!abortController.signal.aborted) {
          if (cursor < sentenceQueue.length) {
            const item = sentenceQueue[cursor]!;
            cursor += 1;
            let chunkIndex = 0;
            const first = await item.firstResultPromise;
            if (!first.done && !abortController.signal.aborted) {
              emitAudioChunk(item.index, chunkIndex, item.text, first.value);
              chunkIndex += 1;
              while (!abortController.signal.aborted) {
                const next = await item.iterator.next();
                if (next.done) break;
                emitAudioChunk(item.index, chunkIndex, item.text, next.value);
                chunkIndex += 1;
              }
            }
            continue;
          }
          if (llmFinished) {
            break;
          }
          await new Promise<void>((resolve) => {
            notifySentenceQueued = resolve;
          });
          notifySentenceQueued = null;
        }
      } catch (err) {
        recordFailure("TTS_FAILED", err);
      }
    })();

    try {
      for await (const delta of input.openText(abortController.signal)) {
        if (abortController.signal.aborted) break;
        if (delta.length === 0) continue;
        if (llmFirstTokenAt === null) {
          llmFirstTokenAt = now();
        }
        assistantSnapshot += delta;
        onEvent({
          type: "assistant.text.delta",
          turnId,
          delta,
          snapshot: assistantSnapshot,
        });

        for (const sentence of chunker.push(delta)) {
          enqueueSentence(sentence);
        }
      }

      if (!abortController.signal.aborted && assistantSnapshot.trim().length === 0) {
        throw new Error("The model gave an empty reply");
      }
      if (!abortController.signal.aborted) {
        const trailingSentence = chunker.flush();
        if (trailingSentence !== null) {
          enqueueSentence(trailingSentence);
        }
      }
    } catch (err) {
      recordFailure("LLM_FAILED", err);
    } finally {
      llmFinished = true;
      wakeTtsQueue();
    }

    await drainTtsTask;

    if (abortController.signal.aborted && failure === null) {
      await Promise.allSettled(sentenceQueue.map((q) => q.iterator.return?.()));
      return { status: "aborted" };
    }

    if (failure !== null) {
      await Promise.allSettled(sentenceQueue.map((q) => q.iterator.return?.()));
      const failedState = failure as {
        code: "LLM_FAILED" | "TTS_FAILED";
        error: unknown;
      };
      return { status: "failed", code: failedState.code, error: failedState.error };
    }

    return {
      status: "completed",
      assistantText: assistantSnapshot.trim(),
      llmFirstTokenAt,
      llmFirstSentenceAt,
      ttsFirstAudioAt,
    };
  };

  /** The AI speaks with nothing said by the user: the opening line, or a fixed invitation. */
  const speakUnprompted = async (input: {
    turnId: string;
    /** Stands for the user's side in the history, so the model sees a well-formed conversation. */
    cue: string;
    openText: (signal: AbortSignal) => AsyncIterable<string>;
    onGiven?: () => void;
  }): Promise<void> => {
    const { turnId, cue } = input;
    abortOpening();
    const abortController = new AbortController();
    let finish: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const current = { turnId, abortController, done };
    opening = current;
    const startedAt = now();
    try {
      const outcome = await streamAssistantReply({
        turnId,
        openText: input.openText,
        abortController,
      });
      if (outcome.status === "aborted") return;
      if (outcome.status === "failed") {
        emitRecoverableFailure(turnId, outcome.code, outcome.error);
        return;
      }
      const { assistantText } = outcome;
      history.push(
        { role: "user", content: cue },
        { role: "assistant", content: assistantText },
      );
      transcript.push({ speaker: "partner", text: assistantText });
      assistantReplyCount += 1;
      input.onGiven?.();
      const firstTokenAt = outcome.llmFirstTokenAt ?? startedAt;
      const firstSentenceAt = outcome.llmFirstSentenceAt ?? firstTokenAt;
      const firstAudioAt = outcome.ttsFirstAudioAt ?? firstSentenceAt;
      onEvent({
        type: "turn.completed",
        turnId,
        userText: "",
        assistantText,
        metrics: {
          sttFinalizeMs: 0,
          llmFirstTokenMs: Math.max(0, Math.round(firstTokenAt - startedAt)),
          llmFirstSentenceMs: Math.max(0, Math.round(firstSentenceAt - startedAt)),
          ttsFirstAudioMs: Math.max(0, Math.round(firstAudioAt - firstSentenceAt)),
          gatewayTtfaMs: Math.max(0, Math.round(firstAudioAt - startedAt)),
        },
      });
    } finally {
      if (opening === current) opening = null;
      finish();
    }
  };

  return {
    async startTurn({ turnId, sampleRateHz }) {
      teardownActiveTurn();
      stopAudition();
      firstTurnStartedAt ??= now();

      const abortController = new AbortController();
      let sttStream: SttStream;
      try {
        sttStream = await providers.stt.openStream({
          sampleRateHz,
          onInterimTranscript(previewText) {
            if (activeTurn?.turnId !== turnId) return;
            if (previewText.trim().length === 0) return;
            onEvent({
              type: "transcript.interim",
              turnId,
              text: previewText,
            });
          },
          onError(error) {
            if (activeTurn?.turnId !== turnId) return;
            emitRecoverableFailure(turnId, "STT_FAILED", error);
          },
        });
      } catch (err) {
        emitRecoverableFailure(turnId, "STT_FAILED", err);
        return;
      }

      activeTurn = {
        turnId,
        sttStream,
        abortController,
      };
    },

    pushAudio(turnId, pcmChunk) {
      if (!activeTurn || activeTurn.turnId !== turnId) return;
      activeTurn.sttStream.sendAudio(pcmChunk);
    },

    async stopTurn({ turnId }) {
      if (!activeTurn || activeTurn.turnId !== turnId) return;

      const turn = activeTurn;
      const stopStartedAt = now();

      let rawUserText: string;
      try {
        rawUserText = await turn.sttStream.finalize();
      } catch (err) {
        turn.sttStream.close();
        if (activeTurn?.turnId === turnId) {
          activeTurn = null;
        }
        emitRecoverableFailure(turnId, "STT_FAILED", err);
        return;
      }

      turn.sttStream.close();
      const sttFinishedAt = now();
      const sttFinalizeMs = Math.max(0, Math.round(sttFinishedAt - stopStartedAt));
      const userText = rawUserText.trim();

      if (userText.length === 0) {
        if (activeTurn?.turnId === turnId) {
          activeTurn = null;
        }
        onEvent({
          type: "turn.error",
          turnId,
          code: "EMPTY_SPEECH",
          message: "未偵測到語音內容，請再試一次。",
          recoverable: true,
        });
        return;
      }

      onEvent({
        type: "transcript.final",
        turnId,
        text: userText,
        sttFinalizeMs,
      });

      // The character's opening line belongs before the user's first answer
      if (opening) await opening.done;
      if (turn.abortController.signal.aborted) {
        if (activeTurn?.turnId === turnId) activeTurn = null;
        return;
      }

      if (awaitingTakeaway) {
        awaitingTakeaway = false;
        takeaway = userText;
        if (activeTurn?.turnId === turnId) activeTurn = null;
        transcript.push({ speaker: "learner", text: userText });
        onEvent({
          type: "turn.completed",
          turnId,
          userText,
          assistantText: "",
          metrics: {
            sttFinalizeMs,
            llmFirstTokenMs: 0,
            llmFirstSentenceMs: 0,
            ttsFirstAudioMs: 0,
            gatewayTtfaMs: 0,
          },
        });
        return;
      }

      const candidateHistory: ConversationMessage[] = [
        ...history,
        { role: "user", content: userText },
      ];

      if (chineseRescueEnabled && containsChinese(userText)) {
        let rawSuggestions = "";
        let rescueError: unknown = null;
        try {
          for await (const delta of providers.llm.streamReply({
            systemPrompt: RESCUE_SYSTEM_PROMPT,
            messages: candidateHistory,
            signal: turn.abortController.signal,
          })) {
            if (turn.abortController.signal.aborted) break;
            rawSuggestions += delta;
          }
        } catch (err) {
          rescueError = err;
        }

        if (activeTurn?.turnId === turnId) {
          activeTurn = null;
        }
        if (turn.abortController.signal.aborted) return;

        const suggestions =
          rescueError === null ? parseRescueSuggestions(rawSuggestions) : [];
        if (suggestions.length < MIN_RESCUE_SUGGESTIONS) {
          emitRecoverableFailure(
            turnId,
            "LLM_FAILED",
            rescueError ??
              new Error("Rescue suggestions could not be parsed from LLM output"),
          );
          return;
        }

        // Rescue Turn: the main story (history) is intentionally not advanced.
        latestRescueTurn = {
          turnId,
          suggestions,
          auditionAudioCache: new Map(),
        };
        onEvent({
          type: "rescue.suggestions",
          turnId,
          userText,
          suggestions,
        });
        notifySoftLimitIfReached();
        return;
      }

      const outcome = await streamAssistantReply({
        turnId,
        openText: (signal) =>
          providers.llm.streamReply({
            systemPrompt: systemPromptFor(userText),
            lightReasoning: conversationPrompt?.lightReasoning,
            messages: candidateHistory,
            signal,
          }),
        abortController: turn.abortController,
      });

      if (activeTurn?.turnId === turnId) {
        activeTurn = null;
      }

      if (outcome.status === "aborted") return;
      if (outcome.status === "failed") {
        emitRecoverableFailure(turnId, outcome.code, outcome.error);
        return;
      }

      const { assistantText } = outcome;
      history.push(
        { role: "user", content: userText },
        { role: "assistant", content: assistantText },
      );
      transcript.push(
        { speaker: "learner", text: userText },
        { speaker: "partner", text: assistantText },
      );
      assistantReplyCount += 1;
      conversationPrompt?.replyGiven?.();

      const effectiveFirstTokenAt = outcome.llmFirstTokenAt ?? sttFinishedAt;
      const effectiveFirstSentenceAt = outcome.llmFirstSentenceAt ?? effectiveFirstTokenAt;
      const effectiveFirstAudioAt = outcome.ttsFirstAudioAt ?? effectiveFirstSentenceAt;

      onEvent({
        type: "turn.completed",
        turnId,
        userText,
        assistantText,
        metrics: {
          sttFinalizeMs,
          llmFirstTokenMs: Math.max(0, Math.round(effectiveFirstTokenAt - sttFinishedAt)),
          llmFirstSentenceMs: Math.max(0, Math.round(effectiveFirstSentenceAt - sttFinishedAt)),
          ttsFirstAudioMs: Math.max(0, Math.round(effectiveFirstAudioAt - effectiveFirstSentenceAt)),
          gatewayTtfaMs: Math.max(0, Math.round(effectiveFirstAudioAt - stopStartedAt)),
        },
      });

      completedTurnCount += 1;
      notifySoftLimitIfReached();
    },

    cancelTurn(turnId) {
      if (opening?.turnId === turnId) {
        abortOpening();
        return;
      }
      if (!activeTurn || activeTurn.turnId !== turnId) return;
      teardownActiveTurn();
    },

    setChineseRescueEnabled(enabled) {
      chineseRescueEnabled = enabled;
    },

    isChineseRescueEnabled() {
      return chineseRescueEnabled;
    },

    setVoiceOutput(change) {
      voice = { ...voice, ...change };
      // Cached previews were synthesized with the previous voice settings
      latestRescueTurn?.auditionAudioCache.clear();
    },

    getVoiceOutput() {
      return voice;
    },

    resetConversation(prompt) {
      teardownActiveTurn();
      stopAudition();
      abortOpening();
      history.length = 0;
      transcript = [];
      takeaway = null;
      awaitingTakeaway = false;
      conversationPrompt = prompt;
      assistantReplyCount = 0;
      latestRescueTurn = null;
      completedTurnCount = 0;
      firstTurnStartedAt = null;
      softLimitNotified = false;
    },

    speakOpening({ turnId }) {
      const cue = conversationPrompt?.openingCue ?? "[Start the conversation.]";
      return speakUnprompted({
        turnId,
        cue,
        openText: (signal) =>
          providers.llm.streamReply({
            systemPrompt: systemPromptFor(null),
            lightReasoning: conversationPrompt?.lightReasoning,
            messages: [...history, { role: "user", content: cue }],
            signal,
          }),
        onGiven: () => conversationPrompt?.replyGiven?.(),
      });
    },

    startTakeaway({ turnId, invitation }) {
      teardownActiveTurn();
      stopAudition();
      awaitingTakeaway = true;
      takeaway = null;
      return speakUnprompted({
        turnId,
        cue: "[The learner is ready to sum up the conversation.]",
        async *openText() {
          yield invitation;
        },
      });
    },

    async openingSettled() {
      await opening?.done;
    },

    noteStarted() {
      firstTurnStartedAt ??= now();
    },

    getTranscript() {
      return { lines: [...transcript], takeaway };
    },

    async auditionRescueSuggestion({ requestId, turnId, suggestionIndex }) {
      // Every request is answered with rescue.audio.completed (unless a newer
      // audition or turn superseded it), so the client never waits forever.
      const rescueTurn = latestRescueTurn;
      const suggestion =
        rescueTurn?.turnId === turnId
          ? rescueTurn.suggestions[suggestionIndex]
          : undefined;
      if (!rescueTurn || !suggestion) {
        onEvent({ type: "rescue.audio.completed", requestId });
        return;
      }

      stopAudition();
      const abortController = new AbortController();
      auditionAbortController = abortController;

      const emitChunk = (chunkIndex: number, chunk: TtsAudioChunk) => {
        onEvent({
          type: "rescue.audio.chunk",
          requestId,
          chunkIndex,
          pcmBase64: Buffer.from(chunk.pcmBytes).toString("base64"),
          sampleRateHz: chunk.sampleRateHz,
        });
      };

      const cached = rescueTurn.auditionAudioCache.get(suggestionIndex);
      if (cached) {
        cached.forEach((chunk, chunkIndex) => emitChunk(chunkIndex, chunk));
      } else {
        const synthesized: TtsAudioChunk[] = [];
        try {
          for await (const chunk of providers.tts.synthesizeStream({
            text: suggestion.english,
            voice,
            signal: abortController.signal,
          })) {
            if (abortController.signal.aborted) return;
            synthesized.push(chunk);
          }
        } catch (err) {
          if (abortController.signal.aborted) return;
          // A failed preview is not a failed turn: finish quietly, cache nothing.
          onInternalError?.({ turnId, code: "TTS_FAILED", error: err });
          synthesized.length = 0;
        }
        if (abortController.signal.aborted) return;
        if (synthesized.length > 0) {
          const totalBytes = synthesized.reduce(
            (sum, c) => sum + c.pcmBytes.byteLength,
            0,
          );
          const mergedPcm = new Uint8Array(totalBytes);
          let offset = 0;
          for (const c of synthesized) {
            mergedPcm.set(c.pcmBytes, offset);
            offset += c.pcmBytes.byteLength;
          }
          const mergedChunk: TtsAudioChunk = {
            pcmBytes: mergedPcm,
            sampleRateHz: synthesized[0]!.sampleRateHz,
          };
          emitChunk(0, mergedChunk);
          rescueTurn.auditionAudioCache.set(suggestionIndex, [mergedChunk]);
        }
      }

      if (auditionAbortController === abortController) {
        auditionAbortController = null;
      }
      onEvent({ type: "rescue.audio.completed", requestId });
    },

    async close() {
      teardownActiveTurn();
      stopAudition();
      abortOpening();
    },
  };
}
