/** The browser version of the recorder: the computer's microphone as 16 kHz mono PCM. */
import { bytesToBase64 } from "@speechcoach/protocol";
import type { StreamingAudioRecorder } from "../session/createConversationController";
import { pcm16MicLevel } from "./micLevel";

const SAMPLE_RATE_HZ = 16_000;
/** 100 ms per chunk, like the phone's native stream. */
const CHUNK_SAMPLES = SAMPLE_RATE_HZ / 10;
/** Keeps the last syllable from being cut off. */
const TRAILING_CAPTURE_MS = 250;

const CAPTURE_WORKLET = `
registerProcessor("pcm-capture", class extends AudioWorkletProcessor {
  constructor() { super(); this.chunk = new Int16Array(${CHUNK_SAMPLES}); this.length = 0; }
  process([input]) {
    for (const sample of input[0] ?? []) {
      this.chunk[this.length++] = Math.max(-1, Math.min(1, sample)) * 32767;
      if (this.length === this.chunk.length) {
        this.port.postMessage(this.chunk.slice());
        this.length = 0;
      }
    }
    return true;
  }
});`;

export function createNativeStreamingRecorder(): StreamingAudioRecorder {
  let release: (() => void) | null = null;

  return {
    sampleRateHz: SAMPLE_RATE_HZ,

    async start(onChunk, onLevel) {
      release?.();
      release = null;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        });
      } catch (error) {
        throw new Error(
          error instanceof DOMException && error.name === "NotAllowedError"
            ? "需要麥克風權限才能開始口說練習。"
            : "無法啟用麥克風，請確認裝置的音訊設定後再試一次。",
        );
      }
      const stopTracks = () => stream.getTracks().forEach((track) => track.stop());
      let context: AudioContext | null = null;
      try {
        context = new AudioContext({ sampleRate: SAMPLE_RATE_HZ });
        const moduleUrl = URL.createObjectURL(
          new Blob([CAPTURE_WORKLET], { type: "text/javascript" }),
        );
        await context.audioWorklet.addModule(moduleUrl);
        URL.revokeObjectURL(moduleUrl);
        const capture = new AudioWorkletNode(context, "pcm-capture", { numberOfOutputs: 0 });
        capture.port.onmessage = ({ data }: MessageEvent<Int16Array>) => {
          const bytes = new Uint8Array(data.buffer);
          onLevel?.(pcm16MicLevel(bytes));
          onChunk(bytesToBase64(bytes));
        };
        context.createMediaStreamSource(stream).connect(capture);
        await context.resume();
      } catch {
        stopTracks();
        void context?.close();
        throw new Error("無法啟用麥克風，請確認裝置的音訊設定後再試一次。");
      }
      const active = context;
      release = () => {
        stopTracks();
        void active.close();
      };
    },

    async stop() {
      const releaseNow = release;
      if (!releaseNow) return;
      release = null;
      await new Promise((resolve) => setTimeout(resolve, TRAILING_CAPTURE_MS));
      releaseNow();
    },
  };
}
