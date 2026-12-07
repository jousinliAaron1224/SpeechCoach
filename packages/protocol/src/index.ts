export { encodePcm16MonoWav, stripWavHeaderIfPresent } from "./wav";
export { bytesToBase64, base64ToBytes } from "./base64";

export type RecordingGestureMode = "hold" | "tap";

export const TTS_SPEED_OPTIONS = [0.8, 1.0, 1.2] as const;
export type TtsSpeed = (typeof TTS_SPEED_OPTIONS)[number];
export const DEFAULT_TTS_SPEED: TtsSpeed = 1.0;

export function isTtsSpeed(value: unknown): value is TtsSpeed {
  return TTS_SPEED_OPTIONS.some((speed) => speed === value);
}

export interface VoiceOption {
  voiceId: string;
  /** Traditional Chinese label shown in settings. */
  label: string;
}

export const VOICE_OPTIONS: readonly VoiceOption[] = [
  { voiceId: "Ashley", label: "美式・溫暖女聲" },
  { voiceId: "Oliver", label: "美式・清晰男聲" },
  { voiceId: "Eleanor", label: "英式・親切女聲" },
  { voiceId: "Duncan", label: "英式・沉穩男聲" },
  { voiceId: "Jarrah", label: "澳洲・隨和男聲" },
  { voiceId: "Kabir", label: "印度英語・穩健男聲" },
];

export function isVoiceId(value: unknown): value is string {
  return VOICE_OPTIONS.some((voice) => voice.voiceId === value);
}

/** Preferences a client may set for the current session. */
export interface SessionPreferences {
  chineseRescueEnabled?: boolean;
  ttsSpeed?: TtsSpeed;
  voiceId?: string;
}

export type VoiceErrorCode =
  | "AUTH_REQUIRED"
  | "RATE_LIMITED"
  | "SESSION_REPLACED"
  | "STT_FAILED"
  | "LLM_FAILED"
  | "TTS_FAILED"
  | "EMPTY_SPEECH"
  | "INVALID_MESSAGE";

export interface ServerTurnMetrics {
  sttFinalizeMs: number;
  llmFirstTokenMs: number;
  llmFirstSentenceMs: number;
  ttsFirstAudioMs: number;
  gatewayTtfaMs: number;
}

export interface RescueSuggestion {
  /** Natural English sentence the user can read aloud to continue the conversation. */
  english: string;
  /** Short Traditional Chinese explanation of what the sentence means. */
  chineseMeaning: string;
}

export type ClientToGatewayMessage =
  | ({
      type: "session.start";
      sessionId?: string;
      /** Supabase access token; required when the gateway has persistence configured. */
      accessToken?: string;
    } & SessionPreferences)
  | ({
      type: "session.update";
    } & SessionPreferences)
  | {
      type: "rescue.audition";
      requestId: string;
      turnId: string;
      suggestionIndex: number;
    }
  | {
      type: "turn.start";
      turnId: string;
      mode: RecordingGestureMode;
      sampleRateHz: number;
    }
  | {
      type: "turn.audio";
      turnId: string;
      pcmBase64: string;
    }
  | {
      type: "turn.stop";
      turnId: string;
    }
  | {
      type: "turn.cancel";
      turnId: string;
    };

export type GatewayToClientEvent =
  | {
      type: "session.ready";
      sessionId: string;
      region: string;
      providerMode: "live" | "mock";
    }
  | {
      type: "transcript.interim";
      turnId: string;
      text: string;
    }
  | {
      type: "transcript.final";
      turnId: string;
      text: string;
      sttFinalizeMs: number;
    }
  | {
      type: "assistant.text.delta";
      turnId: string;
      delta: string;
      snapshot: string;
    }
  | {
      type: "assistant.audio.chunk";
      turnId: string;
      sentenceIndex: number;
      chunkIndex: number;
      pcmBase64: string;
      sampleRateHz: number;
      text: string;
    }
  | {
      type: "turn.completed";
      turnId: string;
      userText: string;
      assistantText: string;
      metrics: ServerTurnMetrics;
    }
  | {
      /** Friendly, non-blocking nudge that this session is a good length to wrap up. */
      type: "session.soft_limit";
      reason: "turns" | "duration";
      message: string;
    }
  | {
      type: "rescue.suggestions";
      turnId: string;
      userText: string;
      suggestions: RescueSuggestion[];
    }
  | {
      type: "rescue.audio.chunk";
      requestId: string;
      chunkIndex: number;
      pcmBase64: string;
      sampleRateHz: number;
    }
  | {
      type: "rescue.audio.completed";
      requestId: string;
    }
  | {
      type: "turn.error";
      turnId?: string;
      code: VoiceErrorCode;
      message: string;
      recoverable: boolean;
    };
