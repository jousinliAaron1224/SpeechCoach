import { describe, expect, it } from "vitest";
import type { GatewayToClientEvent } from "@speechcoach/protocol";
import {
  EXPRESSION_FAILURE_MESSAGES,
  MAX_SAVED_ENGLISH_CHARS,
  createExpressionSaver,
} from "../src/pipeline/expressionSaver.js";
import { createSupabasePersistence } from "../src/persistence/supabasePersistence.js";
import {
  ANON,
  MEMBER,
  createClient,
  createFakePersistence,
} from "./support/gatewayTestClient.js";

const SENTENCE = "Could we push the launch back a week?";
const NOTE = "和同事討論時程時的自然說法";

const isSaveReply = (requestId: string) => (e: GatewayToClientEvent) =>
  (e.type === "expression.saved" || e.type === "expression.failed") &&
  e.requestId === requestId;

/** TTS calls made for saved expressions (voice turns speak other sentences). */
const savedAudioCalls = (client: ReturnType<typeof createClient>, text = SENTENCE) =>
  client.ttsInputs.filter((input) => input.text === text);

async function signedInClient(
  options: Parameters<typeof createClient>[0] = {},
  fake = createFakePersistence({ "token-member": MEMBER, "token-anon": ANON }),
  accessToken = "token-member",
) {
  const client = createClient({ persistence: fake.persistence, ...options });
  client.send({ type: "session.start", accessToken, ttsSpeed: 0.8, voiceId: "Eleanor" });
  await client.waitFor((e) => e.type === "session.ready");
  return { client, fake };
}

describe("Saved expressions over the gateway connection", () => {
  it("saves an expression from a bubble for the signed-in user and caches its audio once, in the session's voice at normal speed", async () => {
    const { client, fake } = await signedInClient();
    const turnId = await client.speakTurn();

    client.send({
      type: "expression.save",
      requestId: "save-1",
      english: `  ${SENTENCE}  `,
      chineseNote: ` ${NOTE} `,
      register: "casual",
      sourceTurnId: turnId,
    });
    const reply = await client.waitFor(isSaveReply("save-1"));

    expect(reply).toEqual({
      type: "expression.saved",
      requestId: "save-1",
      expressionId: "expression-1",
    });
    expect(fake.savedExpressions).toEqual([
      {
        id: "expression-1",
        userId: "user-member",
        english: SENTENCE,
        chineseNote: NOTE,
        register: "casual",
        sourceSessionId: "db-session-1",
        sourceTurnId: turnId,
        // Every chunk of the spoken sentence, in order
        audio: { pcm: [1, 2, 3, 4, 5, 6], sampleRateHz: 24_000 },
      },
    ]);
    // The user's chosen voice, but always at normal speed: the audio is kept for good
    expect(savedAudioCalls(client).map((input) => input.voice)).toEqual([
      { voiceId: "Eleanor", speakingRate: 1.0 },
    ]);
    await client.connection.close();
  });

  it("keeps each sentence once: saving it again returns the same entry without speaking it again", async () => {
    const { client, fake } = await signedInClient();

    client.send({ type: "expression.save", requestId: "save-1", english: SENTENCE, chineseNote: NOTE });
    // A double tap, before the first save has finished
    client.send({ type: "expression.save", requestId: "save-2", english: SENTENCE, chineseNote: NOTE });
    const first = await client.waitFor(isSaveReply("save-1"));
    const second = await client.waitFor(isSaveReply("save-2"));
    client.send({ type: "expression.save", requestId: "save-3", english: SENTENCE, chineseNote: "另一個說明" });
    const third = await client.waitFor(isSaveReply("save-3"));

    for (const reply of [first, second, third]) {
      expect(reply).toMatchObject({ type: "expression.saved", expressionId: "expression-1" });
    }
    expect(fake.savedExpressions).toHaveLength(1);
    expect(fake.savedExpressions[0]).toMatchObject({ chineseNote: NOTE });
    expect(savedAudioCalls(client)).toHaveLength(1);
    await client.connection.close();
  });

  it("works for anonymous trial users, and records where an expression came from only when it is a bubble of this conversation", async () => {
    const { client, fake } = await signedInClient({}, undefined, "token-anon");
    await client.speakTurn();

    client.send({ type: "expression.save", requestId: "save-1", english: SENTENCE, chineseNote: "" });
    client.send({
      type: "expression.save",
      requestId: "save-2",
      english: "Let me get back to you on that.",
      chineseNote: NOTE,
      register: "formal",
      sourceTurnId: "turn-from-somewhere-else",
    });
    await client.waitFor(isSaveReply("save-1"));
    await client.waitFor(isSaveReply("save-2"));

    expect(fake.savedExpressions).toMatchObject([
      { userId: "user-anon", english: SENTENCE, chineseNote: "", register: null, sourceSessionId: null, sourceTurnId: null },
      { userId: "user-anon", register: "formal", sourceSessionId: null, sourceTurnId: null },
    ]);
    await client.connection.close();
  });

  it("answers with a friendly message when there is nothing sensible to save, without storing or speaking anything", async () => {
    const { client, fake } = await signedInClient();
    const ask = async (requestId: string, english: string, chineseNote = NOTE) => {
      client.send({ type: "expression.save", requestId, english, chineseNote });
      return client.waitFor(isSaveReply(requestId));
    };

    expect(await ask("empty", "   ")).toEqual({
      type: "expression.failed",
      requestId: "empty",
      message: EXPRESSION_FAILURE_MESSAGES.emptyExpression,
    });
    expect(await ask("long", "word ".repeat(MAX_SAVED_ENGLISH_CHARS))).toMatchObject({
      type: "expression.failed",
      message: EXPRESSION_FAILURE_MESSAGES.tooLong,
    });
    expect(await ask("long-note", SENTENCE, "說明".repeat(400))).toMatchObject({
      type: "expression.failed",
      message: EXPRESSION_FAILURE_MESSAGES.tooLong,
    });

    expect(fake.savedExpressions).toEqual([]);
    expect(client.ttsInputs).toEqual([]);
    await client.connection.close();
  });

  it("rejects malformed save requests like any other malformed message", async () => {
    const { client, fake } = await signedInClient();
    client.received.length = 0;

    client.sendRaw({ type: "expression.save", requestId: "r", english: SENTENCE });
    client.sendRaw({ type: "expression.save", requestId: "r", english: 42, chineseNote: NOTE });
    client.sendRaw({ type: "expression.save", requestId: "", english: SENTENCE, chineseNote: NOTE });
    client.sendRaw({ type: "expression.save", requestId: "r", english: SENTENCE, chineseNote: NOTE, register: "slang" });
    client.sendRaw({ type: "expression.save", requestId: "r", english: SENTENCE, chineseNote: NOTE, sourceTurnId: 3 });

    expect(client.received).toHaveLength(5);
    for (const event of client.received) {
      expect(event).toMatchObject({ type: "turn.error", code: "INVALID_MESSAGE" });
    }
    expect(fake.savedExpressions).toEqual([]);
    await client.connection.close();
  });

  it("asks the user to sign in when nobody is signed in or no account storage is configured", async () => {
    // Local mock mode: no persistence at all
    const offline = createClient({});
    offline.send({ type: "session.start" });
    offline.send({ type: "expression.save", requestId: "save-1", english: SENTENCE, chineseNote: NOTE });
    expect(await offline.waitFor(isSaveReply("save-1"))).toEqual({
      type: "expression.failed",
      requestId: "save-1",
      message: EXPRESSION_FAILURE_MESSAGES.signInRequired,
    });
    expect(offline.ttsInputs).toEqual([]);
    await offline.connection.close();

    // Persistence configured, but the sign-in was refused
    const fake = createFakePersistence({ "token-member": MEMBER });
    const stranger = createClient({ persistence: fake.persistence });
    stranger.send({ type: "session.start", accessToken: "forged" });
    await stranger.waitFor((e) => e.type === "turn.error");
    stranger.send({ type: "expression.save", requestId: "save-1", english: SENTENCE, chineseNote: NOTE });
    expect(await stranger.waitFor(isSaveReply("save-1"))).toMatchObject({
      type: "expression.failed",
      message: EXPRESSION_FAILURE_MESSAGES.signInRequired,
    });
    expect(fake.savedExpressions).toEqual([]);
    expect(stranger.ttsInputs).toEqual([]);
    await stranger.connection.close();
  });

  it("still saves the expression when its audio cannot be made or stored, and fills the audio in when the user saves it again", async () => {
    let ttsDown = true;
    const { client, fake } = await signedInClient({
      tts(input) {
        if (!ttsDown || input.text !== SENTENCE) return undefined;
        return (async function* () {
          throw new Error("tts down");
        })();
      },
    });

    client.send({ type: "expression.save", requestId: "save-1", english: SENTENCE, chineseNote: NOTE });
    expect(await client.waitFor(isSaveReply("save-1"))).toMatchObject({
      type: "expression.saved",
      expressionId: "expression-1",
    });
    expect(fake.savedExpressions[0]).toMatchObject({ english: SENTENCE, audio: null });

    // The voice works again but storage does not: still saved, still silent
    ttsDown = false;
    fake.setFailAudioUploads(true);
    client.send({ type: "expression.save", requestId: "save-2", english: SENTENCE, chineseNote: NOTE });
    expect(await client.waitFor(isSaveReply("save-2"))).toMatchObject({
      type: "expression.saved",
      expressionId: "expression-1",
    });
    expect(fake.savedExpressions[0]).toMatchObject({ audio: null });

    fake.setFailAudioUploads(false);
    client.send({ type: "expression.save", requestId: "save-3", english: SENTENCE, chineseNote: NOTE });
    expect(await client.waitFor(isSaveReply("save-3"))).toMatchObject({
      type: "expression.saved",
      expressionId: "expression-1",
    });
    expect(fake.savedExpressions).toHaveLength(1);
    expect(fake.savedExpressions[0]).toMatchObject({
      audio: { pcm: [1, 2, 3, 4, 5, 6], sampleRateHz: 24_000 },
    });
    await client.connection.close();
  });

  it("answers with a friendly message when the collection cannot be written, without spending on audio, and never as a failed voice turn", async () => {
    const { client, fake } = await signedInClient();
    fake.setFailWrites(true);

    client.send({ type: "expression.save", requestId: "save-1", english: SENTENCE, chineseNote: NOTE });
    const reply = await client.waitFor(isSaveReply("save-1"));

    expect(reply).toEqual({
      type: "expression.failed",
      requestId: "save-1",
      message: EXPRESSION_FAILURE_MESSAGES.unavailable,
    });
    expect(savedAudioCalls(client)).toEqual([]);
    expect(client.received.some((e) => e.type === "turn.error")).toBe(false);

    // Trying again once storage is back works
    fake.setFailWrites(false);
    client.send({ type: "expression.save", requestId: "save-2", english: SENTENCE, chineseNote: NOTE });
    expect(await client.waitFor(isSaveReply("save-2"))).toMatchObject({ type: "expression.saved" });

    for (const message of Object.values(EXPRESSION_FAILURE_MESSAGES)) {
      expect(message).toMatch(/\p{Script=Han}/u);
      expect(message).not.toMatch(/[A-Za-z]|錯誤|失敗|伺服器|系統/);
    }
    await client.connection.close();
  });

  it("can save while the AI is still answering, without disturbing that turn", async () => {
    let releaseReply: () => void = () => {};
    const { client, fake } = await signedInClient({
      llm() {
        return (async function* () {
          yield "Let me think, ";
          await new Promise<void>((resolve) => {
            releaseReply = resolve;
          });
          yield "sounds good.";
        })();
      },
    });
    client.send({ type: "turn.start", turnId: "t1", mode: "tap", sampleRateHz: 16_000 });
    client.send({ type: "turn.stop", turnId: "t1" });
    await client.waitFor((e) => e.type === "assistant.text.delta");

    client.send({ type: "expression.save", requestId: "save-1", english: SENTENCE, chineseNote: NOTE });
    expect(await client.waitFor(isSaveReply("save-1"))).toMatchObject({ type: "expression.saved" });
    expect(client.received.some((e) => e.type === "turn.completed")).toBe(false);

    releaseReply();
    expect(await client.waitFor((e) => e.type === "turn.completed")).toMatchObject({
      assistantText: "Let me think, sounds good.",
    });
    expect(client.received.some((e) => e.type === "turn.error")).toBe(false);
    await client.connection.close();
    expect(fake.savedExpressions[0]).toMatchObject({
      english: SENTENCE,
      audio: { pcm: [1, 2, 3, 4, 5, 6] },
    });
    expect(fake.recordedTurns.map((turn) => turn.turnId)).toEqual(["t1"]);
  });
});

describe("Saved expressions: leaving mid-save", () => {
  it("finishes a save that was under way when the user left, so the entry is not left silent", async () => {
    let releaseVoice: () => void = () => {};
    const { client, fake } = await signedInClient({
      tts(input) {
        if (input.text !== SENTENCE) return undefined;
        return (async function* () {
          await new Promise<void>((resolve) => {
            releaseVoice = resolve;
          });
          yield { pcmBytes: new Uint8Array([7, 8]), sampleRateHz: 24_000 };
        })();
      },
    });

    client.send({ type: "expression.save", requestId: "save-1", english: SENTENCE, chineseNote: NOTE });
    client.send({ type: "expression.save", requestId: "save-2", english: "Another one.", chineseNote: NOTE });
    while (savedAudioCalls(client).length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const closing = client.connection.close();
    releaseVoice();
    await closing;

    expect(fake.savedExpressions).toMatchObject([
      { english: SENTENCE, audio: { pcm: [7, 8], sampleRateHz: 24_000 } },
      // Accepted before the user left, so it is kept; nobody is there to hear it yet
      { english: "Another one.", audio: null },
    ]);
    expect(savedAudioCalls(client, "Another one.")).toEqual([]);
    expect(client.received.some(isSaveReply("save-1"))).toBe(false);
    expect(client.received.some(isSaveReply("save-2"))).toBe(false);
  });
});

describe("Saved expressions: limits and patience", () => {
  const fakeAccount = () => {
    const fake = createFakePersistence({});
    return {
      fake,
      account: {
        userId: "user-member",
        store: fake.persistence.expressions,
        async resolveSourceSessionId() {
          return null;
        },
      },
    };
  };

  it("stops accepting saves once a session has saved far more than a conversation could offer", async () => {
    const events: GatewayToClientEvent[] = [];
    const { fake, account } = fakeAccount();
    const saver = createExpressionSaver({
      tts: {
        async *synthesizeStream() {
          yield { pcmBytes: new Uint8Array([1, 2]), sampleRateHz: 24_000 };
        },
      },
      getVoice: () => undefined,
      getAccount: () => account,
      onEvent: (event) => events.push(event),
      maxSavesPerSession: 2,
    });

    for (const [requestId, english] of [
      ["a", "First sentence."],
      ["b", "Second sentence."],
      ["c", "Third sentence."],
    ] as const) {
      await saver.handleSave({ requestId, english, chineseNote: NOTE });
    }

    expect(events).toEqual([
      { type: "expression.saved", requestId: "a", expressionId: "expression-1" },
      { type: "expression.saved", requestId: "b", expressionId: "expression-2" },
      {
        type: "expression.failed",
        requestId: "c",
        message: EXPRESSION_FAILURE_MESSAGES.sessionLimitReached,
      },
    ]);
    expect(fake.savedExpressions).toHaveLength(2);
  });

  it("does not keep the user waiting on a voice that never answers: the expression is saved without audio", async () => {
    const events: GatewayToClientEvent[] = [];
    const internalErrors: unknown[] = [];
    const { fake, account } = fakeAccount();
    const saver = createExpressionSaver({
      tts: {
        // Never produces audio and ignores cancellation
        async *synthesizeStream() {
          await new Promise(() => {});
          yield { pcmBytes: new Uint8Array(), sampleRateHz: 24_000 };
        },
      },
      getVoice: () => undefined,
      getAccount: () => account,
      onEvent: (event) => events.push(event),
      onInternalError: (context) => internalErrors.push(context),
      ttsTimeoutMs: 20,
    });

    await saver.handleSave({ requestId: "a", english: SENTENCE, chineseNote: NOTE });

    expect(events).toEqual([
      { type: "expression.saved", requestId: "a", expressionId: "expression-1" },
    ]);
    expect(fake.savedExpressions[0]).toMatchObject({ english: SENTENCE, audio: null });
    expect(internalErrors).toHaveLength(1);
  });
});

describe("Saved expressions: Supabase adapter", () => {
  function createAdapter(
    respond: (request: { url: string; method: string }) => Response | undefined,
  ) {
    const requests: Array<{
      url: string;
      method: string;
      headers: Record<string, string>;
      body: unknown;
    }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = {
        url: String(input),
        method: init?.method ?? "GET",
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
      };
      requests.push(request);
      return respond(request) ?? new Response(null, { status: 200 });
    }) as typeof fetch;
    const { expressions } = createSupabasePersistence({
      url: "https://example.supabase.co/",
      serviceKey: "secret-key",
      fetchImpl,
    });
    return { expressions, requests };
  }

  const newExpression = {
    userId: "user-1",
    english: "Could we push it back, say, a week?",
    chineseNote: NOTE,
    register: "casual" as const,
    sourceSessionId: "session-uuid",
    sourceTurnId: "turn-1",
  };
  const lookupUrl =
    "https://example.supabase.co/rest/v1/saved_expressions" +
    "?user_id=eq.user-1&english=eq.Could%20we%20push%20it%20back%2C%20say%2C%20a%20week%3F" +
    "&select=id,audio_path&limit=1";

  it("inserts a new expression for the user, without audio", async () => {
    const { expressions, requests } = createAdapter(({ method }) =>
      method === "GET"
        ? Response.json([])
        : Response.json([{ id: "expr-uuid", audio_path: null }], { status: 201 }),
    );

    expect(await expressions.findOrCreateSavedExpression(newExpression)).toEqual({
      id: "expr-uuid",
      hasAudio: false,
    });
    expect(requests).toMatchObject([
      { url: lookupUrl, method: "GET", headers: { Authorization: "Bearer secret-key" } },
      {
        url: "https://example.supabase.co/rest/v1/saved_expressions?select=id,audio_path",
        method: "POST",
        headers: { Prefer: "return=representation", Authorization: "Bearer secret-key" },
        body: {
          user_id: "user-1",
          english: "Could we push it back, say, a week?",
          chinese_note: NOTE,
          register: "casual",
          source_session_id: "session-uuid",
          source_turn_id: "turn-1",
        },
      },
    ]);
  });

  it("returns the existing entry when the user already saved that sentence, also when two saves race", async () => {
    const existing = createAdapter(() =>
      Response.json([{ id: "expr-uuid", audio_path: "user-1/saved/expr-uuid.wav" }]),
    );
    expect(await existing.expressions.findOrCreateSavedExpression(newExpression)).toEqual({
      id: "expr-uuid",
      hasAudio: true,
    });
    expect(existing.requests.map((r) => r.method)).toEqual(["GET"]);

    // Not there at first look, but another save got in before our insert
    let lookups = 0;
    const raced = createAdapter(({ method }) => {
      if (method === "POST") return new Response('{"code":"23505"}', { status: 409 });
      lookups += 1;
      return Response.json(lookups === 1 ? [] : [{ id: "other-uuid", audio_path: null }]);
    });
    expect(await raced.expressions.findOrCreateSavedExpression(newExpression)).toEqual({
      id: "other-uuid",
      hasAudio: false,
    });
    expect(raced.requests.map((r) => r.method)).toEqual(["GET", "POST", "GET"]);
  });

  it("reports a failed write instead of pretending the expression was saved", async () => {
    const { expressions } = createAdapter(({ method }) =>
      method === "GET" ? Response.json([]) : new Response("boom", { status: 500 }),
    );
    await expect(expressions.findOrCreateSavedExpression(newExpression)).rejects.toThrow(
      /saved expression insert failed \(500\)/,
    );
  });

  it("stores the audio as WAV in the user's saved folder of the private bucket and points the entry at it", async () => {
    const { expressions, requests } = createAdapter(() => undefined);

    await expressions.attachSavedExpressionAudio({
      userId: "user-1",
      expressionId: "expr-uuid",
      audio: { pcmBytes: new Uint8Array([1, 2, 3, 4]), sampleRateHz: 24_000 },
    });

    const [upload, patch] = requests;
    expect(upload).toMatchObject({
      url: "https://example.supabase.co/storage/v1/object/tts-audio/user-1/saved/expr-uuid.wav",
      method: "POST",
      headers: { "Content-Type": "audio/wav", "x-upsert": "true", Authorization: "Bearer secret-key" },
    });
    const wav = upload!.body as Buffer;
    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect([...wav.subarray(wav.length - 4)]).toEqual([1, 2, 3, 4]);
    expect(patch).toMatchObject({
      url: "https://example.supabase.co/rest/v1/saved_expressions?id=eq.expr-uuid&user_id=eq.user-1",
      method: "PATCH",
      body: { audio_path: "user-1/saved/expr-uuid.wav", audio_sample_rate_hz: 24_000 },
    });
    expect(requests).toHaveLength(2);
  });
});
