import { describe, expect, it } from "vitest";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import { attachGatewayConnection } from "../src/gatewayServer.js";
import {
  createActiveStreamRegistry,
  createFixedWindowRateLimiter,
  type GatewayGuardrails,
} from "../src/guardrails.js";
import { createSupabasePersistence } from "../src/persistence/supabasePersistence.js";
import type {
  AuthenticatedUser,
  GatewayPersistence,
  RecordedTurn,
  SessionTelemetry,
} from "../src/persistence/types.js";
import type { TtsSynthesizeInput, VoiceProviders } from "../src/providers/types.js";

const RESCUE_LINES = [
  "Could we push it back a week? ||| 可以延後一週嗎",
  "I'd like to delay the launch. ||| 我想延後上線",
].join("\n");

function createFakePersistence(users: Record<string, AuthenticatedUser>) {
  const startedSessions: Array<{ userId: string; chineseRescueEnabled: boolean }> = [];
  const recordedTurns: RecordedTurn[] = [];
  const completedSessions: Array<{ sessionId: string; telemetry: SessionTelemetry }> = [];
  let failWrites = false;
  const persistence: GatewayPersistence = {
    auth: {
      async verifyAccessToken(token) {
        return users[token] ?? null;
      },
    },
    store: {
      async startSession(input) {
        if (failWrites) throw new Error("database unavailable");
        startedSessions.push(input);
        return `db-session-${startedSessions.length}`;
      },
      async recordTurn(turn) {
        if (failWrites) throw new Error("database unavailable");
        recordedTurns.push(turn);
      },
      async completeSession(input) {
        completedSessions.push(input);
      },
    },
  };
  return {
    persistence,
    startedSessions,
    recordedTurns,
    completedSessions,
    setFailWrites(value: boolean) {
      failWrites = value;
    },
  };
}

function createClient(options: {
  persistence?: GatewayPersistence;
  guardrails?: GatewayGuardrails;
  transcripts?: string[];
  deviceKey?: string;
}) {
  const transcripts = [...(options.transcripts ?? [])];
  const received: GatewayToClientEvent[] = [];
  const ttsInputs: TtsSynthesizeInput[] = [];
  const waiters = new Set<() => void>();
  let connectionClosed = false;

  const providers: VoiceProviders = {
    stt: {
      async openStream() {
        const text = transcripts.shift() ?? "Here is my update.";
        return {
          sendAudio() {},
          async finalize() {
            return text;
          },
          close() {},
        };
      },
    },
    llm: {
      async *streamReply(input) {
        if (/[一-鿿]/.test(input.messages.at(-1)?.content ?? "")) {
          yield RESCUE_LINES;
          return;
        }
        yield "Thanks. ";
        yield "What comes next?";
      },
    },
    tts: {
      async *synthesizeStream(input) {
        ttsInputs.push(input);
        yield { pcmBytes: new Uint8Array([1, 2, 3, 4]), sampleRateHz: 24_000 };
        yield { pcmBytes: new Uint8Array([5, 6]), sampleRateHz: 24_000 };
      },
    },
  };

  const connection = attachGatewayConnection({
    region: "ap-northeast-1",
    providerMode: "mock",
    providers,
    persistence: options.persistence,
    guardrails: options.guardrails,
    deviceKey: options.deviceKey,
    send(serialized) {
      received.push(JSON.parse(serialized) as GatewayToClientEvent);
      for (const wake of [...waiters]) wake();
    },
    closeConnection() {
      connectionClosed = true;
    },
  });

  const send = (msg: ClientToGatewayMessage) =>
    connection.handleMessage(JSON.stringify(msg), false);

  const waitFor = async (
    predicate: (event: GatewayToClientEvent) => boolean,
  ): Promise<GatewayToClientEvent> => {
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

  let turnSeq = 0;
  return {
    connection,
    received,
    ttsInputs,
    send,
    waitFor,
    isConnectionClosed: () => connectionClosed,
    async speakTurn() {
      turnSeq += 1;
      const turnId = `t${turnSeq}`;
      send({ type: "turn.start", turnId, mode: "tap", sampleRateHz: 16_000 });
      send({ type: "turn.stop", turnId });
      await waitFor(
        (e) =>
          (e.type === "turn.completed" || e.type === "rescue.suggestions") &&
          e.turnId === turnId,
      );
      return turnId;
    },
  };
}

function guardrails(anonymousLimit = 100): GatewayGuardrails {
  return {
    streams: createActiveStreamRegistry(),
    anonymousSessionStarts: createFixedWindowRateLimiter({
      limit: anonymousLimit,
      windowMs: 60 * 60_000,
    }),
  };
}

const ANON: AuthenticatedUser = { userId: "user-anon", isAnonymous: true };
const MEMBER: AuthenticatedUser = { userId: "user-member", isAnonymous: false };

describe("Voice Turn Pipeline Seam: sign-in, persistence and audio cache", () => {
  it("refuses to talk without a valid sign-in when persistence is configured", async () => {
    const fake = createFakePersistence({ "token-anon": ANON });
    const client = createClient({ persistence: fake.persistence });

    client.send({ type: "session.start" });
    const denied = await client.waitFor((e) => e.type === "turn.error");
    expect(denied).toMatchObject({ code: "AUTH_REQUIRED", recoverable: false });
    expect(client.received.some((e) => e.type === "session.ready")).toBe(false);
    // The gateway hangs up, so the app shows itself as offline instead of half-connected
    expect(client.isConnectionClosed()).toBe(true);

    client.received.length = 0;
    client.send({ type: "turn.start", turnId: "t1", mode: "tap", sampleRateHz: 16_000 });
    client.send({ type: "turn.stop", turnId: "t1" });
    await client.waitFor((e) => e.type === "turn.error" && e.code === "AUTH_REQUIRED");
    expect(client.received.some((e) => e.type === "transcript.final")).toBe(false);

    client.received.length = 0;
    client.send({ type: "session.start", accessToken: "expired-or-forged" });
    await client.waitFor((e) => e.type === "turn.error" && e.code === "AUTH_REQUIRED");

    await client.connection.close();
    expect(fake.startedSessions).toEqual([]);
  });

  it("records every turn for the signed-in user (including anonymous trial users), caches the reply audio, keeps cost telemetry current, and completes the session on disconnect", async () => {
    const fake = createFakePersistence({ "token-anon": ANON });
    const client = createClient({
      persistence: fake.persistence,
      guardrails: guardrails(),
      transcripts: [
        "We need to talk about the launch.",
        "我想延後一個禮拜",
        "Could we push it back a week?",
      ],
    });

    client.send({
      type: "session.start",
      accessToken: "token-anon",
      chineseRescueEnabled: true,
    });
    await client.waitFor((e) => e.type === "session.ready");
    // Connecting alone creates nothing
    expect(fake.startedSessions).toEqual([]);

    await client.speakTurn();
    await client.speakTurn();
    await client.speakTurn();
    await client.connection.close();

    expect(fake.startedSessions).toEqual([
      { userId: "user-anon", chineseRescueEnabled: true },
    ]);
    expect(
      fake.recordedTurns.map((turn) => ({
        ...turn,
        assistantAudio: turn.assistantAudio && {
          pcm: [...turn.assistantAudio.pcmBytes],
          sampleRateHz: turn.assistantAudio.sampleRateHz,
        },
      })),
    ).toEqual([
      {
        sessionId: "db-session-1",
        userId: "user-anon",
        turnId: "t1",
        userText: "We need to talk about the launch.",
        assistantText: "Thanks. What comes next?",
        isRescueTurn: false,
        // Both sentences ("Thanks." and "What comes next?"), every chunk, in order
        assistantAudio: { pcm: [1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6], sampleRateHz: 24_000 },
        telemetry: { durationSeconds: expect.any(Number), turnCount: 1, estimatedTtsChars: 24 },
      },
      {
        sessionId: "db-session-1",
        userId: "user-anon",
        turnId: "t2",
        userText: "我想延後一個禮拜",
        assistantText: null,
        isRescueTurn: true,
        assistantAudio: null,
        telemetry: { durationSeconds: expect.any(Number), turnCount: 1, estimatedTtsChars: 24 },
      },
      {
        sessionId: "db-session-1",
        userId: "user-anon",
        turnId: "t3",
        userText: "Could we push it back a week?",
        assistantText: "Thanks. What comes next?",
        isRescueTurn: false,
        assistantAudio: { pcm: [1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6], sampleRateHz: 24_000 },
        telemetry: { durationSeconds: expect.any(Number), turnCount: 2, estimatedTtsChars: 48 },
      },
    ]);
    expect(fake.completedSessions).toEqual([
      {
        sessionId: "db-session-1",
        telemetry: { durationSeconds: expect.any(Number), turnCount: 2, estimatedTtsChars: 48 },
      },
    ]);
  });

  it("keeps the conversation going when the database is unavailable", async () => {
    const fake = createFakePersistence({ "token-member": MEMBER });
    fake.setFailWrites(true);
    const client = createClient({ persistence: fake.persistence });

    client.send({ type: "session.start", accessToken: "token-member" });
    await client.speakTurn();
    expect(client.received.some((e) => e.type === "turn.error")).toBe(false);

    // Once storage recovers, later turns are recorded again
    fake.setFailWrites(false);
    await client.speakTurn();
    await client.connection.close();
    expect(fake.recordedTurns.map((t) => t.turnId)).toEqual(["t2"]);
  });

  it("runs without sign-in or recording when no persistence is configured (local mock mode)", async () => {
    const client = createClient({});
    client.send({ type: "session.start" });
    await client.waitFor((e) => e.type === "session.ready");
    await client.speakTurn();
    await client.connection.close();
  });
});

describe("Voice Turn Pipeline Seam: abuse guardrails", () => {
  it("lets a newer connection take over the account and asks the older one to stand down", async () => {
    const fake = createFakePersistence({ "token-member": MEMBER, "token-anon": ANON });
    const shared = guardrails();
    const first = createClient({ persistence: fake.persistence, guardrails: shared });
    const second = createClient({ persistence: fake.persistence, guardrails: shared });
    const someoneElse = createClient({ persistence: fake.persistence, guardrails: shared });

    first.send({ type: "session.start", accessToken: "token-member" });
    await first.waitFor((e) => e.type === "session.ready");
    someoneElse.send({ type: "session.start", accessToken: "token-anon" });
    await someoneElse.waitFor((e) => e.type === "session.ready");

    second.send({ type: "session.start", accessToken: "token-member" });
    await second.waitFor((e) => e.type === "session.ready");

    expect(first.received.at(-1)).toMatchObject({
      type: "turn.error",
      code: "SESSION_REPLACED",
      recoverable: false,
    });
    expect(first.isConnectionClosed()).toBe(true);
    expect(second.isConnectionClosed()).toBe(false);
    expect(someoneElse.isConnectionClosed()).toBe(false);

    // The old connection closing later must not knock out the new one
    await first.connection.close();
    await second.speakTurn();
    expect(second.isConnectionClosed()).toBe(false);
    await second.connection.close();
    await someoneElse.connection.close();
  });

  it("rate-limits anonymous session starts per device, with a friendly message, but never limits signed-up members", async () => {
    const fake = createFakePersistence({ "token-anon": ANON, "token-member": MEMBER });
    const shared = guardrails(2);
    const start = async (accessToken: string, deviceKey: string) => {
      const client = createClient({ persistence: fake.persistence, guardrails: shared, deviceKey });
      client.send({ type: "session.start", accessToken });
      const outcome = await client.waitFor(
        (e) => e.type === "session.ready" || e.type === "turn.error",
      );
      await client.connection.close();
      return outcome;
    };

    expect((await start("token-anon", "device-a")).type).toBe("session.ready");
    expect((await start("token-anon", "device-a")).type).toBe("session.ready");
    const limitedClient = createClient({
      persistence: fake.persistence,
      guardrails: shared,
      deviceKey: "device-a",
    });
    limitedClient.send({ type: "session.start", accessToken: "token-anon" });
    const limited = await limitedClient.waitFor((e) => e.type === "turn.error");
    expect(limitedClient.isConnectionClosed()).toBe(true);
    await limitedClient.connection.close();
    expect(limited).toMatchObject({ type: "turn.error", code: "RATE_LIMITED", recoverable: false });
    expect(limited.type === "turn.error" && limited.message).not.toMatch(/濫用|禁止|封鎖|錯誤/);

    // Another device, and members on the same device, are unaffected
    expect((await start("token-anon", "device-b")).type).toBe("session.ready");
    for (let i = 0; i < 5; i += 1) {
      expect((await start("token-member", "device-a")).type).toBe("session.ready");
    }
  });

  it("frees up the anonymous allowance when the time window rolls over", () => {
    let clock = 0;
    const limiter = createFixedWindowRateLimiter({ limit: 1, windowMs: 1_000, now: () => clock });
    expect(limiter.tryConsume("device")).toBe(true);
    expect(limiter.tryConsume("device")).toBe(false);
    clock = 1_000;
    expect(limiter.tryConsume("device")).toBe(true);
  });
});

describe("Voice Turn Pipeline Seam: AI speed and voice preferences", () => {
  it("applies the chosen speaking speed and voice from session start, and changes them mid-session", async () => {
    const client = createClient({});
    client.send({ type: "session.start", ttsSpeed: 0.8, voiceId: "Eleanor" });
    await client.speakTurn();
    expect(client.ttsInputs.map((i) => i.voice)).toEqual([
      { speakingRate: 0.8, voiceId: "Eleanor" },
      { speakingRate: 0.8, voiceId: "Eleanor" },
    ]);

    client.ttsInputs.length = 0;
    client.send({ type: "session.update", ttsSpeed: 1.2 });
    await client.speakTurn();
    expect(client.ttsInputs[0]!.voice).toEqual({ speakingRate: 1.2, voiceId: "Eleanor" });

    // Unsupported speeds or voices are rejected rather than passed to the TTS provider
    client.received.length = 0;
    client.connection.handleMessage(
      JSON.stringify({ type: "session.update", ttsSpeed: 3 }),
      false,
    );
    client.connection.handleMessage(
      JSON.stringify({ type: "session.update", voiceId: "NotAVoice" }),
      false,
    );
    expect(
      client.received.filter((e) => e.type === "turn.error" && e.code === "INVALID_MESSAGE"),
    ).toHaveLength(2);
    await client.connection.close();
  });
});

describe("Supabase persistence adapter", () => {
  it("verifies tokens, opens sessions, uploads reply audio as WAV to the user's private folder, and writes messages plus telemetry", async () => {
    const requests: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body;
      requests.push({
        url,
        method: init?.method ?? "GET",
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: typeof body === "string" ? JSON.parse(body) : body,
      });
      if (url.endsWith("/auth/v1/user")) {
        const token = ((init?.headers ?? {}) as Record<string, string>).Authorization;
        return token === "Bearer good-token"
          ? Response.json({ id: "user-1", is_anonymous: true })
          : new Response("{}", { status: 401 });
      }
      if (url.endsWith("/rpc/start_practice_session")) return Response.json("session-uuid");
      return new Response(null, { status: 200 });
    }) as typeof fetch;

    const { auth, store } = createSupabasePersistence({
      url: "https://example.supabase.co/",
      serviceKey: "secret-key",
      fetchImpl,
    });

    expect(await auth.verifyAccessToken("good-token")).toEqual({ userId: "user-1", isAnonymous: true });
    expect(await auth.verifyAccessToken("bad-token")).toBeNull();

    expect(await store.startSession({ userId: "user-1", chineseRescueEnabled: true })).toBe("session-uuid");
    const telemetry = { durationSeconds: 42, turnCount: 1, estimatedTtsChars: 24 };
    requests.length = 0;
    await store.recordTurn({
      sessionId: "session-uuid",
      userId: "user-1",
      turnId: "turn-1",
      userText: "Hello there.",
      assistantText: "Hi!",
      isRescueTurn: false,
      assistantAudio: { pcmBytes: new Uint8Array([1, 2, 3, 4]), sampleRateHz: 24_000 },
      telemetry,
    });

    const [upload, insert, patch] = requests;
    expect(upload).toMatchObject({
      url: "https://example.supabase.co/storage/v1/object/tts-audio/user-1/session-uuid/turn-1.wav",
      method: "POST",
      headers: { "Content-Type": "audio/wav", Authorization: "Bearer secret-key" },
    });
    const wav = upload!.body as Buffer;
    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect([...wav.subarray(wav.length - 4)]).toEqual([1, 2, 3, 4]);

    expect(insert).toMatchObject({
      url: "https://example.supabase.co/rest/v1/messages",
      method: "POST",
      body: [
        { session_id: "session-uuid", user_id: "user-1", turn_id: "turn-1", role: "user", content: "Hello there.", is_rescue_turn: false, audio_path: null },
        { role: "assistant", content: "Hi!", audio_path: "user-1/session-uuid/turn-1.wav", audio_sample_rate_hz: 24_000 },
      ],
    });
    expect(patch).toMatchObject({
      url: "https://example.supabase.co/rest/v1/sessions?id=eq.session-uuid",
      method: "PATCH",
      body: { duration_seconds: 42, turn_count: 1, estimated_tts_chars: 24 },
    });

    requests.length = 0;
    await store.completeSession({ sessionId: "session-uuid", telemetry });
    expect(requests[0]).toMatchObject({
      method: "PATCH",
      body: { status: "completed", turn_count: 1, ended_at: expect.any(String) },
    });
  });
});

describe("Session recorder telemetry", () => {
  it("measures session duration from the user's first utterance, not from the first finished reply", async () => {
    const { createSessionRecorder } = await import("../src/persistence/sessionRecorder.js");
    let clockMs = 100_000;
    const recorded: RecordedTurn[] = [];
    const recorder = createSessionRecorder({
      store: {
        async startSession() {
          return "db-session-1";
        },
        async recordTurn(turn) {
          recorded.push(turn);
        },
        async completeSession() {},
      },
      user: MEMBER,
      isChineseRescueEnabled: () => false,
      now: () => clockMs,
    });

    recorder.observe({ type: "transcript.final", turnId: "t1", text: "Hello.", sttFinalizeMs: 200 });
    clockMs += 7_800; // the AI reply takes a while to finish
    recorder.observe({
      type: "turn.completed",
      turnId: "t1",
      userText: "Hello.",
      assistantText: "Hi!",
      metrics: { sttFinalizeMs: 200, llmFirstTokenMs: 1, llmFirstSentenceMs: 1, ttsFirstAudioMs: 1, gatewayTtfaMs: 1 },
    });
    await recorder.close();

    expect(recorded[0]!.telemetry).toEqual({ durationSeconds: 8, turnCount: 1, estimatedTtsChars: 3 });
  });
});
