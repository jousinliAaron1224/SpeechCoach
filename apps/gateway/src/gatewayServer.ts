import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import type {
  ClientToGatewayMessage,
  ConversationThread,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import {
  isExpressionRegister,
  isTtsSpeed,
  isVoiceId,
  voiceGenderOf,
  type SessionPreferences,
} from "@speechcoach/protocol";
import {
  createMemoryScenarioStore,
  type MemoryScenarioStore,
} from "./persistence/memoryScenarioStore.js";
import type { GatewayGuardrails } from "./guardrails.js";
import { voiceIdFor } from "./personas/index.js";
import {
  createSessionRecorder,
  type SessionRecorder,
} from "./persistence/sessionRecorder.js";
import type {
  AuthenticatedUser,
  GatewayPersistence,
} from "./persistence/types.js";
import { createBubbleAssist } from "./pipeline/bubbleAssist.js";
import { createExpressionSaver } from "./pipeline/expressionSaver.js";
import { DEBRIEF_FAILURE_MESSAGES, createSessionDebrief } from "./pipeline/sessionDebrief.js";
import { createTurnMemory } from "./pipeline/turnMemory.js";
import { createVoiceTurnSession, type VoiceTurnSession } from "./pipeline/voiceTurnSession.js";
import type { VoiceOutputOptions, VoiceProviders } from "./providers/types.js";
import {
  PODCAST_SUMMARY_INVITATION,
  createBrainstormPrompt,
  createConversationPrompt,
  createPodcastPrompt,
  type BrainstormPrompt,
  type PodcastPrompt,
} from "./scenarios/conversationPrompt.js";
import {
  scenarioBriefRecord,
  type PreparedScenario,
} from "./scenarios/preparedScenario.js";
import {
  SCENARIO_FAILURE_MESSAGES,
  createScenarioService,
} from "./scenarios/scenarioService.js";

export interface GatewayConnectionConfig {
  region: string;
  providerMode: "live" | "mock";
  providers: VoiceProviders;
  voice?: VoiceOutputOptions;
  send: (serializedJsonEvent: string) => void;
  /** When set, every session must present a valid access token and is recorded. */
  persistence?: GatewayPersistence;
  guardrails?: GatewayGuardrails;
  /** Identifies the device for anonymous rate limiting (the client IP address). */
  deviceKey?: string;
  /** Ends the underlying connection, e.g. when another device takes over the account. */
  closeConnection?: () => void;
  /**
   * Custom characters and daily-life history when no persistence is configured; shared
   * by every connection of a server. Defaults to one store per connection.
   */
  localScenarios?: MemoryScenarioStore;
  /** Seeds and daily-life draws; tests make it deterministic. */
  scenarioRandom?: () => number;
}

export interface GatewayConnectionHandle {
  handleMessage(payload: string | Uint8Array, isBinary?: boolean): void;
  close(): Promise<void>;
}

export function attachGatewayConnection(
  config: GatewayConnectionConfig,
): GatewayConnectionHandle {
  const {
    region,
    providerMode,
    providers,
    voice,
    send,
    persistence,
    guardrails,
    deviceKey = "unknown-device",
    closeConnection,
    localScenarios = createMemoryScenarioStore(),
    scenarioRandom,
  } = config;
  let sessionId: string = randomUUID();
  let currentTurnId: string | null = null;
  let recorder: SessionRecorder | null = null;
  /** The conversation is one with the podcast coach: it has a takeaway and a debrief. */
  let podcastSession = false;
  let podcastPrompt: PodcastPrompt | null = null;
  let podcastScenario: PreparedScenario | null = null;
  /** The unscripted takeaway was asked for: from here on there is no side chat. */
  let wrappingUp = false;
  /** The brainstorm side chat of this conversation, made when it is first opened. */
  let sideChat: { session: VoiceTurnSession; prompt: BrainstormPrompt } | null = null;
  let sideChatOpeningTurnId: string | null = null;
  let sideChatOpen = false;
  const sideTurnIds = new Set<string>();
  const sideTurnMemory = createTurnMemory();
  /** Recorders of earlier conversations on this connection, still finishing their writes. */
  const retiringRecorders: Array<Promise<void>> = [];
  let signedInUser: AuthenticatedUser | null = null;
  let releaseStreamClaim: (() => void) | null = null;
  // Without persistence configured (local mock/dev) every connection may talk right away.
  let sessionOpen = persistence === undefined;
  let closed = false;
  let closePromise: Promise<void> | null = null;

  const turnMemory = createTurnMemory();

  const sendEvent = (event: GatewayToClientEvent) => {
    turnMemory.observe(event);
    recorder?.observe(event);
    send(JSON.stringify(event));
  };

  /** Side-chat events never reach the main conversation's memory or its record. */
  const sendSideEvent = (event: GatewayToClientEvent) => {
    sideTurnMemory.observe(event);
    send(JSON.stringify({ ...event, thread: "brainstorm" }));
  };

  const rejectSession = (
    code: "AUTH_REQUIRED" | "RATE_LIMITED",
    message: string,
  ) => {
    sendEvent({ type: "turn.error", code, message, recoverable: false });
  };

  /** Refuses the session and hangs up, so the client shows itself as offline. */
  const refuseAndDisconnect = (
    code: "AUTH_REQUIRED" | "RATE_LIMITED",
    message: string,
  ) => {
    rejectSession(code, message);
    closeConnection?.();
  };

  const session = createVoiceTurnSession({
    providers,
    onEvent: sendEvent,
    voice,
    onInternalError({ turnId, code, error }) {
      console.error("[speechcoach-gateway] turn pipeline error:", {
        sessionId,
        turnId,
        code,
        error: error instanceof Error ? error.message : String(error),
      });
    },
  });

  /** The conversation a turn was spoken in. */
  const sessionOfTurn = (turnId: string): VoiceTurnSession =>
    sideTurnIds.has(turnId) && sideChat ? sideChat.session : session;

  const bubbleAssist = createBubbleAssist({
    llm: providers.llm,
    turns: { get: (turnId) => turnMemory.get(turnId) ?? sideTurnMemory.get(turnId) },
    onEvent(event) {
      const isSideTurn = "turnId" in event && event.turnId && sideTurnMemory.get(event.turnId);
      if (isSideTurn) sendSideEvent(event);
      else sendEvent(event);
    },
    onInternalError({ turnId, kind, error }) {
      console.error("[speechcoach-gateway] bubble assist error:", {
        sessionId,
        turnId,
        kind,
        error: error instanceof Error ? error.message : String(error),
      });
    },
  });

  const expressionSaver = createExpressionSaver({
    tts: providers.tts,
    getVoice: () => session.getVoiceOutput(),
    getAccount() {
      const user = signedInUser;
      const sessionRecorder = recorder;
      if (!persistence || !user || !sessionRecorder) return null;
      return {
        userId: user.userId,
        store: persistence.expressions,
        async resolveSourceSessionId(turnId) {
          // Only turns of this conversation: an id from anywhere else would be
          // attributed to the wrong session.
          if (!turnMemory.get(turnId)) return null;
          return sessionRecorder.getSessionId();
        },
      };
    },
    onEvent: sendEvent,
    onInternalError({ stage, error }) {
      console.error("[speechcoach-gateway] saved expression error:", {
        sessionId,
        stage,
        error: error instanceof Error ? error.message : String(error),
      });
    },
  });

  const debrief = createSessionDebrief({
    llm: providers.llm,
    tts: providers.tts,
    getVoice: () => session.getVoiceOutput(),
    onEvent: sendEvent,
    onInternalError({ stage, error }) {
      console.error("[speechcoach-gateway] debrief error:", {
        sessionId,
        stage,
        error: error instanceof Error ? error.message : String(error),
      });
    },
  });

  const scenarioService = createScenarioService({
    llm: providers.llm,
    onEvent: sendEvent,
    random: scenarioRandom,
    getAccount() {
      if (!persistence) {
        return { userId: `local:${deviceKey}`, store: localScenarios, persisted: false };
      }
      if (!sessionOpen || !signedInUser) return null;
      return { userId: signedInUser.userId, store: persistence.scenarios, persisted: true };
    },
    onInternalError({ stage, error }) {
      console.error("[speechcoach-gateway] scenario error:", {
        sessionId,
        stage,
        error: error instanceof Error ? error.message : String(error),
      });
    },
  });

  const createRecorder = (
    user: AuthenticatedUser,
    store: GatewayPersistence["store"],
    scenario?: PreparedScenario,
  ): SessionRecorder =>
    createSessionRecorder({
      store,
      user,
      isChineseRescueEnabled: () => session.isChineseRescueEnabled(),
      ...(scenario
        ? {
            scenario: {
              personaId: scenario.plan.personaId,
              trainingMode: scenario.plan.trainingMode,
              difficulty: scenario.plan.difficulty,
              targetBand: scenario.plan.targetBand,
              accent: scenario.plan.accent,
              scenarioKey: scenario.plan.scenarioKey,
              customCharacterId: scenario.plan.customCharacterId,
              scenarioBrief: scenarioBriefRecord(scenario),
            },
          }
        : {}),
      onError(error) {
        console.error("[speechcoach-gateway] persistence error:", {
          sessionId,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    });

  /**
   * Starts the conversation of a prepared brief: a new session, the character's prompt
   * and voice, then the character's opening line.
   */
  const beginScenario = (
    begin: Extract<ClientToGatewayMessage, { type: "scenario.begin" }>,
  ) => {
    const fail = (message: string) =>
      sendEvent({ type: "scenario.failed", requestId: begin.requestId, message });
    if (!sessionOpen) {
      fail(SCENARIO_FAILURE_MESSAGES.signInRequired);
      return;
    }
    const prepared = scenarioService.getPrepared(begin.briefId);
    if (!prepared) {
      fail(SCENARIO_FAILURE_MESSAGES.briefExpired);
      return;
    }

    currentTurnId = null;
    podcastSession = prepared.plan.personaId === "podcast_coach";
    debrief.reset();
    podcastPrompt = podcastSession ? createPodcastPrompt(prepared) : null;
    podcastScenario = podcastSession ? prepared : null;
    dropSideChat();
    session.resetConversation(podcastPrompt ?? createConversationPrompt(prepared));
    session.setVoiceOutput({ voiceId: prepared.voiceId });
    if (persistence && signedInUser) {
      // Each character conversation is its own practice session
      const previous = recorder;
      recorder = createRecorder(signedInUser, persistence.store, prepared);
      if (previous) retiringRecorders.push(previous.close());
    }
    scenarioService.notePlayed(prepared);
    sessionId = randomUUID();
    const openingTurnId = `opening-${randomUUID()}`;
    sendEvent({
      type: "scenario.started",
      requestId: begin.requestId,
      briefId: prepared.briefId,
      sessionId,
      openingTurnId,
      trainingMode: prepared.plan.trainingMode,
      voiceId: prepared.voiceId,
    });
    void session.speakOpening({ turnId: openingTurnId });
  };

  /** A new conversation, or the end of this one: nothing of the side chat is kept. */
  const dropSideChat = () => {
    wrappingUp = false;
    sideChatOpen = false;
    sideChatOpeningTurnId = null;
    sideTurnIds.clear();
    void sideChat?.session.close();
    sideChat = null;
  };

  const createSideChat = (scenario: PreparedScenario) => {
    const prompt = createBrainstormPrompt(scenario);
    const sideSession = createVoiceTurnSession({
      providers,
      onEvent: sendSideEvent,
      chineseRescueEnabled: session.isChineseRescueEnabled(),
      onInternalError({ turnId, code, error }) {
        console.error("[speechcoach-gateway] brainstorm turn error:", {
          sessionId,
          turnId,
          code,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    });
    sideSession.resetConversation(prompt);
    // Same accent as the coach but the other voice, so the two are easy to tell apart
    const { voiceId, speakingRate } = session.getVoiceOutput() ?? {};
    const coachGender = voiceGenderOf(voiceId ?? scenario.voiceId);
    sideSession.setVoiceOutput({
      voiceId: voiceIdFor(scenario.plan.accent, coachGender === "male" ? "female" : "male"),
      ...(speakingRate !== undefined ? { speakingRate } : {}),
    });
    return { session: sideSession, prompt };
  };

  const openSideChat = async (requestId: string) => {
    const scenario = podcastScenario;
    // The coach's opening line finishes first, so the partner has read it
    if (scenario) await session.openingSettled();
    if (closed) return;
    if (
      !sessionOpen ||
      !scenario ||
      scenario !== podcastScenario ||
      wrappingUp ||
      currentTurnId !== null
    ) {
      sendEvent({
        type: "brainstorm.failed",
        requestId,
        message: "現在還不能開始腦力激盪，請稍後再試。",
      });
      return;
    }
    sideChat ??= createSideChat(scenario);
    session.noteStarted();
    sideChat.prompt.beginVisit(session.getTranscript().lines);
    sideChatOpen = true;
    const openingTurnId = `brainstorm-${randomUUID()}`;
    sideChatOpeningTurnId = openingTurnId;
    sideTurnIds.add(openingTurnId);
    sendEvent({
      type: "brainstorm.opened",
      requestId,
      startedAt: new Date().toISOString(),
      openingTurnId,
    });
    void sideChat.session.speakOpening({ turnId: openingTurnId });
  };

  /** Back to the main conversation, which has been waiting; the coach says nothing new. */
  const leaveSideChat = () => {
    if (!sideChat || !sideChatOpen) return;
    sideChatOpen = false;
    if (sideChatOpeningTurnId) sideChat.session.cancelTurn(sideChatOpeningTurnId);
    podcastPrompt?.setSideChatIdeas(sideChat.prompt.summary());
  };

  const startSummary = (requestId: string) => {
    const hasSpoken = session.getTranscript().lines.some((line) => line.speaker === "learner");
    if (!sessionOpen || !podcastSession || !hasSpoken) {
      sendEvent({
        type: "turn.error",
        code: "INVALID_MESSAGE",
        message: "先聊幾句，再來做總結。",
        recoverable: true,
      });
      return;
    }
    leaveSideChat();
    wrappingUp = true;
    currentTurnId = null;
    const promptTurnId = `summary-${randomUUID()}`;
    sendEvent({ type: "session.summary_ready", requestId, promptTurnId });
    void session.startTakeaway({
      turnId: promptTurnId,
      invitation: PODCAST_SUMMARY_INVITATION,
    });
  };

  const requestDebrief = (requestId: string) => {
    if (!sessionOpen || !podcastSession) {
      sendEvent({
        type: "session.debrief.failed",
        requestId,
        message: DEBRIEF_FAILURE_MESSAGES.nothingSaid,
      });
      return;
    }
    const brainstorm = (sideChat?.session.getTranscript().lines ?? [])
      .filter((line) => line.speaker === "learner")
      .map((line) => line.text);
    void debrief.request({
      requestId,
      transcript: { ...session.getTranscript(), brainstorm },
    });
  };

  const applyPreferences = (preferences: SessionPreferences) => {
    if (preferences.chineseRescueEnabled !== undefined) {
      session.setChineseRescueEnabled(preferences.chineseRescueEnabled);
      sideChat?.session.setChineseRescueEnabled(preferences.chineseRescueEnabled);
    }
    if (preferences.ttsSpeed !== undefined || preferences.voiceId !== undefined) {
      session.setVoiceOutput({
        ...(preferences.ttsSpeed !== undefined
          ? { speakingRate: preferences.ttsSpeed }
          : {}),
        ...(preferences.voiceId !== undefined
          ? { voiceId: preferences.voiceId }
          : {}),
      });
    }
    // The partner keeps its own voice
    if (preferences.ttsSpeed !== undefined) {
      sideChat?.session.setVoiceOutput({ speakingRate: preferences.ttsSpeed });
    }
  };

  const openSession = async (
    start: Extract<ClientToGatewayMessage, { type: "session.start" }>,
  ) => {
    if (persistence && recorder === null) {
      const accessToken = start.accessToken?.trim();
      let user: AuthenticatedUser | null = null;
      if (accessToken) {
        try {
          user = await persistence.auth.verifyAccessToken(accessToken);
        } catch (error) {
          console.error("[speechcoach-gateway] token verification error:", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      if (closed) return;
      if (!user) {
        refuseAndDisconnect("AUTH_REQUIRED", "登入狀態已過期，請重新連線再試一次。");
        return;
      }
      if (
        user.isAnonymous &&
        guardrails &&
        !guardrails.anonymousSessionStarts.tryConsume(deviceKey)
      ) {
        refuseAndDisconnect(
          "RATE_LIMITED",
          "試用練習先休息一下，稍後再回來，或登入帳號繼續練習。",
        );
        return;
      }
      releaseStreamClaim =
        guardrails?.streams.claim(user.userId, () => {
          sendEvent({
            type: "turn.error",
            code: "SESSION_REPLACED",
            message: "這個帳號已在另一個裝置開始對話，這裡先暫停。",
            recoverable: false,
          });
          closeConnection?.();
        }) ?? null;
      signedInUser = user;
      recorder = createRecorder(user, persistence.store);
      sessionOpen = true;
    }

    if (start.sessionId && start.sessionId.trim().length > 0) {
      sessionId = start.sessionId.trim();
    }
    applyPreferences(start);
    sendEvent({
      type: "session.ready",
      sessionId,
      region,
      providerMode,
    });
  };

  let controlQueue = Promise.resolve();

  return {
    handleMessage(payload, isBinary = false) {
      if (isBinary) {
        if (currentTurnId !== null && payload instanceof Uint8Array) {
          const chunk = payload;
          const activeId = currentTurnId;
          controlQueue = controlQueue.then(() => {
            sessionOfTurn(activeId).pushAudio(activeId, chunk);
          });
        }
        return;
      }

      const rawText =
        typeof payload === "string"
          ? payload
          : Buffer.from(payload).toString("utf8");
      const parsed = parseClientMessage(rawText);
      if (!parsed) {
        sendEvent({
          type: "turn.error",
          code: "INVALID_MESSAGE",
          message: "發生了一點問題，請再試一次。",
          recoverable: true,
        });
        return;
      }

      switch (parsed.type) {
        case "session.start": {
          // Queued so that anything sent right after waits for sign-in to be checked
          controlQueue = controlQueue.then(() => openSession(parsed));
          break;
        }
        case "session.update": {
          // Queued so the change applies in order with turn start/stop messages
          controlQueue = controlQueue.then(() => {
            applyPreferences(parsed);
          });
          break;
        }
        case "rescue.audition": {
          if (!sessionOpen) break;
          void sessionOfTurn(parsed.turnId).auditionRescueSuggestion({
            requestId: parsed.requestId,
            turnId: parsed.turnId,
            suggestionIndex: parsed.suggestionIndex,
          });
          break;
        }
        case "assist.request": {
          // Not queued: help with an earlier bubble must not wait for, or hold up, the
          // turn in progress.
          void bubbleAssist.handleRequest({
            requestId: parsed.requestId,
            turnId: parsed.turnId,
            kind: parsed.kind,
          });
          break;
        }
        case "expression.save": {
          // Not queued, for the same reason; saves keep their own order
          void expressionSaver.handleSave(parsed);
          break;
        }
        case "session.summary_start": {
          // Queued: a reply still being written finishes first
          controlQueue = controlQueue.then(() => startSummary(parsed.requestId));
          break;
        }
        case "brainstorm.open": {
          // Queued: a turn still being answered finishes first
          controlQueue = controlQueue.then(() => openSideChat(parsed.requestId));
          break;
        }
        case "brainstorm.close": {
          controlQueue = controlQueue.then(() => {
            leaveSideChat();
            sendEvent({ type: "brainstorm.closed", requestId: parsed.requestId });
          });
          break;
        }
        case "session.debrief.request": {
          // Queued so the last turn is part of it; the model call itself holds up nothing
          controlQueue = controlQueue.then(() => requestDebrief(parsed.requestId));
          break;
        }
        case "debrief.audition": {
          if (!sessionOpen) break;
          void debrief.audition(parsed);
          break;
        }
        case "scenario.prepare": {
          // Waits for sign-in to be checked, but never holds up the turns behind it
          controlQueue = controlQueue.then(() => {
            void scenarioService.prepare(parsed);
          });
          break;
        }
        case "scenario.begin": {
          // Queued: the new conversation starts in order with turn messages
          controlQueue = controlQueue.then(() => beginScenario(parsed));
          break;
        }
        case "character.draft": {
          controlQueue = controlQueue.then(() => {
            void scenarioService.draftCharacter(parsed);
          });
          break;
        }
        case "character.save": {
          controlQueue = controlQueue.then(() => {
            void scenarioService.saveCharacter(parsed);
          });
          break;
        }
        case "character.list": {
          controlQueue = controlQueue.then(() => {
            void scenarioService.listCharacters(parsed);
          });
          break;
        }
        case "turn.start": {
          currentTurnId = parsed.turnId;
          debrief.stopAudition();
          if (parsed.thread === "brainstorm") sideTurnIds.add(parsed.turnId);
          controlQueue = controlQueue.then(() => {
            if (!sessionOpen) {
              rejectSession("AUTH_REQUIRED", "請先登入後再開始對話。");
              return;
            }
            if (parsed.thread === "brainstorm" && !sideChatOpen) {
              sendSideEvent({
                type: "turn.error",
                turnId: parsed.turnId,
                code: "INVALID_MESSAGE",
                message: "發生了一點問題，請再試一次。",
                recoverable: true,
              });
              return;
            }
            return sessionOfTurn(parsed.turnId).startTurn({
              turnId: parsed.turnId,
              sampleRateHz: parsed.sampleRateHz,
            });
          });
          break;
        }
        case "turn.audio": {
          const pcmBytes = new Uint8Array(Buffer.from(parsed.pcmBase64, "base64"));
          controlQueue = controlQueue.then(() => {
            sessionOfTurn(parsed.turnId).pushAudio(parsed.turnId, pcmBytes);
          });
          break;
        }
        case "turn.stop": {
          const stoppingTurnId = parsed.turnId;
          if (currentTurnId === stoppingTurnId) {
            currentTurnId = null;
          }
          controlQueue = controlQueue.then(() =>
            sessionOfTurn(stoppingTurnId).stopTurn({ turnId: stoppingTurnId }),
          );
          break;
        }
        case "turn.cancel": {
          if (currentTurnId === parsed.turnId) {
            currentTurnId = null;
          }
          sessionOfTurn(parsed.turnId).cancelTurn(parsed.turnId);
          break;
        }
      }
    },

    close() {
      // Idempotent: the socket closing and a server shutdown may both call this
      closePromise ??= (async () => {
        closed = true;
        currentTurnId = null;
        releaseStreamClaim?.();
        releaseStreamClaim = null;
        bubbleAssist.close();
        debrief.close();
        scenarioService.close();
        const pendingSaves = expressionSaver.close();
        await sideChat?.session.close();
        await session.close();
        await recorder?.close();
        await Promise.allSettled(retiringRecorders);
        // Saves accepted before the hang-up still land in the user's collection
        await pendingSaves;
      })();
      return closePromise;
    },
  };
}

export interface GatewayServerOptions {
  port: number;
  host?: string;
  region?: string;
  providerMode: "live" | "mock";
  providers: VoiceProviders;
  voice?: VoiceOutputOptions;
  persistence?: GatewayPersistence;
  guardrails?: GatewayGuardrails;
}

export interface RunningGatewayServer {
  port: number;
  close(): Promise<void>;
}

export async function createGatewayServer(
  options: GatewayServerOptions,
): Promise<RunningGatewayServer> {
  const {
    port,
    host = "0.0.0.0",
    region = process.env.FLY_REGION ?? process.env.GATEWAY_REGION ?? "ap-northeast-1",
    providerMode,
    providers,
    voice,
    persistence,
    guardrails,
  } = options;

  const httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          status: "ok",
          service: "speechcoach-voice-gateway",
          region,
          providerMode,
        }),
      );
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws",
  });

  const openConnections = new Set<GatewayConnectionHandle>();
  // Without a database, custom characters and daily-life history live as long as the server
  const localScenarios = persistence ? undefined : createMemoryScenarioStore();

  wss.on("connection", (socket, request) => {
    const connection = attachGatewayConnection({
      region,
      providerMode,
      providers,
      voice,
      persistence,
      guardrails,
      deviceKey: resolveClientAddress(request),
      localScenarios,
      closeConnection() {
        socket.close(4001, "session ended by gateway");
      },
      send(serialized) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(serialized);
        }
      },
    });

    socket.on("message", (raw, isBinary) => {
      if (isBinary) {
        const bytes = Buffer.isBuffer(raw)
          ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
          : new Uint8Array(raw as ArrayBuffer);
        connection.handleMessage(bytes, true);
        return;
      }
      connection.handleMessage(raw.toString("utf8"), false);
    });

    openConnections.add(connection);
    socket.on("close", () => {
      void connection.close().finally(() => openConnections.delete(connection));
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const address = httpServer.address() as AddressInfo;

  return {
    port: address.port,
    async close() {
      for (const client of wss.clients) {
        client.terminate();
      }
      // Let every connection finish writing its turns and mark its session completed
      await Promise.allSettled([...openConnections].map((c) => c.close()));
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve, reject) =>
        httpServer.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

function parseClientMessage(rawText: string): ClientToGatewayMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || !("type" in value)) {
    return null;
  }
  const msg = value as Record<string, unknown>;
  switch (msg.type) {
    case "session.start": {
      if (msg.sessionId !== undefined && typeof msg.sessionId !== "string") {
        return null;
      }
      if (msg.accessToken !== undefined && typeof msg.accessToken !== "string") {
        return null;
      }
      const preferences = parseSessionPreferences(msg);
      if (!preferences) return null;
      return {
        type: "session.start",
        sessionId: msg.sessionId,
        accessToken: msg.accessToken,
        ...preferences,
      };
    }
    case "session.update": {
      const preferences = parseSessionPreferences(msg);
      if (!preferences || Object.keys(preferences).length === 0) return null;
      return { type: "session.update", ...preferences };
    }
    case "rescue.audition":
      if (
        typeof msg.requestId !== "string" ||
        typeof msg.turnId !== "string" ||
        typeof msg.suggestionIndex !== "number" ||
        !Number.isInteger(msg.suggestionIndex)
      ) {
        return null;
      }
      return {
        type: "rescue.audition",
        requestId: msg.requestId,
        turnId: msg.turnId,
        suggestionIndex: msg.suggestionIndex,
      };
    case "assist.request":
      if (
        !isRequestId(msg.requestId) ||
        typeof msg.turnId !== "string" ||
        (msg.kind !== "translation" && msg.kind !== "rewrite") ||
        !isThread(msg.thread)
      ) {
        return null;
      }
      return {
        type: "assist.request",
        requestId: msg.requestId,
        turnId: msg.turnId,
        kind: msg.kind,
      };
    case "expression.save":
      if (
        !isRequestId(msg.requestId) ||
        typeof msg.english !== "string" ||
        typeof msg.chineseNote !== "string" ||
        (msg.register !== undefined && !isExpressionRegister(msg.register)) ||
        (msg.sourceTurnId !== undefined && typeof msg.sourceTurnId !== "string")
      ) {
        return null;
      }
      return {
        type: "expression.save",
        requestId: msg.requestId,
        english: msg.english,
        chineseNote: msg.chineseNote,
        ...(msg.register !== undefined ? { register: msg.register } : {}),
        ...(msg.sourceTurnId !== undefined ? { sourceTurnId: msg.sourceTurnId } : {}),
      };
    case "session.summary_start":
    case "session.debrief.request":
    case "brainstorm.open":
    case "brainstorm.close":
      if (!isRequestId(msg.requestId)) return null;
      return { type: msg.type, requestId: msg.requestId };
    case "debrief.audition":
      if (!isRequestId(msg.requestId) || !Number.isInteger(msg.upgradeIndex)) return null;
      return {
        type: "debrief.audition",
        requestId: msg.requestId,
        upgradeIndex: msg.upgradeIndex as number,
      };
    case "scenario.prepare":
      // The selection itself is checked by the scenario service, which answers with
      // scenario.failed, so the client is never left waiting.
      if (!isRequestId(msg.requestId) || !msg.selection || typeof msg.selection !== "object") {
        return null;
      }
      return {
        type: "scenario.prepare",
        requestId: msg.requestId,
        selection: msg.selection as Extract<
          ClientToGatewayMessage,
          { type: "scenario.prepare" }
        >["selection"],
      };
    case "scenario.begin":
      if (!isRequestId(msg.requestId) || !isRequestId(msg.briefId)) return null;
      return { type: "scenario.begin", requestId: msg.requestId, briefId: msg.briefId };
    case "character.draft":
      if (
        !isRequestId(msg.requestId) ||
        typeof msg.description !== "string" ||
        msg.description.length > MAX_CHARACTER_MESSAGE_CHARS
      ) {
        return null;
      }
      return { type: "character.draft", requestId: msg.requestId, description: msg.description };
    case "character.save":
      if (
        !isRequestId(msg.requestId) ||
        !msg.fields ||
        typeof msg.fields !== "object" ||
        (msg.characterId !== undefined && !isRequestId(msg.characterId))
      ) {
        return null;
      }
      return {
        type: "character.save",
        requestId: msg.requestId,
        fields: msg.fields as Extract<ClientToGatewayMessage, { type: "character.save" }>["fields"],
        ...(msg.characterId !== undefined ? { characterId: msg.characterId } : {}),
      };
    case "character.list":
      if (!isRequestId(msg.requestId)) return null;
      return { type: "character.list", requestId: msg.requestId };
    case "turn.start":
      if (
        typeof msg.turnId !== "string" ||
        (msg.mode !== "hold" && msg.mode !== "tap") ||
        typeof msg.sampleRateHz !== "number" ||
        !isThread(msg.thread)
      ) {
        return null;
      }
      return {
        type: "turn.start",
        ...(msg.thread !== undefined ? { thread: msg.thread } : {}),
        turnId: msg.turnId,
        mode: msg.mode,
        sampleRateHz: msg.sampleRateHz,
      };
    case "turn.audio":
      if (typeof msg.turnId !== "string" || typeof msg.pcmBase64 !== "string") {
        return null;
      }
      return {
        type: "turn.audio",
        turnId: msg.turnId,
        pcmBase64: msg.pcmBase64,
      };
    case "turn.stop":
      if (typeof msg.turnId !== "string") {
        return null;
      }
      return {
        type: "turn.stop",
        turnId: msg.turnId,
      };
    case "turn.cancel":
      if (typeof msg.turnId !== "string") {
        return null;
      }
      return { type: "turn.cancel", turnId: msg.turnId };
    default:
      return null;
  }
}

/** Ids the client makes up to match a reply to its request. */
const MAX_REQUEST_ID_CHARS = 128;
/** Far beyond the description box; only refuses abusive payloads. */
const MAX_CHARACTER_MESSAGE_CHARS = 4000;

function isThread(value: unknown): value is ConversationThread | undefined {
  return value === undefined || value === "main" || value === "brainstorm";
}

function isRequestId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_REQUEST_ID_CHARS
  );
}

function parseSessionPreferences(
  msg: Record<string, unknown>,
): SessionPreferences | null {
  const preferences: SessionPreferences = {};
  if (msg.chineseRescueEnabled !== undefined) {
    if (typeof msg.chineseRescueEnabled !== "boolean") return null;
    preferences.chineseRescueEnabled = msg.chineseRescueEnabled;
  }
  if (msg.ttsSpeed !== undefined) {
    if (!isTtsSpeed(msg.ttsSpeed)) return null;
    preferences.ttsSpeed = msg.ttsSpeed;
  }
  if (msg.voiceId !== undefined) {
    if (!isVoiceId(msg.voiceId)) return null;
    preferences.voiceId = msg.voiceId;
  }
  return preferences;
}

function resolveClientAddress(request: IncomingMessage): string {
  // Behind the Fly.io proxy the socket address is the proxy, not the device. The header is
  // only trusted when actually running on Fly, where the proxy sets it; elsewhere a client
  // could forge it to dodge the anonymous rate limit.
  const flyClientIp = request.headers["fly-client-ip"];
  if (
    process.env.FLY_APP_NAME &&
    typeof flyClientIp === "string" &&
    flyClientIp.length > 0
  ) {
    return flyClientIp;
  }
  return request.socket.remoteAddress ?? "unknown-device";
}
