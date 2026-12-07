import { describe, expect, it } from "vitest";
import type { GatewayToClientEvent } from "@speechcoach/protocol";
import { createVoiceTurnSession } from "../src/pipeline/voiceTurnSession.js";
import type { VoiceProviders } from "../src/providers/types.js";

function createHarness(softLimit?: { maxTurns: number; maxDurationMs: number }) {
  let clockMs = 0;
  const events: GatewayToClientEvent[] = [];
  const providers: VoiceProviders = {
    stt: {
      async openStream() {
        return {
          sendAudio() {},
          async finalize() {
            return "Let me give you a quick update.";
          },
          close() {},
        };
      },
    },
    llm: {
      async *streamReply() {
        yield "Sounds good.";
      },
    },
    tts: {
      async *synthesizeStream() {
        yield { pcmBytes: new Uint8Array([1, 2]), sampleRateHz: 24_000 };
      },
    },
  };
  const session = createVoiceTurnSession({
    providers,
    onEvent: (event) => events.push(event),
    now: () => clockMs,
    softLimit,
  });
  let turnSeq = 0;
  return {
    events,
    advanceClock(ms: number) {
      clockMs += ms;
    },
    async runTurn() {
      turnSeq += 1;
      const turnId = `turn-${turnSeq}`;
      await session.startTurn({ turnId, sampleRateHz: 16_000 });
      await session.stopTurn({ turnId });
      return turnId;
    },
    softLimitEvents() {
      return events.filter((e) => e.type === "session.soft_limit");
    },
  };
}

describe("Voice Turn Pipeline Seam: per-session soft limit", () => {
  it("gives one friendly wrap-up nudge after the 15th turn by default, and never blocks further turns", async () => {
    const h = createHarness();

    for (let i = 0; i < 14; i += 1) await h.runTurn();
    expect(h.softLimitEvents()).toEqual([]);

    await h.runTurn();
    expect(h.events.at(-2)).toMatchObject({ type: "turn.completed", turnId: "turn-15" });
    expect(h.events.at(-1)).toEqual({
      type: "session.soft_limit",
      reason: "turns",
      message: expect.stringContaining("聊得很充實"),
    });

    // Soft limit: the user can keep going, and is not nudged again
    const next = await h.runTurn();
    expect(h.events.at(-1)).toMatchObject({ type: "turn.completed", turnId: next });
    expect(h.softLimitEvents()).toHaveLength(1);
  });

  it("nudges once when the session passes 12 minutes, measured from the first turn", async () => {
    const h = createHarness();

    h.advanceClock(60 * 60_000); // idle time before the first turn does not count
    await h.runTurn();
    h.advanceClock(11 * 60_000);
    await h.runTurn();
    expect(h.softLimitEvents()).toEqual([]);

    h.advanceClock(61_000);
    await h.runTurn();
    expect(h.softLimitEvents()).toEqual([
      {
        type: "session.soft_limit",
        reason: "duration",
        message: expect.any(String),
      },
    ]);
    await h.runTurn();
    expect(h.softLimitEvents()).toHaveLength(1);
  });

  it("also checks the time limit after a rescue turn, which does not count as a turn", async () => {
    let clockMs = 0;
    const events: GatewayToClientEvent[] = [];
    const session = createVoiceTurnSession({
      providers: {
        stt: {
          async openStream() {
            return {
              sendAudio() {},
              async finalize() {
                return "這個怎麼說";
              },
              close() {},
            };
          },
        },
        llm: {
          async *streamReply() {
            yield "Let me rephrase. ||| 讓我換個說法\nGive me a second. ||| 等我一下";
          },
        },
        tts: {
          async *synthesizeStream() {
            yield { pcmBytes: new Uint8Array([1, 2]), sampleRateHz: 24_000 };
          },
        },
      },
      onEvent: (event) => events.push(event),
      now: () => clockMs,
      chineseRescueEnabled: true,
      softLimit: { maxTurns: 1, maxDurationMs: 60_000 },
    });

    await session.startTurn({ turnId: "turn-1", sampleRateHz: 16_000 });
    await session.stopTurn({ turnId: "turn-1" });
    // A rescue turn alone never reaches the turn limit
    expect(events.some((e) => e.type === "session.soft_limit")).toBe(false);

    clockMs = 61_000;
    await session.startTurn({ turnId: "turn-2", sampleRateHz: 16_000 });
    await session.stopTurn({ turnId: "turn-2" });
    expect(events.at(-1)).toMatchObject({ type: "session.soft_limit", reason: "duration" });
  });

  it("uses a calm, non-judgemental message and honours custom limits", async () => {
    const h = createHarness({ maxTurns: 2, maxDurationMs: 60_000 });
    await h.runTurn();
    await h.runTurn();
    const [nudge] = h.softLimitEvents();
    expect(nudge?.type === "session.soft_limit" && nudge.message).not.toMatch(
      /錯誤|超過上限|禁止|程度|強制/,
    );
  });
});
