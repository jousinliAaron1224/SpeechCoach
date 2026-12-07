import { describe, expect, it } from "vitest";
import {
  AVATAR_ACCESSIBILITY_LABELS,
  AVATAR_ASPECT,
  AVATAR_MAX_WIDTH,
  HAIR,
  MOTION,
  SPEECH_BEATS,
  SPEECH_CYCLE_MS,
  avatarWidth,
  breath,
  headPivotOffset,
  mixHex,
  motionWeightsFor,
  ripple,
  speechBob,
} from "../src/ui/avatar/avatarModel";

describe("avatarWidth", () => {
  it("takes about 55 percent of a phone's width", () => {
    expect(
      avatarWidth({ windowWidth: 390, windowHeight: 844, topPadding: 100, bottomPadding: 180 }),
    ).toBe(214);
  });

  it("is capped on tablets and the web", () => {
    expect(
      avatarWidth({ windowWidth: 1024, windowHeight: 1366, topPadding: 100, bottomPadding: 180 }),
    ).toBe(AVATAR_MAX_WIDTH);
  });

  it("shrinks so the bust fits a short free area between the bars", () => {
    const width = avatarWidth({
      windowWidth: 390,
      windowHeight: 600,
      topPadding: 150,
      bottomPadding: 250,
    });
    // 200pt free height; the bust may fill 60 percent of it.
    expect(width * AVATAR_ASPECT).toBeLessThanOrEqual(120);
    expect(width).toBe(109);
  });

  it("never goes negative when the bars cover the whole window", () => {
    expect(
      avatarWidth({ windowWidth: 390, windowHeight: 400, topPadding: 300, bottomPadding: 300 }),
    ).toBe(0);
  });
});

describe("speechBob", () => {
  it("has uneven beats and real pauses, so it does not read as a metronome", () => {
    const lengths = new Set(SPEECH_BEATS.map((beat) => beat.ms));
    expect(lengths.size).toBeGreaterThan(SPEECH_BEATS.length / 2);
    expect(SPEECH_BEATS.some((beat) => beat.lift === 0)).toBe(true);
    expect(SPEECH_CYCLE_MS).toBe(SPEECH_BEATS.reduce((sum, beat) => sum + beat.ms, 0));
  });

  it("starts and ends every beat at rest and peaks mid-beat at the beat's lift", () => {
    let start = 0;
    for (const beat of SPEECH_BEATS) {
      expect(speechBob(start)).toBeCloseTo(0, 6);
      expect(speechBob(start + beat.ms / 2)).toBeCloseTo(beat.lift, 6);
      start += beat.ms;
    }
  });

  it("stays between 0 and 1, loops, and moves smoothly", () => {
    let previous = speechBob(0);
    for (let t = 1; t <= SPEECH_CYCLE_MS * 2; t += 1) {
      const value = speechBob(t);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
      // At 1 ms steps the head never jumps (shortest beat is 150 ms).
      expect(Math.abs(value - previous)).toBeLessThan(0.03);
      previous = value;
    }
    expect(speechBob(1234 + SPEECH_CYCLE_MS)).toBeCloseTo(speechBob(1234), 9);
    expect(speechBob(-10)).toBeCloseTo(speechBob(SPEECH_CYCLE_MS - 10), 9);
  });
});

describe("breath and ripple", () => {
  it("breathes from rest to full and back over one period", () => {
    expect(breath(0, 3200)).toBeCloseTo(0, 9);
    expect(breath(1600, 3200)).toBeCloseTo(1, 9);
    expect(breath(3200, 3200)).toBeCloseTo(0, 9);
  });

  it("fades a ripple in, grows it outward and fades it out before it restarts", () => {
    const start = ripple(0, 0);
    expect(start.opacity).toBe(0);
    expect(start.scale).toBeCloseTo(MOTION.rippleStartScale, 9);

    const early = ripple(MOTION.ripplePeriodMs * 0.1, 0);
    const late = ripple(MOTION.ripplePeriodMs * 0.9, 0);
    expect(early.opacity).toBeGreaterThan(late.opacity);
    expect(late.scale).toBeGreaterThan(early.scale);
    expect(late.scale).toBeLessThan(MOTION.rippleEndScale);
  });

  it("staggers ripples by their offset", () => {
    expect(ripple(0, 0.5)).toEqual(ripple(MOTION.ripplePeriodMs * 0.5, 0));
  });
});

describe("motionWeightsFor", () => {
  it("gives each turn its own motion", () => {
    expect(motionWeightsFor("idle")).toMatchObject({ breathe: 1, talk: 0, sway: 0, lean: 0 });
    expect(motionWeightsFor("recording")).toEqual({ breathe: 0, talk: 0, sway: 0, lean: 1 });
    expect(motionWeightsFor("processing").sway).toBe(1);
    expect(motionWeightsFor("playing").talk).toBe(1);
  });
});

describe("shapes and helpers", () => {
  it("draws the two characters with different hair only", () => {
    expect(HAIR.female.front).not.toBe(HAIR.male.front);
    expect(HAIR.female.back).not.toBeNull();
    expect(HAIR.male.back).toBeNull();
  });

  it("turns the head around the top of the neck at every size", () => {
    expect(headPivotOffset(200)).toEqual({ x: 0, y: 28 });
    expect(headPivotOffset(100)).toEqual({ x: 0, y: 14 });
  });

  it("mixes theme colours into opaque tones", () => {
    expect(mixHex("#000000", "#FFFFFF", 0)).toBe("rgb(0, 0, 0)");
    expect(mixHex("#000000", "#FFFFFF", 1)).toBe("rgb(255, 255, 255)");
    expect(mixHex("#F8F6F1", "#1E4D42", 0.5)).toBe("rgb(139, 162, 154)");
    expect(() => mixHex("red", "#FFFFFF", 0.5)).toThrow();
  });

  it("describes every turn in Traditional Chinese for screen readers", () => {
    expect(AVATAR_ACCESSIBILITY_LABELS.playing).toBe("AI 夥伴正在說話");
    for (const label of Object.values(AVATAR_ACCESSIBILITY_LABELS)) {
      expect(label).toMatch(/^AI 夥伴正在/);
    }
  });
});
