import {
  bytesToBase64,
  stripWavHeaderIfPresent,
} from "@speechcoach/protocol";
import {
  AudioModule,
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  type AudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import {
  type EventSubscription,
  LegacyEventEmitter,
  requireOptionalNativeModule,
} from "expo-modules-core";
import type { StreamingAudioRecorder } from "../session/createConversationController";

const TARGET_SAMPLE_RATE_HZ = 16_000 as const;
const FLUSH_CHUNK_BYTES = 16_000; // ~0.5s of 16kHz 16-bit mono PCM per WebSocket frame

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
  let activeNativeModule: NativeExpoAudioStreamModule | null = null;
  let activeExpoRecorder: AudioRecorder | null = null;
  let activeOnChunk: ((pcmBase64: string) => void) | null = null;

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

      if (nativeModule) {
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
          return;
        } catch {
          subscription.remove();
          subscription = null;
          throw new Error("無法啟用麥克風錄音串流，請確認裝置音訊設定後再試一次。");
        }
      }

      // Expo Go built-in fallback: capture real 16kHz 16-bit mono LPCM microphone audio via expo-audio
      const recorder = new AudioModule.AudioRecorder({
        extension: ".wav",
        sampleRate: TARGET_SAMPLE_RATE_HZ,
        numberOfChannels: 1,
        bitRate: TARGET_SAMPLE_RATE_HZ * 16,
        ios: {
          outputFormat: IOSOutputFormat.LINEARPCM,
          audioQuality: AudioQuality.HIGH,
          linearPCMBitDepth: 16,
          linearPCMIsBigEndian: false,
          linearPCMIsFloat: false,
        },
        android: {
          outputFormat: "default",
          audioEncoder: "default",
        },
      });

      try {
        await recorder.prepareToRecordAsync();
        recorder.record();
        activeExpoRecorder = recorder;
        activeOnChunk = onChunk;
      } catch {
        throw new Error("無法啟用手機麥克風錄音，請再試一次。");
      }
    },

    async stop() {
      subscription?.remove();
      subscription = null;

      if (activeNativeModule) {
        const mod = activeNativeModule;
        activeNativeModule = null;
        await mod.stopRecording().catch(() => {});
      }

      if (activeExpoRecorder) {
        const recorder = activeExpoRecorder;
        const onChunk = activeOnChunk;
        activeExpoRecorder = null;
        activeOnChunk = null;

        try {
          await recorder.stop();
          const uri = recorder.uri;
          if (uri && onChunk) {
            const recordedFile = new File(uri);
            const rawBytes = recordedFile.bytesSync();
            const pcmBytes = stripWavHeaderIfPresent(rawBytes);
            for (
              let offset = 0;
              offset < pcmBytes.byteLength;
              offset += FLUSH_CHUNK_BYTES
            ) {
              const slice = pcmBytes.subarray(
                offset,
                Math.min(offset + FLUSH_CHUNK_BYTES, pcmBytes.byteLength),
              );
              if (slice.byteLength > 0) {
                onChunk(bytesToBase64(slice));
              }
            }
            if (recordedFile.exists) {
              recordedFile.delete();
            }
          }
        } catch {
          // Allow turn to continue cleanly even if temp file read/delete fails
        }
      }

      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
    },
  };
}
