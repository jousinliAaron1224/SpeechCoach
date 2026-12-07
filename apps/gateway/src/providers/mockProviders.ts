import type {
  LlmProvider,
  SttProvider,
  TtsAudioChunk,
  TtsProvider,
  VoiceProviders,
} from "./types.js";
import { RESCUE_SYSTEM_PROMPT } from "../pipeline/chineseRescue.js";

const SAMPLE_USER_UTTERANCES = [
  "Hi, I want to practice giving a concise sprint update to my global team.",
  "Yesterday we resolved the payment API latency spike, and today we are rolling out the fix.",
  "Could you ask me a follow-up question like an engineering manager would?",
  // Every 4th mock utterance switches to Chinese so the rescue flow can be tried offline
  "I think we should… 那個，延後一個禮拜上線要怎麼說？",
];

const SAMPLE_RESCUE_OUTPUT = [
  "I think we should push the launch back by a week. ||| 我認為上線應該延後一週",
  "Could we delay the release for one more week? ||| 我們可以再延後一週發布嗎",
  "I'd suggest postponing the rollout a little. ||| 我建議稍微延後上線",
].join("\n");

const SAMPLE_COACH_REPLIES = [
  [
    "That's a strong topic! ",
    "Go ahead and share what your team shipped yesterday, ",
    "and mention any blocker you need help with.",
  ],
  [
    "Nice and clear! ",
    "How much did latency drop after the fix, ",
    "and is there any rollout risk we should flag?",
  ],
  [
    "Sure thing! ",
    "If a stakeholder asks whether this impacts Friday's release date, ",
    "how would you reassure them?",
  ],
];

export function createMockVoiceProviders(): VoiceProviders {
  let turnCounter = 0;

  const stt: SttProvider = {
    async openStream(options) {
      const idx = turnCounter % SAMPLE_USER_UTTERANCES.length;
      turnCounter += 1;
      const fullSentence = SAMPLE_USER_UTTERANCES[idx]!;
      const words = fullSentence.split(" ");
      let revealedCount = 0;

      return {
        sendAudio(pcmChunk) {
          if (pcmChunk.byteLength === 0) return;
          revealedCount = Math.min(words.length, revealedCount + 2);
          options.onInterimTranscript(words.slice(0, revealedCount).join(" "));
        },
        async finalize() {
          await sleep(65);
          return fullSentence;
        },
        close() {},
      };
    },
  };

  const llm: LlmProvider = {
    async *streamReply(input) {
      if (input.systemPrompt === RESCUE_SYSTEM_PROMPT) {
        await sleep(110, input.signal);
        if (!input.signal.aborted) yield SAMPLE_RESCUE_OUTPUT;
        return;
      }
      const replyIdx =
        Math.max(0, Math.floor((input.messages.length - 1) / 2)) %
        SAMPLE_COACH_REPLIES.length;
      const parts = SAMPLE_COACH_REPLIES[replyIdx]!;

      await sleep(110, input.signal);
      for (const part of parts) {
        if (input.signal.aborted) break;
        yield part;
        await sleep(55, input.signal);
      }
    },
  };

  const tts: TtsProvider = {
    async *synthesizeStream(input): AsyncIterable<TtsAudioChunk> {
      const sampleRateHz = 24_000;
      await sleep(35, input.signal);
      // Generate two short warm chime/cadence PCM16 chunks (~160ms each) so mobile plays audible audio immediately
      const freqs = [392, 493.88];
      for (let i = 0; i < freqs.length; i += 1) {
        if (input.signal.aborted) break;
        const durationSec = Math.min(0.28, Math.max(0.14, input.text.length * 0.004));
        yield {
          pcmBytes: synthesizeSoftTonePcm16(sampleRateHz, durationSec, freqs[i]!),
          sampleRateHz,
        };
        await sleep(25, input.signal);
      }
    },
  };

  return { stt, llm, tts };
}

function synthesizeSoftTonePcm16(
  sampleRateHz: number,
  durationSec: number,
  frequencyHz: number,
): Uint8Array {
  const sampleCount = Math.floor(sampleRateHz * durationSec);
  const buffer = new ArrayBuffer(sampleCount * 2);
  const view = new DataView(buffer);

  for (let i = 0; i < sampleCount; i += 1) {
    const t = i / sampleRateHz;
    const fadeSamples = Math.min(sampleCount / 4, Math.floor(sampleRateHz * 0.025));
    const envelopeIn = i < fadeSamples ? i / fadeSamples : 1;
    const envelopeOut =
      i > sampleCount - fadeSamples ? (sampleCount - i) / fadeSamples : 1;
    const amplitude = 0.16 * envelopeIn * envelopeOut;
    const sample = Math.sin(2 * Math.PI * frequencyHz * t) * amplitude;
    const int16 = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
    view.setInt16(i * 2, int16, true);
  }

  return new Uint8Array(buffer);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}
