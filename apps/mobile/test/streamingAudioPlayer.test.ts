import { afterEach, describe, expect, it, vi } from "vitest";
import { bytesToBase64 } from "@speechcoach/protocol";

vi.mock("expo-audio", () => ({
  createAudioPlaylist: vi.fn(),
}));

vi.mock("expo-file-system", () => ({
  File: vi.fn(),
  Paths: { cache: "/tmp" },
}));

import {
  applyBoundaryFades,
  createStreamingAudioPlayer,
  type AudioPlaylistLike,
  type AudioPlaylistStatusLike,
  type AudioPlaylistTrackChangedLike,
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

function makePcmBase64Ms(durationMs: number, sampleRateHz = 24_000): string {
  const sampleCount = Math.round((sampleRateHz * durationMs) / 1000);
  return bytesToBase64(makeConstantPcm(sampleCount, 5_000));
}

interface FakePlaylistRecord {
  sources: string[];
  played: boolean;
  paused: boolean;
  cleared: boolean;
  destroyed: boolean;
  emitTrackChanged: (previousIndex: number, currentIndex: number) => void;
  emitFinished: (overrideTrackCount?: number) => void;
}

function createFakePlaylistHarness() {
  const playlists: FakePlaylistRecord[] = [];
  const writtenFiles: Array<{ uri: string; bytes: Uint8Array; deleted: boolean }> = [];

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

  const createPlaylist = (
    initialSources: Array<{ uri: string }>,
  ): AudioPlaylistLike => {
    let statusListener: ((status: AudioPlaylistStatusLike) => void) | null = null;
    let trackListener: ((data: AudioPlaylistTrackChangedLike) => void) | null = null;

    const record: FakePlaylistRecord = {
      sources: initialSources.map((s) => s.uri),
      played: false,
      paused: false,
      cleared: false,
      destroyed: false,
      emitTrackChanged(previousIndex: number, currentIndex: number) {
        trackListener?.({ previousIndex, currentIndex });
      },
      emitFinished(overrideTrackCount?: number) {
        const count = overrideTrackCount ?? record.sources.length;
        statusListener?.({
          currentIndex: Math.max(0, count - 1),
          trackCount: count,
          didJustFinish: true,
          playing: false,
        });
      },
    };
    playlists.push(record);

    return {
      addListener(event: string, listener: (...args: any[]) => void) {
        if (event === "playlistStatusUpdate") {
          statusListener = listener as (status: AudioPlaylistStatusLike) => void;
          return {
            remove() {
              statusListener = null;
            },
          };
        }
        trackListener = listener as (data: AudioPlaylistTrackChangedLike) => void;
        return {
          remove() {
            trackListener = null;
          },
        };
      },
      play() {
        record.played = true;
      },
      pause() {
        record.paused = true;
      },
      add(source: { uri: string }) {
        record.sources.push(source.uri);
      },
      clear() {
        record.cleared = true;
      },
      destroy() {
        record.destroyed = true;
      },
    };
  };

  return { playlists, writtenFiles, createTempWavFile, createPlaylist };
}

describe("StreamingAudioPlayer (native AudioPlaylist)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("applies short linear boundary fades to eliminate DC-step clicks", () => {
    // 240 samples = 10ms at 24kHz; 1ms fade = 24 samples on each edge
    const pcm = makeConstantPcm(240, 12_000);
    const faded = applyBoundaryFades(pcm, 24_000, 1.0);
    const view = new DataView(faded.buffer);

    expect(view.getInt16(0, true)).toBe(0);
    expect(view.getInt16(12 * 2, true)).toBe(6_000);
    expect(view.getInt16(120 * 2, true)).toBe(12_000);
    expect(view.getInt16((240 - 13) * 2, true)).toBe(6_000);
    expect(view.getInt16((240 - 1) * 2, true)).toBe(0);
  });

  it("buffers initial chunks up to the jitter threshold before starting playback", async () => {
    vi.useFakeTimers();
    const harness = createFakePlaylistHarness();
    const started = vi.fn();
    const drained = vi.fn();

    const player = createStreamingAudioPlayer({
      initialBufferMs: 360,
      initialCoalesceTimeoutMs: 160,
      createPlaylist: harness.createPlaylist,
      createTempWavFile: harness.createTempWavFile,
      now: () => Date.now(),
    });

    // Two 150ms chunks = 300ms (< 360ms): still buffering
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: makePcmBase64Ms(150),
      sampleRateHz: 24_000,
      onFirstAudioStarted: started,
      onDrained: drained,
    });
    await vi.advanceTimersByTimeAsync(40);
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: makePcmBase64Ms(150),
      sampleRateHz: 24_000,
      onFirstAudioStarted: started,
      onDrained: drained,
    });
    expect(harness.playlists).toHaveLength(0);

    // Third 150ms chunk crosses 360ms -> immediately starts ONE merged 450ms track
    await vi.advanceTimersByTimeAsync(40);
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: makePcmBase64Ms(150),
      sampleRateHz: 24_000,
      onFirstAudioStarted: started,
      onDrained: drained,
    });

    expect(harness.playlists).toHaveLength(1);
    expect(harness.playlists[0]!.played).toBe(true);
    expect(harness.playlists[0]!.sources).toHaveLength(1);
    expect(started).toHaveBeenCalledTimes(1);
    // 44-byte WAV header + 450ms @ 24kHz * 2 bytes
    expect(harness.writtenFiles[0]!.bytes.byteLength).toBe(44 + 10_800 * 2);

    harness.playlists[0]!.emitFinished();
    expect(drained).toHaveBeenCalledWith("turn-1");
    expect(harness.writtenFiles[0]!.deleted).toBe(true);
  });

  it("starts short utterances promptly when initialCoalesceTimeoutMs elapses", async () => {
    vi.useFakeTimers();
    const harness = createFakePlaylistHarness();
    const started = vi.fn();

    const player = createStreamingAudioPlayer({
      initialBufferMs: 360,
      initialCoalesceTimeoutMs: 160,
      createPlaylist: harness.createPlaylist,
      createTempWavFile: harness.createTempWavFile,
      now: () => Date.now(),
    });

    // Short "Hi!" = 180ms (< 360ms)
    player.enqueueChunk({
      turnId: "turn-short",
      pcmBase64: makePcmBase64Ms(180),
      sampleRateHz: 24_000,
      onFirstAudioStarted: started,
      onDrained: vi.fn(),
    });
    expect(harness.playlists).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(160);
    expect(harness.playlists).toHaveLength(1);
    expect(harness.playlists[0]!.played).toBe(true);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it("appends subsequent chunks directly to the active AudioPlaylist for gapless native playback", async () => {
    vi.useFakeTimers();
    const harness = createFakePlaylistHarness();
    const drained = vi.fn();

    const player = createStreamingAudioPlayer({
      initialBufferMs: 360,
      initialCoalesceTimeoutMs: 160,
      appendBatchMs: 400,
      appendLowWaterMs: 260,
      appendCoalesceTimeoutMs: 120,
      createPlaylist: harness.createPlaylist,
      createTempWavFile: harness.createTempWavFile,
      now: () => Date.now(),
    });

    // Initial 400ms track starts immediately
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: makePcmBase64Ms(400),
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });
    expect(harness.playlists).toHaveLength(1);
    expect(harness.playlists[0]!.sources).toHaveLength(1);

    // Next 2 chunks (200ms + 250ms = 450ms) arrive while Track 0 is playing
    await vi.advanceTimersByTimeAsync(30);
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: makePcmBase64Ms(200),
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });
    expect(harness.playlists[0]!.sources).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(30);
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: makePcmBase64Ms(250),
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });

    // Appended to the SAME native AudioPlaylist (no new player created!)
    expect(harness.playlists).toHaveLength(1);
    expect(harness.playlists[0]!.sources).toHaveLength(2);
    expect(harness.writtenFiles[0]!.deleted).toBe(false);
    expect(harness.writtenFiles[1]!.deleted).toBe(false);

    // Native playlist advances from Track 0 -> Track 1: Track 0 temp file is cleaned up
    harness.playlists[0]!.emitTrackChanged(0, 1);
    expect(harness.writtenFiles[0]!.deleted).toBe(true);
    expect(harness.writtenFiles[1]!.deleted).toBe(false);

    // Native playlist finishes Track 1: turn drains and Track 1 temp file is cleaned up
    harness.playlists[0]!.emitFinished();
    expect(harness.writtenFiles[1]!.deleted).toBe(true);
    expect(harness.playlists[0]!.destroyed).toBe(true);
    expect(drained).toHaveBeenCalledWith("turn-1");
  });

  it("recovers seamlessly if native finishes Track 0 right as JS appends Track 1", async () => {
    vi.useFakeTimers();
    const harness = createFakePlaylistHarness();
    const drained = vi.fn();

    const player = createStreamingAudioPlayer({
      initialBufferMs: 300,
      initialCoalesceTimeoutMs: 100,
      appendBatchMs: 300,
      appendLowWaterMs: 200,
      appendCoalesceTimeoutMs: 80,
      createPlaylist: harness.createPlaylist,
      createTempWavFile: harness.createTempWavFile,
      now: () => Date.now(),
    });

    // Start Track 0
    player.enqueueChunk({
      turnId: "turn-race",
      pcmBase64: makePcmBase64Ms(320),
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });
    // Append Track 1
    player.enqueueChunk({
      turnId: "turn-race",
      pcmBase64: makePcmBase64Ms(320),
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });
    expect(harness.playlists[0]!.sources).toHaveLength(2);

    // Simulate race: native reports didJustFinish with trackCount=1 (Track 0 ended before add arrived)
    harness.playlists[0]!.emitFinished(1);

    // Track 0 deleted, Track 1 preserved and immediately launched on a fresh playlist!
    expect(harness.writtenFiles[0]!.deleted).toBe(true);
    expect(harness.writtenFiles[1]!.deleted).toBe(false);
    expect(harness.playlists).toHaveLength(2);
    expect(harness.playlists[1]!.sources).toEqual([harness.writtenFiles[1]!.uri]);
    expect(harness.playlists[1]!.played).toBe(true);
    expect(drained).not.toHaveBeenCalled();

    // When Track 1 finishes on the recovery playlist, turn drains cleanly
    harness.playlists[1]!.emitFinished();
    expect(harness.writtenFiles[1]!.deleted).toBe(true);
    expect(drained).toHaveBeenCalledWith("turn-race");
  });

  it("clears, destroys playlist, and deletes all temp WAV files on stopAll without firing onDrained", () => {
    vi.useFakeTimers();
    const harness = createFakePlaylistHarness();
    const drained = vi.fn();

    const player = createStreamingAudioPlayer({
      initialBufferMs: 300,
      initialCoalesceTimeoutMs: 0,
      appendBatchMs: 300,
      appendCoalesceTimeoutMs: 0,
      createPlaylist: harness.createPlaylist,
      createTempWavFile: harness.createTempWavFile,
      now: () => Date.now(),
    });

    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: makePcmBase64Ms(350),
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });
    player.enqueueChunk({
      turnId: "turn-1",
      pcmBase64: makePcmBase64Ms(350),
      sampleRateHz: 24_000,
      onFirstAudioStarted: vi.fn(),
      onDrained: drained,
    });

    player.stopAll();

    expect(harness.playlists[0]!.paused).toBe(true);
    expect(harness.playlists[0]!.cleared).toBe(true);
    expect(harness.playlists[0]!.destroyed).toBe(true);
    expect(harness.writtenFiles[0]!.deleted).toBe(true);
    expect(harness.writtenFiles[1]!.deleted).toBe(true);
    expect(drained).not.toHaveBeenCalled();
  });
  describe("turn boundaries (sentenceIndex / markTurnAudioComplete)", () => {
    const makePlayer = (harness: ReturnType<typeof createFakePlaylistHarness>) =>
      createStreamingAudioPlayer({
        initialBufferMs: 360,
        initialCoalesceTimeoutMs: 160,
        appendBatchMs: 400,
        appendLowWaterMs: 260,
        appendCoalesceTimeoutMs: 120,
        createPlaylist: harness.createPlaylist,
        createTempWavFile: harness.createTempWavFile,
        now: () => Date.now(),
      });

    it("starts at once when a short first sentence is complete, keeping sentence order", () => {
      vi.useFakeTimers();
      const harness = createFakePlaylistHarness();
      const player = makePlayer(harness);
      const base = { turnId: "turn-1", sampleRateHz: 24_000, onFirstAudioStarted: vi.fn(), onDrained: vi.fn() };

      // "Sure!" = 200ms, below the 360ms jitter buffer: keep waiting
      player.enqueueChunk({ ...base, sentenceIndex: 0, pcmBase64: makePcmBase64Ms(200) });
      expect(harness.playlists).toHaveLength(0);

      // First chunk of sentence 1 arrives: sentence 0 is complete, start now
      player.enqueueChunk({ ...base, sentenceIndex: 1, pcmBase64: makePcmBase64Ms(100) });
      expect(harness.playlists).toHaveLength(1);
      expect(harness.playlists[0]!.played).toBe(true);
      // Both sentences go out in arrival order as one gapless track (200ms + 100ms)
      expect(harness.writtenFiles[0]!.bytes.byteLength).toBe(44 + 7_200 * 2);
    });

    it("keeps buffering while chunks still belong to the first sentence", () => {
      vi.useFakeTimers();
      const harness = createFakePlaylistHarness();
      const player = makePlayer(harness);
      const base = { turnId: "turn-1", sampleRateHz: 24_000, onFirstAudioStarted: vi.fn(), onDrained: vi.fn() };

      player.enqueueChunk({ ...base, sentenceIndex: 0, pcmBase64: makePcmBase64Ms(150) });
      player.enqueueChunk({ ...base, sentenceIndex: 0, pcmBase64: makePcmBase64Ms(150) });
      expect(harness.playlists).toHaveLength(0);
    });

    it("flushes a short whole reply immediately when the turn's audio is complete", () => {
      vi.useFakeTimers();
      const harness = createFakePlaylistHarness();
      const player = makePlayer(harness);
      const drained = vi.fn();

      player.enqueueChunk({
        turnId: "turn-short",
        sentenceIndex: 0,
        pcmBase64: makePcmBase64Ms(180),
        sampleRateHz: 24_000,
        onFirstAudioStarted: vi.fn(),
        onDrained: drained,
      });
      expect(harness.playlists).toHaveLength(0);

      player.markTurnAudioComplete!("turn-short");
      expect(harness.playlists).toHaveLength(1);
      expect(harness.playlists[0]!.played).toBe(true);

      harness.playlists[0]!.emitFinished();
      expect(drained).toHaveBeenCalledWith("turn-short");
    });

    it("appends the last sentence to the playing queue at once instead of waiting for the batch timer", async () => {
      vi.useFakeTimers();
      const harness = createFakePlaylistHarness();
      const player = makePlayer(harness);
      const drained = vi.fn();
      const base = { turnId: "turn-1", sampleRateHz: 24_000, onFirstAudioStarted: vi.fn(), onDrained: drained };

      player.enqueueChunk({ ...base, sentenceIndex: 0, pcmBase64: makePcmBase64Ms(1_000) });
      expect(harness.playlists[0]!.sources).toHaveLength(1);

      // 150ms tail arrives while 1s is still playing: normally held for batching
      player.enqueueChunk({ ...base, sentenceIndex: 1, pcmBase64: makePcmBase64Ms(150) });
      expect(harness.playlists[0]!.sources).toHaveLength(1);

      player.markTurnAudioComplete!("turn-1");
      expect(harness.playlists[0]!.sources).toHaveLength(2);
      expect(harness.playlists).toHaveLength(1);

      // The pending batch timer must not append anything twice
      await vi.advanceTimersByTimeAsync(500);
      expect(harness.playlists[0]!.sources).toHaveLength(2);

      harness.playlists[0]!.emitFinished();
      expect(drained).toHaveBeenCalledTimes(1);
      expect(drained).toHaveBeenCalledWith("turn-1");
    });

    it("starts a completed turn queued behind another turn without the jitter wait", () => {
      vi.useFakeTimers();
      const harness = createFakePlaylistHarness();
      const player = makePlayer(harness);

      player.enqueueChunk({
        turnId: "turn-a",
        pcmBase64: makePcmBase64Ms(400),
        sampleRateHz: 24_000,
        onFirstAudioStarted: vi.fn(),
        onDrained: vi.fn(),
      });
      player.enqueueChunk({
        turnId: "turn-b",
        pcmBase64: makePcmBase64Ms(120),
        sampleRateHz: 24_000,
        onFirstAudioStarted: vi.fn(),
        onDrained: vi.fn(),
      });
      player.markTurnAudioComplete!("turn-b");
      expect(harness.playlists).toHaveLength(1);

      harness.playlists[0]!.emitFinished();
      expect(harness.playlists).toHaveLength(2);
      expect(harness.playlists[1]!.played).toBe(true);
    });

    it("ignores completion for a turn with no audio", () => {
      vi.useFakeTimers();
      const harness = createFakePlaylistHarness();
      const player = makePlayer(harness);
      expect(() => player.markTurnAudioComplete!("nothing")).not.toThrow();
      expect(harness.playlists).toHaveLength(0);
    });
  });
});
