import { createDeepgramNova3SttProvider } from "./deepgramStt.js";
import { createInworldRealtimeTtsProvider } from "./inworldTts.js";
import { createMockVoiceProviders } from "./mockProviders.js";
import {
  createGeminiFlashLlmProvider,
  createOpenAiStreamingLlmProvider,
  resolveOpenAiBaseUrl,
} from "./streamingLlm.js";
import type { LlmProvider, SttProvider, VoiceProviders } from "./types.js";
import { createWhisperSttProvider } from "./whisperStt.js";

export interface ResolvedGatewayProviders {
  providerMode: "live" | "mock";
  providers: VoiceProviders;
  voiceId: string;
  sttProvider: "mock" | "whisper" | "deepgram";
}

function isGroqOpenAiBaseUrl(baseUrl: string | undefined): boolean {
  return Boolean(baseUrl && /groq\.com/i.test(baseUrl));
}

export function createProvidersFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedGatewayProviders {
  const requestedMode = env.AI_PROVIDER_MODE?.toLowerCase();
  const deepgramKey = env.DEEPGRAM_API_KEY?.trim();
  const geminiKey = env.GEMINI_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const whisperKey = env.WHISPER_API_KEY?.trim() || openaiKey;
  const whisperBaseUrl = env.WHISPER_BASE_URL?.trim() || env.OPENAI_BASE_URL?.trim();
  const inworldKey = env.INWORLD_API_KEY?.trim();
  const voiceId = env.INWORLD_VOICE_ID?.trim() || "Ashley";
  const preferredStt = env.STT_PROVIDER?.trim().toLowerCase();

  const useWhisperStt =
    preferredStt === "whisper" ||
    preferredStt === "groq" ||
    (!preferredStt && Boolean(whisperKey) && isGroqOpenAiBaseUrl(whisperBaseUrl));

  const hasSttKey = useWhisperStt ? Boolean(whisperKey) : Boolean(deepgramKey);
  const hasAllLiveKeys = Boolean(
    hasSttKey && (geminiKey || openaiKey) && inworldKey,
  );

  if (requestedMode === "mock" || (!requestedMode && !hasAllLiveKeys)) {
    return {
      providerMode: "mock",
      providers: createMockVoiceProviders(),
      voiceId,
      sttProvider: "mock",
    };
  }

  let stt: SttProvider;
  let sttProvider: "whisper" | "deepgram";
  if (useWhisperStt) {
    if (!whisperKey) {
      throw new Error(
        "STT_PROVIDER=whisper requires WHISPER_API_KEY or OPENAI_API_KEY.",
      );
    }
    const resolvedWhisperBase = resolveOpenAiBaseUrl(whisperBaseUrl);
    const defaultModel = isGroqOpenAiBaseUrl(resolvedWhisperBase)
      ? "whisper-large-v3-turbo"
      : "whisper-1";
    stt = createWhisperSttProvider({
      apiKey: whisperKey,
      baseUrl: resolvedWhisperBase,
      model: env.WHISPER_STT_MODEL?.trim() || defaultModel,
    });
    sttProvider = "whisper";
  } else {
    if (!deepgramKey) {
      throw new Error("Missing DEEPGRAM_API_KEY required for live provider mode.");
    }
    stt = createDeepgramNova3SttProvider({
      apiKey: deepgramKey,
    });
    sttProvider = "deepgram";
  }

  if (!geminiKey && !openaiKey) {
    throw new Error(
      "Missing GEMINI_API_KEY or OPENAI_API_KEY required for live provider mode.",
    );
  }
  if (!inworldKey) {
    throw new Error("Missing INWORLD_API_KEY required for live provider mode.");
  }

  const preferredLlm = env.LLM_PROVIDER?.toLowerCase();
  let llm: LlmProvider;
  if (preferredLlm === "openai" || (!geminiKey && openaiKey)) {
    if (!openaiKey) {
      throw new Error("LLM_PROVIDER=openai requires OPENAI_API_KEY.");
    }
    llm = createOpenAiStreamingLlmProvider({
      apiKey: openaiKey,
      model: env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
      baseUrl: env.OPENAI_BASE_URL,
    });
  } else {
    llm = createGeminiFlashLlmProvider({
      apiKey: geminiKey!,
      model: env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    });
  }

  return {
    providerMode: "live",
    voiceId,
    sttProvider,
    providers: {
      stt,
      llm,
      tts: createInworldRealtimeTtsProvider({
        apiKey: inworldKey,
        modelId: env.INWORLD_TTS_MODEL?.trim() || "inworld-tts-2-flash",
        defaultVoiceId: voiceId,
      }),
    },
  };
}
