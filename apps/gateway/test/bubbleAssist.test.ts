import { describe, expect, it } from "vitest";
import type { GatewayToClientEvent } from "@speechcoach/protocol";
import { attachGatewayConnection } from "../src/gatewayServer.js";
import {
  ASSIST_FAILURE_MESSAGES,
  REWRITE_SYSTEM_PROMPT,
  TRANSLATION_SYSTEM_PROMPT,
  createBubbleAssist,
  parseRewriteSuggestions,
  parseTranslation,
} from "../src/pipeline/bubbleAssist.js";
import { createTurnMemory } from "../src/pipeline/turnMemory.js";
import { createMockVoiceProviders } from "../src/providers/mockProviders.js";
import { createSupabasePersistence } from "../src/persistence/supabasePersistence.js";
import type { LlmStreamInput } from "../src/providers/types.js";
import {
  MEMBER,
  createClient,
  createFakePersistence,
} from "./support/gatewayTestClient.js";

const TRANSLATION = "謝謝。接下來呢？";
const REWRITE_LINES = [
  "[formal] I would like to walk you through my update. ||| 對主管或客戶報告時的禮貌說法",
  "[casual] Here's where things stand. ||| 和同事聊進度時的輕鬆說法",
].join("\n");
const REWRITE_SUGGESTIONS = [
  {
    register: "formal",
    english: "I would like to walk you through my update.",
    chineseNote: "對主管或客戶報告時的禮貌說法",
  },
  {
    register: "casual",
    english: "Here's where things stand.",
    chineseNote: "和同事聊進度時的輕鬆說法",
  },
];

/** Scripted helper answers for the two assist prompts; other calls fall through. */
function assistLlm(overrides: {
  translation?: () => AsyncIterable<string>;
  rewrite?: () => AsyncIterable<string>;
} = {}) {
  return (input: LlmStreamInput): AsyncIterable<string> | undefined => {
    if (input.systemPrompt === TRANSLATION_SYSTEM_PROMPT) {
      return overrides.translation?.() ?? chunks(TRANSLATION);
    }
    if (input.systemPrompt === REWRITE_SYSTEM_PROMPT) {
      return overrides.rewrite?.() ?? chunks(REWRITE_LINES);
    }
    return undefined;
  };
}

async function* chunks(text: string): AsyncIterable<string> {
  const mid = Math.floor(text.length / 2);
  yield text.slice(0, mid);
  yield text.slice(mid);
}

const isAssistReply = (requestId: string) => (e: GatewayToClientEvent) =>
  (e.type === "assist.translation" ||
    e.type === "assist.rewrite" ||
    e.type === "assist.failed") &&
  e.requestId === requestId;

const assistCalls = (client: ReturnType<typeof createClient>) =>
  client.llmCalls.filter(
    (call) =>
      call.systemPrompt === TRANSLATION_SYSTEM_PROMPT ||
      call.systemPrompt === REWRITE_SYSTEM_PROMPT,
  );

describe("Bubble assist: reading the model's answers", () => {
  it("accepts a plain Traditional Chinese translation and tidies wrapping quotes or a leading label", () => {
    expect(parseTranslation("  謝謝。接下來呢？\n")).toBe("謝謝。接下來呢？");
    expect(parseTranslation("「謝謝。接下來呢？」")).toBe("謝謝。接下來呢？");
    expect(parseTranslation("翻譯：謝謝。接下來呢？")).toBe("謝謝。接下來呢？");
    // Not a translation at all
    expect(parseTranslation("")).toBeNull();
    expect(parseTranslation("Thanks. What comes next?")).toBeNull();
    expect(parseTranslation("好".repeat(2_000))).toBeNull();
  });

  it("reads exactly one formal and one casual rewrite, formal first, whatever order or decoration the model used", () => {
    expect(parseRewriteSuggestions(REWRITE_LINES)).toEqual(REWRITE_SUGGESTIONS);
    expect(
      parseRewriteSuggestions(
        [
          "Sure, here you go:",
          "1. [casual] Here's where things stand. ||| 和同事聊進度時的輕鬆說法",
          '2. [formal] "I would like to walk you through my update." ||| 對主管或客戶報告時的禮貌說法',
          "3. [formal] Allow me to present my update. ||| 更正式的場合",
        ].join("\n"),
      ),
    ).toEqual(REWRITE_SUGGESTIONS);
    // Two unlabelled lines are taken in the order the prompt asks for: formal, then casual
    expect(
      parseRewriteSuggestions(
        [
          "I would like to walk you through my update. ||| 對主管或客戶報告時的禮貌說法",
          "Here's where things stand. ||| 和同事聊進度時的輕鬆說法",
        ].join("\n"),
      ),
    ).toEqual(REWRITE_SUGGESTIONS);
  });

  it("rejects rewrites that are incomplete or that talk down the user's own sentence", () => {
    expect(parseRewriteSuggestions("Sorry, I cannot help with that.")).toBeNull();
    expect(
      parseRewriteSuggestions("[formal] I would like to share my update. ||| 正式場合"),
    ).toBeNull();
    expect(
      parseRewriteSuggestions(
        [
          "[formal] I would like to share my update. ||| 你原本的說法有文法錯誤",
          "[casual] Here's my update. ||| 輕鬆說法",
        ].join("\n"),
      ),
    ).toBeNull();
  });

  it("asks for two tones and for kind wording, and keeps both prompts free of judgement about the learner", () => {
    expect(REWRITE_SYSTEM_PROMPT).toContain("[formal]");
    expect(REWRITE_SYSTEM_PROMPT).toContain("[casual]");
    expect(REWRITE_SYSTEM_PROMPT).toMatch(/never/i);
    expect(TRANSLATION_SYSTEM_PROMPT).toMatch(/Traditional Chinese/);
  });
});

describe("Bubble assist over the gateway connection", () => {
  it("translates the AI reply of a turn into Traditional Chinese on request", async () => {
    const client = createClient({ llm: assistLlm() });
    client.send({ type: "session.start" });
    const turnId = await client.speakTurn();

    client.send({ type: "assist.request", requestId: "req-1", turnId, kind: "translation" });
    const reply = await client.waitFor(isAssistReply("req-1"));

    expect(reply).toEqual({
      type: "assist.translation",
      requestId: "req-1",
      turnId,
      translation: TRANSLATION,
    });
    // Only the AI reply is sent for translation, not the whole conversation
    expect(assistCalls(client)).toEqual([
      {
        systemPrompt: TRANSLATION_SYSTEM_PROMPT,
        messages: [{ role: "user", content: "Thanks. What comes next?" }],
      },
    ]);
    await client.connection.close();
  });

  it("offers one formal and one casual way to say what the user said", async () => {
    const client = createClient({
      llm: assistLlm(),
      transcripts: ["Hello team.", "I want tell you my update."],
    });
    client.send({ type: "session.start" });
    await client.speakTurn();
    const turnId = await client.speakTurn();

    client.send({ type: "assist.request", requestId: "req-1", turnId, kind: "rewrite" });
    const reply = await client.waitFor(isAssistReply("req-1"));

    expect(reply).toEqual({
      type: "assist.rewrite",
      requestId: "req-1",
      turnId,
      suggestions: REWRITE_SUGGESTIONS,
    });
    // The model sees the user's sentence and the line they were answering
    const [call] = assistCalls(client);
    expect(call!.systemPrompt).toBe(REWRITE_SYSTEM_PROMPT);
    expect(call!.messages).toHaveLength(1);
    expect(call!.messages[0]!.content).toContain("I want tell you my update.");
    expect(call!.messages[0]!.content).toContain("Thanks. What comes next?");
    await client.connection.close();
  });

  it("answers a repeated tap from memory, and shares one model call between taps that overlap", async () => {
    let releaseTranslation: () => void = () => {};
    const translationGate = new Promise<void>((resolve) => {
      releaseTranslation = resolve;
    });
    const client = createClient({
      llm: assistLlm({
        async *translation() {
          await translationGate;
          yield TRANSLATION;
        },
      }),
    });
    client.send({ type: "session.start" });
    const turnId = await client.speakTurn();

    // Two taps before the first answer arrives
    client.send({ type: "assist.request", requestId: "req-1", turnId, kind: "translation" });
    client.send({ type: "assist.request", requestId: "req-2", turnId, kind: "translation" });
    releaseTranslation();
    const first = await client.waitFor(isAssistReply("req-1"));
    const second = await client.waitFor(isAssistReply("req-2"));
    expect(first).toMatchObject({ type: "assist.translation", translation: TRANSLATION });
    expect(second).toMatchObject({ type: "assist.translation", translation: TRANSLATION });

    // A later tap on the same bubble
    client.send({ type: "assist.request", requestId: "req-3", turnId, kind: "translation" });
    expect(await client.waitFor(isAssistReply("req-3"))).toEqual({
      type: "assist.translation",
      requestId: "req-3",
      turnId,
      translation: TRANSLATION,
    });
    expect(assistCalls(client)).toHaveLength(1);

    // The other kind of help for the same turn is its own question
    client.send({ type: "assist.request", requestId: "req-4", turnId, kind: "rewrite" });
    expect(await client.waitFor(isAssistReply("req-4"))).toMatchObject({
      type: "assist.rewrite",
    });
    expect(assistCalls(client)).toHaveLength(2);
    await client.connection.close();
  });

  it("answers with a friendly message for a bubble it does not know, a rescue turn, or a model hiccup, and lets the user try again", async () => {
    let translationAttempts = 0;
    let rewriteOutput = "I am not sure what you mean.";
    const client = createClient({
      transcripts: ["Hello team.", "這個怎麼說"],
      llm: assistLlm({
        async *translation() {
          translationAttempts += 1;
          if (translationAttempts === 1) throw new Error("llm down");
          yield TRANSLATION;
        },
        async *rewrite() {
          yield rewriteOutput;
        },
      }),
    });
    client.send({ type: "session.start", chineseRescueEnabled: true });
    const spokenTurn = await client.speakTurn();
    const rescueTurn = await client.speakTurn();

    const ask = async (requestId: string, turnId: string, kind: "translation" | "rewrite") => {
      client.send({ type: "assist.request", requestId, turnId, kind });
      return client.waitFor(isAssistReply(requestId));
    };

    expect(await ask("unknown", "no-such-turn", "translation")).toEqual({
      type: "assist.failed",
      requestId: "unknown",
      turnId: "no-such-turn",
      kind: "translation",
      message: ASSIST_FAILURE_MESSAGES.turnNotReady,
    });
    expect(await ask("rescue-rewrite", rescueTurn, "rewrite")).toMatchObject({
      type: "assist.failed",
      kind: "rewrite",
      message: ASSIST_FAILURE_MESSAGES.rescueTurn,
    });
    expect(await ask("rescue-translation", rescueTurn, "translation")).toMatchObject({
      type: "assist.failed",
      kind: "translation",
      message: ASSIST_FAILURE_MESSAGES.noReplyToTranslate,
    });
    // None of those spent a model call
    expect(assistCalls(client)).toHaveLength(0);

    expect(await ask("llm-down", spokenTurn, "translation")).toEqual({
      type: "assist.failed",
      requestId: "llm-down",
      turnId: spokenTurn,
      kind: "translation",
      message: ASSIST_FAILURE_MESSAGES.translationUnavailable,
    });
    expect(await ask("unparsable", spokenTurn, "rewrite")).toMatchObject({
      type: "assist.failed",
      kind: "rewrite",
      message: ASSIST_FAILURE_MESSAGES.rewriteUnavailable,
    });

    // Failures are not remembered: the next tap asks again and succeeds
    rewriteOutput = REWRITE_LINES;
    expect(await ask("retry-translation", spokenTurn, "translation")).toMatchObject({
      type: "assist.translation",
      translation: TRANSLATION,
    });
    expect(await ask("retry-rewrite", spokenTurn, "rewrite")).toMatchObject({
      type: "assist.rewrite",
    });

    // Every message is plain Traditional Chinese with nothing technical in it
    for (const message of Object.values(ASSIST_FAILURE_MESSAGES)) {
      expect(message).toMatch(/\p{Script=Han}/u);
      expect(message).not.toMatch(/[A-Za-z]|錯誤|失敗|伺服器|系統/);
    }
    // Assist trouble is never reported as a failed voice turn
    expect(client.received.some((e) => e.type === "turn.error")).toBe(false);
    await client.connection.close();
  });

  it("rejects malformed assist requests like any other malformed message", async () => {
    const client = createClient({ llm: assistLlm() });
    client.send({ type: "session.start" });
    const turnId = await client.speakTurn();
    client.received.length = 0;

    client.sendRaw({ type: "assist.request", requestId: "r", turnId, kind: "grammar-check" });
    client.sendRaw({ type: "assist.request", requestId: 7, turnId, kind: "rewrite" });
    client.sendRaw({ type: "assist.request", requestId: "", turnId, kind: "rewrite" });
    client.sendRaw({ type: "assist.request", requestId: "r", kind: "rewrite" });

    expect(client.received).toHaveLength(4);
    for (const event of client.received) {
      expect(event).toMatchObject({ type: "turn.error", code: "INVALID_MESSAGE" });
    }
    expect(assistCalls(client)).toHaveLength(0);
    await client.connection.close();
  });

  it("never disturbs a voice turn that is in progress", async () => {
    let releaseReply: () => void = () => {};
    let holdNextReply = false;
    const client = createClient({
      transcripts: ["Hello team.", "Here is the second thing."],
      llm(input) {
        const assist = assistLlm()(input);
        if (assist) return assist;
        if (!holdNextReply) return undefined;
        return (async function* () {
          yield "Second reply, ";
          await new Promise<void>((resolve) => {
            releaseReply = resolve;
          });
          yield "now finished.";
        })();
      },
    });
    client.send({ type: "session.start" });
    const firstTurn = await client.speakTurn();

    holdNextReply = true;
    client.send({ type: "turn.start", turnId: "t2", mode: "tap", sampleRateHz: 16_000 });
    client.send({ type: "turn.stop", turnId: "t2" });
    await client.waitFor((e) => e.type === "assistant.text.delta" && e.turnId === "t2");

    // While the AI is still answering t2: help for the finished turn works, t2 is not ready yet
    client.send({ type: "assist.request", requestId: "during", turnId: firstTurn, kind: "translation" });
    client.send({ type: "assist.request", requestId: "too-early", turnId: "t2", kind: "rewrite" });
    expect(await client.waitFor(isAssistReply("during"))).toMatchObject({
      type: "assist.translation",
      translation: TRANSLATION,
    });
    expect(await client.waitFor(isAssistReply("too-early"))).toMatchObject({
      type: "assist.failed",
      message: ASSIST_FAILURE_MESSAGES.turnNotReady,
    });
    expect(client.received.some((e) => e.type === "turn.completed" && e.turnId === "t2")).toBe(false);

    releaseReply();
    const completed = await client.waitFor(
      (e) => e.type === "turn.completed" && e.turnId === "t2",
    );
    expect(completed).toMatchObject({
      userText: "Here is the second thing.",
      assistantText: "Second reply, now finished.",
    });
    expect(client.received.some((e) => e.type === "turn.error")).toBe(false);
    await client.connection.close();
  });

  it("gives up kindly when the model takes too long, and stops answering once the connection is gone", async () => {
    const events: GatewayToClientEvent[] = [];
    const turns = createTurnMemory();
    turns.observe({
      type: "turn.completed",
      turnId: "t1",
      userText: "Hello team.",
      assistantText: "Thanks. What comes next?",
      metrics: { sttFinalizeMs: 0, llmFirstTokenMs: 0, llmFirstSentenceMs: 0, ttsFirstAudioMs: 0, gatewayTtfaMs: 0 },
    });
    const internalErrors: unknown[] = [];
    const assist = createBubbleAssist({
      llm: {
        // Never answers and ignores cancellation
        async *streamReply() {
          await new Promise(() => {});
          yield "";
        },
      },
      turns,
      onEvent: (event) => events.push(event),
      onInternalError: (context) => internalErrors.push(context),
      timeoutMs: 20,
    });

    await assist.handleRequest({ requestId: "slow", turnId: "t1", kind: "translation" });
    expect(events).toEqual([
      {
        type: "assist.failed",
        requestId: "slow",
        turnId: "t1",
        kind: "translation",
        message: ASSIST_FAILURE_MESSAGES.translationUnavailable,
      },
    ]);
    expect(internalErrors).toHaveLength(1);

    events.length = 0;
    const pending = assist.handleRequest({ requestId: "late", turnId: "t1", kind: "rewrite" });
    assist.close();
    await pending;
    expect(events).toEqual([]);
  });

  it("stops spending on help once a session has asked far more than a normal conversation would", async () => {
    const events: GatewayToClientEvent[] = [];
    const turns = createTurnMemory();
    for (const turnId of ["t1", "t2", "t3"]) {
      turns.observe({
        type: "turn.completed",
        turnId,
        userText: "Hello team.",
        assistantText: "Thanks. What comes next?",
        metrics: { sttFinalizeMs: 0, llmFirstTokenMs: 0, llmFirstSentenceMs: 0, ttsFirstAudioMs: 0, gatewayTtfaMs: 0 },
      });
    }
    let llmCallCount = 0;
    const assist = createBubbleAssist({
      llm: {
        async *streamReply() {
          llmCallCount += 1;
          yield TRANSLATION;
        },
      },
      turns,
      onEvent: (event) => events.push(event),
      maxLlmCalls: 2,
    });

    await assist.handleRequest({ requestId: "a", turnId: "t1", kind: "translation" });
    await assist.handleRequest({ requestId: "b", turnId: "t2", kind: "translation" });
    await assist.handleRequest({ requestId: "c", turnId: "t3", kind: "translation" });
    // Answers already worked out stay available
    await assist.handleRequest({ requestId: "d", turnId: "t1", kind: "translation" });

    expect(events.map((e) => e.type)).toEqual([
      "assist.translation",
      "assist.translation",
      "assist.failed",
      "assist.translation",
    ]);
    expect(events[2]).toMatchObject({ message: ASSIST_FAILURE_MESSAGES.sessionBudgetReached });
    expect(llmCallCount).toBe(2);
  });
});

describe("Bubble assist: saving answers with the conversation record", () => {
  it("stores the translation on the AI message and the rewrites on the user's message, once per bubble", async () => {
    const fake = createFakePersistence({ "token-member": MEMBER });
    const client = createClient({ persistence: fake.persistence, llm: assistLlm() });
    client.send({ type: "session.start", accessToken: "token-member" });
    const turnId = await client.speakTurn();

    for (const [requestId, kind] of [
      ["req-1", "translation"],
      ["req-2", "rewrite"],
      ["req-3", "translation"],
      ["req-4", "rewrite"],
    ] as const) {
      client.send({ type: "assist.request", requestId, turnId, kind });
      await client.waitFor(isAssistReply(requestId));
    }
    await client.connection.close();

    expect(fake.assistCacheWrites).toEqual([
      {
        sessionId: "db-session-1",
        turnId,
        role: "assistant",
        patch: { translation: TRANSLATION },
      },
      {
        sessionId: "db-session-1",
        turnId,
        role: "user",
        patch: { rewrite: REWRITE_SUGGESTIONS },
      },
    ]);
  });

  it("still answers when the record cannot be written, and tries to store the answer again on the next tap", async () => {
    const fake = createFakePersistence({ "token-member": MEMBER });
    const client = createClient({ persistence: fake.persistence, llm: assistLlm() });
    client.send({ type: "session.start", accessToken: "token-member" });
    const turnId = await client.speakTurn();

    fake.setFailWrites(true);
    client.send({ type: "assist.request", requestId: "req-1", turnId, kind: "translation" });
    expect(await client.waitFor(isAssistReply("req-1"))).toMatchObject({
      type: "assist.translation",
      translation: TRANSLATION,
    });
    // Let the failed write settle before storage comes back
    await new Promise((resolve) => setTimeout(resolve, 0));

    fake.setFailWrites(false);
    client.send({ type: "assist.request", requestId: "req-2", turnId, kind: "translation" });
    await client.waitFor(isAssistReply("req-2"));
    await client.connection.close();

    expect(assistCalls(client)).toHaveLength(1);
    expect(fake.assistCacheWrites).toEqual([
      {
        sessionId: "db-session-1",
        turnId,
        role: "assistant",
        patch: { translation: TRANSLATION },
      },
    ]);
  });

  it("merges into the message's assist cache through one database call (Supabase adapter)", async () => {
    const requests: Array<{ url: string; method: string; body: unknown }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
      });
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const { store } = createSupabasePersistence({
      url: "https://example.supabase.co",
      serviceKey: "secret-key",
      fetchImpl,
    });

    await store.mergeAssistCache({
      sessionId: "session-uuid",
      turnId: "turn-1",
      role: "user",
      patch: { rewrite: REWRITE_SUGGESTIONS as never },
    });

    expect(requests).toEqual([
      {
        url: "https://example.supabase.co/rest/v1/rpc/merge_message_assist_cache",
        method: "POST",
        body: {
          p_session_id: "session-uuid",
          p_turn_id: "turn-1",
          p_role: "user",
          p_patch: { rewrite: REWRITE_SUGGESTIONS },
        },
      },
    ]);
  });
});

describe("Bubble assist in offline mode", () => {
  it("answers both kinds of help with the built-in mock providers", async () => {
    const received: GatewayToClientEvent[] = [];
    const waiters = new Set<() => void>();
    const connection = attachGatewayConnection({
      region: "ap-northeast-1",
      providerMode: "mock",
      providers: createMockVoiceProviders(),
      send(serialized) {
        received.push(JSON.parse(serialized) as GatewayToClientEvent);
        for (const wake of [...waiters]) wake();
      },
    });
    const waitFor = async (predicate: (event: GatewayToClientEvent) => boolean) => {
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
    const send = (message: unknown) => connection.handleMessage(JSON.stringify(message), false);

    try {
      send({ type: "session.start" });
      send({ type: "turn.start", turnId: "t1", mode: "tap", sampleRateHz: 16_000 });
      send({ type: "turn.stop", turnId: "t1" });
      await waitFor((e) => e.type === "turn.completed");

      send({ type: "assist.request", requestId: "tr", turnId: "t1", kind: "translation" });
      send({ type: "assist.request", requestId: "rw", turnId: "t1", kind: "rewrite" });
      const translation = await waitFor(isAssistReply("tr"));
      const rewrite = await waitFor(isAssistReply("rw"));

      expect(translation.type).toBe("assist.translation");
      expect(translation.type === "assist.translation" && translation.translation).toMatch(
        /\p{Script=Han}/u,
      );
      expect(
        rewrite.type === "assist.rewrite" && rewrite.suggestions.map((s) => s.register),
      ).toEqual(["formal", "casual"]);
    } finally {
      await connection.close();
    }
  });
});
