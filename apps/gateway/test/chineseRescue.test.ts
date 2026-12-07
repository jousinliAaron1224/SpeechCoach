import { describe, expect, it } from "vitest";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import { createVoiceTurnSession } from "../src/pipeline/voiceTurnSession.js";
import { attachGatewayConnection } from "../src/gatewayServer.js";
import {
  RESCUE_SYSTEM_PROMPT,
  parseRescueSuggestions,
} from "../src/pipeline/chineseRescue.js";
import { createMockVoiceProviders } from "../src/providers/mockProviders.js";
import type {
  LlmProvider,
  LlmStreamInput,
  SttProvider,
  TtsProvider,
} from "../src/providers/types.js";

const THREE_SUGGESTIONS = [
  "I think we should push the launch back a week. ||| 我認為上線應該延後一週",
  "Could we delay the release by one week? ||| 我們可以把發布延後一週嗎",
  "I'd suggest postponing the launch a little. ||| 我建議稍微延後上線",
].join("\n");

function createScriptedHarness(script: {
  transcripts: string[];
  rescueOutput?: string;
}) {
  const events: GatewayToClientEvent[] = [];
  const llmCalls: Array<Pick<LlmStreamInput, "systemPrompt" | "messages">> = [];
  const ttsTexts: string[] = [];
  let transcriptIdx = 0;

  const stt: SttProvider = {
    async openStream() {
      const text = script.transcripts[transcriptIdx]!;
      transcriptIdx += 1;
      return {
        sendAudio() {},
        async finalize() {
          return text;
        },
        close() {},
      };
    },
  };

  const llm: LlmProvider = {
    async *streamReply(input) {
      llmCalls.push({
        systemPrompt: input.systemPrompt,
        messages: [...input.messages],
      });
      const isRescueRequest = input.systemPrompt !== "MAIN_STORY_PROMPT";
      if (isRescueRequest) {
        const output = script.rescueOutput ?? THREE_SUGGESTIONS;
        const mid = Math.floor(output.length / 2);
        yield output.slice(0, mid);
        yield output.slice(mid);
        return;
      }
      yield "Got it. ";
      yield "What is the new date?";
    },
  };

  const tts: TtsProvider = {
    async *synthesizeStream(input) {
      ttsTexts.push(input.text);
      yield {
        pcmBytes: new TextEncoder().encode(`${input.text}#a`),
        sampleRateHz: 24_000,
      };
      yield {
        pcmBytes: new TextEncoder().encode(`${input.text}#b`),
        sampleRateHz: 24_000,
      };
    },
  };

  const session = createVoiceTurnSession({
    providers: { stt, llm, tts },
    onEvent: (event) => events.push(event),
    systemPrompt: "MAIN_STORY_PROMPT",
  });

  const runTurn = async (turnId: string) => {
    await session.startTurn({ turnId, sampleRateHz: 16_000 });
    await session.stopTurn({ turnId });
  };

  return { session, events, llmCalls, ttsTexts, runTurn };
}

describe("Voice Turn Pipeline Seam: toggleable Chinese rescue", () => {
  it("rescue on + Chinese-mixed speech returns 2-3 contextual English suggestions without advancing the main story, then continues naturally once the user repeats one in English", async () => {
    const h = createScriptedHarness({
      transcripts: [
        "We have a problem with the launch date.",
        "I think we should 那個…延後一個禮拜上線",
        "I think we should push the launch back a week.",
      ],
    });
    h.session.setChineseRescueEnabled(true);

    await h.runTurn("turn-1");
    h.events.length = 0;
    h.ttsTexts.length = 0;

    await h.runTurn("turn-2");

    expect(h.events).toEqual([
      {
        type: "transcript.final",
        turnId: "turn-2",
        text: "I think we should 那個…延後一個禮拜上線",
        sttFinalizeMs: expect.any(Number),
      },
      {
        type: "rescue.suggestions",
        turnId: "turn-2",
        userText: "I think we should 那個…延後一個禮拜上線",
        suggestions: [
          {
            english: "I think we should push the launch back a week.",
            chineseMeaning: "我認為上線應該延後一週",
          },
          {
            english: "Could we delay the release by one week?",
            chineseMeaning: "我們可以把發布延後一週嗎",
          },
          {
            english: "I'd suggest postponing the launch a little.",
            chineseMeaning: "我建議稍微延後上線",
          },
        ],
      },
    ]);
    // No main-story speech was synthesized for the rescue turn
    expect(h.ttsTexts).toEqual([]);

    // The rescue request saw the conversation so far as context
    const rescueCall = h.llmCalls[1]!;
    expect(rescueCall.systemPrompt).not.toBe("MAIN_STORY_PROMPT");
    expect(rescueCall.messages).toEqual([
      { role: "user", content: "We have a problem with the launch date." },
      { role: "assistant", content: "Got it. What is the new date?" },
      { role: "user", content: "I think we should 那個…延後一個禮拜上線" },
    ]);

    h.events.length = 0;
    await h.runTurn("turn-3");

    // The repeated English sentence is a formal turn; the Chinese rescue turn never entered the story
    const continueCall = h.llmCalls[2]!;
    expect(continueCall.systemPrompt).toBe("MAIN_STORY_PROMPT");
    expect(continueCall.messages).toEqual([
      { role: "user", content: "We have a problem with the launch date." },
      { role: "assistant", content: "Got it. What is the new date?" },
      { role: "user", content: "I think we should push the launch back a week." },
    ]);
    expect(h.events.some((e) => e.type === "rescue.suggestions")).toBe(false);
    expect(h.events.at(-1)).toMatchObject({
      type: "turn.completed",
      turnId: "turn-3",
      assistantText: "Got it. What is the new date?",
    });
  });

  it("rescue off + Chinese speech never produces a rescue card and follows the normal conversation flow", async () => {
    const h = createScriptedHarness({ transcripts: ["我想延後一個禮拜上線"] });

    await h.runTurn("turn-1");

    expect(h.events.some((e) => e.type === "rescue.suggestions")).toBe(false);
    expect(h.llmCalls).toHaveLength(1);
    expect(h.llmCalls[0]!.systemPrompt).toBe("MAIN_STORY_PROMPT");
    expect(h.events.at(-1)).toMatchObject({
      type: "turn.completed",
      turnId: "turn-1",
      userText: "我想延後一個禮拜上線",
    });
  });

  it("rescue on + plain English speech stays in the normal conversation flow", async () => {
    const h = createScriptedHarness({ transcripts: ["Let's ship it on Friday."] });
    h.session.setChineseRescueEnabled(true);

    await h.runTurn("turn-1");

    expect(h.events.some((e) => e.type === "rescue.suggestions")).toBe(false);
    expect(h.events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("can be switched off again mid-session", async () => {
    const h = createScriptedHarness({
      transcripts: ["延後上線怎麼說", "延後上線怎麼說"],
    });
    h.session.setChineseRescueEnabled(true);
    await h.runTurn("turn-1");
    expect(h.events.at(-1)).toMatchObject({ type: "rescue.suggestions" });

    h.session.setChineseRescueEnabled(false);
    h.events.length = 0;
    await h.runTurn("turn-2");
    expect(h.events.some((e) => e.type === "rescue.suggestions")).toBe(false);
    expect(h.events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("keeps at most 3 suggestions and tolerates numbering, bullets and stray lines in the model output", async () => {
    const h = createScriptedHarness({
      transcripts: ["這個怎麼說"],
      rescueOutput: [
        "Here are some options:",
        "1. Let me rephrase that. ||| 讓我換個說法",
        '- "Give me a second to think." ||| 讓我想一下',
        "3) What I mean is this. ||| 我的意思是這樣",
        "One more for luck. ||| 再多一句",
      ].join("\n"),
    });
    h.session.setChineseRescueEnabled(true);

    await h.runTurn("turn-1");

    const rescue = h.events.find((e) => e.type === "rescue.suggestions");
    expect(rescue?.type === "rescue.suggestions" && rescue.suggestions).toEqual([
      { english: "Let me rephrase that.", chineseMeaning: "讓我換個說法" },
      { english: "Give me a second to think.", chineseMeaning: "讓我想一下" },
      { english: "What I mean is this.", chineseMeaning: "我的意思是這樣" },
    ]);
  });

  it("labels each suggestion as formal workplace wording or casual talk between colleagues when the model says which it is", async () => {
    const h = createScriptedHarness({
      transcripts: ["延後上線怎麼說"],
      rescueOutput: [
        "[formal] I would like to propose postponing the launch by a week. ||| 我想提議延後一週上線",
        "[casual] Can we push the launch back a week? ||| 我們可以晚一週上線嗎",
        "[casual] Let's give it one more week. ||| 再給它一個禮拜吧",
      ].join("\n"),
    });
    h.session.setChineseRescueEnabled(true);

    await h.runTurn("turn-1");

    const rescue = h.events.find((e) => e.type === "rescue.suggestions");
    expect(rescue?.type === "rescue.suggestions" && rescue.suggestions).toEqual([
      {
        english: "I would like to propose postponing the launch by a week.",
        chineseMeaning: "我想提議延後一週上線",
        register: "formal",
      },
      {
        english: "Can we push the launch back a week?",
        chineseMeaning: "我們可以晚一週上線嗎",
        register: "casual",
      },
      {
        english: "Let's give it one more week.",
        chineseMeaning: "再給它一個禮拜吧",
        register: "casual",
      },
    ]);

    // The model is asked for the labels and for a mix of both tones
    const rescueCall = h.llmCalls[0]!;
    expect(rescueCall.systemPrompt).toBe(RESCUE_SYSTEM_PROMPT);
    expect(RESCUE_SYSTEM_PROMPT).toContain("[formal]");
    expect(RESCUE_SYSTEM_PROMPT).toContain("[casual]");
    expect(RESCUE_SYSTEM_PROMPT).toMatch(/at least one of each/i);
  });

  it("stays tolerant about tone labels: unlabelled lines still parse, label spelling may vary, and an odd label never costs the user a suggestion", () => {
    const parsed = parseRescueSuggestions(
      [
        "Let me rephrase that. ||| 讓我換個說法",
        "1. [Formal] Could you give me a moment? ||| 可以給我一點時間嗎",
        "- (casual) Hang on a sec. ||| 等我一下",
      ].join("\n"),
    );
    expect(parsed).toEqual([
      { english: "Let me rephrase that.", chineseMeaning: "讓我換個說法" },
      {
        english: "Could you give me a moment?",
        chineseMeaning: "可以給我一點時間嗎",
        register: "formal",
      },
      { english: "Hang on a sec.", chineseMeaning: "等我一下", register: "casual" },
    ]);
    // Unlabelled suggestions carry no register key at all
    expect(Object.keys(parsed[0]!)).toEqual(["english", "chineseMeaning"]);

    expect(
      parseRescueSuggestions(
        [
          "[neutral] What I mean is this. ||| 我的意思是這樣",
          "【正式】 I would appreciate your patience. ||| 感謝您的耐心",
          "casual: Bear with me. ||| 等我一下下",
        ].join("\n"),
      ),
    ).toEqual([
      { english: "What I mean is this.", chineseMeaning: "我的意思是這樣" },
      {
        english: "I would appreciate your patience.",
        chineseMeaning: "感謝您的耐心",
        register: "formal",
      },
      { english: "Bear with me.", chineseMeaning: "等我一下下", register: "casual" },
    ]);
  });

  it("reports a recoverable error instead of a broken card when fewer than 2 usable suggestions come back", async () => {
    const h = createScriptedHarness({
      transcripts: ["這個怎麼說", "Okay, let me try again."],
      rescueOutput: "Sorry, I am not sure what you mean.",
    });
    h.session.setChineseRescueEnabled(true);

    await h.runTurn("turn-1");

    expect(h.events.some((e) => e.type === "rescue.suggestions")).toBe(false);
    expect(h.events.at(-1)).toMatchObject({
      type: "turn.error",
      turnId: "turn-1",
      code: "LLM_FAILED",
      recoverable: true,
    });

    // The session is still usable afterwards
    await h.runTurn("turn-2");
    expect(h.events.at(-1)).toMatchObject({ type: "turn.completed", turnId: "turn-2" });
  });

  it("streams a listen-first audio preview for a suggestion and replays it from cache without synthesizing again", async () => {
    const h = createScriptedHarness({ transcripts: ["延後上線怎麼說"] });
    h.session.setChineseRescueEnabled(true);
    await h.runTurn("turn-1");
    h.events.length = 0;

    await h.session.auditionRescueSuggestion({
      requestId: "aud-1",
      turnId: "turn-1",
      suggestionIndex: 1,
    });

    const sentence = "Could we delay the release by one week?";
    expect(
      h.events.map((e) =>
        e.type === "rescue.audio.chunk"
          ? {
              ...e,
              pcmBase64: Buffer.from(e.pcmBase64, "base64").toString("utf8"),
            }
          : e,
      ),
    ).toEqual([
      {
        type: "rescue.audio.chunk",
        requestId: "aud-1",
        chunkIndex: 0,
        pcmBase64: `${sentence}#a`,
        sampleRateHz: 24_000,
      },
      {
        type: "rescue.audio.chunk",
        requestId: "aud-1",
        chunkIndex: 1,
        pcmBase64: `${sentence}#b`,
        sampleRateHz: 24_000,
      },
      { type: "rescue.audio.completed", requestId: "aud-1" },
    ]);
    expect(h.ttsTexts).toEqual([sentence]);

    h.events.length = 0;
    await h.session.auditionRescueSuggestion({
      requestId: "aud-2",
      turnId: "turn-1",
      suggestionIndex: 1,
    });
    expect(h.events.filter((e) => e.type === "rescue.audio.chunk")).toHaveLength(2);
    expect(h.events.at(-1)).toEqual({
      type: "rescue.audio.completed",
      requestId: "aud-2",
    });
    expect(h.ttsTexts).toEqual([sentence]);

    // Unknown suggestion references finish immediately with no audio
    h.events.length = 0;
    await h.session.auditionRescueSuggestion({
      requestId: "aud-3",
      turnId: "turn-1",
      suggestionIndex: 9,
    });
    await h.session.auditionRescueSuggestion({
      requestId: "aud-4",
      turnId: "some-other-turn",
      suggestionIndex: 0,
    });
    expect(h.events).toEqual([
      { type: "rescue.audio.completed", requestId: "aud-3" },
      { type: "rescue.audio.completed", requestId: "aud-4" },
    ]);
  });

  it("finishes a preview quietly when speech synthesis fails, without failing the turn", async () => {
    const events: GatewayToClientEvent[] = [];
    const internalErrors: string[] = [];
    let ttsAttempts = 0;
    const session = createVoiceTurnSession({
      providers: {
        stt: {
          async openStream() {
            return {
              sendAudio() {},
              async finalize() {
                return "延後上線怎麼說";
              },
              close() {},
            };
          },
        },
        llm: {
          async *streamReply() {
            yield THREE_SUGGESTIONS;
          },
        },
        tts: {
          async *synthesizeStream(input) {
            ttsAttempts += 1;
            if (ttsAttempts === 1) throw new Error("tts down");
            yield {
              pcmBytes: new TextEncoder().encode(input.text),
              sampleRateHz: 24_000,
            };
          },
        },
      },
      chineseRescueEnabled: true,
      onEvent: (event) => events.push(event),
      onInternalError: ({ code }) => internalErrors.push(code),
    });
    await session.startTurn({ turnId: "turn-1", sampleRateHz: 16_000 });
    await session.stopTurn({ turnId: "turn-1" });
    events.length = 0;

    await session.auditionRescueSuggestion({
      requestId: "aud-1",
      turnId: "turn-1",
      suggestionIndex: 0,
    });
    expect(events).toEqual([{ type: "rescue.audio.completed", requestId: "aud-1" }]);
    expect(internalErrors).toEqual(["TTS_FAILED"]);

    // The failure was not cached: trying again plays the preview
    events.length = 0;
    await session.auditionRescueSuggestion({
      requestId: "aud-2",
      turnId: "turn-1",
      suggestionIndex: 0,
    });
    expect(events.map((e) => e.type)).toEqual([
      "rescue.audio.chunk",
      "rescue.audio.completed",
    ]);
  });

  it("honours the toggle over the WebSocket protocol (session.start default, session.update mid-session, rescue.audition) with the built-in mock providers", async () => {
    const received: GatewayToClientEvent[] = [];
    const waiters = new Set<() => void>();
    const connection = attachGatewayConnection({
      region: "ap-northeast-1",
      providerMode: "mock",
      providers: createMockVoiceProviders(),
      send(serialized) {
        received.push(JSON.parse(serialized) as GatewayToClientEvent);
        for (const wake of waiters) wake();
      },
    });
    const send = (msg: ClientToGatewayMessage) =>
      connection.handleMessage(JSON.stringify(msg), false);
    const waitFor = async <T extends GatewayToClientEvent>(
      predicate: (event: GatewayToClientEvent) => event is T,
    ): Promise<T> => {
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
    const speakTurn = (turnId: string) => {
      send({ type: "turn.start", turnId, mode: "tap", sampleRateHz: 16_000 });
      send({ type: "turn.stop", turnId });
    };

    try {
      send({ type: "session.start", chineseRescueEnabled: true });

      // The mock speaker switches to Chinese on its 4th utterance
      for (const turnId of ["t1", "t2", "t3"]) {
        speakTurn(turnId);
        await waitFor(
          (e): e is Extract<GatewayToClientEvent, { type: "turn.completed" }> =>
            e.type === "turn.completed" && e.turnId === turnId,
        );
      }
      speakTurn("t4");
      const rescue = await waitFor(
        (e): e is Extract<GatewayToClientEvent, { type: "rescue.suggestions" }> =>
          e.type === "rescue.suggestions",
      );
      expect(rescue.turnId).toBe("t4");
      expect(rescue.suggestions.length).toBeGreaterThanOrEqual(2);
      expect(rescue.suggestions.length).toBeLessThanOrEqual(3);
      // Offline mode shows both tones too
      expect(rescue.suggestions.map((s) => s.register)).toEqual(
        expect.arrayContaining(["formal", "casual"]),
      );
      expect(received.some((e) => e.type === "turn.completed" && e.turnId === "t4")).toBe(false);

      send({
        type: "rescue.audition",
        requestId: "aud-1",
        turnId: "t4",
        suggestionIndex: 0,
      });
      await waitFor(
        (e): e is Extract<GatewayToClientEvent, { type: "rescue.audio.completed" }> =>
          e.type === "rescue.audio.completed" && e.requestId === "aud-1",
      );
      expect(received.some((e) => e.type === "rescue.audio.chunk")).toBe(true);

      // Switch off mid-session: the next Chinese utterance (8th) follows the normal flow
      send({ type: "session.update", chineseRescueEnabled: false });
      for (const turnId of ["t5", "t6", "t7", "t8"]) {
        speakTurn(turnId);
        await waitFor(
          (e): e is Extract<GatewayToClientEvent, { type: "turn.completed" }> =>
            e.type === "turn.completed" && e.turnId === turnId,
        );
      }
      expect(received.filter((e) => e.type === "rescue.suggestions")).toHaveLength(1);

      // Malformed toggle payloads are rejected, not silently coerced
      connection.handleMessage(
        JSON.stringify({ type: "session.update", chineseRescueEnabled: "yes" }),
        false,
      );
      await waitFor(
        (e): e is Extract<GatewayToClientEvent, { type: "turn.error" }> =>
          e.type === "turn.error" && e.code === "INVALID_MESSAGE",
      );
    } finally {
      await connection.close();
    }
  });
});
