import { describe, expect, it } from "vitest";
import {
  resolveMicAccessibilityHint,
  resolveMicAccessibilityLabel,
} from "../src/ui/voice/voiceCopy";
import {
  beginVoiceGesture,
  endVoiceGesture,
  followOffset,
  interruptVoiceGesture,
  moveVoiceGesture,
  resolveAccessibilityActivation,
  swipeProgress,
  type VoiceGestureEffect,
  type VoiceGestureSession,
  type VoiceGestureThresholds,
} from "../src/ui/voice/voiceGestureZones";
import {
  LEVEL_HISTORY_LENGTH,
  WAVEFORM_BAR_COUNT,
  barLevel,
  clampLevel,
  emptyLevelHistory,
  pushLevel,
} from "../src/ui/voice/voiceLevels";

const thresholds: VoiceGestureThresholds = {
  cancelDistance: 72,
  lockDistance: 56,
  cancelReleaseSlack: 12,
  tapSlop: 38,
};

/**
 * Plays one touch from finger down to finger up the way the mic's gesture does,
 * and collects every effect raised along the way.
 */
function playTouch(input: {
  inputEnabled?: boolean;
  holdToTalk: boolean;
  /** Finger positions relative to touch down; `armed` defaults to true. */
  moves?: readonly { x: number; y: number; armed?: boolean }[];
  interrupted?: boolean;
}): { effects: VoiceGestureEffect[]; sessions: VoiceGestureSession[] } {
  const effects: VoiceGestureEffect[] = [];
  const sessions: VoiceGestureSession[] = [];
  let session: VoiceGestureSession = "none";
  const apply = (step: { session: VoiceGestureSession; effect: VoiceGestureEffect | null }) => {
    session = step.session;
    sessions.push(session);
    if (step.effect !== null) effects.push(step.effect);
  };

  apply(beginVoiceGesture(input.inputEnabled ?? true, input.holdToTalk));
  for (const move of input.moves ?? []) {
    apply(moveVoiceGesture(session, move.x, move.y, move.armed ?? true, thresholds));
  }
  if (input.interrupted) {
    session = interruptVoiceGesture(session);
    sessions.push(session);
  }
  apply(endVoiceGesture(session));
  return { effects, sessions };
}

describe("hold to talk", () => {
  it("presses in on finger down and sends on a plain release", () => {
    const { effects, sessions } = playTouch({ holdToTalk: true });
    expect(effects).toEqual(["pressIn", "pressOut"]);
    expect(sessions.at(-1)).toBe("none");
  });

  it("still sends when the finger only wanders a little", () => {
    const { effects } = playTouch({
      holdToTalk: true,
      moves: [
        { x: -30, y: -20 },
        { x: 40, y: 60 },
        { x: -71, y: -55 },
      ],
    });
    expect(effects).toEqual(["pressIn", "pressOut"]);
  });

  it("ignores every touch while input is disabled", () => {
    const { effects, sessions } = playTouch({
      inputEnabled: false,
      holdToTalk: true,
      moves: [{ x: -200, y: 0 }],
    });
    expect(effects).toEqual([]);
    expect(new Set(sessions)).toEqual(new Set(["none"]));
  });
});

describe("swipe left to cancel", () => {
  it("enters the zone at the cancel distance and cancels on release", () => {
    const { effects } = playTouch({
      holdToTalk: true,
      moves: [
        { x: -71, y: 0 },
        { x: -72, y: 0 },
      ],
    });
    expect(effects).toEqual(["pressIn", "enteredCancelZone", "cancel"]);
  });

  it("announces the zone once, however long the finger stays in it", () => {
    const { effects } = playTouch({
      holdToTalk: true,
      moves: [
        { x: -80, y: 0 },
        { x: -120, y: -10 },
        { x: -90, y: 5 },
        { x: -75, y: 0 },
      ],
    });
    expect(effects.filter((effect) => effect === "enteredCancelZone")).toHaveLength(1);
    expect(effects.at(-1)).toBe("cancel");
  });

  it("leaves the zone when the finger slides back, and then sends", () => {
    const { effects } = playTouch({
      holdToTalk: true,
      moves: [
        { x: -90, y: 0 },
        { x: -40, y: 0 },
      ],
    });
    expect(effects).toEqual(["pressIn", "enteredCancelZone", "pressOut"]);
  });

  it("does not flicker out of the zone on a small retreat at the edge", () => {
    const { effects, sessions } = playTouch({
      holdToTalk: true,
      moves: [
        { x: -73, y: 0 },
        { x: -66, y: 0 },
        { x: -61, y: 0 },
      ],
    });
    expect(sessions.slice(1, 4)).toEqual(["cancelArmed", "cancelArmed", "cancelArmed"]);
    expect(effects).toEqual(["pressIn", "enteredCancelZone", "cancel"]);
  });

  it("re-announces the zone after leaving and coming back", () => {
    const { effects } = playTouch({
      holdToTalk: true,
      moves: [
        { x: -80, y: 0 },
        { x: -20, y: 0 },
        { x: -80, y: 0 },
      ],
    });
    expect(effects).toEqual([
      "pressIn",
      "enteredCancelZone",
      "enteredCancelZone",
      "cancel",
    ]);
  });

  it("does not lock from inside the cancel zone", () => {
    const { effects } = playTouch({
      holdToTalk: true,
      moves: [
        { x: -80, y: 0 },
        { x: -80, y: -100 },
      ],
    });
    expect(effects).toEqual(["pressIn", "enteredCancelZone", "cancel"]);
  });
});

describe("swipe up to lock", () => {
  it("locks once at the lock distance; releasing afterwards does nothing", () => {
    const { effects, sessions } = playTouch({
      holdToTalk: true,
      moves: [
        { x: 0, y: -55 },
        { x: 0, y: -56 },
        { x: 0, y: -90 },
        { x: -100, y: -90 },
        { x: 0, y: 0 },
      ],
    });
    expect(effects).toEqual(["pressIn", "lock"]);
    expect(sessions.at(-2)).toBe("locked");
  });

  it("ignores downward and rightward travel", () => {
    const { effects } = playTouch({
      holdToTalk: true,
      moves: [
        { x: 200, y: 200 },
        { x: 80, y: 60 },
      ],
    });
    expect(effects).toEqual(["pressIn", "pressOut"]);
  });

  it("picks the axis travelled further on a diagonal that crosses both at once", () => {
    const towardLock = playTouch({ holdToTalk: true, moves: [{ x: -73, y: -112 }] });
    expect(towardLock.effects).toEqual(["pressIn", "lock"]);

    const towardCancel = playTouch({ holdToTalk: true, moves: [{ x: -144, y: -57 }] });
    expect(towardCancel.effects).toEqual(["pressIn", "enteredCancelZone", "cancel"]);

    // An exact tie goes to cancel, the choice that can still be taken back.
    const tie = playTouch({ holdToTalk: true, moves: [{ x: -72, y: -56 }] });
    expect(tie.effects).toEqual(["pressIn", "enteredCancelZone", "cancel"]);
  });
});

describe("swipes before the recording is live", () => {
  it("neither cancels nor locks a press the conversation has not picked up", () => {
    const { effects } = playTouch({
      holdToTalk: true,
      moves: [
        { x: -100, y: 0, armed: false },
        { x: 0, y: -100, armed: false },
      ],
    });
    expect(effects).toEqual(["pressIn", "pressOut"]);
  });

  it("acts as soon as the recording goes live under a finger already past the line", () => {
    const { effects } = playTouch({
      holdToTalk: true,
      moves: [
        { x: 0, y: -80, armed: false },
        { x: 0, y: -81, armed: true },
      ],
    });
    expect(effects).toEqual(["pressIn", "lock"]);
  });
});

describe("taps (tap mode, and while a recording is locked)", () => {
  it("raises one tap on release and never a press", () => {
    const { effects } = playTouch({ holdToTalk: false });
    expect(effects).toEqual(["tap"]);
  });

  it("allows the finger to roll within the tap slop", () => {
    const { effects } = playTouch({
      holdToTalk: false,
      moves: [{ x: 20, y: -30 }],
    });
    expect(effects).toEqual(["tap"]);
  });

  it("drops the tap once the finger slides off, even if it comes back", () => {
    const { effects } = playTouch({
      holdToTalk: false,
      moves: [
        { x: 0, y: -60 },
        { x: 0, y: 0 },
      ],
    });
    expect(effects).toEqual([]);
  });

  it("never cancels or locks, however far the finger travels", () => {
    const { effects } = playTouch({
      holdToTalk: false,
      moves: [
        { x: -200, y: 0 },
        { x: 0, y: -200 },
      ],
    });
    expect(effects).toEqual([]);
  });

  it("does not tap when the system takes the touch away", () => {
    const { effects } = playTouch({ holdToTalk: false, interrupted: true });
    expect(effects).toEqual([]);
  });
});

describe("interrupted holds", () => {
  it("still sends what was said when the system takes the touch away", () => {
    const { effects } = playTouch({ holdToTalk: true, interrupted: true });
    expect(effects).toEqual(["pressIn", "pressOut"]);
  });
});

describe("ending is idempotent", () => {
  it("raises nothing when the gesture ends twice", () => {
    const first = endVoiceGesture("holding");
    expect(first).toEqual({ session: "none", effect: "pressOut" });
    expect(endVoiceGesture(first.session)).toEqual({ session: "none", effect: null });
  });

  it("raises nothing for moves outside a session", () => {
    expect(moveVoiceGesture("none", -500, -500, true, thresholds)).toEqual({
      session: "none",
      effect: null,
    });
  });
});

describe("swipe progress and follow offset", () => {
  it("measures travel toward the negative direction only", () => {
    expect(swipeProgress(0, 72)).toBe(0);
    expect(swipeProgress(36, 72)).toBe(0);
    expect(swipeProgress(-36, 72)).toBe(0.5);
    expect(swipeProgress(-72, 72)).toBe(1);
    expect(swipeProgress(-144, 72)).toBe(2);
  });

  it("treats unusable input as no progress", () => {
    expect(swipeProgress(-10, 0)).toBe(0);
    expect(swipeProgress(Number.NaN, 72)).toBe(0);
  });

  it("lets the mic follow the finger part of the way and then stop", () => {
    expect(followOffset(0, 72, 12)).toBeCloseTo(0);
    expect(followOffset(-36, 72, 12)).toBe(-6);
    expect(followOffset(-72, 72, 12)).toBe(-12);
    expect(followOffset(-400, 72, 12)).toBe(-12);
    expect(followOffset(50, 72, 12)).toBeCloseTo(0);
  });
});

describe("accessibility activation", () => {
  const base = {
    disabled: false,
    gestureMode: "hold",
    isRecordingLocked: false,
    phase: "idle",
  } as const;

  it("toggles a hold-mode recording: start, then send", () => {
    expect(resolveAccessibilityActivation(base)).toBe("pressIn");
    expect(resolveAccessibilityActivation({ ...base, phase: "recording" })).toBe(
      "pressOut",
    );
  });

  it("taps in tap mode and while locked", () => {
    expect(resolveAccessibilityActivation({ ...base, gestureMode: "tap" })).toBe("tap");
    expect(
      resolveAccessibilityActivation({
        ...base,
        phase: "recording",
        isRecordingLocked: true,
      }),
    ).toBe("tap");
  });

  it("does nothing while disabled", () => {
    expect(resolveAccessibilityActivation({ ...base, disabled: true })).toBeNull();
  });
});

describe("mic accessibility wording", () => {
  const base = {
    phase: "idle",
    gestureMode: "hold",
    isRecordingLocked: false,
    disabled: false,
  } as const;

  it("names every state differently", () => {
    const labels = [
      resolveMicAccessibilityLabel(base),
      resolveMicAccessibilityLabel({ ...base, gestureMode: "tap" }),
      resolveMicAccessibilityLabel({ ...base, phase: "recording" }),
      resolveMicAccessibilityLabel({ ...base, phase: "recording", gestureMode: "tap" }),
      resolveMicAccessibilityLabel({
        ...base,
        phase: "recording",
        isRecordingLocked: true,
      }),
      resolveMicAccessibilityLabel({ ...base, phase: "processing" }),
      resolveMicAccessibilityLabel({ ...base, phase: "playing" }),
      resolveMicAccessibilityLabel({ ...base, disabled: true }),
    ];
    expect(new Set(labels).size).toBe(labels.length);
    for (const label of labels) expect(label.length).toBeGreaterThan(0);
  });

  it("says the mic is unavailable whatever the phase", () => {
    expect(resolveMicAccessibilityLabel({ ...base, disabled: true })).toBe(
      resolveMicAccessibilityLabel({ ...base, disabled: true, phase: "playing" }),
    );
  });

  it("explains the toggle only where holding is otherwise required", () => {
    expect(resolveMicAccessibilityHint(base)).toBeDefined();
    expect(resolveMicAccessibilityHint({ ...base, phase: "recording" })).toBeDefined();
    expect(resolveMicAccessibilityHint({ ...base, gestureMode: "tap" })).toBeUndefined();
    expect(resolveMicAccessibilityHint({ ...base, disabled: true })).toBeUndefined();
    expect(resolveMicAccessibilityHint({ ...base, phase: "processing" })).toBeUndefined();
  });
});

describe("waveform levels", () => {
  it("clamps loudness to 0..1 and treats unusable values as silence", () => {
    expect(clampLevel(0.4)).toBe(0.4);
    expect(clampLevel(3)).toBe(1);
    expect(clampLevel(-1)).toBe(0);
    expect(clampLevel(Number.NaN)).toBe(0);
  });

  it("keeps a fixed-length history, newest first, without mutating", () => {
    const start = emptyLevelHistory();
    expect(start).toHaveLength(LEVEL_HISTORY_LENGTH);

    const once = pushLevel(start, 0.5);
    const twice = pushLevel(once, 0.9);
    expect(start.every((value) => value === 0)).toBe(true);
    expect(once).toHaveLength(LEVEL_HISTORY_LENGTH);
    expect(twice.slice(0, 2)).toEqual([0.9, 0.5]);

    let history = start;
    for (let i = 1; i <= LEVEL_HISTORY_LENGTH + 3; i += 1) {
      history = pushLevel(history, i / 10);
    }
    expect(history).toHaveLength(LEVEL_HISTORY_LENGTH);
    expect(history[0]).toBeCloseTo((LEVEL_HISTORY_LENGTH + 3) / 10);
  });

  it("mirrors the bars around the centre, newest sample in the middle", () => {
    const history = pushLevel(pushLevel(emptyLevelHistory(), 0.2), 1);
    const centre = (WAVEFORM_BAR_COUNT - 1) / 2;
    const bars = Array.from({ length: WAVEFORM_BAR_COUNT }, (_, index) =>
      barLevel(history, index, WAVEFORM_BAR_COUNT),
    );

    expect(bars[centre]).toBe(1);
    for (let offset = 1; offset <= centre; offset += 1) {
      expect(bars[centre - offset]).toBeCloseTo(bars[centre + offset] ?? -1);
    }
    expect(bars[centre + 1]).toBeGreaterThan(0);
    expect(bars[centre + 1]).toBeLessThan(0.2);
    expect(bars[0]).toBe(0);
  });

  it("never returns a bar outside 0..1, even for a short or odd history", () => {
    expect(barLevel([], 0, WAVEFORM_BAR_COUNT)).toBe(0);
    expect(barLevel([5], 3, WAVEFORM_BAR_COUNT)).toBe(1);
    expect(barLevel([Number.NaN], 3, WAVEFORM_BAR_COUNT)).toBe(0);
  });
});
