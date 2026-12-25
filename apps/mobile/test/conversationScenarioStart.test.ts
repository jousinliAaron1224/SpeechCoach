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

describe("Wrapping up with the podcast coach", () => {
  const DEBRIEF = {
    strength: "你用例子把重點講清楚了",
    upgrades: [
      { original: "it is very bad", upgraded: "It backfires.", chineseNote: "更直接", register: "casual" as const },
    ],
  };
  const lastSent = <T extends ClientToGatewayMessage["type"]>(
    h: ReturnType<typeof createHarness>,
    type: T,
  ) => h.sent.filter((m): m is Extract<ClientToGatewayMessage, { type: T }> => m.type === type).at(-1)!;

  async function talkOnce(h: ReturnType<typeof createHarness>, assistantText: string) {
    h.controller.setGestureMode("tap");
    await h.controller.onMicTap();
    await h.controller.onMicTap();
    const { turnId } = lastSent(h, "turn.stop");
    h.emit({ type: "transcript.final", turnId, text: "My point.", sttFinalizeMs: 0 });
    h.emit({ type: "turn.completed", turnId, userText: "My point.", assistantText, metrics: METRICS });
    return turnId;
  }

  it("steps out to the side chat and finds the discussion exactly as it was", async () => {
    const h = createHarness();
    h.connect();
    await talkOnce(h, "I see.");
    const before = h.controller.getState();
    const open = () => {
      h.controller.openBrainstorm();
      const { requestId } = lastSent(h, "brainstorm.open");
      return requestId;
    };
    const opened = (requestId: string, openingTurnId: string) =>
      h.emit({ type: "brainstorm.opened", requestId, startedAt: "2026-12-25T00:00:00Z", openingTurnId });
    const texts = () => h.controller.getState().brainstorm?.messages.map((m) => m.text);

    const first = open();
    expect(h.controller.getState()).toMatchObject({ brainstorm: { messages: [] }, phase: "processing" });
    opened(first, "o1");
    streamOpeningLine(h, "o1", "Which angle?");
    h.drain("o1");
    expect(h.controller.getState()).toMatchObject({ phase: "idle", messages: before.messages });

    await h.controller.onMicTap();
    expect(lastSent(h, "turn.start").thread).toBe("brainstorm");
    await h.controller.onMicTap();
    const { turnId } = lastSent(h, "turn.stop");
    h.emit({ type: "transcript.final", thread: "brainstorm", turnId, text: "Money.", sttFinalizeMs: 0 });

    // Leaving while the partner is still answering: the answer is kept, not played
    h.controller.closeBrainstorm();
    expect(lastSent(h, "brainstorm.close")).toBeTruthy();
    streamOpeningLine(h, turnId, "Who pays?");
    expect(h.played).toEqual([]);
    const after = h.controller.getState();
    expect(after.messages).toBe(before.messages);
    expect(after).toMatchObject({
      brainstorm: null,
      phase: "idle",
      canReplayLastReply: before.canReplayLastReply,
    });
    await h.controller.onMicTap();
    expect(lastSent(h, "turn.start").thread).toBeUndefined();
    await h.controller.cancelRecording();

    // Coming back shows the earlier lines; leaving before the partner speaks leaves no trace
    const second = open();
    expect(texts()).toEqual(["Which angle?", "Money.", "Who pays?"]);
    h.controller.closeBrainstorm();
    opened(second, "o2");
    streamOpeningLine(h, "o2", "Too late.");
    expect(h.controller.getState()).toMatchObject({ brainstorm: null, phase: "idle" });
    open();
    expect(texts()).toEqual(["Which angle?", "Money.", "Who pays?"]);

    h.controller.endConversation();
    expect(h.controller.getState()).toMatchObject({ brainstorm: null, messages: [] });
  });

  it("opens the side chat once the reply it cut short is finished, and returns when refused", () => {
    const h = createHarness();
    h.connect();
    h.emit(started("open-1"));
    h.controller.openBrainstorm();
    expect(h.sent.some((m) => m.type === "brainstorm.open")).toBe(false);
    h.emit({ type: "assistant.text.delta", turnId: "open-1", delta: "Hi.", snapshot: "Hi." });
    h.emit({
      type: "assistant.audio.chunk",
      turnId: "open-1",
      sentenceIndex: 0,
      chunkIndex: 0,
      pcmBase64: "AAAA",
      sampleRateHz: 24_000,
      text: "Hi.",
    });
    h.controller.openBrainstorm();
    expect(h.controller.getState().brainstorm).toBeNull();
    h.emit({ type: "turn.completed", turnId: "open-1", userText: "", assistantText: "Hi.", metrics: METRICS });
    expect(h.controller.getState().brainstorm).not.toBeNull();

    const { requestId } = lastSent(h, "brainstorm.open");
    h.emit({ type: "brainstorm.failed", requestId, message: "現在還不能開始" });
    expect(h.controller.getState()).toMatchObject({
      brainstorm: null,
      phase: "idle",
      bannerMessage: "現在還不能開始",
      messages: [{ text: "Hi." }],
    });
  });

  it("goes from the coach's invitation through a silent takeaway straight to the debrief", async () => {
    const h = createHarness();
    h.connect();
    await talkOnce(h, "I see.");

    h.controller.startSummary();
    expect(h.controller.getState()).toMatchObject({ summaryPhase: "preparing", phase: "processing" });
    h.emit({
      type: "session.summary_ready",
      requestId: lastSent(h, "session.summary_start").requestId,
      promptTurnId: "summary-1",
    });
    expect(h.controller.getState().summaryPhase).toBe("active");
    streamOpeningLine(h, "summary-1", "Go ahead.");
    h.drain("summary-1");
    expect(h.controller.getState().phase).toBe("idle");

    const turnId = await talkOnce(h, "");
    const state = h.controller.getState();
    expect(state.messages.some((m) => m.id === `${turnId}:user`)).toBe(true);
    expect(state.messages.some((m) => m.id === `${turnId}:assistant`)).toBe(false);
    expect(state).toMatchObject({ summaryPhase: "off", debrief: { status: "loading" } });

    h.emit({
      type: "session.debrief.ready",
      requestId: lastSent(h, "session.debrief.request").requestId,
      debrief: DEBRIEF,
    });
    expect(h.controller.getState().debrief).toMatchObject({ status: "ready", debrief: DEBRIEF });
  });

  it("auditions and saves an upgrade, and a second tap stops the audition", async () => {
    const h = createHarness();
    h.connect();
    await talkOnce(h, "I see.");
    h.controller.requestDebrief();
    h.emit({
      type: "session.debrief.ready",
      requestId: lastSent(h, "session.debrief.request").requestId,
      debrief: DEBRIEF,
    });

    h.controller.auditionDebriefUpgrade(0);
    expect(h.controller.getState().debrief).toMatchObject({ auditioningIndex: 0 });
    const { requestId } = lastSent(h, "debrief.audition");
    h.emit({ type: "rescue.audio.chunk", requestId, chunkIndex: 0, pcmBase64: "AAAA", sampleRateHz: 24_000 });
    expect(h.played).toContain(requestId);
    h.controller.auditionDebriefUpgrade(0);
    expect(h.controller.getState().debrief).toMatchObject({ auditioningIndex: null });
    expect(h.sent.filter((m) => m.type === "debrief.audition")).toHaveLength(1);

    h.controller.toggleSavedExpression({ register: "casual", english: "It backfires.", chineseNote: "更直接" });
    expect(lastSent(h, "expression.save")).toMatchObject({ english: "It backfires." });
    expect(lastSent(h, "expression.save")).not.toHaveProperty("sourceTurnId");
  });

  it("offers to try again after a failure, and leaving forgets the debrief", async () => {
    const h = createHarness();
    h.connect();
    await talkOnce(h, "I see.");
    h.controller.requestDebrief();
    const first = lastSent(h, "session.debrief.request").requestId;
    h.emit({ type: "session.debrief.failed", requestId: first, message: "請再試一次" });
    expect(h.controller.getState().debrief).toEqual({ status: "failed", message: "請再試一次" });

    h.controller.requestDebrief();
    expect(lastSent(h, "session.debrief.request").requestId).not.toBe(first);
    h.controller.endConversation();
    expect(h.controller.getState().debrief).toBeNull();
    // The answer to a conversation already left is ignored
    h.emit({
      type: "session.debrief.ready",
      requestId: lastSent(h, "session.debrief.request").requestId,
      debrief: DEBRIEF,
    });
    expect(h.controller.getState().debrief).toBeNull();
  });
});
