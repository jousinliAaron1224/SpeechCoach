import {
  base64ToBytes,
  bytesToBase64,
  encodePcm16MonoWav,
} from "@speechcoach/protocol";
import { createAudioPlayer, PLAYBACK_STATUS_UPDATE } from "expo-audio";
import * as FileSystem from "expo-file-system";
import type { StreamingAudioPlayer } from "../session/createConversationController";

interface QueuedPcmSegment {
  turnId: string;
  pcmBytes: Uint8Array;
  sampleRateHz: number;
  onFirstAudioStarted: () => void;
  onDrained: (turnId: string) => void;
}

export function createStreamingAudioPlayer(): StreamingAudioPlayer {
  const queue: QueuedPcmSegment[] = [];
  const startedTurns = new Set<string>();
  let isPlaying = false;
  let activePlayerCleanup: (() => void) | null = null;
  let segmentFileSeq = 0;

  const pumpQueue = async () => {
    if (isPlaying || queue.length === 0) return;
    isPlaying = true;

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
    const wavBytes = encodePcm16MonoWav(mergedPcm, sampleRateHz);
    const wavBase64 = bytesToBase64(wavBytes);

    segmentFileSeq += 1;
    const cacheDir = FileSystem.cacheDirectory ?? "";
    const fileUri = `${cacheDir}sc-tts-${Date.now()}-${segmentFileSeq}.wav`;

    try {
      if (cacheDir.length > 0) {
        await FileSystem.writeAsStringAsync(fileUri, wavBase64, {
          encoding: FileSystem.EncodingType.Base64,
        });
      }

      const sourceUri =
        cacheDir.length > 0 ? fileUri : `data:audio/wav;base64,${wavBase64}`;
      const player = createAudioPlayer({ uri: sourceUri }, 40);

      if (!startedTurns.has(turnId)) {
        startedTurns.add(turnId);
        first.onFirstAudioStarted();
      }

      await new Promise<void>((resolve) => {
        const approxDurationMs = Math.max(
          80,
          Math.ceil((mergedPcm.byteLength / 2 / sampleRateHz) * 1000) + 120,
        );
        const safetyTimer = setTimeout(() => {
          finish();
        }, approxDurationMs + 800);

        let settled = false;
        const subscription = player.addListener(
          PLAYBACK_STATUS_UPDATE,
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
        first.onFirstAudioStarted();
      }
    } finally {
      if (cacheDir.length > 0) {
        void FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
      }
    }

    isPlaying = false;

    const hasMoreForTurn = queue.some((item) => item.turnId === turnId);
    if (!hasMoreForTurn) {
      startedTurns.delete(turnId);
      latestOnDrained(turnId);
    }

    if (queue.length > 0) {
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
      void pumpQueue();
    },

    stopAll() {
      queue.length = 0;
      startedTurns.clear();
      activePlayerCleanup?.();
      activePlayerCleanup = null;
      isPlaying = false;
    },
  };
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
