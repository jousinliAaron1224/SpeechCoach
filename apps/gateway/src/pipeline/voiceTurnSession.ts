import type { GatewayToClientEvent, VoiceErrorCode } from "@speechcoach/protocol";
import type {
  ConversationMessage,
  SttStream,
  VoiceProviders,
} from "../providers/types.js";
import { SentenceChunker } from "./sentenceChunker.js";

const DEFAULT_COACH_SYSTEM_PROMPT = [
  "You are SpeechCoach, a warm, concise, workplace-savvy English conversation partner for Mandarin speakers.",
  "Keep replies natural, spoken, and 1 to 3 short sentences so the user gets plenty of speaking turns.",
  "Never judge or label the user's English level; keep the conversation flowing naturally.",
].join(" ");

export interface CreateVoiceTurnSessionOptions {
  sessionId: string;
  providers: VoiceProviders;
  onEvent: (event: GatewayToClientEvent) => void;
  systemPrompt?: string;
  voiceId?: string;
  speakingRate?: number;
  now?: () => number;
}

export interface VoiceTurnSession {
  startTurn(input: { turnId: string; sampleRateHz: number }): Promise<void>;
  pushAudio(turnId: string, pcmChunk: Uint8Array): void;
  stopTurn(input: { turnId: string }): Promise<void>;
  cancelTurn(turnId: string): void;
  close(): Promise<void>;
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
    voiceId,
    speakingRate,
    now = () => performance.now(),
  } = options;

  const history: ConversationMessage[] = [];
  let activeTurn: ActiveTurnState | null = null;

  return {
    async startTurn({ turnId, sampleRateHz }) {
      if (activeTurn) {
        activeTurn.abortController.abort();
        activeTurn.sttStream.close();
        activeTurn = null;
      }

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
            onEvent({
              type: "turn.error",
              turnId,
              code: "STT_FAILED",
              message: error.message,
              recoverable: true,
            });
          },
        });
      } catch (err) {
        onEvent({
          type: "turn.error",
          turnId,
          code: "STT_FAILED",
          message: err instanceof Error ? err.message : "Failed to open STT stream",
          recoverable: true,
        });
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
        onEvent({
          type: "turn.error",
          turnId,
          code: "STT_FAILED",
          message: err instanceof Error ? err.message : "STT finalization failed",
          recoverable: true,
        });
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

      const candidateHistory: ConversationMessage[] = [
        ...history,
        { role: "user", content: userText },
      ];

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
      let failure: { code: VoiceErrorCode; error: unknown } | null = null;

      const wakeTtsQueue = () => {
        const wake = notifySentenceQueued;
        if (wake) {
          notifySentenceQueued = null;
          wake();
        }
      };

      const recordFailure = (code: VoiceErrorCode, error: unknown) => {
        if (failure !== null) return;
        failure = { code, error };
        turn.abortController.abort();
      };

      const enqueueSentence = (sentenceText: string) => {
        if (llmFirstSentenceAt === null) {
          llmFirstSentenceAt = now();
        }
        const index = nextSentenceIndex;
        nextSentenceIndex += 1;
        const stream = providers.tts.synthesizeStream({
          text: sentenceText,
          voiceId,
          speakingRate,
          signal: turn.abortController.signal,
        });
        const iterator = stream[Symbol.asyncIterator]();
        const firstResultPromise = iterator.next();
        // Prevent unhandled rejection if LLM fails before drainTtsTask awaits this item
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
          while (!turn.abortController.signal.aborted) {
            if (cursor < sentenceQueue.length) {
              const item = sentenceQueue[cursor]!;
              cursor += 1;
              let chunkIndex = 0;
              const first = await item.firstResultPromise;
              if (!first.done && !turn.abortController.signal.aborted) {
                emitAudioChunk(item.index, chunkIndex, item.text, first.value);
                chunkIndex += 1;
                while (!turn.abortController.signal.aborted) {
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
        for await (const delta of providers.llm.streamReply({
          systemPrompt,
          messages: candidateHistory,
          signal: turn.abortController.signal,
        })) {
          if (turn.abortController.signal.aborted) break;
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

        if (!turn.abortController.signal.aborted) {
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

      if (activeTurn?.turnId === turnId) {
        activeTurn = null;
      }

      if (turn.abortController.signal.aborted && failure === null) {
        // Explicit user cancellation via cancelTurn()
        await Promise.allSettled(sentenceQueue.map((q) => q.iterator.return?.()));
        return;
      }

      if (failure !== null) {
        await Promise.allSettled(sentenceQueue.map((q) => q.iterator.return?.()));
        const failedState = failure as { code: VoiceErrorCode; error: unknown };
        onEvent({
          type: "turn.error",
          turnId,
          code: failedState.code,
          message:
            failedState.error instanceof Error
              ? failedState.error.message
              : "Voice turn pipeline failed",
          recoverable: true,
        });
        return;
      }

      const assistantText = assistantSnapshot.trim();
      history.push(
        { role: "user", content: userText },
        { role: "assistant", content: assistantText },
      );

      const effectiveFirstTokenAt = llmFirstTokenAt ?? sttFinishedAt;
      const effectiveFirstSentenceAt = llmFirstSentenceAt ?? effectiveFirstTokenAt;
      const effectiveFirstAudioAt = ttsFirstAudioAt ?? effectiveFirstSentenceAt;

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
    },

    cancelTurn(turnId) {
      if (!activeTurn || activeTurn.turnId !== turnId) return;
      activeTurn.abortController.abort();
      activeTurn.sttStream.close();
      activeTurn = null;
    },

    async close() {
      if (activeTurn) {
        activeTurn.abortController.abort();
        activeTurn.sttStream.close();
        activeTurn = null;
      }
    },
  };
}
