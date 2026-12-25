import { describe, expect, it } from "vitest";
import type { ChatBubbleMessage } from "../src/session/createConversationController";
import {
  formatElapsed,
  INITIAL_SCROLL_PIN_STATE,
  PINNED_TO_END_THRESHOLD,
  advanceStreamingSegment,
  createTapSequenceDetector,
  findLatestAssistantMessageId,
  formatSpeedLabel,
  initialStreamingSegment,
  nextScrollPinState,
  pickBarMaterial,
  pickNotice,
  shouldShowDraftBubble,
  shouldShowThinkingBubble,
} from "../src/ui/conversation/conversationLogic";

function message(
  turn: number,
  role: ChatBubbleMessage["role"],
  overrides: Partial<ChatBubbleMessage> = {},
): ChatBubbleMessage {
  return {
    id: `turn-${turn}:${role}`,
    turnId: `turn-${turn}`,
    role,
    text: role === "user" ? "Hello there." : "Hi! How was your day?",
    isStreaming: false,
    ...overrides,
  };
}

describe("createTapSequenceDetector (secret gesture)", () => {
  it("fires on the fifth tap inside two seconds", () => {
    const tap = createTapSequenceDetector();
    expect([0, 300, 600, 900].map(tap)).toEqual([false, false, false, false]);
    expect(tap(1_200)).toBe(true);
  });

  it("does not fire when the taps are spread out", () => {
    const tap = createTapSequenceDetector();
    const results = [0, 600, 1_200, 1_800, 2_400].map(tap);
    expect(results).toEqual([false, false, false, false, false]);
  });

  it("uses a sliding window, so slow first taps do not block a later quick burst", () => {
    const tap = createTapSequenceDetector();
    tap(0);
    tap(1_500);
    // Four more quick taps: together with the one at 1500 that is five within 2s.
    expect([3_000, 3_100, 3_200].map(tap)).toEqual([false, false, false]);
    expect(tap(3_300)).toBe(true);
  });

  it("starts over after firing", () => {
    const tap = createTapSequenceDetector();
    [0, 100, 200, 300, 400].forEach(tap);
    expect(tap(500)).toBe(false);
    expect([600, 700, 800].map(tap)).toEqual([false, false, false]);
    expect(tap(900)).toBe(true);
  });
});

describe("pickBarMaterial", () => {
  it("prefers Liquid Glass when the system has it", () => {
    expect(
      pickBarMaterial({
        platform: "ios",
        liquidGlassAvailable: true,
        reduceTransparency: false,
      }),
    ).toBe("glass");
  });

  it("falls back to blur on older iOS and on web", () => {
    for (const platform of ["ios", "web"]) {
      expect(
        pickBarMaterial({
          platform,
          liquidGlassAvailable: false,
          reduceTransparency: false,
        }),
      ).toBe("blur");
    }
  });

  it("uses the canvas tint where the content cannot be blurred", () => {
    expect(
      pickBarMaterial({
        platform: "android",
        liquidGlassAvailable: false,
        reduceTransparency: false,
      }),
    ).toBe("overlay");
  });

  it("goes opaque when the user reduced transparency, even with glass available", () => {
    expect(
      pickBarMaterial({
        platform: "ios",
        liquidGlassAvailable: true,
        reduceTransparency: true,
      }),
    ).toBe("solid");
  });
});

describe("formatSpeedLabel", () => {
  it("always shows one decimal", () => {
    expect(
      [0.8, 1.0, 1.2].map((s) => formatSpeedLabel(s as 0.8 | 1.0 | 1.2)),
    ).toEqual(["0.8x", "1.0x", "1.2x"]);
  });
});

describe("findLatestAssistantMessageId", () => {
  it("returns the newest AI reply even when a user bubble follows it", () => {
    const messages = [
      message(1, "user"),
      message(1, "assistant"),
      message(2, "user"),
      message(2, "assistant"),
      message(3, "user"),
    ];
    expect(findLatestAssistantMessageId(messages)).toBe("turn-2:assistant");
  });

  it("returns null when the AI has not spoken yet", () => {
    expect(findLatestAssistantMessageId([])).toBeNull();
    expect(findLatestAssistantMessageId([message(1, "user")])).toBeNull();
  });
});

describe("shouldShowDraftBubble", () => {
  it("shows while recording, even before anything was heard", () => {
    expect(shouldShowDraftBubble("recording", "")).toBe(true);
  });

  it("keeps the heard words on screen until the final wording arrives", () => {
    expect(shouldShowDraftBubble("processing", "I think we")).toBe(true);
    expect(shouldShowDraftBubble("processing", "")).toBe(false);
  });

  it("hides otherwise", () => {
    expect(shouldShowDraftBubble("idle", "leftover")).toBe(false);
    expect(shouldShowDraftBubble("playing", "leftover")).toBe(false);
  });
});

describe("shouldShowThinkingBubble", () => {
  const previousReply = message(1, "assistant");

  it("never shows outside the processing phase", () => {
    for (const phase of ["idle", "recording", "playing"] as const) {
      expect(
        shouldShowThinkingBubble({
          phase,
          lastMessage: message(2, "user"),
          lastMessageIdAtTurnStart: previousReply.id,
        }),
      ).toBe(false);
    }
  });

  it("shows on the very first turn, before any bubble exists", () => {
    expect(
      shouldShowThinkingBubble({
        phase: "processing",
        lastMessage: undefined,
        lastMessageIdAtTurnStart: null,
      }),
    ).toBe(true);
  });

  it("shows while the previous turn's reply is still the newest message", () => {
    expect(
      shouldShowThinkingBubble({
        phase: "processing",
        lastMessage: previousReply,
        lastMessageIdAtTurnStart: previousReply.id,
      }),
    ).toBe(true);
  });

  it("shows after the user's bubble appeared", () => {
    expect(
      shouldShowThinkingBubble({
        phase: "processing",
        lastMessage: message(2, "user"),
        lastMessageIdAtTurnStart: previousReply.id,
      }),
    ).toBe(true);
  });

  it("hides as soon as this turn's reply has words", () => {
    expect(
      shouldShowThinkingBubble({
        phase: "processing",
        lastMessage: message(2, "assistant", {
          text: "Sure",
          isStreaming: true,
        }),
        lastMessageIdAtTurnStart: previousReply.id,
      }),
    ).toBe(false);
  });

  it("hides for this turn's finished reply while its audio has not started yet", () => {
    expect(
      shouldShowThinkingBubble({
        phase: "processing",
        lastMessage: message(2, "assistant"),
        lastMessageIdAtTurnStart: previousReply.id,
      }),
    ).toBe(false);
  });

  it("keeps showing while this turn's reply bubble is still empty", () => {
    expect(
      shouldShowThinkingBubble({
        phase: "processing",
        lastMessage: message(2, "assistant", { text: " ", isStreaming: true }),
        lastMessageIdAtTurnStart: previousReply.id,
      }),
    ).toBe(true);
  });
});

describe("nextScrollPinState (auto-scroll)", () => {
  const viewportHeight = 600;
  const contentHeight = 2_000;

  /** The list as it was when the previous scroll position was seen. */
  const seenAt = (
    lastOffsetY: number,
    pinnedToEnd: boolean,
    lastContentHeight = contentHeight,
  ) => ({
    pinnedToEnd,
    lastOffsetY,
    lastContentHeight,
    lastViewportHeight: viewportHeight,
  });

  it("stays pinned during its own animated scroll toward the end", () => {
    // Content grew to 2000; the animated scroll passes far-from-end offsets on the way.
    let state = seenAt(400, true, 1_000);
    for (const offsetY of [500, 800, 1_100, 1_400]) {
      state = nextScrollPinState(state, {
        offsetY,
        contentHeight,
        viewportHeight,
      });
      expect(state.pinnedToEnd).toBe(true);
    }
  });

  it("releases the pin when the user scrolls back to older content", () => {
    const state = nextScrollPinState(seenAt(1_400, true), {
      offsetY: 1_000,
      contentHeight,
      viewportHeight,
    });
    expect(state).toEqual(seenAt(1_000, false));
  });

  it("pins again once the user returns near the end", () => {
    const state = nextScrollPinState(seenAt(1_000, false), {
      offsetY: 1_400 - PINNED_TO_END_THRESHOLD,
      contentHeight,
      viewportHeight,
    });
    expect(state.pinnedToEnd).toBe(true);
  });

  it("stays unpinned while the user scrolls forward but is still far from the end", () => {
    const state = nextScrollPinState(seenAt(200, false), {
      offsetY: 500,
      contentHeight,
      viewportHeight,
    });
    expect(state.pinnedToEnd).toBe(false);
  });

  it("ignores tiny backward jitter", () => {
    const state = nextScrollPinState(seenAt(800, true), {
      offsetY: 798,
      contentHeight,
      viewportHeight,
    });
    expect(state.pinnedToEnd).toBe(true);
  });

  it("starts pinned, and short content counts as being at the end", () => {
    const state = nextScrollPinState(INITIAL_SCROLL_PIN_STATE, {
      offsetY: 0,
      contentHeight: 300,
      viewportHeight,
    });
    expect(state.pinnedToEnd).toBe(true);
  });

  it("keeps following when the list itself moved the position back", () => {
    // The thinking dots left (content 60 shorter, so the position was pulled back by
    // 60) and in the same moment the rescue sheet added 380 of padding at the end.
    // The position went backward and is far from the new end, but nobody scrolled.
    const state = nextScrollPinState(seenAt(1_400, true), {
      offsetY: 1_340,
      contentHeight: contentHeight - 60 + 380,
      viewportHeight,
    });
    expect(state.pinnedToEnd).toBe(true);
  });

  it("keeps following when the list was resized and the position moved back", () => {
    const state = nextScrollPinState(seenAt(1_400, true), {
      offsetY: 1_300,
      contentHeight,
      viewportHeight: viewportHeight - 100,
    });
    expect(state.pinnedToEnd).toBe(true);
  });

  it("still lets the user scroll back right after the list changed size", () => {
    // First position seen after the content grew: nothing can be concluded from it.
    let state = nextScrollPinState(seenAt(1_400, true, 1_900), {
      offsetY: 1_300,
      contentHeight,
      viewportHeight,
    });
    expect(state.pinnedToEnd).toBe(true);
    // The next one, with the content unchanged, is the user's own movement.
    state = nextScrollPinState(state, {
      offsetY: 1_100,
      contentHeight,
      viewportHeight,
    });
    expect(state.pinnedToEnd).toBe(false);
  });
});

describe("streaming text segments", () => {
  const fadeMs = 280;

  it("shows finished text at once and fades in text that is streaming", () => {
    expect(initialStreamingSegment("Hello", false, 0).settledLength).toBe(5);
    expect(initialStreamingSegment("Hello", true, 0).settledLength).toBe(0);
  });

  it("lets words that arrive mid-fade join the running fade", () => {
    const first = initialStreamingSegment("Hi", true, 0);
    const next = advanceStreamingSegment(first, "Hi there", 100, fadeMs);
    expect(next).toEqual({ ...first, text: "Hi there" });
  });

  it("starts a new fade for words that arrive after the previous fade finished", () => {
    const first = initialStreamingSegment("Hi", true, 0);
    const next = advanceStreamingSegment(first, "Hi there", fadeMs, fadeMs);
    expect(next).toEqual({
      text: "Hi there",
      settledLength: 2,
      startedAtMs: fadeMs,
      index: 1,
    });
  });

  it("returns the same segment when the text did not change", () => {
    const first = initialStreamingSegment("Hi", true, 0);
    expect(advanceStreamingSegment(first, "Hi", 5_000, fadeMs)).toBe(first);
  });

  it("keeps the matching start when earlier words are rewritten", () => {
    const settled = {
      text: "I can halp",
      settledLength: 10,
      startedAtMs: 0,
      index: 3,
    };
    const next = advanceStreamingSegment(
      settled,
      "I can help you",
      1_000,
      fadeMs,
    );
    expect(next).toEqual({
      text: "I can help you",
      settledLength: 7,
      startedAtMs: 1_000,
      index: 4,
    });
  });

  it("never marks more as settled than had settled before a mid-fade rewrite", () => {
    const fading = {
      text: "I can halp",
      settledLength: 2,
      startedAtMs: 900,
      index: 3,
    };
    const next = advanceStreamingSegment(fading, "I can help", 1_000, fadeMs);
    expect(next.settledLength).toBe(2);
    expect(next.index).toBe(4);
  });
});

describe("pickNotice", () => {
  it("shows nothing when there is nothing to say", () => {
    expect(pickNotice(null, null)).toBeNull();
    expect(pickNotice(null, "  ")).toBeNull();
  });

  it("puts the connection notice ahead of a banner message", () => {
    expect(
      pickNotice(
        { message: "網路暫時不太穩定，正在重新連線…", canRetry: false },
        "今天練得很充實，可以休息一下。",
      ),
    ).toEqual({
      kind: "connection",
      message: "網路暫時不太穩定，正在重新連線…",
      canRetry: false,
    });
  });

  it("offers retry only when the connection notice asks for it", () => {
    expect(
      pickNotice({ message: "目前連不上練習夥伴。", canRetry: true }, null)
        ?.canRetry,
    ).toBe(true);
  });

  it("shows the banner message without a retry button", () => {
    expect(pickNotice(null, "今天練得很充實，可以休息一下。")).toEqual({
      kind: "banner",
      message: "今天練得很充實，可以休息一下。",
      canRetry: false,
    });
  });
});

describe("formatElapsed", () => {
  it("shows minutes and seconds and keeps counting past the target", () => {
    expect([0, 9.9, 120, 754].map(formatElapsed)).toEqual(["00:00", "00:09", "02:00", "12:34"]);
  });
});
