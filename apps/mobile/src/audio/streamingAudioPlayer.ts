import {
  base64ToBytes,
  encodePcm16MonoWav,
} from "@speechcoach/protocol";
import { createAudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import type { StreamingAudioPlayer } from "../session/createConversationController";

const INITIAL_MIN_SEGMENT_MS = 120;
const INITIAL_COALESCE_DELAY_MS = 35;
const PRELOAD_LEAD_MS = 100;
const PLAYBACK_STATUS_INTERVAL_MS = 15;
const BOUNDARY_FADE_MS = 2.5;

interface QueuedPcmSegment {
  turnId: string;
  pcmBytes: Uint8Array;
  sampleRateHz: number;
  onFirstAudioStarted: () => void;
  onDrained: (turnId: string) => void;
}

export interface AudioPlayerSubscription {
  remove(): void;
}

export interface AudioPlayerLike {
  addListener(
    event: "playbackStatusUpdate",
    listener: (status: { didJustFinish?: boolean }) => void,
  ): AudioPlayerSubscription;
  play(): void;
  pause(): void;
  remove(): void;
}

export interface TempWavFileHandle {
  readonly uri: string;
  write(wavBytes: Uint8Array): void;
  delete(): void;
}

export interface StreamingAudioPlayerOptions {
  initialMinSegmentMs?: number;
  initialCoalesceDelayMs?: number;
  preloadLeadMs?: number;
  fadeMs?: number;
  createPlayer?: (uri: string) => AudioPlayerLike;
  createTempWavFile?: (seq: number) => TempWavFileHandle;
}

interface PreparedSegment {
  turnId: string;
  sampleRateHz: number;
  durationMs: number;
  onFirstAudioStarted: () => void;
  onDrained: (turnId: string) => void;
  wavFile: TempWavFileHandle;
  player: AudioPlayerLike;
}

export function createStreamingAudioPlayer(
  options: StreamingAudioPlayerOptions = {},
): StreamingAudioPlayer {
  const initialMinSegmentMs =
    options.initialMinSegmentMs ?? INITIAL_MIN_SEGMENT_MS;
  const initialCoalesceDelayMs =
    options.initialCoalesceDelayMs ?? INITIAL_COALESCE_DELAY_MS;
  const preloadLeadMs = options.preloadLeadMs ?? PRELOAD_LEAD_MS;
  const fadeMs = options.fadeMs ?? BOUNDARY_FADE_MS;
  const createPlayer =
    options.createPlayer ??
    ((uri: string) =>
      createAudioPlayer(
        { uri },
        { updateInterval: PLAYBACK_STATUS_INTERVAL_MS },
      ));
  const createTempWavFile =
    options.createTempWavFile ??
    ((seq: number): TempWavFileHandle => {
      const wavFile = new File(
        Paths.cache,
        `sc-tts-${Date.now()}-${seq}.wav`,
      );
      return {
        uri: wavFile.uri,
        write(wavBytes: Uint8Array) {
          wavFile.writeSync(wavBytes);
        },
        delete() {
          if (wavFile.exists) {
            wavFile.delete();
          }
        },
      };
    });

  const queue: QueuedPcmSegment[] = [];
  const startedTurns = new Set<string>();
  let isPlaying = false;
  let generation = 0;
  let activePlayerCleanup: (() => void) | null = null;
  let preloadedSegment: PreparedSegment | null = null;
  let coalesceTimer: ReturnType<typeof setTimeout> | null = null;
  let preloadTimer: ReturnType<typeof setTimeout> | null = null;
  let preloadWindowOpen = false;
  let segmentFileSeq = 0;

  const clearCoalesceTimer = () => {
    if (coalesceTimer !== null) {
      clearTimeout(coalesceTimer);
      coalesceTimer = null;
    }
  };

  const clearPreloadTimer = () => {
    if (preloadTimer !== null) {
      clearTimeout(preloadTimer);
      preloadTimer = null;
    }
  };

  const disposePreparedSegment = (segment: PreparedSegment) => {
    try {
      segment.player.pause();
      segment.player.remove();
    } catch {
      // Ignore cleanup errors
    }
    try {
      segment.wavFile.delete();
    } catch {
      // Ignore cache cleanup errors
    }
  };

  const queuedDurationMsForHeadTurn = (): number => {
    const head = queue[0];
    if (!head) return 0;
    let totalBytes = 0;
    for (const item of queue) {
      if (item.turnId !== head.turnId || item.sampleRateHz !== head.sampleRateHz) {
        break;
      }
      totalBytes += item.pcmBytes.byteLength;
    }
    return pcmDurationMs(totalBytes, head.sampleRateHz);
  };

  const dequeueAndPrepareSegment = (): PreparedSegment | null => {
    if (queue.length === 0) return null;

    const first = queue.shift()!;
    const turnId = first.turnId;
    const sampleRateHz = first.sampleRateHz;
    const chunksToMerge: Uint8Array[] = [first.pcmBytes];
    let latestOnDrained = first.onDrained;

    while (
      queue.length > 0 &&
      queue[0]!.turnId === turnId &&
      queue[0]!.sampleRateHz === sampleRateHz
    ) {
      const next = queue.shift()!;
      chunksToMerge.push(next.pcmBytes);
      latestOnDrained = next.onDrained;
    }

    const mergedPcm = concatUint8Arrays(chunksToMerge);
    const smoothedPcm = applyBoundaryFades(mergedPcm, sampleRateHz, fadeMs);
    const wavBytes = encodePcm16MonoWav(smoothedPcm, sampleRateHz);
    const durationMs = pcmDurationMs(smoothedPcm.byteLength, sampleRateHz);

    segmentFileSeq += 1;
    const wavFile = createTempWavFile(segmentFileSeq);
    let player: AudioPlayerLike;
    try {
      wavFile.write(wavBytes);
      player = createPlayer(wavFile.uri);
    } catch (err) {
      try {
        wavFile.delete();
      } catch {
        // Ignore cleanup errors
      }
      throw err;
    }

    return {
      turnId,
      sampleRateHz,
      durationMs,
      onFirstAudioStarted: first.onFirstAudioStarted,
      onDrained: latestOnDrained,
      wavFile,
      player,
    };
  };

  const tryPreloadNextSegment = () => {
    if (!isPlaying || preloadedSegment !== null || queue.length === 0) {
      return;
    }
    try {
      preloadedSegment = dequeueAndPrepareSegment();
    } catch {
      preloadedSegment = null;
    }
  };

  const pumpQueue = async () => {
    if (isPlaying) return;
    clearCoalesceTimer();

    const runGeneration = generation;
    let segment: PreparedSegment | null = null;

    if (preloadedSegment !== null) {
      segment = preloadedSegment;
      preloadedSegment = null;
    } else if (queue.length > 0) {
      try {
        segment = dequeueAndPrepareSegment();
      } catch {
        const failed = queue[0];
        if (failed && !startedTurns.has(failed.turnId)) {
          startedTurns.add(failed.turnId);
          failed.onFirstAudioStarted();
        }
        return;
      }
    }

    if (!segment) return;

    isPlaying = true;
    preloadWindowOpen = false;
    clearPreloadTimer();

    const activeSegment = segment;
    const { turnId, durationMs, player } = activeSegment;

    try {
      if (!startedTurns.has(turnId)) {
        startedTurns.add(turnId);
        activeSegment.onFirstAudioStarted();
      }

      // Preload the next WAV file + native AudioPlayer shortly before this segment finishes
      // so the transition is seamless instead of incurring disk + player init latency mid-speech.
      const preloadDelayMs = Math.max(0, Math.floor(durationMs - preloadLeadMs));
      preloadTimer = setTimeout(() => {
        preloadTimer = null;
        if (generation !== runGeneration || !isPlaying) return;
        preloadWindowOpen = true;
        tryPreloadNextSegment();
      }, preloadDelayMs);

      await new Promise<void>((resolve) => {
        const approxDurationMs = Math.max(80, Math.ceil(durationMs) + 120);
        const safetyTimer = setTimeout(() => {
          finish();
        }, approxDurationMs + 800);

        let settled = false;
        const subscription = player.addListener(
          "playbackStatusUpdate",
          (status) => {
            if (status.didJustFinish) {
              finish();
            }
          },
        );

        function finish() {
          if (settled) return;
          settled = true;
          clearTimeout(safetyTimer);
          subscription.remove();
          try {
            player.pause();
            player.remove();
          } catch {
            // Ignore cleanup errors
          }
          activePlayerCleanup = null;
          resolve();
        }

        activePlayerCleanup = finish;
        player.play();
      });
    } catch {
      if (!startedTurns.has(turnId)) {
        startedTurns.add(turnId);
        activeSegment.onFirstAudioStarted();
      }
    } finally {
      clearPreloadTimer();
      preloadWindowOpen = false;
      try {
        activeSegment.wavFile.delete();
      } catch {
        // Ignore cache cleanup errors
      }
    }

    if (generation !== runGeneration) {
      return;
    }

    isPlaying = false;

    const nextPreloaded = preloadedSegment as PreparedSegment | null;
    const hasMoreForTurn =
      nextPreloaded?.turnId === turnId ||
      queue.some((item) => item.turnId === turnId);
    if (!hasMoreForTurn) {
      startedTurns.delete(turnId);
      activeSegment.onDrained(turnId);
    }

    if (nextPreloaded !== null || queue.length > 0) {
      void pumpQueue();
    }
  };

  return {
    enqueueChunk(input) {
      const pcmBytes = base64ToBytes(input.pcmBase64);
      if (pcmBytes.byteLength === 0) return;
      queue.push({
        turnId: input.turnId,
        pcmBytes,
        sampleRateHz: input.sampleRateHz,
        onFirstAudioStarted: input.onFirstAudioStarted,
        onDrained: input.onDrained,
      });

      if (isPlaying) {
        if (preloadWindowOpen && preloadedSegment === null) {
          tryPreloadNextSegment();
        }
        return;
      }

      if (
        initialCoalesceDelayMs <= 0 ||
        queuedDurationMsForHeadTurn() >= initialMinSegmentMs
      ) {
        clearCoalesceTimer();
        void pumpQueue();
        return;
      }

      if (coalesceTimer === null) {
        coalesceTimer = setTimeout(() => {
          coalesceTimer = null;
          void pumpQueue();
        }, initialCoalesceDelayMs);
      }
    },

    stopAll() {
      generation += 1;
      clearCoalesceTimer();
      clearPreloadTimer();
      preloadWindowOpen = false;
      queue.length = 0;
      startedTurns.clear();
      if (preloadedSegment !== null) {
        const stale = preloadedSegment;
        preloadedSegment = null;
        disposePreparedSegment(stale);
      }
      activePlayerCleanup?.();
      activePlayerCleanup = null;
      isPlaying = false;
    },
  };
}

/**
 * Applies a short linear fade-in and fade-out at the edges of a 16-bit signed
 * little-endian PCM segment to eliminate audible DC-step clicks between WAV files.
 */
export function applyBoundaryFades(
  pcmBytes: Uint8Array,
  sampleRateHz: number,
  fadeMs: number = BOUNDARY_FADE_MS,
): Uint8Array {
  const evenLength = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  const totalSamples = evenLength / 2;
  const fadeSamples = Math.min(
    Math.floor((sampleRateHz * fadeMs) / 1000),
    Math.floor(totalSamples / 2),
  );
  if (fadeSamples <= 1) {
    return pcmBytes;
  }

  const output = new Uint8Array(evenLength);
  output.set(pcmBytes.subarray(0, evenLength));
  const view = new DataView(output.buffer);

  for (let i = 0; i < fadeSamples; i += 1) {
    const gain = i / fadeSamples;
    const startOffset = i * 2;
    const startSample = view.getInt16(startOffset, true);
    view.setInt16(startOffset, Math.round(startSample * gain), true);

    const endOffset = (totalSamples - 1 - i) * 2;
    const endSample = view.getInt16(endOffset, true);
    view.setInt16(endOffset, Math.round(endSample * gain), true);
  }

  return output;
}

function pcmDurationMs(byteLength: number, sampleRateHz: number): number {
  if (sampleRateHz <= 0) return 0;
  return (byteLength / 2 / sampleRateHz) * 1000;
}

function concatUint8Arrays(arrays: readonly Uint8Array[]): Uint8Array {
  if (arrays.length === 1) return arrays[0]!;
  const total = arrays.reduce((sum, arr) => sum + arr.byteLength, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    merged.set(arr, offset);
    offset += arr.byteLength;
  }
  return merged;
}
