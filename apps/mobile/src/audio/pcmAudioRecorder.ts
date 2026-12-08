import {
  base64ToBytes,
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
import { decibelsToMicLevel, pcm16MicLevel } from "./micLevel";

const TARGET_SAMPLE_RATE_HZ = 16_000 as const;
const FLUSH_CHUNK_BYTES = 16_000; // ~0.5s of 16kHz 16-bit mono PCM per WebSocket frame
/** How often the native stream delivers audio, and so how often the level meter moves. */
const NATIVE_STREAM_INTERVAL_MS = 100;
/** The fallback recorder has no audio stream; its built-in meter is read this often instead. */
const FALLBACK_METER_INTERVAL_MS = 100;
/**
 * Keep capturing briefly after finger-up so the user's final syllable and the OS
 * hardware input buffer aren't clipped off when stopping the recorder.
 */
const TRAILING_CAPTURE_MS = 250;

/** Shown as is to the user, so every failure to start ends in one of these plain messages. */
const MIC_UNAVAILABLE_MESSAGE = "無法啟用麥克風，請確認裝置的音訊設定後再試一次。";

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
  let fallbackMeterTimer: ReturnType<typeof setInterval> | null = null;
  let permissionCached = false;

  const stopFallbackMeter = () => {
    if (fallbackMeterTimer !== null) {
      clearInterval(fallbackMeterTimer);
      fallbackMeterTimer = null;
    }
  };

  return {
    sampleRateHz: TARGET_SAMPLE_RATE_HZ,

    async start(onChunk, onLevel) {
      if (!permissionCached) {
        let permissionGranted: boolean;
        try {
          permissionGranted = (await requestRecordingPermissionsAsync()).granted;
        } catch {
          throw new Error(MIC_UNAVAILABLE_MESSAGE);
        }
        if (!permissionGranted) {
          throw new Error("需要麥克風權限才能開始口說練習。");
        }
        permissionCached = true;
      }

      try {
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
      } catch {
        throw new Error(MIC_UNAVAILABLE_MESSAGE);
      }

      const nativeModule =
        requireOptionalNativeModule<NativeExpoAudioStreamModule>("AudioStudio") ??
        requireOptionalNativeModule<NativeExpoAudioStreamModule>("ExpoAudioStream");

      if (nativeModule) {
        const emitter = new LegacyEventEmitter(nativeModule);
        subscription?.remove();
        subscription = emitter.addListener(
          "AudioData",
          (event: NativeAudioDataEvent) => {
            if (typeof event.encoded !== "string" || event.encoded.length === 0) {
              return;
            }
            if (onLevel) {
              // Measured on each native buffer as it arrives, so the halo follows the
              // voice within a tenth of a second whatever happens to the audio afterwards.
              try {
                onLevel(pcm16MicLevel(base64ToBytes(event.encoded)));
              } catch {
                // The meter is decoration; it must never get in the way of the audio
              }
            }
            onChunk(event.encoded);
          },
        );

        try {
          await nativeModule.startRecording({
            sampleRate: TARGET_SAMPLE_RATE_HZ,
            channels: 1,
            encoding: "pcm_16bit",
            interval: NATIVE_STREAM_INTERVAL_MS,
            output: {
              primary: { enabled: false },
            },
          });
          activeNativeModule = nativeModule;
          return;
        } catch {
          subscription.remove();
          subscription = null;
          throw new Error(MIC_UNAVAILABLE_MESSAGE);
        }
      }

      // Expo Go built-in fallback: capture real 16kHz 16-bit mono LPCM microphone audio via expo-audio
      const recorder = new AudioModule.AudioRecorder({
        extension: ".wav",
        sampleRate: TARGET_SAMPLE_RATE_HZ,
        numberOfChannels: 1,
        bitRate: TARGET_SAMPLE_RATE_HZ * 16,
        // The audio itself is only read once recording stops, so the live level comes
        // from the recorder's own meter (decibels below full scale on iOS and Android).
        isMeteringEnabled: onLevel !== undefined,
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

      if (onLevel) {
        stopFallbackMeter();
        fallbackMeterTimer = setInterval(() => {
          try {
            const decibels = recorder.getStatus().metering;
            if (typeof decibels === "number") {
              onLevel(decibelsToMicLevel(decibels));
            }
          } catch {
            // No reading this time; the halo simply rests until the next one
          }
        }, FALLBACK_METER_INTERVAL_MS);
      }
    },

    async stop() {
      stopFallbackMeter();

      if (activeNativeModule || activeExpoRecorder) {
        await new Promise<void>((resolve) =>
          setTimeout(resolve, TRAILING_CAPTURE_MS),
        );
      }

      if (activeNativeModule) {
        const mod = activeNativeModule;
        activeNativeModule = null;
        // Stop native recording BEFORE removing the listener so the final flushed
        // audio buffer is still delivered to onChunk.
        await mod.stopRecording().catch(() => {});
      }

      subscription?.remove();
      subscription = null;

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
