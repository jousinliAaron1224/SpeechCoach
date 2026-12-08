import { describe, expect, it, vi } from "vitest";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import {
  type HapticCue,
  createConversationController,
} from "../src/session/createConversationController";

function createFakeMobileHarness() {
  let clockMs = 1_000;
  const sentMessages: ClientToGatewayMessage[] = [];
  let gatewayListener: ((event: GatewayToClientEvent) => void) | null = null;
  let openListener: (() => void) | null = null;
  let closeListener: (() => void) | null = null;
  let onMicChunk: ((pcmBase64: string) => void) | null = null;
  let onMicLevel: ((level: number) => void) | null = null;
  let onPlaybackDrained: ((turnId: string) => void) | null = null;
  const playedChunks: Array<{ turnId: string; pcmBase64: string }> = [];
  const enqueuedSentenceIndexes: Array<number | undefined> = [];
  const completedAudioTurns: string[] = [];
  const telemetryLogs: Array<{ turnId: string; ttfaMs: number }> = [];
  const hapticCues: HapticCue[] = [];
  const timers: Array<{
    delayMs: number;
    callback: () => void;
    state: "pending" | "fired" | "cancelled";
  }> = [];
  const counters = { connections: 0, recorderStarts: 0, recorderStops: 0 };

  return {
    now: () => clockMs,
    advanceClock(ms: number) {
      clockMs += ms;
    },
    sentMessages,
    playedChunks,
    enqueuedSentenceIndexes,
    completedAudioTurns,
    telemetryLogs,
    hapticCues,
    timers,
    counters,
    onHaptic(cue: HapticCue) {
      hapticCues.push(cue);
    },
    /** Stands in for setTimeout so reconnection delays can be stepped through by hand. */
    scheduleTimer(callback: () => void, delayMs: number) {
      const timer = { delayMs, callback, state: "pending" as "pending" | "fired" | "cancelled" };
      timers.push(timer);
      return () => {
        if (timer.state === "pending") timer.state = "cancelled";
      };
    },
    pendingTimerDelays(): number[] {
      return timers.filter((t) => t.state === "pending").map((t) => t.delayMs);
    },
    fireNextTimer() {
      const next = timers.find((t) => t.state === "pending");
      if (!next) throw new Error("Expected a pending timer");
      next.state = "fired";
      next.callback();
    },
    latestStartedTurnId(): string {
      const starts = sentMessages.filter((m) => m.type === "turn.start");
      const latest = starts[starts.length - 1];
      if (!latest || latest.type !== "turn.start") {
        throw new Error("Expected a turn.start message to have been sent");
      }
      return latest.turnId;
    },
    emitServerOpen() {
      openListener?.();
    },
    emitServerEvent(event: GatewayToClientEvent) {
      gatewayListener?.(event);
    },
    emitServerClose() {
      closeListener?.();
    },
    /** Opens the socket and has the gateway accept the session. */
    acceptSession() {
      openListener?.();
      gatewayListener?.({
        type: "session.ready",
        sessionId: `sess-${counters.connections}`,
        region: "ap-northeast-1",
        providerMode: "live",
      });
    },
    emitMicAudio(pcmBase64: string) {
      onMicChunk?.(pcmBase64);
    },
    emitMicLevel(level: number) {
      onMicLevel?.(level);
    },
    finishAudioPlayback(turnId: string) {
      onPlaybackDrained?.(turnId);
    },
    transport: {
      connect(handlers: {
        onOpen: () => void;
        onEvent: (event: GatewayToClientEvent) => void;
        onClose: () => void;
      }) {
        counters.connections += 1;
        openListener = handlers.onOpen;
        gatewayListener = handlers.onEvent;
        closeListener = handlers.onClose;
        return {
          send(msg: ClientToGatewayMessage) {
            sentMessages.push(msg);
          },
          close() {},
        };
      },
    },
    recorder: {
      sampleRateHz: 16_000,
      async start(
        onChunk: (pcmBase64: string) => void,
        onLevel?: (level: number) => void,
      ) {
        counters.recorderStarts += 1;
        onMicChunk = onChunk;
        onMicLevel = onLevel ?? null;
      },
      async stop() {
        counters.recorderStops += 1;
        onMicChunk = null;
      },
    },
    player: {
      enqueueChunk(input: {
        turnId: string;
        pcmBase64: string;
        sampleRateHz: number;
        sentenceIndex?: number;
        onFirstAudioStarted: () => void;
        onDrained: (turnId: string) => void;
      }) {
        enqueuedSentenceIndexes.push(input.sentenceIndex);
        onPlaybackDrained = input.onDrained;
        if (playedChunks.filter((c) => c.turnId === input.turnId).length === 0) {
          input.onFirstAudioStarted();
        }
        playedChunks.push({ turnId: input.turnId, pcmBase64: input.pcmBase64 });
      },
      markTurnAudioComplete(turnId: string) {
        completedAudioTurns.push(turnId);
      },
      stopAll() {
        playedChunks.length = 0;
      },
    },
    onTurnTtfaMeasured(entry: { turnId: string; ttfaMs: number }) {
      telemetryLogs.push(entry);
    },
  };
}

describe("Mobile Conversation Flow Seam", () => {
  it("completes a Hold-to-Talk voice turn across Pressable pressIn/pressOut/press events, plays first audio immediately, and records TTFA", async () => {
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: harness.transport,
      recorder: harness.recorder,
      player: harness.player,
      now: harness.now,
      onTurnTtfaMeasured: harness.onTurnTtfaMeasured,
    });

    controller.connect();
    expect(controller.getState().connectionStatus).toBe("connecting");
    expect(controller.getState().connectionNotice).toBeNull();

    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-1",
      region: "ap-northeast-1",
      providerMode: "live",
    });
    expect(controller.getState().connectionStatus).toBe("connected");
    expect(controller.getState().connectionNotice).toBeNull();
    expect(controller.getState().micLabel).toBe("");

    await controller.onMicPressIn();
    expect(controller.getState().micLabel).toBe("放開送出");

    const turnId = harness.latestStartedTurnId();
    harness.emitMicAudio("cGNtLTFh");
    harness.emitServerEvent({
      type: "transcript.interim",
      turnId,
      text: "I'd like to share...",
    });
    expect(controller.getState().liveUserTranscript).toBe("I'd like to share...");

    // 4-second thinking pause while holding button does not interrupt recording
    harness.advanceClock(4_000);
    expect(controller.getState().micLabel).toBe("放開送出");

    // React Native Pressable fires onPressOut followed by onPress on release
    await controller.onMicPressOut();
    await controller.onMicTap();
    expect(controller.getState().micLabel).toBe("思考中…");

    harness.advanceClock(140);
    harness.emitServerEvent({
      type: "transcript.final",
      turnId,
      text: "I'd like to share our Q4 launch plan.",
      sttFinalizeMs: 140,
    });
    expect(controller.getState().messages).toEqual([
      {
        id: `${turnId}:user`,
        turnId,
        role: "user",
        text: "I'd like to share our Q4 launch plan.",
        isStreaming: false,
      },
    ]);

    harness.advanceClock(310);
    harness.emitServerEvent({
      type: "assistant.text.delta",
      turnId,
      delta: "Awesome! ",
      snapshot: "Awesome! ",
    });

    harness.advanceClock(190);
    harness.emitServerEvent({
      type: "assistant.audio.chunk",
      turnId,
      sentenceIndex: 0,
      chunkIndex: 0,
      pcmBase64: "YXVkaW8tMA==",
      sampleRateHz: 24_000,
      text: "Awesome!",
    });

    expect(controller.getState().micLabel).toBe("回應中…");
    expect(controller.getDevTelemetry().lastTtfaMs).toBe(640);
    expect(harness.telemetryLogs).toEqual([{ turnId, ttfaMs: 640 }]);

    harness.emitServerEvent({
      type: "assistant.text.delta",
      turnId,
      delta: "Walk me through the timeline.",
      snapshot: "Awesome! Walk me through the timeline.",
    });
    harness.emitServerEvent({
      type: "turn.completed",
      turnId,
      userText: "I'd like to share our Q4 launch plan.",
      assistantText: "Awesome! Walk me through the timeline.",
      metrics: {
        sttFinalizeMs: 140,
        llmFirstTokenMs: 310,
        llmFirstSentenceMs: 310,
        ttsFirstAudioMs: 65,
        gatewayTtfaMs: 515,
      },
    });

    expect(controller.getState().micLabel).toBe("回應中…");
    // The player learns sentence boundaries and that no more audio is coming
    expect(harness.enqueuedSentenceIndexes).toEqual([0]);
    expect(harness.completedAudioTurns).toEqual([turnId]);
    harness.finishAudioPlayback(turnId);
    expect(controller.getState().micLabel).toBe("");

    expect(controller.getState().messages[1]).toEqual({
      id: `${turnId}:assistant`,
      turnId,
      role: "assistant",
      text: "Awesome! Walk me through the timeline.",
      isStreaming: false,
    });
  });

  it("supports Tap-to-Toggle Pressable gesture sequence, recovers from turn.error, and serializes async mic start/stop without leaking an open mic", async () => {
    const harness = createFakeMobileHarness();
    let micActive = false;
    let resolveMicStart: (() => void) | null = null;

    const slowStartRecorder = {
      sampleRateHz: 16_000,
      start() {
        return new Promise<void>((resolve) => {
          resolveMicStart = () => {
            micActive = true;
            resolve();
          };
        });
      },
      async stop() {
        micActive = false;
      },
    };

    const controller = createConversationController({
      transport: harness.transport,
      recorder: slowStartRecorder,
      player: harness.player,
      now: harness.now,
    });

    controller.connect();
    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-2",
      region: "ap-northeast-1",
      providerMode: "mock",
    });

    // Quick Hold-to-Talk press + release before async recorder.start resolves
    const pressInPromise = controller.onMicPressIn();
    const pressOutPromise = controller.onMicPressOut();
    resolveMicStart!();
    await Promise.all([pressInPromise, pressOutPromise]);

    expect(micActive).toBe(false);
    expect(controller.getState().micLabel).toBe("思考中…");

    harness.emitServerEvent({
      type: "turn.error",
      turnId: "turn-1",
      code: "EMPTY_SPEECH",
      message: "未偵測到語音內容，請再試一次。",
      recoverable: true,
    });
    expect(controller.getState().micLabel).toBe("");
    expect(controller.getState().bannerMessage).toBe("未偵測到語音內容，請再試一次。");

    // Switch to Tap-to-Toggle ("tap") mode and simulate full Pressable tap (pressIn -> pressOut -> press)
    controller.setGestureMode("tap");
    expect(controller.getState().micLabel).toBe("");

    await controller.onMicPressIn();
    await controller.onMicPressOut();
    const tapStartPromise = controller.onMicTap();
    resolveMicStart!();
    await tapStartPromise;

    expect(controller.getState().micLabel).toBe("點一下送出");
    expect(micActive).toBe(true);

    // 6-second thinking pause in Tap-to-Toggle mode does not end the turn
    harness.advanceClock(6_000);
    expect(controller.getState().micLabel).toBe("點一下送出");

    // Second Pressable tap (pressIn -> pressOut -> press) ends and commits the turn
    await controller.onMicPressIn();
    await controller.onMicPressOut();
    await controller.onMicTap();
    expect(micActive).toBe(false);
    expect(controller.getState().micLabel).toBe("思考中…");
  });
});

describe("Mobile Conversation Flow Seam: toggleable Chinese rescue", () => {
  const SUGGESTIONS = [
    {
      english: "I think we should push the launch back a week.",
      chineseMeaning: "我認為上線應該延後一週",
    },
    {
      english: "Could we delay the release by one week?",
      chineseMeaning: "我們可以把發布延後一週嗎",
    },
  ];

  function connectController(initialChineseRescueEnabled?: boolean) {
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: harness.transport,
      recorder: harness.recorder,
      player: harness.player,
      now: harness.now,
      initialChineseRescueEnabled,
    });
    controller.connect();
    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-1",
      region: "ap-northeast-1",
      providerMode: "live",
    });
    return { harness, controller };
  }

  async function speakTurn(
    harness: ReturnType<typeof createFakeMobileHarness>,
    controller: ReturnType<typeof createConversationController>,
    transcript: string,
  ) {
    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    await controller.onMicPressOut();
    harness.emitServerEvent({
      type: "transcript.final",
      turnId,
      text: transcript,
      sttFinalizeMs: 100,
    });
    return turnId;
  }

  it("rescue on: Chinese speech opens the 你可以這樣說 card, a suggestion can be auditioned, and repeating it in English continues the conversation", async () => {
    const { harness, controller } = connectController();

    // The switch is on by default and the gateway is told when the session starts
    expect(controller.getState().chineseRescueEnabled).toBe(true);
    expect(harness.sentMessages[0]).toEqual({
      type: "session.start",
      chineseRescueEnabled: true,
      ttsSpeed: 1,
    });
    expect(controller.getState().rescueCard).toBeNull();

    const rescueTurnId = await speakTurn(
      harness,
      controller,
      "I think we should 那個…延後一個禮拜上線",
    );
    expect(controller.getState().phase).toBe("processing");

    harness.emitServerEvent({
      type: "rescue.suggestions",
      turnId: rescueTurnId,
      userText: "I think we should 那個…延後一個禮拜上線",
      suggestions: SUGGESTIONS,
    });

    let state = controller.getState();
    expect(state.phase).toBe("idle");
    expect(state.rescueCard).toEqual({
      title: "你可以這樣說",
      suggestions: SUGGESTIONS,
      auditioningIndex: null,
    });
    expect(state.micLabel).toBe("");
    // The Chinese utterance stays visible as the user's own bubble, with no AI reply
    expect(state.messages).toEqual([
      {
        id: `${rescueTurnId}:user`,
        turnId: rescueTurnId,
        role: "user",
        text: "I think we should 那個…延後一個禮拜上線",
        isStreaming: false,
        isRescueTurn: true,
      },
    ]);

    // Tap 試聽 on the second suggestion
    controller.auditionRescueSuggestion(1);
    const audition = harness.sentMessages.at(-1);
    if (audition?.type !== "rescue.audition") {
      throw new Error("Expected a rescue.audition message");
    }
    expect(audition).toMatchObject({ turnId: rescueTurnId, suggestionIndex: 1 });
    expect(controller.getState().rescueCard?.auditioningIndex).toBe(1);

    harness.emitServerEvent({
      type: "rescue.audio.chunk",
      requestId: audition.requestId,
      chunkIndex: 0,
      pcmBase64: "YXVkaXRpb24=",
      sampleRateHz: 24_000,
    });
    expect(harness.playedChunks).toEqual([
      { turnId: audition.requestId, pcmBase64: "YXVkaXRpb24=" },
    ]);
    // Listening to a preview never blocks the microphone
    expect(controller.getState().phase).toBe("idle");

    harness.emitServerEvent({
      type: "rescue.audio.completed",
      requestId: audition.requestId,
    });
    expect(controller.getState().rescueCard?.auditioningIndex).toBe(1);
    harness.finishAudioPlayback(audition.requestId);
    expect(controller.getState().rescueCard?.auditioningIndex).toBeNull();

    // The card stays up while the user reads the sentence aloud
    const followUpTurnId = await speakTurn(
      harness,
      controller,
      "Could we delay the release by one week?",
    );
    expect(controller.getState().rescueCard).not.toBeNull();

    // Once the AI picks the conversation back up, the card goes away
    harness.emitServerEvent({
      type: "assistant.text.delta",
      turnId: followUpTurnId,
      delta: "Sure, ",
      snapshot: "Sure, ",
    });
    state = controller.getState();
    expect(state.rescueCard).toBeNull();
    expect(state.messages.map((m) => m.text)).toEqual([
      "I think we should 那個…延後一個禮拜上線",
      "Could we delay the release by one week?",
      "Sure, ",
    ]);
  });

  it("starting to speak stops a preview that is still playing and ignores its late audio", async () => {
    const { harness, controller } = connectController();
    const rescueTurnId = await speakTurn(harness, controller, "延後上線怎麼說");
    harness.emitServerEvent({
      type: "rescue.suggestions",
      turnId: rescueTurnId,
      userText: "延後上線怎麼說",
      suggestions: SUGGESTIONS,
    });

    controller.auditionRescueSuggestion(0);
    const audition = harness.sentMessages.at(-1);
    if (audition?.type !== "rescue.audition") {
      throw new Error("Expected a rescue.audition message");
    }
    harness.emitServerEvent({
      type: "rescue.audio.chunk",
      requestId: audition.requestId,
      chunkIndex: 0,
      pcmBase64: "YQ==",
      sampleRateHz: 24_000,
    });

    await controller.onMicPressIn();
    expect(harness.playedChunks).toEqual([]);
    expect(controller.getState().phase).toBe("recording");
    expect(controller.getState().rescueCard?.auditioningIndex).toBeNull();

    harness.emitServerEvent({
      type: "rescue.audio.chunk",
      requestId: audition.requestId,
      chunkIndex: 1,
      pcmBase64: "Yg==",
      sampleRateHz: 24_000,
    });
    expect(harness.playedChunks).toEqual([]);
  });

  it("can be switched off mid-conversation: the gateway is told, the card closes, and it can be switched back on", async () => {
    const { harness, controller } = connectController();
    const rescueTurnId = await speakTurn(harness, controller, "延後上線怎麼說");
    harness.emitServerEvent({
      type: "rescue.suggestions",
      turnId: rescueTurnId,
      userText: "延後上線怎麼說",
      suggestions: SUGGESTIONS,
    });
    expect(controller.getState().rescueCard).not.toBeNull();

    controller.setChineseRescueEnabled(false);
    expect(harness.sentMessages.at(-1)).toEqual({
      type: "session.update",
      chineseRescueEnabled: false,
    });
    expect(controller.getState().chineseRescueEnabled).toBe(false);
    expect(controller.getState().rescueCard).toBeNull();
    expect(controller.getState().micLabel).toBe("");

    // With the switch off, Chinese speech is just a normal turn: no card appears
    const turnId = await speakTurn(harness, controller, "我想延後一個禮拜上線");
    harness.emitServerEvent({
      type: "assistant.text.delta",
      turnId,
      delta: "No problem.",
      snapshot: "No problem.",
    });
    harness.emitServerEvent({
      type: "turn.completed",
      turnId,
      userText: "我想延後一個禮拜上線",
      assistantText: "No problem.",
      metrics: {
        sttFinalizeMs: 1,
        llmFirstTokenMs: 1,
        llmFirstSentenceMs: 1,
        ttsFirstAudioMs: 1,
        gatewayTtfaMs: 1,
      },
    });
    expect(controller.getState().rescueCard).toBeNull();
    expect(controller.getState().phase).toBe("idle");

    controller.setChineseRescueEnabled(true);
    expect(harness.sentMessages.at(-1)).toEqual({
      type: "session.update",
      chineseRescueEnabled: true,
    });
  });

  it("remembers the switch across a reconnect and lets the user close the card by hand", async () => {
    const { harness, controller } = connectController(false);
    expect(harness.sentMessages[0]).toEqual({
      type: "session.start",
      chineseRescueEnabled: false,
      ttsSpeed: 1,
    });

    controller.setChineseRescueEnabled(true);
    controller.connect();
    harness.emitServerOpen();
    expect(harness.sentMessages.at(-1)).toEqual({
      type: "session.start",
      chineseRescueEnabled: true,
      ttsSpeed: 1,
    });
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-2",
      region: "ap-northeast-1",
      providerMode: "live",
    });

    const rescueTurnId = await speakTurn(harness, controller, "延後上線怎麼說");
    harness.emitServerEvent({
      type: "rescue.suggestions",
      turnId: rescueTurnId,
      userText: "延後上線怎麼說",
      suggestions: SUGGESTIONS,
    });
    controller.dismissRescueCard();
    expect(controller.getState().rescueCard).toBeNull();
  });

  it("never shows any level label or negative wording in the rescue copy", async () => {
    const { harness, controller } = connectController();
    const rescueTurnId = await speakTurn(harness, controller, "延後上線怎麼說");
    harness.emitServerEvent({
      type: "rescue.suggestions",
      turnId: rescueTurnId,
      userText: "延後上線怎麼說",
      suggestions: SUGGESTIONS,
    });
    const state = controller.getState();
    const copy = [
      state.rescueCard?.title,
      state.micLabel,
      state.chineseRescueLabel,
    ].join(" ");
    expect(copy).not.toMatch(/初學|程度|錯誤|中式英文|新手|等級/);
    expect(state.chineseRescueLabel).toBe("即時切中文求救");
  });
});

describe("Mobile Conversation Flow Seam: rescue card across a dropped connection", () => {
  it("closes the card when the connection drops, since a new session cannot play its previews", async () => {
    let closeListener: (() => void) | null = null;
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: {
        connect(handlers) {
          closeListener = handlers.onClose;
          return harness.transport.connect(handlers);
        },
      },
      recorder: harness.recorder,
      player: harness.player,
      now: harness.now,
    });
    controller.connect();
    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-1",
      region: "ap-northeast-1",
      providerMode: "live",
    });
    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    await controller.onMicPressOut();
    harness.emitServerEvent({
      type: "rescue.suggestions",
      turnId,
      userText: "延後上線怎麼說",
      suggestions: [
        { english: "Let's push it back.", chineseMeaning: "我們延後吧" },
        { english: "Can we delay it?", chineseMeaning: "可以延後嗎" },
      ],
    });
    controller.auditionRescueSuggestion(0);
    expect(controller.getState().rescueCard?.auditioningIndex).toBe(0);

    (closeListener as (() => void) | null)?.();

    expect(controller.getState().rescueCard).toBeNull();
    expect(controller.getState().connectionStatus).toBe("disconnected");
  });
});

describe("Mobile Conversation Flow Seam: session soft limit", () => {
  it("shows the gateway's gentle wrap-up nudge without blocking the next turn", async () => {
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: harness.transport,
      recorder: harness.recorder,
      player: harness.player,
      now: harness.now,
    });
    controller.connect();
    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-1",
      region: "ap-northeast-1",
      providerMode: "live",
    });

    harness.emitServerEvent({
      type: "session.soft_limit",
      reason: "turns",
      message: "這場已經聊得很充實了！",
    });
    expect(controller.getState().bannerMessage).toBe("這場已經聊得很充實了！");
    expect(controller.getState().phase).toBe("idle");

    await controller.onMicPressIn();
    expect(controller.getState().phase).toBe("recording");
    expect(controller.getState().bannerMessage).toBeNull();
  });
});

describe("Mobile Conversation Flow Seam: sign-in token, AI speed/voice and replay", () => {
  function setup(options?: {
    getAccessToken?: () => Promise<string | null>;
  }) {
    const harness = createFakeMobileHarness();
    const savedPreferences: unknown[] = [];
    const controller = createConversationController({
      transport: harness.transport,
      recorder: harness.recorder,
      player: harness.player,
      now: harness.now,
      getAccessToken: options?.getAccessToken,
      onPreferencesChanged: (prefs) => savedPreferences.push(prefs),
    });
    const ready = () =>
      harness.emitServerEvent({
        type: "session.ready",
        sessionId: "sess-1",
        region: "ap-northeast-1",
        providerMode: "live",
      });
    return { harness, controller, savedPreferences, ready };
  }

  async function completeTurnWithAudio(
    harness: ReturnType<typeof createFakeMobileHarness>,
    controller: ReturnType<typeof createConversationController>,
    audio: string[],
  ) {
    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    await controller.onMicPressOut();
    audio.forEach((pcmBase64, chunkIndex) =>
      harness.emitServerEvent({
        type: "assistant.audio.chunk",
        turnId,
        sentenceIndex: 0,
        chunkIndex,
        pcmBase64,
        sampleRateHz: 24_000,
        text: "Sure.",
      }),
    );
    harness.emitServerEvent({
      type: "turn.completed",
      turnId,
      userText: "Hi.",
      assistantText: "Sure.",
      metrics: {
        sttFinalizeMs: 1,
        llmFirstTokenMs: 1,
        llmFirstSentenceMs: 1,
        ttsFirstAudioMs: 1,
        gatewayTtfaMs: 1,
      },
    });
    harness.finishAudioPlayback(turnId);
    return turnId;
  }

  it("presents the sign-in token when the session starts, fetching a fresh one on every reconnect", async () => {
    const tokens = ["token-1", "token-2"];
    const { harness, controller } = setup({
      getAccessToken: async () => tokens.shift() ?? null,
    });

    controller.connect();
    harness.emitServerOpen();
    await Promise.resolve();
    await Promise.resolve();
    expect(harness.sentMessages).toEqual([
      {
        type: "session.start",
        chineseRescueEnabled: true,
        ttsSpeed: 1,
        accessToken: "token-1",
      },
    ]);

    controller.connect();
    harness.emitServerOpen();
    await Promise.resolve();
    await Promise.resolve();
    expect(harness.sentMessages.at(-1)).toMatchObject({ accessToken: "token-2" });
  });

  it("switches AI speaking speed and voice mid-conversation, tells the gateway, and hands the change over to be saved", async () => {
    const { harness, controller, savedPreferences, ready } = setup();
    controller.connect();
    harness.emitServerOpen();
    ready();
    expect(controller.getState()).toMatchObject({ ttsSpeed: 1, voiceId: null });

    controller.setTtsSpeed(0.8);
    expect(harness.sentMessages.at(-1)).toEqual({ type: "session.update", ttsSpeed: 0.8 });
    controller.setVoiceId("Eleanor");
    expect(harness.sentMessages.at(-1)).toEqual({ type: "session.update", voiceId: "Eleanor" });
    controller.setChineseRescueEnabled(false);

    expect(controller.getState()).toMatchObject({ ttsSpeed: 0.8, voiceId: "Eleanor" });
    expect(savedPreferences).toEqual([
      { chineseRescueEnabled: true, ttsSpeed: 0.8, voiceId: null },
      { chineseRescueEnabled: true, ttsSpeed: 0.8, voiceId: "Eleanor" },
      { chineseRescueEnabled: false, ttsSpeed: 0.8, voiceId: "Eleanor" },
    ]);

    // Choosing the same value again is a no-op
    const sentCount = harness.sentMessages.length;
    controller.setTtsSpeed(0.8);
    expect(harness.sentMessages).toHaveLength(sentCount);

    // The chosen settings are sent again when reconnecting
    controller.connect();
    harness.emitServerOpen();
    expect(harness.sentMessages.at(-1)).toEqual({
      type: "session.start",
      chineseRescueEnabled: false,
      ttsSpeed: 0.8,
      voiceId: "Eleanor",
    });
  });

  it("applies preferences loaded from the profile without saving them back", async () => {
    const { harness, controller, savedPreferences, ready } = setup();
    controller.connect();
    harness.emitServerOpen();
    ready();

    controller.applyStoredPreferences({
      chineseRescueEnabled: false,
      ttsSpeed: 1.2,
      voiceId: "Duncan",
    });

    expect(controller.getState()).toMatchObject({
      chineseRescueEnabled: false,
      ttsSpeed: 1.2,
      voiceId: "Duncan",
    });
    expect(harness.sentMessages.at(-1)).toEqual({
      type: "session.update",
      chineseRescueEnabled: false,
      ttsSpeed: 1.2,
      voiceId: "Duncan",
    });
    expect(savedPreferences).toEqual([]);
  });

  it("replays the latest AI reply from audio it already has, without asking the gateway for anything", async () => {
    const { harness, controller, ready } = setup();
    controller.connect();
    harness.emitServerOpen();
    ready();
    expect(controller.getState().canReplayLastReply).toBe(false);
    controller.replayLastReply();
    expect(controller.getState().phase).toBe("idle");

    await completeTurnWithAudio(harness, controller, ["b2xk"]);
    await completeTurnWithAudio(harness, controller, ["YQ==", "Yg=="]);
    expect(controller.getState().canReplayLastReply).toBe(true);
    expect(controller.getState().phase).toBe("idle");

    const sentBefore = harness.sentMessages.length;
    harness.playedChunks.length = 0;
    controller.replayLastReply();

    // Only the most recent reply is replayed
    expect(harness.playedChunks.map((c) => c.pcmBase64)).toEqual(["YQ==", "Yg=="]);
    expect(harness.sentMessages).toHaveLength(sentBefore);
    expect(controller.getState().phase).toBe("playing");

    harness.finishAudioPlayback(harness.playedChunks[0]!.turnId);
    expect(controller.getState().phase).toBe("idle");

    // Tapping replay again while it plays stops it
    controller.replayLastReply();
    expect(controller.getState().phase).toBe("playing");
    controller.replayLastReply();
    expect(controller.getState().phase).toBe("idle");
    expect(harness.playedChunks).toEqual([]);
  });

  it("explains in plain words when the account is taken over by another device", async () => {
    const { harness, controller, ready } = setup();
    controller.connect();
    harness.emitServerOpen();
    ready();
    harness.emitServerEvent({
      type: "turn.error",
      code: "SESSION_REPLACED",
      message: "這個帳號已在另一個裝置開始對話，這裡先暫停。",
      recoverable: false,
    });
    expect(controller.getState().connectionNotice).toEqual({
      message: "這個帳號已在另一個裝置開始對話，這裡先暫停。",
      canRetry: true,
    });
  });
});

describe("Mobile Conversation Flow Seam: replay keeps the last complete reply", () => {
  it("does not let an interrupted reply replace the replayable one, and still replays while offline", async () => {
    let closeListener: (() => void) | null = null;
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: {
        connect(handlers) {
          closeListener = handlers.onClose;
          return harness.transport.connect(handlers);
        },
      },
      recorder: harness.recorder,
      player: harness.player,
      now: harness.now,
    });
    controller.connect();
    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-1",
      region: "ap-northeast-1",
      providerMode: "live",
    });

    const audioChunk = (turnId: string, pcmBase64: string) =>
      harness.emitServerEvent({
        type: "assistant.audio.chunk",
        turnId,
        sentenceIndex: 0,
        chunkIndex: 0,
        pcmBase64,
        sampleRateHz: 24_000,
        text: "Sure.",
      });

    // Turn 1 completes cleanly
    await controller.onMicPressIn();
    const first = harness.latestStartedTurnId();
    await controller.onMicPressOut();
    audioChunk(first, "Y29tcGxldGU=");
    harness.emitServerEvent({
      type: "turn.completed",
      turnId: first,
      userText: "Hi.",
      assistantText: "Sure.",
      metrics: { sttFinalizeMs: 1, llmFirstTokenMs: 1, llmFirstSentenceMs: 1, ttsFirstAudioMs: 1, gatewayTtfaMs: 1 },
    });
    harness.finishAudioPlayback(first);

    // Turn 2 breaks off halfway through its reply
    await controller.onMicPressIn();
    const second = harness.latestStartedTurnId();
    await controller.onMicPressOut();
    audioChunk(second, "aGFsZg==");
    harness.emitServerEvent({
      type: "turn.error",
      turnId: second,
      code: "TTS_FAILED",
      message: "聲音暫時播不出來，請再試一次。",
      recoverable: true,
    });

    (closeListener as (() => void) | null)?.();
    expect(controller.getState().connectionStatus).toBe("disconnected");

    harness.playedChunks.length = 0;
    controller.replayLastReply();
    expect(harness.playedChunks.map((c) => c.pcmBase64)).toEqual(["Y29tcGxldGU="]);
  });
});

describe("Mobile Conversation Flow Seam: reconnecting and switching accounts", () => {
  function setupWithSockets() {
    const harness = createFakeMobileHarness();
    const sockets: Array<{
      onOpen: () => void;
      onEvent: (event: GatewayToClientEvent) => void;
      onClose: () => void;
      sent: ClientToGatewayMessage[];
    }> = [];
    const controller = createConversationController({
      transport: {
        connect(handlers) {
          const socket = { ...handlers, sent: [] as ClientToGatewayMessage[] };
          sockets.push(socket);
          return {
            send(msg) {
              socket.sent.push(msg);
            },
            close() {},
          };
        },
      },
      recorder: harness.recorder,
      player: harness.player,
      now: harness.now,
    });
    const ready = (index: number) => {
      sockets[index]!.onOpen();
      sockets[index]!.onEvent({
        type: "session.ready",
        sessionId: `sess-${index}`,
        region: "ap-northeast-1",
        providerMode: "live",
      });
    };
    return { harness, controller, sockets, ready };
  }

  it("ignores a late close or event from a connection that has already been replaced", () => {
    const { controller, sockets, ready } = setupWithSockets();
    controller.connect();
    ready(0);

    controller.connect();
    ready(1);
    expect(controller.getState().connectionStatus).toBe("connected");

    // The old socket finally reports its close, and a stray event
    sockets[0]!.onClose();
    sockets[0]!.onEvent({
      type: "turn.error",
      code: "SESSION_REPLACED",
      message: "這個帳號已在另一個裝置開始對話，這裡先暫停。",
      recoverable: false,
    });

    expect(controller.getState().connectionStatus).toBe("connected");
    expect(controller.getState().bannerMessage).toBeNull();
  });

  it("starts a fresh conversation after an account switch: nothing from the previous account stays on screen", async () => {
    const { controller, sockets, ready } = setupWithSockets();
    controller.connect();
    ready(0);
    controller.setVoiceId("Eleanor");

    await controller.onMicPressIn();
    await controller.onMicPressOut();
    sockets[0]!.onEvent({
      type: "transcript.final",
      turnId: "turn-1",
      text: "Something private from the first account.",
      sttFinalizeMs: 100,
    });
    sockets[0]!.onEvent({
      type: "turn.completed",
      turnId: "turn-1",
      userText: "Something private from the first account.",
      assistantText: "Noted.",
      metrics: { sttFinalizeMs: 1, llmFirstTokenMs: 1, llmFirstSentenceMs: 1, ttsFirstAudioMs: 1, gatewayTtfaMs: 1 },
    });
    expect(controller.getState().messages).not.toEqual([]);

    // The next account has no stored voice: back to the default
    controller.applyStoredPreferences({ voiceId: null, ttsSpeed: 1.2 });
    controller.startFreshConversation();

    expect(controller.getState()).toMatchObject({
      messages: [],
      rescueCard: null,
      canReplayLastReply: false,
      phase: "idle",
      connectionStatus: "connecting",
      voiceId: null,
    });
    sockets[1]!.onOpen();
    expect(sockets[1]!.sent).toEqual([
      { type: "session.start", chineseRescueEnabled: true, ttsSpeed: 1.2 },
    ]);
  });
});

const RECONNECTING_NOTICE = {
  message: "網路暫時不太穩定，正在重新連線…",
  canRetry: false,
};
const UNREACHABLE_NOTICE = {
  message: "目前連不上練習夥伴，請確認網路後再試一次。",
  canRetry: true,
};
const TURN_METRICS = {
  sttFinalizeMs: 140,
  llmFirstTokenMs: 310,
  llmFirstSentenceMs: 310,
  ttsFirstAudioMs: 65,
  gatewayTtfaMs: 515,
};

/** A connected controller wired to the harness's haptics and hand-stepped timers. */
function createConnectedStage(
  overrides?: Partial<Parameters<typeof createConversationController>[0]>,
) {
  const harness = createFakeMobileHarness();
  const controller = createConversationController({
    transport: harness.transport,
    recorder: harness.recorder,
    player: harness.player,
    now: harness.now,
    onHaptic: harness.onHaptic,
    scheduleTimer: harness.scheduleTimer,
    onTurnTtfaMeasured: harness.onTurnTtfaMeasured,
    ...overrides,
  });
  controller.connect();
  harness.acceptSession();
  return { harness, controller };
}

function emitReplyAudio(
  harness: ReturnType<typeof createFakeMobileHarness>,
  turnId: string,
  pcmBase64 = "YXVkaW8=",
  chunkIndex = 0,
) {
  harness.emitServerEvent({
    type: "assistant.audio.chunk",
    turnId,
    sentenceIndex: 0,
    chunkIndex,
    pcmBase64,
    sampleRateHz: 24_000,
    text: "Sure.",
  });
}

function emitTurnCompleted(
  harness: ReturnType<typeof createFakeMobileHarness>,
  turnId: string,
) {
  harness.emitServerEvent({
    type: "turn.completed",
    turnId,
    userText: "Hi.",
    assistantText: "Sure.",
    metrics: TURN_METRICS,
  });
}

/** One whole spoken turn with an AI reply that finishes playing. */
async function completeSpokenTurn(
  harness: ReturnType<typeof createFakeMobileHarness>,
  controller: ReturnType<typeof createConversationController>,
) {
  await controller.onMicPressIn();
  const turnId = harness.latestStartedTurnId();
  await controller.onMicPressOut();
  emitReplyAudio(harness, turnId);
  emitTurnCompleted(harness, turnId);
  harness.finishAudioPlayback(turnId);
  return turnId;
}

/** A recorder whose start only finishes when the test says so, like a slow permission prompt. */
function createSlowStartRecorder() {
  const calls: string[] = [];
  const pendingStarts: Array<() => void> = [];
  let micActive = false;
  return {
    calls,
    isMicActive: () => micActive,
    finishNextStart() {
      const finish = pendingStarts.shift();
      if (!finish) throw new Error("Expected a recorder start in progress");
      finish();
    },
    recorder: {
      sampleRateHz: 16_000,
      start() {
        calls.push("start");
        return new Promise<void>((resolve) => {
          pendingStarts.push(() => {
            micActive = true;
            resolve();
          });
        });
      },
      async stop() {
        calls.push("stop");
        micActive = false;
      },
    },
  };
}

describe("Mobile Conversation Flow Seam: swipe to cancel a recording", () => {
  it("throws the recording away: the gateway is told, nothing becomes a bubble, and late events for it are ignored", async () => {
    const { harness, controller } = createConnectedStage();

    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    harness.emitServerEvent({ type: "transcript.interim", turnId, text: "I think we..." });
    expect(controller.getState().liveUserTranscript).toBe("I think we...");

    await controller.cancelRecording();

    expect(harness.sentMessages.at(-1)).toEqual({ type: "turn.cancel", turnId });
    expect(harness.sentMessages.some((m) => m.type === "turn.stop")).toBe(false);
    expect(harness.counters.recorderStops).toBe(1);
    expect(controller.getState()).toMatchObject({
      phase: "idle",
      liveUserTranscript: "",
      isRecordingLocked: false,
      messages: [],
      bannerMessage: null,
    });
    expect(harness.hapticCues).toEqual(["recordingStarted", "recordingCancelled"]);

    // The gateway may still have events for the cancelled turn on the way
    harness.emitServerEvent({ type: "transcript.interim", turnId, text: "I think we should" });
    harness.emitServerEvent({
      type: "transcript.final",
      turnId,
      text: "I think we should",
      sttFinalizeMs: 100,
    });
    harness.emitServerEvent({
      type: "assistant.text.delta",
      turnId,
      delta: "Go on.",
      snapshot: "Go on.",
    });
    emitReplyAudio(harness, turnId);
    emitTurnCompleted(harness, turnId);
    harness.emitServerEvent({
      type: "turn.error",
      turnId,
      code: "EMPTY_SPEECH",
      message: "未偵測到語音內容，請再試一次。",
      recoverable: true,
    });

    expect(controller.getState()).toMatchObject({
      phase: "idle",
      liveUserTranscript: "",
      messages: [],
      bannerMessage: null,
      canReplayLastReply: false,
    });
    expect(harness.playedChunks).toEqual([]);
    expect(harness.hapticCues).toEqual(["recordingStarted", "recordingCancelled"]);

    // Speaking again right away works as usual, as a new turn
    await controller.onMicPressIn();
    expect(controller.getState().phase).toBe("recording");
    expect(harness.latestStartedTurnId()).not.toBe(turnId);
  });

  it("does nothing unless a recording is in progress", async () => {
    const { harness, controller } = createConnectedStage();
    const sentWhenIdle = harness.sentMessages.length;

    await controller.cancelRecording();
    expect(harness.sentMessages).toHaveLength(sentWhenIdle);
    expect(harness.hapticCues).toEqual([]);

    await controller.onMicPressIn();
    await controller.onMicPressOut();
    expect(controller.getState().phase).toBe("processing");
    await controller.cancelRecording();
    expect(controller.getState().phase).toBe("processing");
    expect(harness.sentMessages.some((m) => m.type === "turn.cancel")).toBe(false);
    expect(harness.hapticCues).not.toContain("recordingCancelled");
  });

  it("is safe while the microphone is still starting: the mic never stays open and no start cue is raised", async () => {
    const slow = createSlowStartRecorder();
    const { harness, controller } = createConnectedStage({ recorder: slow.recorder });

    const pressIn = controller.onMicPressIn();
    const cancel = controller.cancelRecording();
    expect(controller.getState().phase).toBe("idle");
    slow.finishNextStart();
    await Promise.all([pressIn, cancel]);

    expect(slow.isMicActive()).toBe(false);
    expect(slow.calls).toEqual(["start", "stop"]);
    expect(harness.sentMessages.filter((m) => m.type === "turn.cancel")).toHaveLength(1);
    expect(harness.hapticCues).toEqual(["recordingCancelled"]);
    expect(controller.getState().phase).toBe("idle");
  });

  it("keeps microphone start and stop in order when the user cancels and immediately speaks again", async () => {
    const slow = createSlowStartRecorder();
    const { harness, controller } = createConnectedStage({ recorder: slow.recorder });

    const firstPress = controller.onMicPressIn();
    const cancel = controller.cancelRecording();
    const secondPress = controller.onMicPressIn();
    expect(controller.getState().phase).toBe("recording");
    // The second recording must wait until the first one has been started and stopped
    expect(slow.calls).toEqual(["start"]);

    slow.finishNextStart();
    await Promise.all([firstPress, cancel]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(slow.calls).toEqual(["start", "stop", "start"]);

    slow.finishNextStart();
    await secondPress;
    expect(slow.isMicActive()).toBe(true);
    expect(controller.getState().phase).toBe("recording");
    expect(harness.hapticCues).toEqual(["recordingCancelled", "recordingStarted"]);
  });

  it("does not send audio of a cancelled recording", async () => {
    const { harness, controller } = createConnectedStage();
    let lateChunk: ((pcmBase64: string) => void) | null = null;
    const originalStart = harness.recorder.start;
    harness.recorder.start = async (onChunk, onLevel) => {
      lateChunk = onChunk;
      await originalStart(onChunk, onLevel);
    };

    await controller.onMicPressIn();
    harness.emitMicAudio("Zmlyc3Q=");
    await controller.cancelRecording();
    (lateChunk as ((pcmBase64: string) => void) | null)?.("bGF0ZQ==");

    const audio = harness.sentMessages.filter((m) => m.type === "turn.audio");
    expect(audio).toHaveLength(1);
  });
});

describe("Mobile Conversation Flow Seam: swipe up to lock a hold-to-talk recording", () => {
  it("keeps recording hands-free after the finger lifts, and one tap sends the turn like a normal stop", async () => {
    const { harness, controller } = createConnectedStage();

    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    expect(controller.getState().isRecordingLocked).toBe(false);

    controller.lockRecording();
    let state = controller.getState();
    expect(state.isRecordingLocked).toBe(true);
    expect(state.micLabel).toBe("點一下送出");
    expect(harness.hapticCues).toEqual(["recordingStarted", "recordingLocked"]);

    // Lifting the finger no longer ends the recording
    await controller.onMicPressOut();
    state = controller.getState();
    expect(state.phase).toBe("recording");
    expect(state.isRecordingLocked).toBe(true);
    expect(harness.sentMessages.some((m) => m.type === "turn.stop")).toBe(false);
    harness.emitMicAudio("c3RpbGwtcmVjb3JkaW5n");
    expect(harness.sentMessages.at(-1)).toMatchObject({ type: "turn.audio", turnId });

    await controller.onMicTap();
    state = controller.getState();
    expect(state.phase).toBe("processing");
    expect(state.isRecordingLocked).toBe(false);
    expect(harness.sentMessages.at(-1)).toEqual({ type: "turn.stop", turnId });
    expect(harness.counters.recorderStops).toBe(1);
    expect(harness.hapticCues).toEqual(["recordingStarted", "recordingLocked", "turnSent"]);
  });

  it("only locks a hold-to-talk recording, and only once", async () => {
    const { harness, controller } = createConnectedStage();

    // Nothing to lock while idle
    controller.lockRecording();
    expect(controller.getState().isRecordingLocked).toBe(false);

    await controller.onMicPressIn();
    controller.lockRecording();
    controller.lockRecording();
    expect(harness.hapticCues.filter((cue) => cue === "recordingLocked")).toHaveLength(1);
    await controller.onMicTap();
    harness.emitServerEvent({
      type: "turn.error",
      code: "EMPTY_SPEECH",
      message: "未偵測到語音內容，請再試一次。",
      recoverable: true,
    });

    // Tap-to-toggle recordings are already hands-free
    controller.setGestureMode("tap");
    await controller.onMicTap();
    expect(controller.getState().phase).toBe("recording");
    controller.lockRecording();
    expect(controller.getState().isRecordingLocked).toBe(false);
    expect(controller.getState().micLabel).toBe("點一下送出");
    expect(harness.hapticCues.filter((cue) => cue === "recordingLocked")).toHaveLength(1);
  });

  it("releases the lock whenever the recording ends: cancelled, failed, or the connection dropped", async () => {
    const { harness, controller } = createConnectedStage();

    await controller.onMicPressIn();
    controller.lockRecording();
    await controller.cancelRecording();
    expect(controller.getState().isRecordingLocked).toBe(false);

    await controller.onMicPressIn();
    controller.lockRecording();
    harness.emitServerEvent({
      type: "turn.error",
      turnId: harness.latestStartedTurnId(),
      code: "STT_FAILED",
      message: "剛剛沒聽清楚，請再說一次。",
      recoverable: true,
    });
    expect(controller.getState()).toMatchObject({ phase: "idle", isRecordingLocked: false });

    await controller.onMicPressIn();
    controller.lockRecording();
    harness.emitServerClose();
    expect(controller.getState()).toMatchObject({ phase: "idle", isRecordingLocked: false });

    // A tap after the lock is gone must not start or stop anything in hold mode
    const sent = harness.sentMessages.length;
    await controller.onMicTap();
    expect(harness.sentMessages).toHaveLength(sent);
  });
});

describe("Mobile Conversation Flow Seam: live microphone level", () => {
  it("forwards levels only while recording, clamped to 0..1, without waking the screen's listeners", async () => {
    const { harness, controller } = createConnectedStage();
    const levels: number[] = [];
    const unsubscribe = controller.subscribeMicLevel((level) => levels.push(level));

    // Not recording yet
    harness.emitMicLevel(0.7);
    expect(levels).toEqual([]);

    await controller.onMicPressIn();
    let screenUpdates = 0;
    const unsubscribeScreen = controller.subscribe(() => {
      screenUpdates += 1;
    });
    const stateBefore = controller.getState();

    harness.emitMicLevel(0.5);
    harness.emitMicLevel(1.7);
    harness.emitMicLevel(-0.2);
    harness.emitMicLevel(Number.NaN);
    expect(levels).toEqual([0.5, 1, 0, 0]);
    expect(screenUpdates).toBe(0);
    expect(controller.getState()).toBe(stateBefore);
    unsubscribeScreen();

    // Ending the recording brings the meter back to rest exactly once
    await controller.onMicPressOut();
    expect(levels).toEqual([0.5, 1, 0, 0, 0]);
    harness.emitMicLevel(0.9);
    expect(levels).toEqual([0.5, 1, 0, 0, 0]);

    unsubscribe();
    harness.emitServerEvent({
      type: "turn.error",
      code: "EMPTY_SPEECH",
      message: "未偵測到語音內容，請再試一次。",
      recoverable: true,
    });
    await controller.onMicPressIn();
    harness.emitMicLevel(0.6);
    expect(levels).toEqual([0.5, 1, 0, 0, 0]);
  });

  it("brings the level back to 0 once when a recording is cancelled", async () => {
    const { harness, controller } = createConnectedStage();
    const levels: number[] = [];
    controller.subscribeMicLevel((level) => levels.push(level));

    await controller.onMicPressIn();
    harness.emitMicLevel(0.4);
    await controller.cancelRecording();
    harness.emitMicLevel(0.8);

    expect(levels).toEqual([0.4, 0]);
  });
});

describe("Mobile Conversation Flow Seam: haptic cues", () => {
  it("marks the start of a recording, sending the turn, and the first audio of a new reply, once each", async () => {
    const { harness, controller } = createConnectedStage();

    await controller.onMicPressIn();
    expect(harness.hapticCues).toEqual(["recordingStarted"]);
    const turnId = harness.latestStartedTurnId();

    await controller.onMicPressOut();
    expect(harness.hapticCues).toEqual(["recordingStarted", "turnSent"]);

    emitReplyAudio(harness, turnId, "Zmlyc3Q=", 0);
    emitReplyAudio(harness, turnId, "c2Vjb25k", 1);
    expect(harness.hapticCues).toEqual(["recordingStarted", "turnSent", "replyAudioStarted"]);

    emitTurnCompleted(harness, turnId);
    harness.finishAudioPlayback(turnId);

    // Listening again is not a new reply
    harness.playedChunks.length = 0;
    controller.replayLastReply();
    expect(controller.getState().phase).toBe("playing");
    expect(harness.hapticCues).toEqual(["recordingStarted", "turnSent", "replyAudioStarted"]);
  });

  it("marks the arrival of the rescue card, but not the audio preview of a suggestion", async () => {
    const { harness, controller } = createConnectedStage();
    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    await controller.onMicPressOut();
    harness.hapticCues.length = 0;

    harness.emitServerEvent({
      type: "rescue.suggestions",
      turnId,
      userText: "延後上線怎麼說",
      suggestions: [
        { english: "Let's push it back.", chineseMeaning: "我們延後吧" },
        { english: "Can we delay it?", chineseMeaning: "可以延後嗎" },
      ],
    });
    expect(harness.hapticCues).toEqual(["rescueCardShown"]);

    controller.auditionRescueSuggestion(0);
    const audition = harness.sentMessages.at(-1);
    if (audition?.type !== "rescue.audition") {
      throw new Error("Expected a rescue.audition message");
    }
    harness.emitServerEvent({
      type: "rescue.audio.chunk",
      requestId: audition.requestId,
      chunkIndex: 0,
      pcmBase64: "YQ==",
      sampleRateHz: 24_000,
    });
    expect(harness.hapticCues).toEqual(["rescueCardShown"]);
  });

  it("raises no start cue when the microphone could not be started", async () => {
    const { harness, controller } = createConnectedStage({
      recorder: {
        sampleRateHz: 16_000,
        async start() {
          throw new Error("需要麥克風權限才能開始口說練習。");
        },
        async stop() {},
      },
    });

    await controller.onMicPressIn();

    expect(harness.hapticCues).toEqual([]);
    expect(controller.getState()).toMatchObject({
      phase: "idle",
      bannerMessage: "需要麥克風權限才能開始口說練習。",
    });
    expect(harness.sentMessages.at(-1)).toMatchObject({ type: "turn.cancel" });
  });
});

describe("Mobile Conversation Flow Seam: developer telemetry stays out of the consumer state", () => {
  it("keeps timings out of the screen state and bubbles, and serves them from getDevTelemetry", async () => {
    const { harness, controller } = createConnectedStage();

    expect(controller.getDevTelemetry()).toEqual({
      providerMode: "live",
      connectionStatus: "connected",
      lastTtfaMs: null,
      turns: [],
    });

    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    await controller.onMicPressOut();
    harness.advanceClock(640);
    harness.emitServerEvent({
      type: "assistant.text.delta",
      turnId,
      delta: "Sure.",
      snapshot: "Sure.",
    });
    emitReplyAudio(harness, turnId);

    expect(controller.getDevTelemetry()).toMatchObject({
      lastTtfaMs: 640,
      turns: [{ turnId, ttfaMs: 640, gatewayMetrics: null }],
    });
    expect(harness.telemetryLogs).toEqual([{ turnId, ttfaMs: 640 }]);

    emitTurnCompleted(harness, turnId);
    expect(controller.getDevTelemetry().turns).toEqual([
      { turnId, ttfaMs: 640, gatewayMetrics: TURN_METRICS },
    ]);

    const state = controller.getState();
    expect(state).not.toHaveProperty("connectionLabel");
    expect(state).not.toHaveProperty("lastTtfaMs");
    for (const message of state.messages) {
      expect(message).not.toHaveProperty("ttfaMs");
      expect(message).not.toHaveProperty("gatewayMetrics");
    }
  });

  it("returns the same snapshot until something in it changes, and announces changes through subscribe", async () => {
    const { harness, controller } = createConnectedStage();
    const first = controller.getDevTelemetry();
    expect(controller.getDevTelemetry()).toBe(first);

    // Ordinary conversation updates leave the developer numbers untouched
    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    harness.emitServerEvent({ type: "transcript.interim", turnId, text: "Hello" });
    await controller.onMicPressOut();
    expect(controller.getDevTelemetry()).toBe(first);

    let announcements = 0;
    controller.subscribe(() => {
      announcements += 1;
    });
    emitTurnCompleted(harness, turnId);
    expect(announcements).toBeGreaterThan(0);
    const second = controller.getDevTelemetry();
    expect(second).not.toBe(first);
    expect(second.turns).toEqual([{ turnId, ttfaMs: null, gatewayMetrics: TURN_METRICS }]);
    expect(controller.getDevTelemetry()).toBe(second);

    harness.emitServerClose();
    expect(controller.getDevTelemetry().connectionStatus).toBe("disconnected");
    expect(controller.getDevTelemetry()).not.toBe(second);
  });

  it("reports whether the gateway runs on simulated providers only here", () => {
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: harness.transport,
      recorder: harness.recorder,
      player: harness.player,
      now: harness.now,
    });
    expect(controller.getDevTelemetry()).toMatchObject({
      providerMode: null,
      connectionStatus: "disconnected",
    });
    controller.connect();
    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-1",
      region: "ap-northeast-1",
      providerMode: "mock",
    });

    expect(controller.getDevTelemetry().providerMode).toBe("mock");
    expect(JSON.stringify(controller.getState())).not.toMatch(/模擬|mock/);
  });

  it("keeps the latest 20 turns, most recent last, and forgets them with a fresh conversation", async () => {
    const { harness, controller } = createConnectedStage();
    const turnIds: string[] = [];
    for (let i = 0; i < 22; i += 1) {
      turnIds.push(await completeSpokenTurn(harness, controller));
    }

    const { turns } = controller.getDevTelemetry();
    expect(turns).toHaveLength(20);
    expect(turns.map((turn) => turn.turnId)).toEqual(turnIds.slice(2));
    expect(turns.at(-1)).toMatchObject({ gatewayMetrics: TURN_METRICS });

    controller.startFreshConversation();
    expect(controller.getDevTelemetry()).toMatchObject({ lastTtfaMs: null, turns: [] });
  });
});

describe("Mobile Conversation Flow Seam: friendly connection handling", () => {
  it("says nothing during the first connection attempt or while connected", () => {
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: harness.transport,
      recorder: harness.recorder,
      player: harness.player,
      scheduleTimer: harness.scheduleTimer,
    });
    expect(controller.getState().connectionNotice).toBeNull();

    controller.connect();
    expect(controller.getState()).toMatchObject({
      connectionStatus: "connecting",
      connectionNotice: null,
    });

    harness.acceptSession();
    expect(controller.getState()).toMatchObject({
      connectionStatus: "connected",
      connectionNotice: null,
    });
    expect(harness.timers).toEqual([]);
  });

  it("reconnects by itself after 1, 2 and 4 seconds, then offers a retry button", () => {
    const { harness, controller } = createConnectedStage();

    harness.emitServerClose();
    expect(controller.getState()).toMatchObject({
      connectionStatus: "disconnected",
      connectionNotice: RECONNECTING_NOTICE,
    });
    expect(harness.pendingTimerDelays()).toEqual([1_000]);
    expect(harness.counters.connections).toBe(1);

    harness.fireNextTimer();
    expect(harness.counters.connections).toBe(2);
    expect(controller.getState()).toMatchObject({
      connectionStatus: "connecting",
      connectionNotice: RECONNECTING_NOTICE,
    });

    harness.emitServerClose();
    expect(harness.pendingTimerDelays()).toEqual([2_000]);
    harness.fireNextTimer();
    harness.emitServerClose();
    expect(harness.pendingTimerDelays()).toEqual([4_000]);
    expect(controller.getState().connectionNotice).toEqual(RECONNECTING_NOTICE);
    harness.fireNextTimer();
    expect(harness.counters.connections).toBe(4);

    // The third automatic attempt fails too
    harness.emitServerClose();
    expect(harness.pendingTimerDelays()).toEqual([]);
    expect(controller.getState()).toMatchObject({
      connectionStatus: "disconnected",
      connectionNotice: UNREACHABLE_NOTICE,
    });

    // 重試: the user asks again, and the attempts start over
    controller.retryConnection();
    expect(harness.counters.connections).toBe(5);
    expect(controller.getState()).toMatchObject({
      connectionStatus: "connecting",
      connectionNotice: RECONNECTING_NOTICE,
    });
    harness.emitServerClose();
    expect(harness.pendingTimerDelays()).toEqual([1_000]);

    harness.fireNextTimer();
    harness.acceptSession();
    expect(controller.getState()).toMatchObject({
      connectionStatus: "connected",
      connectionNotice: null,
    });
  });

  it("starts counting again after a reconnection succeeded", () => {
    const { harness, controller } = createConnectedStage();

    harness.emitServerClose();
    harness.fireNextTimer();
    harness.emitServerClose();
    expect(harness.pendingTimerDelays()).toEqual([2_000]);
    harness.fireNextTimer();
    harness.acceptSession();
    expect(controller.getState().connectionNotice).toBeNull();

    harness.emitServerClose();
    expect(harness.pendingTimerDelays()).toEqual([1_000]);
  });

  it("presents the sign-in token again on an automatic reconnection", async () => {
    const tokens = ["token-1", "token-2"];
    const { harness } = createConnectedStage({
      getAccessToken: async () => tokens.shift() ?? null,
    });
    await Promise.resolve();
    await Promise.resolve();

    harness.emitServerClose();
    harness.fireNextTimer();
    harness.emitServerOpen();
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.sentMessages.at(-1)).toMatchObject({
      type: "session.start",
      accessToken: "token-2",
    });
  });

  it.each([
    ["AUTH_REQUIRED", "登入狀態已過期，請重新連線再試一次。"],
    ["RATE_LIMITED", "試用練習先休息一下，稍後再回來，或登入帳號繼續練習。"],
    ["SESSION_REPLACED", "這個帳號已在另一個裝置開始對話，這裡先暫停。"],
  ] as const)(
    "never reconnects by itself after the gateway ended the session with %s",
    (code, message) => {
      const { harness, controller } = createConnectedStage();

      harness.emitServerEvent({ type: "turn.error", code, message, recoverable: false });
      harness.emitServerClose();

      expect(harness.timers).toEqual([]);
      expect(harness.counters.connections).toBe(1);
      expect(controller.getState()).toMatchObject({
        connectionStatus: "disconnected",
        connectionNotice: { message, canRetry: true },
        // The explanation is shown once, as the connection notice
        bannerMessage: null,
        phase: "idle",
      });

      // Only the user decides to try again
      controller.retryConnection();
      expect(harness.counters.connections).toBe(2);
      harness.acceptSession();
      expect(controller.getState()).toMatchObject({
        connectionStatus: "connected",
        connectionNotice: null,
      });
    },
  );

  it("treats a session refused before it ever became ready the same way", () => {
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: harness.transport,
      recorder: harness.recorder,
      player: harness.player,
      scheduleTimer: harness.scheduleTimer,
    });
    controller.connect();
    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "turn.error",
      code: "AUTH_REQUIRED",
      message: "登入狀態已過期，請重新連線再試一次。",
      recoverable: false,
    });
    harness.emitServerClose();

    expect(harness.timers).toEqual([]);
    expect(controller.getState()).toMatchObject({
      connectionStatus: "disconnected",
      connectionNotice: {
        message: "登入狀態已過期，請重新連線再試一次。",
        canRetry: true,
      },
    });
  });

  it("stops a recording in progress when the connection drops, without sending or keeping the mic open", async () => {
    const { harness, controller } = createConnectedStage();
    const levels: number[] = [];
    controller.subscribeMicLevel((level) => levels.push(level));

    await controller.onMicPressIn();
    harness.emitMicLevel(0.5);
    harness.hapticCues.length = 0;
    const sent = harness.sentMessages.length;

    harness.emitServerClose();
    await Promise.resolve();

    expect(controller.getState()).toMatchObject({
      phase: "idle",
      liveUserTranscript: "",
      connectionNotice: RECONNECTING_NOTICE,
    });
    expect(harness.counters.recorderStops).toBe(1);
    expect(levels).toEqual([0.5, 0]);
    expect(harness.hapticCues).toEqual([]);

    // The finger lifting afterwards has nothing left to send
    await controller.onMicPressOut();
    expect(harness.sentMessages).toHaveLength(sent);
    expect(harness.counters.recorderStops).toBe(1);
  });

  it("does not let audio that was already queued flip the stage back to playing after the drop", async () => {
    const queued: Array<{ turnId: string; onFirstAudioStarted: () => void }> = [];
    const { harness, controller } = createConnectedStage({
      player: {
        enqueueChunk(input) {
          queued.push(input);
        },
        stopAll() {},
      },
    });

    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    await controller.onMicPressOut();
    emitReplyAudio(harness, turnId);
    harness.emitServerClose();
    expect(controller.getState().phase).toBe("idle");

    queued[0]!.onFirstAudioStarted();
    expect(controller.getState().phase).toBe("idle");
  });

  it("cancels a pending reconnection when the conversation is disposed or started fresh", async () => {
    const disposed = createConnectedStage();
    disposed.harness.emitServerClose();
    expect(disposed.harness.pendingTimerDelays()).toEqual([1_000]);
    await disposed.controller.dispose();
    expect(disposed.harness.pendingTimerDelays()).toEqual([]);
    // A close reported after disposal must not bring the connection back
    disposed.harness.emitServerClose();
    expect(disposed.harness.timers.map((t) => t.state)).toEqual(["cancelled"]);
    expect(disposed.harness.counters.connections).toBe(1);

    const fresh = createConnectedStage();
    fresh.harness.emitServerClose();
    fresh.controller.startFreshConversation();
    expect(fresh.harness.pendingTimerDelays()).toEqual([]);
    expect(fresh.harness.counters.connections).toBe(2);
    expect(fresh.controller.getState()).toMatchObject({
      connectionStatus: "connecting",
      connectionNotice: null,
    });
  });

  it("does not reconnect by itself after the app closed the connection on purpose", async () => {
    const { harness, controller } = createConnectedStage();
    await controller.dispose();
    harness.emitServerClose();
    expect(harness.timers).toEqual([]);
  });

  it("waits with real timers when no scheduler is supplied", () => {
    vi.useFakeTimers();
    try {
      const harness = createFakeMobileHarness();
      const controller = createConversationController({
        transport: harness.transport,
        recorder: harness.recorder,
        player: harness.player,
      });
      controller.connect();
      harness.acceptSession();

      harness.emitServerClose();
      vi.advanceTimersByTime(999);
      expect(harness.counters.connections).toBe(1);
      vi.advanceTimersByTime(1);
      expect(harness.counters.connections).toBe(2);

      // Disposing clears the next real timer too
      harness.emitServerClose();
      void controller.dispose();
      vi.advanceTimersByTime(10_000);
      expect(harness.counters.connections).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells the user on the microphone button when speaking is not possible yet", () => {
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: harness.transport,
      recorder: harness.recorder,
      player: harness.player,
      scheduleTimer: harness.scheduleTimer,
    });
    controller.connect();
    expect(controller.getState().micLabel).toBe("連線中…");

    harness.acceptSession();
    expect(controller.getState().micLabel).toBe("");

    harness.emitServerClose();
    expect(controller.getState().micLabel).toBe("連線中…");
    for (let attempt = 0; attempt < 3; attempt += 1) {
      harness.fireNextTimer();
      harness.emitServerClose();
    }
    expect(controller.getState().micLabel).toBe("暫時無法開始");
  });
});

describe("Mobile Conversation Flow Seam: replay indicator", () => {
  it("shows that the last reply is being replayed for exactly as long as it plays", async () => {
    const { harness, controller } = createConnectedStage();
    expect(controller.getState().isReplayingLastReply).toBe(false);

    const turnId = await completeSpokenTurn(harness, controller);
    // The reply itself playing is not a replay
    expect(controller.getState().isReplayingLastReply).toBe(false);

    harness.playedChunks.length = 0;
    controller.replayLastReply();
    expect(controller.getState()).toMatchObject({
      phase: "playing",
      isReplayingLastReply: true,
      micLabel: "重播中…",
    });
    harness.finishAudioPlayback(harness.playedChunks[0]!.turnId);
    expect(controller.getState()).toMatchObject({
      phase: "idle",
      isReplayingLastReply: false,
    });

    // Stopped by a second tap, or by the connection dropping
    controller.replayLastReply();
    expect(controller.getState().isReplayingLastReply).toBe(true);
    controller.replayLastReply();
    expect(controller.getState().isReplayingLastReply).toBe(false);

    controller.replayLastReply();
    harness.emitServerClose();
    expect(controller.getState().isReplayingLastReply).toBe(false);
    expect(turnId).toBe("turn-1");
  });
});

describe("Mobile Conversation Flow Seam: calm, jargon-free copy", () => {
  it("never shows engineering terms on the microphone button in any state", async () => {
    const { harness, controller } = createConnectedStage();
    const seen: string[] = [];
    const capture = () => {
      const state = controller.getState();
      seen.push(state.micLabel);
    };

    capture();
    await controller.onMicPressIn();
    capture();
    controller.lockRecording();
    capture();
    const turnId = harness.latestStartedTurnId();
    await controller.onMicTap();
    capture();
    emitReplyAudio(harness, turnId);
    capture();
    emitTurnCompleted(harness, turnId);
    harness.finishAudioPlayback(turnId);
    controller.replayLastReply();
    capture();
    controller.replayLastReply();
    controller.setGestureMode("tap");
    capture();
    await controller.onMicTap();
    capture();
    harness.emitServerClose();
    capture();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      harness.fireNextTimer();
      harness.emitServerClose();
    }
    capture();

    // Ready-to-talk shows no words at all (the mode switch says how); busy states do.
    expect(seen[0]).toBe("");
    expect(seen.filter((copy) => copy.length > 0).length).toBeGreaterThan(4);
    expect(seen.join(" ")).not.toMatch(
      /延遲|串流|句級|切分|模擬|生成|播報|離線|TTFA|STT|LLM|TTS|\bms\b|ws:|[A-Za-z]{2,}/,
    );
  });
});

describe("Mobile Conversation Flow Seam: gateway events this screen does not handle yet", () => {
  it("ignores bubble-assist, saved-expression and unknown events without errors or re-renders", async () => {
    const { harness, controller } = createConnectedStage();
    await completeSpokenTurn(harness, controller);
    const stateBefore = controller.getState();
    const telemetryBefore = controller.getDevTelemetry();
    let updates = 0;
    controller.subscribe(() => {
      updates += 1;
    });

    const laterEvents: GatewayToClientEvent[] = [
      { type: "assist.translation", requestId: "assist-1", turnId: "turn-1", translation: "好的。" },
      {
        type: "assist.rewrite",
        requestId: "assist-2",
        turnId: "turn-1",
        suggestions: [
          { register: "formal", english: "Good morning.", chineseNote: "正式場合的問候" },
          { register: "casual", english: "Hey!", chineseNote: "同事之間的招呼" },
        ],
      },
      {
        type: "assist.failed",
        requestId: "assist-3",
        turnId: "turn-1",
        kind: "translation",
        message: "暫時沒辦法翻譯，請稍後再試。",
      },
      { type: "expression.saved", requestId: "save-1", expressionId: "expr-1" },
      { type: "expression.failed", requestId: "save-2", message: "收藏沒有成功，請再試一次。" },
      { type: "something.from.the.future" } as unknown as GatewayToClientEvent,
    ];
    for (const event of laterEvents) {
      expect(() => harness.emitServerEvent(event)).not.toThrow();
    }

    expect(updates).toBe(0);
    expect(controller.getState()).toBe(stateBefore);
    expect(controller.getDevTelemetry()).toBe(telemetryBefore);
  });
});

describe("Mobile Conversation Flow Seam: a turn never outlives what it depends on", () => {
  it("sends nothing more for a turn whose microphone failed to start after a quick release", async () => {
    let failStart: ((error: Error) => void) | null = null;
    const { harness, controller } = createConnectedStage({
      recorder: {
        sampleRateHz: 16_000,
        start() {
          return new Promise<void>((_resolve, reject) => {
            failStart = reject;
          });
        },
        async stop() {},
      },
    });

    const pressIn = controller.onMicPressIn();
    const pressOut = controller.onMicPressOut();
    expect(controller.getState().phase).toBe("processing");
    (failStart as ((error: Error) => void) | null)?.(
      new Error("需要麥克風權限才能開始口說練習。"),
    );
    await Promise.all([pressIn, pressOut]);

    expect(controller.getState()).toMatchObject({
      phase: "idle",
      bannerMessage: "需要麥克風權限才能開始口說練習。",
    });
    expect(harness.sentMessages.filter((m) => m.type === "turn.cancel")).toHaveLength(1);
    expect(harness.sentMessages.some((m) => m.type === "turn.stop")).toBe(false);
  });

  it("closes the microphone when the gateway reports an error in the middle of a recording", async () => {
    const { harness, controller } = createConnectedStage();
    const levels: number[] = [];
    controller.subscribeMicLevel((level) => levels.push(level));

    await controller.onMicPressIn();
    harness.emitMicLevel(0.6);
    harness.emitServerEvent({
      type: "turn.error",
      turnId: harness.latestStartedTurnId(),
      code: "STT_FAILED",
      message: "剛剛沒聽清楚，請再說一次。",
      recoverable: true,
    });
    await Promise.resolve();

    expect(controller.getState()).toMatchObject({
      phase: "idle",
      bannerMessage: "剛剛沒聽清楚，請再說一次。",
    });
    expect(harness.counters.recorderStops).toBe(1);
    expect(levels).toEqual([0.6, 0]);
  });

  it("drops the turn in progress when the app reconnects by hand or starts fresh, instead of waiting forever", async () => {
    const { harness, controller } = createConnectedStage();

    await controller.onMicPressIn();
    await controller.onMicPressOut();
    expect(controller.getState().phase).toBe("processing");
    controller.connect();
    expect(controller.getState()).toMatchObject({
      phase: "idle",
      connectionStatus: "connecting",
    });

    harness.acceptSession();
    await controller.onMicPressIn();
    expect(controller.getState().phase).toBe("recording");
    const stopsBefore = harness.counters.recorderStops;
    controller.startFreshConversation();
    await Promise.resolve();
    expect(controller.getState().phase).toBe("idle");
    expect(harness.counters.recorderStops).toBe(stopsBefore + 1);
  });

  it("lets a replay started while offline keep playing through failed reconnection attempts", async () => {
    const { harness, controller } = createConnectedStage();
    await completeSpokenTurn(harness, controller);

    harness.emitServerClose();
    controller.replayLastReply();
    expect(controller.getState().isReplayingLastReply).toBe(true);

    // The automatic attempt fails in the background
    harness.fireNextTimer();
    harness.emitServerClose();
    expect(controller.getState()).toMatchObject({
      phase: "playing",
      isReplayingLastReply: true,
      connectionNotice: RECONNECTING_NOTICE,
    });

    // Asking to retry by hand does not cut it either
    controller.retryConnection();
    expect(controller.getState().isReplayingLastReply).toBe(true);
  });
});

describe("Mobile Conversation Flow Seam: interrupting the AI reply", () => {
  it("lets a press on the microphone cut the AI reply short, so the user can speak again right away", async () => {
    const { harness, controller } = createConnectedStage();

    await controller.onMicPressIn();
    const turnId = harness.latestStartedTurnId();
    await controller.onMicPressOut();
    emitReplyAudio(harness, turnId);
    emitTurnCompleted(harness, turnId);
    expect(controller.getState().phase).toBe("playing");

    // One press while the reply plays stops it; it does not start a recording by itself
    await controller.onMicPressIn();
    expect(controller.getState().phase).toBe("idle");
    expect(harness.sentMessages.filter((m) => m.type === "turn.start")).toHaveLength(1);
    await controller.onMicPressOut();
    expect(controller.getState().phase).toBe("idle");

    // The reply stays on screen and can still be replayed in full
    expect(controller.getState().messages.at(-1)).toMatchObject({
      role: "assistant",
      text: "Sure.",
    });
    expect(controller.getState().canReplayLastReply).toBe(true);
    expect(harness.playedChunks).toEqual([]);

    // The next press starts a new turn as usual
    await controller.onMicPressIn();
    expect(controller.getState().phase).toBe("recording");
  });

  it("stays quiet for the rest of an interrupted reply that is still arriving, then frees the microphone", async () => {
    const { harness, controller } = createConnectedStage();
    controller.setGestureMode("tap");

    await controller.onMicTap();
    const turnId = harness.latestStartedTurnId();
    await controller.onMicTap();
    emitReplyAudio(harness, turnId, "Zmlyc3Q=", 0);
    expect(controller.getState().phase).toBe("playing");

    await controller.onMicTap();
    // The gateway is still finishing this reply: nothing more is played, and no new turn starts yet
    expect(controller.getState().phase).toBe("processing");
    emitReplyAudio(harness, turnId, "c2Vjb25k", 1);
    expect(harness.playedChunks).toEqual([]);
    expect(controller.getState().phase).toBe("processing");

    emitTurnCompleted(harness, turnId);
    expect(controller.getState().phase).toBe("idle");

    // Replaying afterwards plays the whole reply, including the part that was skipped
    controller.replayLastReply();
    expect(harness.playedChunks.map((chunk) => chunk.pcmBase64)).toEqual([
      "Zmlyc3Q=",
      "c2Vjb25k",
    ]);
  });

  it("stops a replay with one press on the microphone", async () => {
    const { harness, controller } = createConnectedStage();
    await completeSpokenTurn(harness, controller);

    controller.replayLastReply();
    expect(controller.getState().isReplayingLastReply).toBe(true);
    await controller.onMicPressIn();
    expect(controller.getState().isReplayingLastReply).toBe(false);
    expect(controller.getState().phase).toBe("idle");
    expect(harness.sentMessages.filter((m) => m.type === "turn.start")).toHaveLength(1);
  });
});
