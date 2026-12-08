import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import type { ClipPlayer } from "./savedExpressionsStore";

/** Plays one saved sentence at a time from its cached audio link. */
export function createExpoClipPlayer(): ClipPlayer {
  let current: { player: AudioPlayer; subscription: { remove(): void } } | null = null;

  const release = () => {
    const active = current;
    if (!active) return;
    current = null;
    active.subscription.remove();
    try {
      active.player.pause();
    } catch {
      // Already stopped
    }
    active.player.remove();
  };

  return {
    play(uri, onFinished) {
      release();
      // Heard even with the ring switch on silent, like the conversation itself
      void setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
      const player = createAudioPlayer({ uri });
      const subscription = player.addListener("playbackStatusUpdate", (status) => {
        if (!status.didJustFinish || current?.player !== player) return;
        release();
        onFinished();
      });
      current = { player, subscription };
      player.play();
    },
    stop: release,
  };
}
