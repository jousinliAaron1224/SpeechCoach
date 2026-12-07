import { describe, expect, it } from "vitest";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import { createConversationController } from "../src/session/createConversationController";

function createFakeMobileHarness() {
  let clockMs = 1_000;
  const sentMessages: ClientToGatewayMessage[] = [];
  let gatewayListener: ((event: GatewayToClientEvent) => void) | null = null;
  let openListener: (() => void) | null = null;
  let onMicChunk: ((pcmBase64: string) => void) | null = null;
  let onPlaybackDrained: ((turnId: string) => void) | null = null;
  const playedChunks: Array<{ turnId: string; pcmBase64: string }> = [];
  const telemetryLogs: Array<{ turnId: string; ttfaMs: number }> = [];

  return {
    now: () => clockMs,
    advanceClock(ms: number) {
      clockMs += ms;
    },
    sentMessages,
    playedChunks,
    telemetryLogs,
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
    emitMicAudio(pcmBase64: string) {
      onMicChunk?.(pcmBase64);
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
        openListener = handlers.onOpen;
        gatewayListener = handlers.onEvent;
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
      async start(onChunk: (pcmBase64: string) => void) {
        onMicChunk = onChunk;
      },
      async stop() {
        onMicChunk = null;
      },
    },
    player: {
      enqueueChunk(input: {
        turnId: string;
        pcmBase64: string;
        sampleRateHz: number;
        onFirstAudioStarted: () => void;
        onDrained: (turnId: string) => void;
      }) {
        onPlaybackDrained = input.onDrained;
        if (playedChunks.filter((c) => c.turnId === input.turnId).length === 0) {
          input.onFirstAudioStarted();
        }
        playedChunks.push({ turnId: input.turnId, pcmBase64: input.pcmBase64 });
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
    expect(controller.getState().connectionLabel).toBe("連線中…");

    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-1",
      region: "ap-northeast-1",
      providerMode: "live",
    });
    expect(controller.getState().connectionLabel).toBe("已連線");
    expect(controller.getState().micLabel).toBe("按住開始說英文");

    await controller.onMicPressIn();
    expect(controller.getState().micLabel).toBe("放開結束發言");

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
    expect(controller.getState().micLabel).toBe("放開結束發言");

    // React Native Pressable fires onPressOut followed by onPress on release
    await controller.onMicPressOut();
    await controller.onMicTap();
    expect(controller.getState().micLabel).toBe("正在理解並生成回應…");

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

    expect(controller.getState().micLabel).toBe("AI 夥伴回應播報中…");
    expect(controller.getState().lastTtfaMs).toBe(640);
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

    expect(controller.getState().micLabel).toBe("AI 夥伴回應播報中…");
    harness.finishAudioPlayback(turnId);
    expect(controller.getState().micLabel).toBe("按住開始說英文");

    expect(controller.getState().messages[1]).toEqual({
      id: `${turnId}:assistant`,
      turnId,
      role: "assistant",
      text: "Awesome! Walk me through the timeline.",
      isStreaming: false,
      ttfaMs: 640,
      gatewayMetrics: {
        sttFinalizeMs: 140,
        llmFirstTokenMs: 310,
        llmFirstSentenceMs: 310,
        ttsFirstAudioMs: 65,
        gatewayTtfaMs: 515,
      },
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
    expect(controller.getState().micLabel).toBe("正在理解並生成回應…");

    harness.emitServerEvent({
      type: "turn.error",
      turnId: "turn-1",
      code: "EMPTY_SPEECH",
      message: "未偵測到語音內容，請再試一次。",
      recoverable: true,
    });
    expect(controller.getState().micLabel).toBe("按住開始說英文");
    expect(controller.getState().bannerMessage).toBe("未偵測到語音內容，請再試一次。");

    // Switch to Tap-to-Toggle ("tap") mode and simulate full Pressable tap (pressIn -> pressOut -> press)
    controller.setGestureMode("tap");
    expect(controller.getState().micLabel).toBe("點擊開始說英文");

    await controller.onMicPressIn();
    await controller.onMicPressOut();
    const tapStartPromise = controller.onMicTap();
    resolveMicStart!();
    await tapStartPromise;

    expect(controller.getState().micLabel).toBe("點擊結束發言");
    expect(micActive).toBe(true);

    // 6-second thinking pause in Tap-to-Toggle mode does not end the turn
    harness.advanceClock(6_000);
    expect(controller.getState().micLabel).toBe("點擊結束發言");

    // Second Pressable tap (pressIn -> pressOut -> press) ends and commits the turn
    await controller.onMicPressIn();
    await controller.onMicPressOut();
    await controller.onMicTap();
    expect(micActive).toBe(false);
    expect(controller.getState().micLabel).toBe("正在理解並生成回應…");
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
    expect(state.micLabel).toBe("按住跟著唸這句接續對話");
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
    expect(controller.getState().micLabel).toBe("按住開始說英文");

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
      state.micHint,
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
    expect(controller.getState().bannerMessage).toBe(
      "這個帳號已在另一個裝置開始對話，這裡先暫停。",
    );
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
      message: "語音播放串流暫時中斷，請再試一次。",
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
