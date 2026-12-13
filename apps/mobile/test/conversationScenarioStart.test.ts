import { describe, expect, it } from "vitest";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
  PersonaGatewayEvent,
} from "@speechcoach/protocol";
import { createConversationController } from "../src/session/createConversationController";

const METRICS = {
  sttFinalizeMs: 0,
  llmFirstTokenMs: 0,
  llmFirstSentenceMs: 0,
  ttsFirstAudioMs: 0,
  gatewayTtfaMs: 0,
};

function createHarness() {
  const sent: ClientToGatewayMessage[] = [];
  let emit: ((event: GatewayToClientEvent) => void) | null = null;
  let open: (() => void) | null = null;
  const played: string[] = [];
  let drain: ((turnId: string) => void) | null = null;
  const recorder = { starts: 0, stops: 0 };

  const controller = createConversationController({
    transport: {
      connect(handlers) {
        emit = handlers.onEvent;
        open = handlers.onOpen;
        return {
          send: (message) => sent.push(message),
          close() {},
        };
      },
    },
    recorder: {
      sampleRateHz: 16_000,
      async start() {
        recorder.starts += 1;
      },
      async stop() {
        recorder.stops += 1;
      },
    },
    player: {
      enqueueChunk(input) {
        if (!played.includes(input.turnId)) input.onFirstAudioStarted();
        played.push(input.turnId);
        drain = input.onDrained;
      },
      stopAll() {
        played.length = 0;
      },
    },
  });

  return {
    controller,
    sent,
    played,
    recorder,
    emit: (event: GatewayToClientEvent) => emit?.(event),
    drain: (turnId: string) => drain?.(turnId),
    connect() {
      controller.connect();
      open?.();
      emit?.({ type: "session.ready", sessionId: "s1", region: "test", providerMode: "mock" });
    },
  };
}

const started = (openingTurnId: string): PersonaGatewayEvent => ({
  type: "scenario.started",
  requestId: "begin-1",
  briefId: "b1",
  sessionId: "s1",
  openingTurnId,
  trainingMode: "roleplay",
  voiceId: "Ashley",
});

/** The character's opening line, streamed like any reply but with nothing said by the user. */
function streamOpeningLine(h: ReturnType<typeof createHarness>, turnId: string, text: string) {
  h.emit({ type: "assistant.text.delta", turnId, delta: text, snapshot: text });
  h.emit({
    type: "assistant.audio.chunk",
    turnId,
    sentenceIndex: 0,
    chunkIndex: 0,
    pcmBase64: "AAAA",
    sampleRateHz: 24_000,
    text,
  });
  h.emit({ type: "turn.completed", turnId, userText: "", assistantText: text, metrics: METRICS });
}

describe("Character conversation start", () => {
  it("only sends character requests on a live session and passes the answers on", () => {
    const h = createHarness();
    const received: PersonaGatewayEvent[] = [];
    h.controller.subscribePersonaEvents((event) => received.push(event));

    expect(h.controller.sendPersonaMessage({ type: "character.list", requestId: "l1" })).toBe(false);
    h.connect();
    expect(h.controller.sendPersonaMessage({ type: "character.list", requestId: "l2" })).toBe(true);
    expect(h.sent.filter((m) => m.type === "character.list")).toEqual([
      { type: "character.list", requestId: "l2" },
    ]);

    const listed: PersonaGatewayEvent = { type: "character.listed", requestId: "l2", characters: [] };
    h.emit(listed);
    expect(received).toEqual([listed]);
    // Character answers never touch the conversation on screen
    expect(h.controller.getState().messages).toEqual([]);
  });

  it("renders the opening line as an AI-only turn, with no empty user bubble", () => {
    const h = createHarness();
    h.connect();
    h.emit(started("opening-1"));
    // The character is about to speak
    expect(h.controller.getState().phase).toBe("processing");

    streamOpeningLine(h, "opening-1", "Morning! Rough weekend?");
    // A gateway that also reports an empty transcript must not add a bubble either
    h.emit({ type: "transcript.final", turnId: "opening-1", text: "", sttFinalizeMs: 0 });

    const { messages, phase, canReplayLastReply } = h.controller.getState();
    expect(messages).toEqual([
      {
        id: "opening-1:assistant",
        turnId: "opening-1",
        role: "assistant",
        text: "Morning! Rough weekend?",
        isStreaming: false,
      },
    ]);
    expect(h.played).toContain("opening-1");
    expect(phase).toBe("playing");
    expect(canReplayLastReply).toBe(true);

    h.drain("opening-1");
    expect(h.controller.getState().phase).toBe("idle");
  });

  it("clears the previous conversation when a new character starts", async () => {
    const h = createHarness();
    h.connect();
    h.emit(started("opening-1"));
    streamOpeningLine(h, "opening-1", "Hi there.");
    h.drain("opening-1");
    h.emit({ type: "transcript.final", turnId: "turn-x", text: "Hello", sttFinalizeMs: 10 });
    expect(h.controller.getState().messages).toHaveLength(2);

    h.emit(started("opening-2"));
    expect(h.controller.getState().messages).toEqual([]);
    expect(h.controller.getState().canReplayLastReply).toBe(false);
    streamOpeningLine(h, "opening-2", "Welcome in.");
    expect(h.controller.getState().messages.map((m) => m.id)).toEqual(["opening-2:assistant"]);
  });

  it("leaving the conversation stops the recording and ignores the reply still on its way", async () => {
    const h = createHarness();
    h.connect();
    h.emit(started("opening-1"));
    streamOpeningLine(h, "opening-1", "So, what's up?");
    h.drain("opening-1");

    await h.controller.onMicPressIn();
    expect(h.controller.getState().phase).toBe("recording");
    const turnStart = h.sent.find((m) => m.type === "turn.start");
    if (turnStart?.type !== "turn.start") throw new Error("Expected turn.start");

    h.controller.endConversation();
    expect(h.sent).toContainEqual({ type: "turn.cancel", turnId: turnStart.turnId });
    expect(h.controller.getState()).toMatchObject({ phase: "idle", messages: [] });
    await Promise.resolve();
    expect(h.recorder.stops).toBeGreaterThanOrEqual(1);

    // Late events of the abandoned turn do not bring anything back
    h.emit({ type: "transcript.final", turnId: turnStart.turnId, text: "Not much", sttFinalizeMs: 5 });
    h.emit({
      type: "assistant.text.delta",
      turnId: turnStart.turnId,
      delta: "Cool",
      snapshot: "Cool",
    });
    expect(h.controller.getState().messages).toEqual([]);
    // Still connected and ready for the next character
    expect(h.controller.getState().connectionStatus).toBe("connected");
  });
});
