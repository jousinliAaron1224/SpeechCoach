import { describe, expect, it } from "vitest";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import { createConversationController } from "../src/session/createConversationController.js";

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
  it("completes a Hold-to-Talk voice turn without cutting off pauses, plays first audio chunk immediately, and records TTFA", async () => {
    const harness = createFakeMobileHarness();
    const controller = createConversationController({
      transport: harness.transport,
      recorder: harness.recorder,
      player: harness.player,
      now: harness.now,
      onTurnTtfaMeasured: harness.onTurnTtfaMeasured,
    });

    controller.connect();
    harness.emitServerOpen();
    harness.emitServerEvent({
      type: "session.ready",
      sessionId: "sess-1",
      region: "ap-northeast-1",
      providerMode: "live",
    });
    expect(controller.getState().connectionStatus).toBe("connected");
    expect(controller.getState().phase).toBe("idle");

    // Hold-to-talk press in
    await controller.onMicPressIn();
    expect(controller.getState().phase).toBe("recording");

    harness.emitMicAudio("cGNtLTFh");
    harness.emitServerEvent({
      type: "transcript.interim",
      turnId: controller.getState().activeTurnId!,
      text: "I'd like to share...",
    });
    expect(controller.getState().liveUserTranscript).toBe("I'd like to share...");

    // Simulate a 4-second thinking pause while holding button: stays in recording!
    harness.advanceClock(4_000);
    expect(controller.getState().phase).toBe("recording");

    const turnId = controller.getState().activeTurnId!;

    // User releases button at t = 5000ms
    await controller.onMicPressOut();
    expect(controller.getState().phase).toBe("processing");

    harness.advanceClock(140); // t = 5140ms: final STT arrives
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

    harness.advanceClock(310); // t = 5450ms: streaming LLM text begins
    harness.emitServerEvent({
      type: "assistant.text.delta",
      turnId,
      delta: "Awesome! ",
      snapshot: "Awesome! ",
    });

    harness.advanceClock(190); // t = 5640ms (+640ms since speech release!): first TTS chunk arrives & plays
    harness.emitServerEvent({
      type: "assistant.audio.chunk",
      turnId,
      sentenceIndex: 0,
      chunkIndex: 0,
      pcmBase64: "YXVkaW8tMA==",
      sampleRateHz: 24_000,
      text: "Awesome!",
    });

    expect(controller.getState().phase).toBe("playing");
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

    // Still playing until audio playback queue finishes draining
    expect(controller.getState().phase).toBe("playing");
    harness.finishAudioPlayback(turnId);
    expect(controller.getState().phase).toBe("idle");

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

  it("supports Tap-to-Toggle mode, recovers from turn.error, and serializes async mic start/stop without leaking an open mic", async () => {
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

    // Hardware mic must be stopped, never left active after release!
    expect(micActive).toBe(false);
    expect(controller.getState().phase).toBe("processing");

    // Recover from empty speech error back to idle
    harness.emitServerEvent({
      type: "turn.error",
      turnId: "turn-1",
      code: "EMPTY_SPEECH",
      message: "未偵測到語音內容，請再試一次。",
      recoverable: true,
    });
    expect(controller.getState().phase).toBe("idle");
    expect(controller.getState().bannerMessage).toBe("未偵測到語音內容，請再試一次。");

    // Switch to Tap-to-Toggle ("tap") mode
    controller.setGestureMode("tap");
    expect(controller.getState().gestureMode).toBe("tap");

    const tapStartPromise = controller.onMicTap();
    resolveMicStart!();
    await tapStartPromise;
    expect(controller.getState().phase).toBe("recording");
    expect(micActive).toBe(true);

    // Pause for 6 seconds in Tap-to-Toggle mode -> never cuts off prematurely
    harness.advanceClock(6_000);
    expect(controller.getState().phase).toBe("recording");

    // Second tap ends and commits the turn
    await controller.onMicTap();
    expect(micActive).toBe(false);
    expect(controller.getState().phase).toBe("processing");
  });
});
