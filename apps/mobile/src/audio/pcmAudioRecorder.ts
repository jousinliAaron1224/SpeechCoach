import { bytesToBase64 } from "@speechcoach/protocol";
import {
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from "expo-audio";
import type {
  AudioDataEvent,
  UseAudioRecorderState,
} from "@siteed/expo-audio-studio";
import type { StreamingAudioRecorder } from "../session/createConversationController.js";

const TARGET_SAMPLE_RATE_HZ = 16_000 as const;

export function createStudioStreamingRecorder(
  getStudioRecorder: () => UseAudioRecorderState,
): StreamingAudioRecorder {
  let fallbackTimer: ReturnType<typeof setInterval> | null = null;
  let usingNativeStream = false;

  const stopFallbackTimer = () => {
    if (fallbackTimer !== null) {
      clearInterval(fallbackTimer);
      fallbackTimer = null;
    }
  };

  return {
    sampleRateHz: TARGET_SAMPLE_RATE_HZ,

    async start(onChunk) {
      const permission = await requestRecordingPermissionsAsync().catch(() => ({
        granted: true,
      }));
      if (!permission.granted) {
        throw new Error("需要麥克風權限才能開始口說練習。");
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      }).catch(() => {});

      try {
        const studio = getStudioRecorder();
        await studio.startRecording({
          sampleRate: TARGET_SAMPLE_RATE_HZ,
          channels: 1,
          encoding: "pcm_16bit",
          interval: 100,
          output: {
            primary: { enabled: false },
          },
          onAudioStream: async (event: AudioDataEvent) => {
            if (typeof event.data === "string") {
              if (event.data.length > 0) {
                onChunk(event.data);
              }
              return;
            }
            if (event.data instanceof Float32Array && event.data.length > 0) {
              onChunk(float32ToPcm16Base64(event.data));
            }
          },
        });
        usingNativeStream = true;
      } catch {
        // Graceful fallback when running inside standard Expo Go without custom native audio studio binary
        usingNativeStream = false;
        stopFallbackTimer();
        const silentFrameBase64 = bytesToBase64(new Uint8Array(3200));
        fallbackTimer = setInterval(() => {
          onChunk(silentFrameBase64);
        }, 120);
      }
    },

    async stop() {
      stopFallbackTimer();
      if (usingNativeStream) {
        usingNativeStream = false;
        await getStudioRecorder()
          .stopRecording()
          .catch(() => {});
      }
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
    },
  };
}

function float32ToPcm16Base64(samples: Float32Array): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, Math.round(int16), true);
  }
  return bytesToBase64(new Uint8Array(buffer));
}
