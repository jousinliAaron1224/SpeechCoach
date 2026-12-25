/** The browser version of the player: chunks are scheduled back to back with Web Audio. */
import { base64ToBytes } from "@speechcoach/protocol";
import type { StreamingAudioPlayer } from "../session/createConversationController";

/** A short wait before a turn counts as finished, for chunks still on their way. */
const DRAIN_GRACE_MS = 200;

interface TurnPlayback {
  playing: Set<AudioBufferSourceNode>;
  onDrained: (turnId: string) => void;
  drainTimer: ReturnType<typeof setTimeout> | null;
}

export function createStreamingAudioPlayer(): StreamingAudioPlayer {
  let context: AudioContext | null = null;
  let playsUntil = 0;
  const turns = new Map<string, TurnPlayback>();

  return {
    enqueueChunk({ turnId, pcmBase64, sampleRateHz, onFirstAudioStarted, onDrained }) {
      const bytes = base64ToBytes(pcmBase64);
      const sampleCount = bytes.byteLength >> 1;
      if (sampleCount === 0) return;
      context ??= new AudioContext();
      void context.resume();

      const buffer = context.createBuffer(1, sampleCount, sampleRateHz);
      const samples = buffer.getChannelData(0);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i < sampleCount; i += 1) {
        samples[i] = view.getInt16(i * 2, true) / 32_768;
      }

      let turn = turns.get(turnId);
      if (!turn) {
        turn = { playing: new Set(), onDrained, drainTimer: null };
        turns.set(turnId, turn);
        setTimeout(() => {
          if (turns.has(turnId)) onFirstAudioStarted();
        }, 0);
      }
      const current = turn;
      current.onDrained = onDrained;
      if (current.drainTimer !== null) clearTimeout(current.drainTimer);
      current.drainTimer = null;

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      current.playing.add(source);
      source.onended = () => {
        current.playing.delete(source);
        if (current.playing.size > 0 || turns.get(turnId) !== current) return;
        current.drainTimer = setTimeout(() => {
          turns.delete(turnId);
          current.onDrained(turnId);
        }, DRAIN_GRACE_MS);
      };
      playsUntil = Math.max(playsUntil, context.currentTime);
      source.start(playsUntil);
      playsUntil += buffer.duration;
    },

    stopAll() {
      const stopped = [...turns.values()];
      turns.clear();
      playsUntil = 0;
      for (const turn of stopped) {
        if (turn.drainTimer !== null) clearTimeout(turn.drainTimer);
        for (const source of turn.playing) source.stop();
      }
    },
  };
}
