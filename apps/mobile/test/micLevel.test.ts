import { describe, expect, it } from "vitest";
import {
  decibelsToMicLevel,
  pcm16MicLevel,
  pcm16RmsDecibels,
} from "../src/audio/micLevel";

/** 16-bit little-endian mono PCM, the format the microphone stream delivers. */
function pcm16Bytes(samples: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((sample, i) => view.setInt16(i * 2, sample, true));
  return bytes;
}

/** 100 ms of a 200 Hz tone at 16 kHz whose loudness (RMS) is `rmsDecibels` below full scale. */
function toneAt(rmsDecibels: number): Uint8Array {
  const peak = 32_768 * Math.SQRT2 * 10 ** (rmsDecibels / 20);
  const samples = Array.from({ length: 1_600 }, (_, i) =>
    Math.round(peak * Math.sin((2 * Math.PI * 200 * i) / 16_000)),
  );
  return pcm16Bytes(samples);
}

describe("Microphone level from 16-bit PCM", () => {
  it("measures loudness as RMS decibels below full scale", () => {
    expect(pcm16RmsDecibels(toneAt(-30))).toBeCloseTo(-30, 0);
    expect(pcm16RmsDecibels(toneAt(-12))).toBeCloseTo(-12, 0);
    // A constant half-scale signal is 6 dB below full scale
    expect(pcm16RmsDecibels(pcm16Bytes([16_384, 16_384, -16_384, -16_384]))).toBeCloseTo(
      -6.02,
      1,
    );
  });

  it("reads samples as little-endian signed 16-bit", () => {
    // 0x4000 little-endian is 16384 (loud); read the wrong way round it would be 64 (near silent)
    expect(pcm16MicLevel(new Uint8Array([0x00, 0x40, 0x00, 0x40]))).toBeGreaterThan(0.9);
    // 0x8000 is the most negative sample: full scale, not zero
    expect(pcm16MicLevel(new Uint8Array([0x00, 0x80, 0x00, 0x80]))).toBe(1);
  });

  it("reports silence and empty input as 0", () => {
    expect(pcm16MicLevel(new Uint8Array(0))).toBe(0);
    expect(pcm16MicLevel(pcm16Bytes(new Array(1_600).fill(0)))).toBe(0);
    expect(pcm16RmsDecibels(new Uint8Array(0))).toBe(Number.NEGATIVE_INFINITY);
    // A single stray byte is not a whole sample
    expect(pcm16MicLevel(new Uint8Array([0x7f]))).toBe(0);
  });

  it("keeps the faint hiss of a quiet room near 0", () => {
    expect(pcm16MicLevel(toneAt(-60))).toBe(0);
    expect(pcm16MicLevel(toneAt(-52))).toBeLessThan(0.1);
  });

  it("places normal speech around 0.4 to 0.8 so the halo moves visibly without pinning", () => {
    const soft = pcm16MicLevel(toneAt(-35));
    const typical = pcm16MicLevel(toneAt(-25));
    const energetic = pcm16MicLevel(toneAt(-15));
    expect(soft).toBeGreaterThanOrEqual(0.38);
    expect(soft).toBeLessThan(typical);
    expect(typical).toBeGreaterThan(0.5);
    expect(typical).toBeLessThan(0.7);
    expect(energetic).toBeGreaterThan(typical);
    expect(energetic).toBeLessThanOrEqual(0.82);
  });

  it("reaches 1 for a very loud voice and never leaves the 0..1 range", () => {
    expect(pcm16MicLevel(pcm16Bytes(new Array(800).fill(32_767)))).toBe(1);
    expect(pcm16MicLevel(toneAt(-3))).toBe(1);
    for (const decibels of [-200, -80, -55, -40, -20, -5, 0, 12]) {
      const level = decibelsToMicLevel(decibels);
      expect(level).toBeGreaterThanOrEqual(0);
      expect(level).toBeLessThanOrEqual(1);
    }
  });

  it("ignores an odd trailing byte", () => {
    const whole = pcm16Bytes([8_000, -8_000, 8_000, -8_000]);
    const withStrayByte = new Uint8Array([...whole, 0x7f]);
    expect(pcm16MicLevel(withStrayByte)).toBe(pcm16MicLevel(whole));
  });

  it("maps decibels evenly, so equal steps in loudness feel like equal steps on screen", () => {
    const step1 = decibelsToMicLevel(-35) - decibelsToMicLevel(-45);
    const step2 = decibelsToMicLevel(-15) - decibelsToMicLevel(-25);
    expect(step1).toBeCloseTo(step2, 5);
    expect(decibelsToMicLevel(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(decibelsToMicLevel(Number.NaN)).toBe(0);
  });
});
