import type {
  LlmProvider,
  SttProvider,
  TtsAudioChunk,
  TtsProvider,
  VoiceProviders,
} from "./types.js";
import {
  REWRITE_SYSTEM_PROMPT,
  TRANSLATION_SYSTEM_PROMPT,
} from "../pipeline/bubbleAssist.js";
import { RESCUE_SYSTEM_PROMPT } from "../pipeline/chineseRescue.js";
import { mockScenarioReply } from "./mockScenarioReplies.js";

const SAMPLE_USER_UTTERANCES = [
  "Hi, I want to practice giving a concise sprint update to my global team.",
  "Yesterday we resolved the payment API latency spike, and today we are rolling out the fix.",
  "Could you ask me a follow-up question like an engineering manager would?",
  // Every 4th mock utterance switches to Chinese so the rescue flow can be tried offline
  "I think we should… 那個，延後一個禮拜上線要怎麼說？",
];

const SAMPLE_RESCUE_OUTPUT = [
  "[casual] I think we should push the launch back by a week. ||| 我覺得上線應該延後一週",
  "[formal] Could we postpone the release by one more week? ||| 我們可以再延後一週發布嗎",
  "[formal] I would suggest delaying the rollout slightly. ||| 我建議稍微延後上線",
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

/** Canned bubble translations, in the same order as SAMPLE_COACH_REPLIES. */
const SAMPLE_REPLY_TRANSLATIONS = [
  "這個主題很棒！說說你的團隊昨天完成了什麼，也可以提到需要協助的卡關事項。",
  "說得很清楚！修正之後延遲降低了多少？上線有沒有需要提醒大家的風險？",
  "沒問題！如果利害關係人問這會不會影響週五的發布日期，你會怎麼讓他們安心？",
];
const FALLBACK_REPLY_TRANSLATION = "聽起來很不錯，可以再多說一點嗎？";

/** Canned dual-register rewrites, in the same order as SAMPLE_USER_UTTERANCES. */
const SAMPLE_REWRITE_OUTPUTS = [
  [
    "[formal] I would like to practise delivering a concise sprint update to our global team. ||| 對主管或跨國團隊說明來意時的禮貌說法",
    "[casual] I want to get better at giving quick sprint updates to the team. ||| 和同事聊天時的輕鬆說法",
  ],
  [
    "[formal] We resolved the payment API latency issue yesterday and are deploying the fix today. ||| 正式進度報告時的說法",
    "[casual] We sorted out the payment API slowdown yesterday, and the fix goes out today. ||| 站會上跟同事更新進度的口吻",
  ],
  [
    "[formal] Would you mind asking me a follow-up question, as an engineering manager would? ||| 客氣地請對方幫忙時使用",
    "[casual] Can you throw me a follow-up question like an engineering manager would? ||| 和熟悉的同事練習時的說法",
  ],
  [
    "[formal] I would suggest postponing the launch by one week. ||| 向主管或客戶提出建議時的說法",
    "[casual] I think we should push the launch back a week. ||| 和同事討論時的直接說法",
  ],
].map((lines) => lines.join("\n"));
const FALLBACK_REWRITE_OUTPUT = [
  "[formal] I would like to share a quick update with you. ||| 對主管或客戶開場時的禮貌說法",
  "[casual] Let me give you a quick update. ||| 和同事開場時的輕鬆說法",
].join("\n");

function pickCannedAssistOutput(systemPrompt: string, request: string): string | null {
  if (systemPrompt === TRANSLATION_SYSTEM_PROMPT) {
    const replyIdx = SAMPLE_COACH_REPLIES.findIndex(
      (parts) => parts.join("").trim() === request.trim(),
    );
    return SAMPLE_REPLY_TRANSLATIONS[replyIdx] ?? FALLBACK_REPLY_TRANSLATION;
  }
  if (systemPrompt === REWRITE_SYSTEM_PROMPT) {
    const utteranceIdx = SAMPLE_USER_UTTERANCES.findIndex((utterance) =>
      request.includes(utterance),
    );
    return SAMPLE_REWRITE_OUTPUTS[utteranceIdx] ?? FALLBACK_REWRITE_OUTPUT;
  }
  return null;
}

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
      const scenarioReply = mockScenarioReply(input);
      if (scenarioReply !== null) {
        await sleep(90, input.signal);
        if (!input.signal.aborted) yield scenarioReply;
        return;
      }
      const cannedAssist = pickCannedAssistOutput(
        input.systemPrompt,
        input.messages.at(-1)?.content ?? "",
      );
      if (cannedAssist !== null) {
        await sleep(90, input.signal);
        if (!input.signal.aborted) yield cannedAssist;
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
