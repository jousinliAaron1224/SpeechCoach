import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import { attachGatewayConnection } from "../../src/gatewayServer.js";
import {
  createActiveStreamRegistry,
  createFixedWindowRateLimiter,
  type GatewayGuardrails,
} from "../../src/guardrails.js";
import { createMemoryScenarioStore } from "../../src/persistence/memoryScenarioStore.js";
import type {
  AuthenticatedUser,
  GatewayPersistence,
  NewSavedExpression,
  RecordedTurn,
  SavedExpressionAudio,
  SessionScenarioRecord,
  SessionStore,
  SessionTelemetry,
} from "../../src/persistence/types.js";
import type {
  LlmStreamInput,
  TtsAudioChunk,
  TtsSynthesizeInput,
  VoiceProviders,
} from "../../src/providers/types.js";

export const RESCUE_LINES = [
  "Could we push it back a week? ||| 可以延後一週嗎",
  "I'd like to delay the launch. ||| 我想延後上線",
].join("\n");

export const ANON: AuthenticatedUser = { userId: "user-anon", isAnonymous: true };
export const MEMBER: AuthenticatedUser = { userId: "user-member", isAnonymous: false };

export interface FakeSavedExpressionRow extends NewSavedExpression {
  id: string;
  audio: { pcm: number[]; sampleRateHz: number } | null;
}

/** In-memory stand-in for the Supabase adapter, with switches to make storage fail. */
export function createFakePersistence(users: Record<string, AuthenticatedUser>) {
  const startedSessions: Array<{
    userId: string;
    chineseRescueEnabled: boolean;
    scenario?: SessionScenarioRecord;
  }> = [];
  // Custom characters behave like the in-memory store; recent daily-life characters come
  // from the recorded sessions, as they do from the sessions table.
  const customCharacters = createMemoryScenarioStore();
  let failScenarioStore = false;
  const recordedTurns: RecordedTurn[] = [];
  const completedSessions: Array<{ sessionId: string; telemetry: SessionTelemetry }> = [];
  const savedDebriefs: Array<Parameters<SessionStore["saveDebrief"]>[0]> = [];
  const assistCacheWrites: Array<Parameters<SessionStore["mergeAssistCache"]>[0]> = [];
  const savedExpressions: FakeSavedExpressionRow[] = [];
  let failWrites = false;
  let failAudioUploads = false;
  const persistence: GatewayPersistence = {
    scenarios: {
      async listRecentLifeCharacterIds(userId, limit) {
        if (failScenarioStore) throw new Error("database unavailable");
        return startedSessions
          .filter((s) => s.userId === userId && s.scenario?.personaId === "daily_life")
          .map((s) => s.scenario!.scenarioKey!)
          .reverse()
          .slice(0, limit);
      },
      async listCustomCharacters(userId) {
        if (failScenarioStore) throw new Error("database unavailable");
        return customCharacters.listCustomCharacters(userId);
      },
      async getCustomCharacter(userId, characterId) {
        if (failScenarioStore) throw new Error("database unavailable");
        return customCharacters.getCustomCharacter(userId, characterId);
      },
      async saveCustomCharacter(input) {
        if (failScenarioStore) throw new Error("database unavailable");
        return customCharacters.saveCustomCharacter(input);
      },
    },
    auth: {
      async verifyAccessToken(token) {
        return users[token] ?? null;
      },
    },
    store: {
      async startSession(input) {
        if (failWrites) throw new Error("database unavailable");
        startedSessions.push(input);
        return `db-session-${startedSessions.length}`;
      },
      async recordTurn(turn) {
        if (failWrites) throw new Error("database unavailable");
        recordedTurns.push(turn);
      },
      async completeSession(input) {
        completedSessions.push(input);
      },
      async mergeAssistCache(input) {
        if (failWrites) throw new Error("database unavailable");
        assistCacheWrites.push(input);
      },
      async saveDebrief(input) {
        if (failWrites) throw new Error("database unavailable");
        savedDebriefs.push(input);
      },
    },
    expressions: {
      async findOrCreateSavedExpression(input) {
        if (failWrites) throw new Error("database unavailable");
        const existing = savedExpressions.find(
          (row) => row.userId === input.userId && row.english === input.english,
        );
        if (existing) return { id: existing.id, hasAudio: existing.audio !== null };
        const row: FakeSavedExpressionRow = {
          ...input,
          id: `expression-${savedExpressions.length + 1}`,
          audio: null,
        };
        savedExpressions.push(row);
        return { id: row.id, hasAudio: false };
      },
      async attachSavedExpressionAudio(input: {
        userId: string;
        expressionId: string;
        audio: SavedExpressionAudio;
      }) {
        if (failWrites || failAudioUploads) throw new Error("storage unavailable");
        const row = savedExpressions.find(
          (candidate) =>
            candidate.id === input.expressionId && candidate.userId === input.userId,
        );
        if (!row) throw new Error("no such saved expression");
        row.audio = {
          pcm: [...input.audio.pcmBytes],
          sampleRateHz: input.audio.sampleRateHz,
        };
      },
    },
  };
  return {
    persistence,
    startedSessions,
    recordedTurns,
    completedSessions,
    assistCacheWrites,
    savedDebriefs,
    savedExpressions,
    setFailWrites(value: boolean) {
      failWrites = value;
    },
    setFailAudioUploads(value: boolean) {
      failAudioUploads = value;
    },
    setFailScenarioStore(value: boolean) {
      failScenarioStore = value;
    },
  };
}

export function guardrails(anonymousLimit = 100): GatewayGuardrails {
  return {
    streams: createActiveStreamRegistry(),
    anonymousSessionStarts: createFixedWindowRateLimiter({
      limit: anonymousLimit,
      windowMs: 60 * 60_000,
    }),
  };
}

/**
 * Drives one gateway connection the way the app does: client messages in, events out.
 * Speech-to-text, the AI partner and the voice are scripted fakes; `llm` and `tts` hooks
 * may take over individual calls by returning a stream (return undefined to fall through).
 */
export function createClient(options: {
  persistence?: GatewayPersistence;
  guardrails?: GatewayGuardrails;
  transcripts?: string[];
  deviceKey?: string;
  scenarioRandom?: () => number;
  localScenarios?: ReturnType<typeof createMemoryScenarioStore>;
  llm?: (input: LlmStreamInput) => AsyncIterable<string> | undefined;
  tts?: (input: TtsSynthesizeInput) => AsyncIterable<TtsAudioChunk> | undefined;
}) {
  const transcripts = [...(options.transcripts ?? [])];
  const received: GatewayToClientEvent[] = [];
  const llmCalls: Array<
    Pick<LlmStreamInput, "systemPrompt" | "messages" | "responseFormat">
  > = [];
  const ttsInputs: TtsSynthesizeInput[] = [];
  const waiters = new Set<() => void>();
  let connectionClosed = false;

  const providers: VoiceProviders = {
    stt: {
      async openStream() {
        const text = transcripts.shift() ?? "Here is my update.";
        return {
          sendAudio() {},
          async finalize() {
            return text;
          },
          close() {},
        };
      },
    },
    llm: {
      async *streamReply(input) {
        llmCalls.push({
          systemPrompt: input.systemPrompt,
          messages: [...input.messages],
          ...(input.responseFormat ? { responseFormat: input.responseFormat } : {}),
        });
        const scripted = options.llm?.(input);
        if (scripted) {
          yield* scripted;
          return;
        }
        if (/[一-鿿]/.test(input.messages.at(-1)?.content ?? "")) {
          yield RESCUE_LINES;
          return;
        }
        yield "Thanks. ";
        yield "What comes next?";
      },
    },
    tts: {
      async *synthesizeStream(input) {
        ttsInputs.push(input);
        const scripted = options.tts?.(input);
        if (scripted) {
          yield* scripted;
          return;
        }
        yield { pcmBytes: new Uint8Array([1, 2, 3, 4]), sampleRateHz: 24_000 };
        yield { pcmBytes: new Uint8Array([5, 6]), sampleRateHz: 24_000 };
      },
    },
  };

  const connection = attachGatewayConnection({
    region: "ap-northeast-1",
    providerMode: "mock",
    providers,
    persistence: options.persistence,
    guardrails: options.guardrails,
    deviceKey: options.deviceKey,
    scenarioRandom: options.scenarioRandom,
    localScenarios: options.localScenarios,
    send(serialized) {
      received.push(JSON.parse(serialized) as GatewayToClientEvent);
      for (const wake of [...waiters]) wake();
    },
    closeConnection() {
      connectionClosed = true;
    },
  });

  const send = (msg: ClientToGatewayMessage) =>
    connection.handleMessage(JSON.stringify(msg), false);

  const waitFor = async (
    predicate: (event: GatewayToClientEvent) => boolean,
  ): Promise<GatewayToClientEvent> => {
    for (;;) {
      const hit = received.find(predicate);
      if (hit) return hit;
      await new Promise<void>((resolve) => {
        const wake = () => {
          waiters.delete(wake);
          resolve();
        };
        waiters.add(wake);
      });
    }
  };

  let turnSeq = 0;
  return {
    connection,
    received,
    llmCalls,
    ttsInputs,
    send,
    /** Sends a raw payload, for messages the typed protocol would not allow. */
    sendRaw(payload: unknown) {
      connection.handleMessage(JSON.stringify(payload), false);
    },
    waitFor,
    isConnectionClosed: () => connectionClosed,
    async speakTurn(thread?: "main" | "brainstorm") {
      turnSeq += 1;
      const turnId = `t${turnSeq}`;
      send({
        type: "turn.start",
        turnId,
        mode: "tap",
        sampleRateHz: 16_000,
        ...(thread ? { thread } : {}),
      });
      send({ type: "turn.stop", turnId });
      await waitFor(
        (e) =>
          (e.type === "turn.completed" || e.type === "rescue.suggestions") &&
          e.turnId === turnId,
      );
      return turnId;
    },
  };
}
