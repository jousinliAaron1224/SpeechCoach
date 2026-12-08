import {
  base64ToBytes,
  encodePcm16MonoWav,
} from "@speechcoach/protocol";
import { createAudioPlaylist } from "expo-audio";
import { File, Paths } from "expo-file-system";
import type { StreamingAudioPlayer } from "../session/createConversationController";

// Initial jitter buffer before starting native playback.
// Holding ~360ms (capped at 160ms wait for short utterances) prevents the first
// 1–2 network chunks from starving the native queue right after playback starts.
// The wait is skipped when it cannot help: once the first sentence is complete
// (a chunk of a later sentence has arrived) or the turn's audio is complete.
const INITIAL_BUFFER_MS = 360;
const INITIAL_COALESCE_TIMEOUT_MS = 160;

// In-flight batching while native AudioPlaylist (AVQueuePlayer / ExoPlayer) is playing.
// Appending larger WAV tracks while >260ms of audio remains ensures gapless native
// handoff with zero JS roundtrip or AVAudioSession deactivation between tracks.
const APPEND_BATCH_MS = 400;
const APPEND_LOW_WATER_MS = 260;
const APPEND_COALESCE_TIMEOUT_MS = 120;

const PLAYLIST_UPDATE_INTERVAL_MS = 100;
const SAFETY_TIMEOUT_MARGIN_MS = 1_500;
const BOUNDARY_FADE_MS = 1.0;

interface QueuedPcmChunk {
  turnId: string;
  sentenceIndex?: number;
  pcmBytes: Uint8Array;
  sampleRateHz: number;
  onFirstAudioStarted: () => void;
  onDrained: (turnId: string) => void;
}

export interface AudioEventSubscription {
  remove(): void;
}

export interface AudioPlaylistStatusLike {
  currentIndex?: number;
  trackCount?: number;
  didJustFinish?: boolean;
  playing?: boolean;
}

export interface AudioPlaylistTrackChangedLike {
  previousIndex: number;
  currentIndex: number;
}

export interface AudioPlaylistLike {
  addListener(
    event: "playlistStatusUpdate",
    listener: (status: AudioPlaylistStatusLike) => void,
  ): AudioEventSubscription;
  addListener(
    event: "trackChanged",
    listener: (data: AudioPlaylistTrackChangedLike) => void,
  ): AudioEventSubscription;
  play(): void;
  pause(): void;
  add(source: { uri: string }): void;
  clear(): void;
  destroy(): void;
}

export interface TempWavFileHandle {
  readonly uri: string;
  write(wavBytes: Uint8Array): void;
  delete(): void;
}

export interface StreamingAudioPlayerOptions {
  initialBufferMs?: number;
  initialCoalesceTimeoutMs?: number;
  appendBatchMs?: number;
  appendLowWaterMs?: number;
  appendCoalesceTimeoutMs?: number;
  fadeMs?: number;
  now?: () => number;
  createPlaylist?: (sources: Array<{ uri: string }>) => AudioPlaylistLike;
  createTempWavFile?: (seq: number) => TempWavFileHandle;
}

interface QueuedTrackFile {
  wavFile: TempWavFileHandle;
  durationMs: number;
  deleted: boolean;
}

interface ActivePlaylistSession {
  generation: number;
  turnId: string;
  sampleRateHz: number;
  playlist: AudioPlaylistLike;
  tracks: QueuedTrackFile[];
  currentTrackIndex: number;
  currentTrackStartedAtMs: number;
  onFirstAudioStarted: () => void;
  latestOnDrained: (turnId: string) => void;
  statusSub: AudioEventSubscription;
  trackSub: AudioEventSubscription;
  safetyTimer: ReturnType<typeof setTimeout> | null;
  safetyDeadlineMs: number;
}

export function createStreamingAudioPlayer(
  options: StreamingAudioPlayerOptions = {},
): StreamingAudioPlayer {
  const initialBufferMs = options.initialBufferMs ?? INITIAL_BUFFER_MS;
  const initialCoalesceTimeoutMs =
    options.initialCoalesceTimeoutMs ?? INITIAL_COALESCE_TIMEOUT_MS;
  const appendBatchMs = options.appendBatchMs ?? APPEND_BATCH_MS;
  const appendLowWaterMs = options.appendLowWaterMs ?? APPEND_LOW_WATER_MS;
  const appendCoalesceTimeoutMs =
    options.appendCoalesceTimeoutMs ?? APPEND_COALESCE_TIMEOUT_MS;
  const fadeMs = options.fadeMs ?? BOUNDARY_FADE_MS;
  const now = options.now ?? (() => Date.now());

  const createPlaylist =
    options.createPlaylist ??
    ((sources: Array<{ uri: string }>): AudioPlaylistLike =>
      createAudioPlaylist({
        sources,
        updateInterval: PLAYLIST_UPDATE_INTERVAL_MS,
        loop: "none",
      }));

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

  const pendingQueue: QueuedPcmChunk[] = [];
  const startedTurns = new Set<string>();
  /** Turns whose server said no more audio will arrive. */
  const completedTurns = new Set<string>();
  let activeSession: ActivePlaylistSession | null = null;
  let initialTimer: ReturnType<typeof setTimeout> | null = null;
  let appendTimer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let segmentFileSeq = 0;

  const clearInitialTimer = () => {
    if (initialTimer !== null) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }
  };

  const clearAppendTimer = () => {
    if (appendTimer !== null) {
      clearTimeout(appendTimer);
      appendTimer = null;
    }
  };

  const safeDeleteTrack = (track: QueuedTrackFile) => {
    if (track.deleted) return;
    track.deleted = true;
    try {
      track.wavFile.delete();
    } catch {
      // Ignore cache cleanup errors
    }
  };

  const deleteTracksBefore = (
    session: ActivePlaylistSession,
    exclusiveIndex: number,
  ) => {
    const limit = Math.min(exclusiveIndex, session.tracks.length);
    for (let i = 0; i < limit; i += 1) {
      safeDeleteTrack(session.tracks[i]!);
    }
  };

  const pendingDurationMsFor = (
    turnId: string,
    sampleRateHz: number,
  ): number => {
    let totalBytes = 0;
    for (const item of pendingQueue) {
      if (item.turnId !== turnId || item.sampleRateHz !== sampleRateHz) {
        break;
      }
      totalBytes += item.pcmBytes.byteLength;
    }
    return pcmDurationMs(totalBytes, sampleRateHz);
  };

  // A chunk of a later sentence means the head's sentence is fully buffered and
  // the next one is already streaming in, so waiting longer adds delay, not safety.
  const hasCompleteFirstSentence = (head: QueuedPcmChunk): boolean => {
    if (head.sentenceIndex === undefined) return false;
    for (const item of pendingQueue) {
      if (item.turnId !== head.turnId || item.sampleRateHz !== head.sampleRateHz) {
        break;
      }
      if (item.sentenceIndex !== undefined && item.sentenceIndex > head.sentenceIndex) {
        return true;
      }
    }
    return false;
  };

  const estimatedRemainingMs = (session: ActivePlaylistSession): number => {
    const elapsedOnCurrent = Math.max(0, now() - session.currentTrackStartedAtMs);
    let totalRemaining = 0;
    for (let i = session.currentTrackIndex; i < session.tracks.length; i += 1) {
      totalRemaining += session.tracks[i]!.durationMs;
    }
    return Math.max(0, totalRemaining - elapsedOnCurrent);
  };

  const drainPendingBatch = (
    expectedTurnId?: string,
    expectedSampleRateHz?: number,
  ): {
    turnId: string;
    sampleRateHz: number;
    track: QueuedTrackFile;
    onFirstAudioStarted: () => void;
    onDrained: (turnId: string) => void;
  } | null => {
    const head = pendingQueue[0];
    if (!head) return null;
    if (
      expectedTurnId !== undefined &&
      (head.turnId !== expectedTurnId ||
        head.sampleRateHz !== expectedSampleRateHz)
    ) {
      return null;
    }

    const first = pendingQueue.shift()!;
    const turnId = first.turnId;
    const sampleRateHz = first.sampleRateHz;
    const chunks: Uint8Array[] = [first.pcmBytes];
    let latestOnDrained = first.onDrained;

    while (
      pendingQueue.length > 0 &&
      pendingQueue[0]!.turnId === turnId &&
      pendingQueue[0]!.sampleRateHz === sampleRateHz
    ) {
      const next = pendingQueue.shift()!;
      chunks.push(next.pcmBytes);
      latestOnDrained = next.onDrained;
    }

    const mergedPcm = concatUint8Arrays(chunks);
    const smoothedPcm = applyBoundaryFades(mergedPcm, sampleRateHz, fadeMs);
    const wavBytes = encodePcm16MonoWav(smoothedPcm, sampleRateHz);
    const durationMs = pcmDurationMs(smoothedPcm.byteLength, sampleRateHz);

    segmentFileSeq += 1;
    const wavFile = createTempWavFile(segmentFileSeq);
    try {
      wavFile.write(wavBytes);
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
      track: { wavFile, durationMs, deleted: false },
      onFirstAudioStarted: first.onFirstAudioStarted,
      onDrained: latestOnDrained,
    };
  };

  const extendSafetyTimer = (
    session: ActivePlaylistSession,
    addedDurationMs: number,
  ) => {
    if (session.safetyTimer !== null) {
      clearTimeout(session.safetyTimer);
      session.safetyTimer = null;
    }
    const currentMs = now();
    const baseMs = Math.max(currentMs, session.safetyDeadlineMs);
    session.safetyDeadlineMs =
      baseMs + Math.max(80, Math.ceil(addedDurationMs)) + SAFETY_TIMEOUT_MARGIN_MS;
    const delayMs = Math.max(200, session.safetyDeadlineMs - currentMs);
    session.safetyTimer = setTimeout(() => {
      handleSessionFinished(session, session.tracks.length);
    }, delayMs);
  };

  const teardownSession = (
    session: ActivePlaylistSession,
    deleteUpToTrackCount: number,
  ) => {
    if (session.safetyTimer !== null) {
      clearTimeout(session.safetyTimer);
      session.safetyTimer = null;
    }
    try {
      session.statusSub.remove();
    } catch {
      // Ignore cleanup errors
    }
    try {
      session.trackSub.remove();
    } catch {
      // Ignore cleanup errors
    }
    try {
      session.playlist.pause();
      session.playlist.clear();
      session.playlist.destroy();
    } catch {
      // Ignore cleanup errors
    }
    deleteTracksBefore(session, deleteUpToTrackCount);
  };

  const startPlaylistSession = (params: {
    turnId: string;
    sampleRateHz: number;
    initialTracks: QueuedTrackFile[];
    onFirstAudioStarted: () => void;
    onDrained: (turnId: string) => void;
  }) => {
    const runGeneration = generation;
    const {
      turnId,
      sampleRateHz,
      initialTracks,
      onFirstAudioStarted,
      onDrained,
    } = params;

    let playlist: AudioPlaylistLike;
    try {
      playlist = createPlaylist(
        initialTracks.map((t) => ({ uri: t.wavFile.uri })),
      );
    } catch {
      for (const track of initialTracks) {
        safeDeleteTrack(track);
      }
      if (!startedTurns.has(turnId)) {
        startedTurns.add(turnId);
        onFirstAudioStarted();
      }
      if (!pendingQueue.some((item) => item.turnId === turnId)) {
        startedTurns.delete(turnId);
        onDrained(turnId);
      }
      return;
    }

    const totalInitialDurationMs = initialTracks.reduce(
      (sum, t) => sum + t.durationMs,
      0,
    );

    const session: ActivePlaylistSession = {
      generation: runGeneration,
      turnId,
      sampleRateHz,
      playlist,
      tracks: [...initialTracks],
      currentTrackIndex: 0,
      currentTrackStartedAtMs: now(),
      onFirstAudioStarted,
      latestOnDrained: onDrained,
      statusSub: { remove() {} },
      trackSub: { remove() {} },
      safetyTimer: null,
      safetyDeadlineMs: now(),
    };

    session.trackSub = playlist.addListener("trackChanged", (data) => {
      if (activeSession !== session || generation !== runGeneration) return;
      if (typeof data.currentIndex === "number" && data.currentIndex >= 0) {
        session.currentTrackIndex = data.currentIndex;
        session.currentTrackStartedAtMs = now();
        deleteTracksBefore(session, data.currentIndex);
      }
    });

    session.statusSub = playlist.addListener("playlistStatusUpdate", (status) => {
      if (activeSession !== session || generation !== runGeneration) return;
      if (status.didJustFinish) {
        // If JS appended a new track right as the previous last track finished on native,
        // status.trackCount reflects the count at the moment native finished (< tracks.length).
        const finishedTrackCount =
          typeof status.trackCount === "number" &&
          status.trackCount > 0 &&
          status.trackCount <= session.tracks.length
            ? status.trackCount
            : session.tracks.length;
        handleSessionFinished(session, finishedTrackCount);
      }
    });

    activeSession = session;
    extendSafetyTimer(session, totalInitialDurationMs);

    if (!startedTurns.has(turnId)) {
      startedTurns.add(turnId);
      onFirstAudioStarted();
    }

    try {
      playlist.play();
    } catch {
      handleSessionFinished(session, session.tracks.length);
    }
  };

  const handleSessionFinished = (
    session: ActivePlaylistSession,
    finishedTrackCount: number,
  ) => {
    if (activeSession !== session || generation !== session.generation) {
      return;
    }
    clearAppendTimer();
    activeSession = null;

    const unplayedTracks = session.tracks.slice(finishedTrackCount);
    teardownSession(session, finishedTrackCount);

    // Case 1: Native finished right as JS was appending new track(s) — resume seamlessly
    // on a fresh playlist with the unplayed track files (plus any newly arrived PCM).
    if (unplayedTracks.length > 0) {
      try {
        const extra = drainPendingBatch(session.turnId, session.sampleRateHz);
        if (extra) {
          unplayedTracks.push(extra.track);
          session.latestOnDrained = extra.onDrained;
        }
      } catch {
        // Keep playing already-written unplayedTracks even if extra write fails
      }
      startPlaylistSession({
        turnId: session.turnId,
        sampleRateHz: session.sampleRateHz,
        initialTracks: unplayedTracks,
        onFirstAudioStarted: session.onFirstAudioStarted,
        onDrained: session.latestOnDrained,
      });
      return;
    }

    // Case 2: More PCM for the same turn arrived while finishing -> start immediately
    if (
      pendingQueue.length > 0 &&
      pendingQueue[0]!.turnId === session.turnId
    ) {
      startFromPendingQueue();
      return;
    }

    // Case 3: Turn has no buffered audio left
    startedTurns.delete(session.turnId);
    completedTurns.delete(session.turnId);
    session.latestOnDrained(session.turnId);

    // Case 4: A subsequent turn is already queued -> start it
    if (pendingQueue.length > 0) {
      scheduleOrStartInitial();
    }
  };

  const startFromPendingQueue = () => {
    clearInitialTimer();
    if (activeSession !== null || pendingQueue.length === 0) return;

    const head = pendingQueue[0]!;
    let batch: ReturnType<typeof drainPendingBatch>;
    try {
      batch = drainPendingBatch();
    } catch {
      if (!startedTurns.has(head.turnId)) {
        startedTurns.add(head.turnId);
        head.onFirstAudioStarted();
      }
      return;
    }
    if (!batch) return;

    startPlaylistSession({
      turnId: batch.turnId,
      sampleRateHz: batch.sampleRateHz,
      initialTracks: [batch.track],
      onFirstAudioStarted: batch.onFirstAudioStarted,
      onDrained: batch.onDrained,
    });
  };

  const flushPendingToActivePlaylist = () => {
    clearAppendTimer();
    const session = activeSession;
    if (!session || pendingQueue.length === 0) return;

    let batch: ReturnType<typeof drainPendingBatch>;
    try {
      batch = drainPendingBatch(session.turnId, session.sampleRateHz);
    } catch {
      return;
    }
    if (!batch) return;

    session.tracks.push(batch.track);
    session.latestOnDrained = batch.onDrained;
    extendSafetyTimer(session, batch.track.durationMs);

    try {
      session.playlist.add({ uri: batch.track.wavFile.uri });
    } catch {
      // Remove the failed track so it won't block completion
      session.tracks.pop();
      safeDeleteTrack(batch.track);
    }
  };

  const scheduleOrStartInitial = () => {
    const head = pendingQueue[0];
    if (!head || activeSession !== null) return;

    const bufferedMs = pendingDurationMsFor(head.turnId, head.sampleRateHz);
    if (
      initialCoalesceTimeoutMs <= 0 ||
      bufferedMs >= initialBufferMs ||
      completedTurns.has(head.turnId) ||
      hasCompleteFirstSentence(head)
    ) {
      clearInitialTimer();
      startFromPendingQueue();
      return;
    }

    if (initialTimer === null) {
      initialTimer = setTimeout(() => {
        initialTimer = null;
        startFromPendingQueue();
      }, initialCoalesceTimeoutMs);
    }
  };

  const scheduleOrAppendToActive = () => {
    const session = activeSession;
    if (!session) return;
    const head = pendingQueue[0];
    if (
      !head ||
      head.turnId !== session.turnId ||
      head.sampleRateHz !== session.sampleRateHz
    ) {
      return;
    }

    const pendingMs = pendingDurationMsFor(session.turnId, session.sampleRateHz);
    const remainingMs = estimatedRemainingMs(session);

    if (
      appendCoalesceTimeoutMs <= 0 ||
      pendingMs >= appendBatchMs ||
      remainingMs <= appendLowWaterMs
    ) {
      flushPendingToActivePlaylist();
      return;
    }

    if (appendTimer === null) {
      // Never wait longer than the time until we hit the low-water mark
      const delayMs = Math.max(
        10,
        Math.min(
          appendCoalesceTimeoutMs,
          Math.floor(remainingMs - appendLowWaterMs),
        ),
      );
      appendTimer = setTimeout(() => {
        appendTimer = null;
        flushPendingToActivePlaylist();
      }, delayMs);
    }
  };

  return {
    enqueueChunk(input) {
      const pcmBytes = base64ToBytes(input.pcmBase64);
      if (pcmBytes.byteLength === 0) return;

      pendingQueue.push({
        turnId: input.turnId,
        sentenceIndex: input.sentenceIndex,
        pcmBytes,
        sampleRateHz: input.sampleRateHz,
        onFirstAudioStarted: input.onFirstAudioStarted,
        onDrained: input.onDrained,
      });

      if (activeSession !== null) {
        scheduleOrAppendToActive();
      } else {
        scheduleOrStartInitial();
      }
    },

    markTurnAudioComplete(turnId) {
      const session = activeSession;
      const hasPending = pendingQueue.some((item) => item.turnId === turnId);
      if (!hasPending && session?.turnId !== turnId) return;
      completedTurns.add(turnId);
      if (!hasPending) return;

      // All of this turn's audio is here, so nothing is gained by waiting:
      // hand it to the native queue now instead of after the buffer timers.
      if (session?.turnId === turnId) {
        flushPendingToActivePlaylist();
      } else if (session === null && pendingQueue[0]!.turnId === turnId) {
        startFromPendingQueue();
      }
    },

    stopAll() {
      generation += 1;
      clearInitialTimer();
      clearAppendTimer();
      pendingQueue.length = 0;
      startedTurns.clear();
      completedTurns.clear();
      if (activeSession !== null) {
        const stale = activeSession;
        activeSession = null;
        teardownSession(stale, stale.tracks.length);
      }
    },
  };
}

/**
 * Applies a short linear fade-in and fade-out at the edges of a 16-bit signed
 * little-endian PCM segment to eliminate audible DC-step clicks at track boundaries.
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
