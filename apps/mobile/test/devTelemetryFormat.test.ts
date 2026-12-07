import { describe, expect, it } from "vitest";
import type { DevTurnTelemetry } from "../src/session/createConversationController";
import {
  buildTurnTimingRows,
  formatMs,
  formatMsCell,
  formatProviderMode,
  isWithinTtfaBudget,
  shortTurnId,
} from "../src/ui/dev/devTelemetryFormat";

describe("formatMs / formatMsCell", () => {
  it("rounds measured values", () => {
    expect(formatMs(612.4)).toBe("612 ms");
    expect(formatMsCell(612.6)).toBe("613");
    expect(formatMs(0)).toBe("0 ms");
  });

  it("shows a dash for anything not measured", () => {
    for (const missing of [null, undefined, Number.NaN]) {
      expect(formatMs(missing)).toBe("—");
      expect(formatMsCell(missing)).toBe("—");
    }
  });
});

describe("formatProviderMode", () => {
  it("names the mode, or a dash before the session is ready", () => {
    expect(formatProviderMode("live")).toBe("Live");
    expect(formatProviderMode("mock")).toBe("Mock");
    expect(formatProviderMode(null)).toBe("—");
  });
});

describe("isWithinTtfaBudget", () => {
  it("is true only for a measured value under one second", () => {
    expect(isWithinTtfaBudget(999)).toBe(true);
    expect(isWithinTtfaBudget(1_000)).toBe(false);
    expect(isWithinTtfaBudget(null)).toBe(false);
  });
});

describe("shortTurnId", () => {
  it("keeps short ids and the distinguishing tail of long ones", () => {
    expect(shortTurnId("turn-3")).toBe("turn-3");
    expect(shortTurnId("turn-0123456789")).toBe("…123456789");
    expect(shortTurnId("turn-0123456789")).toHaveLength(10);
  });
});

describe("buildTurnTimingRows", () => {
  const turns: DevTurnTelemetry[] = [
    {
      turnId: "turn-1",
      ttfaMs: 1_240,
      gatewayMetrics: {
        sttFinalizeMs: 180,
        llmFirstTokenMs: 310,
        llmFirstSentenceMs: 520,
        ttsFirstAudioMs: 140,
        gatewayTtfaMs: 1_105,
      },
    },
    { turnId: "turn-2", ttfaMs: 640, gatewayMetrics: null },
    { turnId: "turn-3", ttfaMs: null, gatewayMetrics: null },
  ];

  it("lists the newest turn first", () => {
    expect(buildTurnTimingRows(turns).map((row) => row.turnId)).toEqual([
      "turn-3",
      "turn-2",
      "turn-1",
    ]);
  });

  it("fills every stage timing when the gateway reported them", () => {
    expect(buildTurnTimingRows(turns)[2]).toEqual({
      turnId: "turn-1",
      label: "turn-1",
      ttfa: "1240",
      ttfaWithinBudget: false,
      stt: "180",
      llmToken: "310",
      llmSentence: "520",
      tts: "140",
      gateway: "1105",
    });
  });

  it("shows dashes for a turn that is still in flight", () => {
    const [inFlight, measuredOnDeviceOnly] = buildTurnTimingRows(turns);
    expect(inFlight).toMatchObject({ ttfa: "—", stt: "—", gateway: "—" });
    expect(measuredOnDeviceOnly).toMatchObject({
      ttfa: "640",
      ttfaWithinBudget: true,
      stt: "—",
    });
  });
});
