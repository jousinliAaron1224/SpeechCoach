import { bytesToBase64 } from "@speechcoach/protocol";
import {
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from "expo-audio";
import {
  type EventSubscription,
  LegacyEventEmitter,
  requireOptionalNativeModule,
} from "expo-modules-core";
import type { StreamingAudioRecorder } from "../session/createConversationController";

const TARGET_SAMPLE_RATE_HZ = 16_000 as const;

interface NativeAudioDataEvent {
  encoded?: string;
}

interface NativeExpoAudioStreamModule {
  startObserving?: () => void;
  stopObserving?: () => void;
  startRecording(options: Record<string, unknown>): Promise<unknown>;
  stopRecording(): Promise<unknown>;
}

export function createNativeStreamingRecorder(): StreamingAudioRecorder {
  let subscription: EventSubscription | null = null;
  let expoGoFallbackTimer: ReturnType<typeof setInterval> | null = null;
  let activeNativeModule: NativeExpoAudioStreamModule | null = null;

  const clearFallbackTimer = () => {
    if (expoGoFallbackTimer !== null) {
      clearInterval(expoGoFallbackTimer);
      expoGoFallbackTimer = null;
    }
  };

  return {
    sampleRateHz: TARGET_SAMPLE_RATE_HZ,

    async start(onChunk) {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        throw new Error("需要麥克風權限才能開始口說練習。");
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });

      const nativeModule =
        requireOptionalNativeModule<NativeExpoAudioStreamModule>("AudioStudio") ??
        requireOptionalNativeModule<NativeExpoAudioStreamModule>("ExpoAudioStream");

      if (!nativeModule) {
        // Standard Expo Go runtime lacks custom native modules; emit steady frames for local mock preview
        clearFallbackTimer();
        const silentFrameBase64 = bytesToBase64(new Uint8Array(3200));
        expoGoFallbackTimer = setInterval(() => {
          onChunk(silentFrameBase64);
        }, 120);
        return;
      }

      const emitter = new LegacyEventEmitter(nativeModule);
      subscription?.remove();
      subscription = emitter.addListener(
        "AudioData",
        (event: NativeAudioDataEvent) => {
          if (typeof event.encoded === "string" && event.encoded.length > 0) {
            onChunk(event.encoded);
          }
        },
      );

      try {
        await nativeModule.startRecording({
          sampleRate: TARGET_SAMPLE_RATE_HZ,
          channels: 1,
          encoding: "pcm_16bit",
          interval: 100,
          output: {
            primary: { enabled: false },
          },
        });
        activeNativeModule = nativeModule;
      } catch {
        subscription.remove();
        subscription = null;
        throw new Error("無法啟用麥克風錄音串流，請確認裝置音訊設定後再試一次。");
      }
    },

    async stop() {
      clearFallbackTimer();
      subscription?.remove();
      subscription = null;

      if (activeNativeModule) {
        const mod = activeNativeModule;
        activeNativeModule = null;
        await mod.stopRecording().catch(() => {});
      }

      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
    },
  };
}
