import { describe, expect, it } from "vitest";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import { createVoiceTurnSession } from "../src/pipeline/voiceTurnSession.js";
import { attachGatewayConnection } from "../src/gatewayServer.js";
import type {
  LlmProvider,
  SttProvider,
  TtsProvider,
} from "../src/providers/types.js";

describe("Voice Turn Pipeline Seam", () => {
  it("streams interim/final English transcript, incremental LLM text, and sentence-chunked TTS audio with TTFA metrics", async () => {
    let clockMs = 1_000;
    const now = () => clockMs;
    const events: GatewayToClientEvent[] = [];

    const stt: SttProvider = {
      async openStream(options) {
        return {
          sendAudio() {
            options.onInterimTranscript("I would like to");
          },
          async finalize() {
            clockMs += 120; // t = 1120 (+120ms STT finalize)
            return "I would like to practice my project update.";
          },
          close() {},
        };
      },
    };

    const llm: LlmProvider = {
      async *streamReply() {
        await Promise.resolve();
        clockMs += 180; // t = 1300 (+180ms from STT finalize -> first token & first sentence "Sure!")
        yield "Sure! ";
        await new Promise((resolve) => setTimeout(resolve, 5));
        clockMs += 90; // t = 1390
        yield "Tell me your ";
        await new Promise((resolve) => setTimeout(resolve, 5));
        clockMs += 60; // t = 1450
        yield "main blocker. ";
        await new Promise((resolve) => setTimeout(resolve, 5));
        clockMs += 50; // t = 1500
        yield "How did your team react?";
      },
    };

    const tts: TtsProvider = {
      async *synthesizeStream(input) {
        await Promise.resolve();
        if (input.text === "Sure!") {
          clockMs += 40; // t = 1340 (+40ms TTS latency, before second LLM token arrives!)
        }
        const tagBytes = new TextEncoder().encode(`${input.text}#1`);
        const tagBytes2 = new TextEncoder().encode(`${input.text}#2`);
        yield { pcmBytes: tagBytes, sampleRateHz: 24_000 };
        yield { pcmBytes: tagBytes2, sampleRateHz: 24_000 };
      },
    };

    const session = createVoiceTurnSession({
      sessionId: "session-1",
      providers: { stt, llm, tts },
      onEvent: (event) => events.push(event),
      now,
    });

    await session.startTurn({ turnId: "turn-1", sampleRateHz: 16_000 });
    session.pushAudio("turn-1", new Uint8Array([1, 2, 3, 4]));

    // Before stopTurn is invoked, only interim transcript may be emitted (never premature cutoff)
    expect(events).toEqual([
      {
        type: "transcript.interim",
        turnId: "turn-1",
        text: "I would like to",
      },
    ]);

    await session.stopTurn({ turnId: "turn-1" });

    const finalTranscript = events.find((e) => e.type === "transcript.final");
    expect(finalTranscript).toEqual({
      type: "transcript.final",
      turnId: "turn-1",
      text: "I would like to practice my project update.",
      sttFinalizeMs: 120,
    });

    const audioChunks = events.filter((e) => e.type === "assistant.audio.chunk");
    expect(
      audioChunks.map((chunk) => ({
        sentenceIndex: chunk.sentenceIndex,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        decoded: Buffer.from(chunk.pcmBase64, "base64").toString("utf8"),
      })),
    ).toEqual([
      {
        sentenceIndex: 0,
        chunkIndex: 0,
        text: "Sure!",
        decoded: "Sure!#1",
      },
      {
        sentenceIndex: 0,
        chunkIndex: 1,
        text: "Sure!",
        decoded: "Sure!#2",
      },
      {
        sentenceIndex: 1,
        chunkIndex: 0,
        text: "Tell me your main blocker.",
        decoded: "Tell me your main blocker.#1",
      },
      {
        sentenceIndex: 1,
        chunkIndex: 1,
        text: "Tell me your main blocker.",
        decoded: "Tell me your main blocker.#2",
      },
      {
        sentenceIndex: 2,
        chunkIndex: 0,
        text: "How did your team react?",
        decoded: "How did your team react?#1",
      },
      {
        sentenceIndex: 2,
        chunkIndex: 1,
        text: "How did your team react?",
        decoded: "How did your team react?#2",
      },
    ]);

    const completed = events.find((e) => e.type === "turn.completed");
    expect(completed).toEqual({
      type: "turn.completed",
      turnId: "turn-1",
      userText: "I would like to practice my project update.",
      assistantText: "Sure! Tell me your main blocker. How did your team react?",
      metrics: {
        sttFinalizeMs: 120,
        llmFirstTokenMs: 180,
        llmFirstSentenceMs: 180,
        ttsFirstAudioMs: 40,
        gatewayTtfaMs: 340,
      },
    });
  });

  it("emits a recoverable turn.error when a provider fails mid-stream and recovers cleanly on the next turn", async () => {
    const events: GatewayToClientEvent[] = [];
    const seenHistories: Array<Array<{ role: string; content: string }>> = [];
    let attempt = 0;

    const stt: SttProvider = {
      async openStream() {
        attempt += 1;
        const currentAttempt = attempt;
        return {
          sendAudio() {},
          async finalize() {
            return currentAttempt === 1
              ? "First attempt before outage."
              : "Let's discuss the quarterly roadmap.";
          },
          close() {},
        };
      },
    };

    const llm: LlmProvider = {
      async *streamReply(input) {
        seenHistories.push(input.messages.map((m) => ({ ...m })));
        if (attempt === 1) {
          yield "Partial reply. ";
          throw new Error("Upstream LLM stream reset");
        }
        yield "Sounds great, let's dive into your key milestones first.";
      },
    };

    const tts: TtsProvider = {
      async *synthesizeStream(input) {
        yield {
          pcmBytes: new TextEncoder().encode(`audio:${input.text}`),
          sampleRateHz: 24_000,
        };
      },
    };

    const session = createVoiceTurnSession({
      sessionId: "session-recovery",
      providers: { stt, llm, tts },
      onEvent: (event) => events.push(event),
    });

    // Turn 1 fails mid-stream
    await session.startTurn({ turnId: "turn-fail", sampleRateHz: 16_000 });
    await session.stopTurn({ turnId: "turn-fail" });

    const errorEvent = events.find((e) => e.type === "turn.error");
    expect(errorEvent).toEqual({
      type: "turn.error",
      turnId: "turn-fail",
      code: "LLM_FAILED",
      message: "Upstream LLM stream reset",
      recoverable: true,
    });
    expect(
      events.some((e) => e.type === "turn.completed" && e.turnId === "turn-fail"),
    ).toBe(false);

    // Turn 2 succeeds cleanly on the same session without polluted history from failed Turn 1
    await session.startTurn({ turnId: "turn-ok", sampleRateHz: 16_000 });
    await session.stopTurn({ turnId: "turn-ok" });

    expect(seenHistories[1]).toEqual([
      { role: "user", content: "Let's discuss the quarterly roadmap." },
    ]);

    const secondCompleted = events.find(
      (e) => e.type === "turn.completed" && e.turnId === "turn-ok",
    );
    expect(secondCompleted).toMatchObject({
      type: "turn.completed",
      turnId: "turn-ok",
      userText: "Let's discuss the quarterly roadmap.",
      assistantText: "Sounds great, let's dive into your key milestones first.",
    });
  });

  it("short-circuits empty speech with recoverable EMPTY_SPEECH without generating assistant reply", async () => {
    const events: GatewayToClientEvent[] = [];

    const stt: SttProvider = {
      async openStream() {
        return {
          sendAudio() {},
          async finalize() {
            return "   ";
          },
          close() {},
        };
      },
    };

    const llm: LlmProvider = {
      async *streamReply() {
        throw new Error("Unexpected LLM invocation for empty speech");
      },
    };

    const tts: TtsProvider = {
      async *synthesizeStream() {
        throw new Error("Unexpected TTS invocation for empty speech");
      },
    };

    const session = createVoiceTurnSession({
      sessionId: "session-empty",
      providers: { stt, llm, tts },
      onEvent: (event) => events.push(event),
    });

    await session.startTurn({ turnId: "turn-silent", sampleRateHz: 16_000 });
    await session.stopTurn({ turnId: "turn-silent" });

    expect(events).toEqual([
      {
        type: "turn.error",
        turnId: "turn-silent",
        code: "EMPTY_SPEECH",
        message: "未偵測到語音內容，請再試一次。",
        recoverable: true,
      },
    ]);
  });

  it("streams a full pause-safe voice turn over the WebSocket gateway and recovers from malformed frames", async () => {
    const stt: SttProvider = {
      async openStream(options) {
        const chunks: string[] = [];
        return {
          sendAudio(pcm) {
            chunks.push(Buffer.from(pcm).toString("utf8"));
            options.onInterimTranscript(chunks.join(" "));
          },
          async finalize() {
            return chunks.join(" ");
          },
          close() {},
        };
      },
    };

    const llm: LlmProvider = {
      async *streamReply() {
        yield "Great point, especially when aligning stakeholders across time zones, ";
        yield "so how will you open the call?";
      },
    };

    const tts: TtsProvider = {
      async *synthesizeStream(input) {
        yield {
          pcmBytes: new TextEncoder().encode(input.text),
          sampleRateHz: 24_000,
        };
      },
    };

    const received: GatewayToClientEvent[] = [];
    const listeners = new Set<(event: GatewayToClientEvent) => void>();

    const connection = attachGatewayConnection({
      region: "ap-northeast-1",
      providerMode: "mock",
      providers: { stt, llm, tts },
      send(serialized) {
        const parsed = JSON.parse(serialized) as GatewayToClientEvent;
        received.push(parsed);
        for (const listener of listeners) {
          listener(parsed);
        }
      },
    });

    try {
      const waitForEvent = (
        predicate: (event: GatewayToClientEvent) => boolean,
      ) =>
        new Promise<GatewayToClientEvent>((resolve) => {
          const existing = received.find(predicate);
          if (existing) {
            resolve(existing);
            return;
          }
          const listener = (event: GatewayToClientEvent) => {
            if (predicate(event)) {
              listeners.delete(listener);
              resolve(event);
            }
          };
          listeners.add(listener);
        });

      const send = (msg: ClientToGatewayMessage) =>
        connection.handleMessage(JSON.stringify(msg), false);

      send({ type: "session.start" });
      const ready = await waitForEvent((e) => e.type === "session.ready");
      expect(ready).toMatchObject({
        type: "session.ready",
        region: "ap-northeast-1",
        providerMode: "mock",
      });

      // Malformed payload does not crash connection
      connection.handleMessage("{not-valid-json", false);
      const invalidErr = await waitForEvent(
        (e) => e.type === "turn.error" && e.code === "INVALID_MESSAGE",
      );
      expect(invalidErr.type === "turn.error" && invalidErr.recoverable).toBe(true);

      // Start turn, speak part 1, pause while thinking, speak part 2, then explicitly stop
      send({
        type: "turn.start",
        turnId: "ws-turn-1",
        mode: "tap",
        sampleRateHz: 16_000,
        clientStartedAtMs: 100,
      });
      send({
        type: "turn.audio",
        turnId: "ws-turn-1",
        pcmBase64: Buffer.from("Let me think...").toString("base64"),
      });

      await new Promise((resolve) => setTimeout(resolve, 40));
      // Still no final transcript during user's thinking pause!
      expect(received.some((e) => e.type === "transcript.final")).toBe(false);

      // Binary audio frame is also supported seamlessly
      connection.handleMessage(
        new Uint8Array(Buffer.from("we need a clear agenda.")),
        true,
      );
      send({
        type: "turn.stop",
        turnId: "ws-turn-1",
        clientStoppedAtMs: 900,
      });

      const completed = await waitForEvent(
        (e) => e.type === "turn.completed" && e.turnId === "ws-turn-1",
      );
      expect(completed).toMatchObject({
        type: "turn.completed",
        turnId: "ws-turn-1",
        userText: "Let me think... we need a clear agenda.",
        assistantText:
          "Great point, especially when aligning stakeholders across time zones, so how will you open the call?",
      });

      // Clause comma >= 28 chars split into 2 TTS chunks seamlessly
      const audioEvents = received.filter((e) => e.type === "assistant.audio.chunk");
      expect(audioEvents.map((a) => a.text)).toEqual([
        "Great point, especially when aligning stakeholders across time zones,",
        "so how will you open the call?",
      ]);
    } finally {
      await connection.close();
    }
  });
});
