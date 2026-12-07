import { createDeepgramNova3SttProvider } from "./deepgramStt.js";
import { createInworldRealtimeTtsProvider } from "./inworldTts.js";
import { createMockVoiceProviders } from "./mockProviders.js";
import {
  createGeminiFlashLlmProvider,
  createOpenAiStreamingLlmProvider,
} from "./streamingLlm.js";
import type { LlmProvider, VoiceProviders } from "./types.js";

export interface ResolvedGatewayProviders {
  providerMode: "live" | "mock";
  providers: VoiceProviders;
  voiceId: string;
}

export function createProvidersFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedGatewayProviders {
  const requestedMode = env.AI_PROVIDER_MODE?.toLowerCase();
  const deepgramKey = env.DEEPGRAM_API_KEY?.trim();
  const geminiKey = env.GEMINI_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const inworldKey = env.INWORLD_API_KEY?.trim();
  const voiceId = env.INWORLD_VOICE_ID?.trim() || "Ashley";

  const hasAllLiveKeys = Boolean(
    deepgramKey && (geminiKey || openaiKey) && inworldKey,
  );

  if (requestedMode === "mock" || (!requestedMode && !hasAllLiveKeys)) {
    return {
      providerMode: "mock",
      providers: createMockVoiceProviders(),
      voiceId,
    };
  }

  if (!deepgramKey) {
    throw new Error("Missing DEEPGRAM_API_KEY required for live provider mode.");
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
      baseUrl: env.OPENAI_BASE_URL?.trim(),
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
    providers: {
      stt: createDeepgramNova3SttProvider({
        apiKey: deepgramKey,
      }),
      llm,
      tts: createInworldRealtimeTtsProvider({
        apiKey: inworldKey,
        modelId: env.INWORLD_TTS_MODEL?.trim() || "inworld-tts-2-flash",
        defaultVoiceId: voiceId,
      }),
    },
  };
}
