import { afterEach, describe, expect, it, vi } from "vitest";
import { bytesToBase64 } from "@speechcoach/protocol";

vi.mock("expo-audio", () => ({
  createAudioPlayer: vi.fn(),
}));

vi.mock("expo-file-system", () => ({
  File: vi.fn(),
  Paths: { cache: "/tmp" },
}));

import {
  applyBoundaryFades,
  createStreamingAudioPlayer,
  type AudioPlayerLike,
  type TempWavFileHandle,
} from "../src/audio/streamingAudioPlayer";

function makeConstantPcm(sampleCount: number, amplitude: number): Uint8Array {
  const buf = new Uint8Array(sampleCount * 2);
  const view = new DataView(buf.buffer);
  for (let i = 0; i < sampleCount; i += 1) {
    view.setInt16(i * 2, amplitude, true);
  }
  return buf;
}

interface FakePlayerRecord {
  uri: string;
  played: boolean;
  paused: boolean;
  removed: boolean;
  finish: () => void;
}

function createFakeAudioHarness() {
  const players: FakePlayerRecord[] = [];
  const writtenFiles: { uri: string; bytes: Uint8Array; deleted: boolean }[] = [];

  const createTempWavFile = (seq: number): TempWavFileHandle => {
    const entry: { uri: string; bytes: Uint8Array; deleted: boolean } = {
      uri: `file:///cache/seg-${seq}.wav`,
      bytes: new Uint8Array(),
      deleted: false,
    };
    writtenFiles.push(entry);
    return {
      uri: entry.uri,
      write(wavBytes: Uint8Array) {
        entry.bytes = wavBytes;
      },
      delete() {
        entry.deleted = true;
      },
    };
  };

  const createPlayer = (uri: string): AudioPlayerLike => {
    let listener: ((status: { didJustFinish?: boolean }) => void) | null = null;
    const record: FakePlayerRecord = {
      uri,
      played: false,
      paused: false,
      removed: false,
      finish() {
        listener?.({ didJustFinish: true });
      },
    };
    players.push(record);
    return {
      addListener(_event, cb) {
        listener = cb;
        return {
          remove() {
            listener = null;
          },
        };
      },
      play() {
        record.played = true;
      },
      pause() {
        record.paused = true;
      },
      remove() {
        record.removed = true;
      },
    };
  };

  return { players, writtenFiles, createTempWavFile, createPlayer };
}

describe("StreamingAudioPlayer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("applies short linear boundary fades to eliminate DC-step clicks", () => {
    // 240 samples = 10ms at 24kHz; 2.5ms fade = 60 samples on each edge
    const pcm = makeConstantPcm(240, 10_000);
    const faded = applyBoundaryFades(pcm, 24_000, 2.5);
    const view = new DataView(faded.buffer);

    expect(view.getInt16(0, true)).toBe(0);
    expect(view.getInt16(30 * 2, true)).toBe(5_000);
    // Middle samples remain full amplitude
    expect(view.getInt16(120 * 2, true)).toBe(10_000);
    // Tail ramps smoothly back to 0
    expect(view.getInt16((240 - 31) * 2, true)).toBe(5_000);
    expect(view.getInt16((240 - 1) * 2, true)).toBe(0);
  });

  it("coalesces rapid small initial chunks into a single WAV segment before playing", async () => {
    vi.useFakeTimers();
    const harness = createFakeAudioHarness();
    const started = vi.fn();
    const drained = vi.fn();

    const player = createStreamingAudioPlayer({
      initialMinSegmentMs: 120,
      initialCoalesceDelayMs: 35,
      preloadLeadMs: 50,
      createPlayer: harness.createPlayer,
      createTempWavFile: harness.createTempWavFile,
    });

    // Two 40ms chunks arrive 10ms apart (total 80ms < 120ms threshold)
    const chunk40ms = bytesToBase64(makeConstantPcm(960, 4_000));
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: chunk40ms,
      sampleRateHz: 24_000,
      onFirstAudioStarted: started,
      onDrained: drained,
    });
    expect(harness.players).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(10);
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: chunk40ms,
      sampleRateHz: 24_000,
      onFirstAudioStarted: started,
      onDrained: drained,
    });
    expect(harness.players).toHaveLength(0);

    // After the 35ms coalesce window, both chunks play as ONE merged WAV
    await vi.advanceTimersByTimeAsync(30);
    expect(harness.players).toHaveLength(1);
    expect(harness.players[0]!.played).toBe(true);
    expect(started).toHaveBeenCalledTimes(1);
    // 44-byte WAV header + 2 * (960 * 2) PCM bytes
    expect(harness.writtenFiles[0]!.bytes.byteLength).toBe(44 + 960 * 2 * 2);

    harness.players[0]!.finish();
    await Promise.resolve();
    expect(drained).toHaveBeenCalledWith("turn-1");
  });

  it("preloads the next AudioPlayer before the current segment finishes for gapless transitions", async () => {
    vi.useFakeTimers();
    const harness = createFakeAudioHarness();
    const drained = vi.fn();

    const player = createStreamingAudioPlayer({
      initialMinSegmentMs: 100,
      initialCoalesceDelayMs: 35,
      preloadLeadMs: 80,
      createPlayer: harness.createPlayer,
      createTempWavFile: harness.createTempWavFile,
    });

    // 200ms chunk triggers immediate playback (>= 100ms)
    const chunk200ms = bytesToBase64(makeConstantPcm(4_800, 5_000));
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: chunk200ms,
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });
    expect(harness.players).toHaveLength(1);
    expect(harness.players[0]!.played).toBe(true);

    // Second chunk arrives while first is playing
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: chunk200ms,
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });

    // Advance into preload window (200ms - 80ms = 120ms): second player is prepared BEFORE first finishes
    await vi.advanceTimersByTimeAsync(125);
    expect(harness.players).toHaveLength(2);
    expect(harness.players[1]!.played).toBe(false);

    // When first finishes, preloaded second player starts playing immediately
    harness.players[0]!.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.players[1]!.played).toBe(true);
    expect(drained).not.toHaveBeenCalled();

    // When second finishes, turn drains cleanly
    harness.players[1]!.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(drained).toHaveBeenCalledWith("turn-1");
  });

  it("disposes both active and preloaded players on stopAll without firing onDrained", async () => {
    vi.useFakeTimers();
    const harness = createFakeAudioHarness();
    const drained = vi.fn();

    const player = createStreamingAudioPlayer({
      initialMinSegmentMs: 100,
      initialCoalesceDelayMs: 0,
      preloadLeadMs: 80,
      createPlayer: harness.createPlayer,
      createTempWavFile: harness.createTempWavFile,
    });

    const chunk200ms = bytesToBase64(makeConstantPcm(4_800, 5_000));
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: chunk200ms,
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: chunk200ms,
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });

    await vi.advanceTimersByTimeAsync(125);
    expect(harness.players).toHaveLength(2);

    player.stopAll();
    await vi.advanceTimersByTimeAsync(0);

    expect(harness.players[0]!.removed).toBe(true);
    expect(harness.players[1]!.removed).toBe(true);
    expect(harness.writtenFiles[0]!.deleted).toBe(true);
    expect(harness.writtenFiles[1]!.deleted).toBe(true);
    expect(drained).not.toHaveBeenCalled();
  });
});
