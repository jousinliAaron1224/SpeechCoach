export { encodePcm16MonoWav, stripWavHeaderIfPresent } from "./wav";
export { bytesToBase64, base64ToBytes } from "./base64";
export * from "./personas";
import type { PersonaClientMessage, PersonaGatewayEvent } from "./personas";

export type RecordingGestureMode = "hold" | "tap";

export const TTS_SPEED_OPTIONS = [0.8, 1.0, 1.2] as const;
export type TtsSpeed = (typeof TTS_SPEED_OPTIONS)[number];
export const DEFAULT_TTS_SPEED: TtsSpeed = 1.0;

export function isTtsSpeed(value: unknown): value is TtsSpeed {
  return TTS_SPEED_OPTIONS.some((speed) => speed === value);
}

export type VoiceGender = "female" | "male";

export interface VoiceOption {
  voiceId: string;
  /** Traditional Chinese label shown in settings. */
  label: string;
  /** Who the voice sounds like; picks the character shown in voice-only mode. */
  gender: VoiceGender;
}

export const VOICE_OPTIONS: readonly VoiceOption[] = [
  { voiceId: "Ashley", label: "美式・溫暖女聲", gender: "female" },
  { voiceId: "Oliver", label: "美式・清晰男聲", gender: "male" },
  { voiceId: "Eleanor", label: "英式・親切女聲", gender: "female" },
  { voiceId: "Duncan", label: "英式・沉穩男聲", gender: "male" },
  { voiceId: "Jarrah", label: "澳洲・隨和男聲", gender: "male" },
  { voiceId: "Kabir", label: "印度英語・穩健男聲", gender: "male" },
];

/** Gender of a voice; null or an unknown id means the default (first) voice. */
export function voiceGenderOf(voiceId: string | null): VoiceGender {
  const voice = VOICE_OPTIONS.find((option) => option.voiceId === voiceId);
  return (voice ?? VOICE_OPTIONS[0]!).gender;
}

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

/** Tone of a suggested expression: formal workplace wording or casual talk between colleagues. */
export type ExpressionRegister = "formal" | "casual";

/** Traditional Chinese labels shown next to a suggested expression. */
export const EXPRESSION_REGISTER_LABELS: Record<ExpressionRegister, string> = {
  formal: "正式職場",
  casual: "同事口語",
};

export function isExpressionRegister(value: unknown): value is ExpressionRegister {
  return value === "formal" || value === "casual";
}

export interface RescueSuggestion {
  /** Natural English sentence the user can read aloud to continue the conversation. */
  english: string;
  /** Short Traditional Chinese explanation of what the sentence means. */
  chineseMeaning: string;
  /** Tone of the sentence, when the model labelled it. */
  register?: ExpressionRegister;
}

/** What a tapped bubble can ask for: a translation of an AI reply, or better ways to say a user line. */
export type AssistKind = "translation" | "rewrite";

/** One "more natural way to say it" for something the user said. */
export interface RewriteSuggestion {
  register: ExpressionRegister;
  english: string;
  /** Short Traditional Chinese note on the tone or when to use it. */
  chineseNote: string;
}

/** One line of the end-of-session debrief: what the user said, and a crisper way to say it. */
export interface DebriefUpgrade {
  /** The user's own words. */
  original: string;
  upgraded: string;
  /** Short Traditional Chinese note. */
  chineseNote: string;
  register: ExpressionRegister;
}

/** The user's own thinking put in order, in plain spoken English. */
export interface SpeakingOutline {
  mainPoint: string;
  reasons: string[];
  /** Empty when the user gave none. */
  examples: string[];
  /** Empty when the user never landed one. */
  conclusion: string;
}

/**
 * Which conversation of a session something belongs to: the main one, or the brainstorm
 * side chat of a podcast discussion. Left out means the main one.
 */
export type ConversationThread = "main" | "brainstorm";

export interface SessionDebrief {
  /** One thing the user expressed clearly, in Traditional Chinese. */
  strength: string;
  /** At most `MAX_DEBRIEF_UPGRADES`; empty when nothing is worth changing. */
  upgrades: DebriefUpgrade[];
  /** Left out when the user said too little to have a main point. */
  outline?: SpeakingOutline;
}

export const MAX_DEBRIEF_UPGRADES = 2;

export type ClientToGatewayMessage =
  | PersonaClientMessage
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
      thread?: ConversationThread;
      turnId: string;
      mode: RecordingGestureMode;
      sampleRateHz: number;
    }
  | {
      type: "turn.audio";
      thread?: ConversationThread;
      turnId: string;
      pcmBase64: string;
    }
  | {
      type: "turn.stop";
      thread?: ConversationThread;
      turnId: string;
    }
  | {
      type: "turn.cancel";
      thread?: ConversationThread;
      turnId: string;
    }
  | {
      /**
       * Asks for help with one bubble of this session: `translation` targets the AI reply
       * of `turnId`, `rewrite` targets what the user said in `turnId`.
       */
      type: "assist.request";
      thread?: ConversationThread;
      requestId: string;
      turnId: string;
      kind: AssistKind;
    }
  | {
      /** Saves an expression to the user's collection; the gateway caches its audio once. */
      type: "expression.save";
      requestId: string;
      english: string;
      chineseNote: string;
      register?: ExpressionRegister;
      /** Turn the expression came from, when it came from a bubble of this session. */
      sourceTurnId?: string;
    }
  | {
      /**
       * Podcast coach: the user's next turn is their unscripted takeaway. The coach invites
       * it, then says nothing more: that turn completes with an empty `assistantText`.
       */
      type: "session.summary_start";
      requestId: string;
    }
  | {
      /** Podcast coach: opens the brainstorm side chat, or goes on with it. */
      type: "brainstorm.open";
      requestId: string;
    }
  | {
      /** Back to the main conversation. */
      type: "brainstorm.close";
      requestId: string;
    }
  | {
      /** Podcast coach: asks for the debrief of the conversation so far. */
      type: "session.debrief.request";
      requestId: string;
    }
  | {
      /**
       * Plays one upgraded sentence of the latest debrief; answered with
       * `rescue.audio.chunk` and `rescue.audio.completed`, like `rescue.audition`.
       */
      type: "debrief.audition";
      requestId: string;
      upgradeIndex: number;
    };

export type GatewayToClientEvent =
  | PersonaGatewayEvent
  | {
      type: "session.ready";
      sessionId: string;
      region: string;
      providerMode: "live" | "mock";
    }
  | {
      type: "transcript.interim";
      thread?: ConversationThread;
      turnId: string;
      text: string;
    }
  | {
      type: "transcript.final";
      thread?: ConversationThread;
      turnId: string;
      text: string;
      sttFinalizeMs: number;
    }
  | {
      type: "assistant.text.delta";
      thread?: ConversationThread;
      turnId: string;
      delta: string;
      snapshot: string;
    }
  | {
      type: "assistant.audio.chunk";
      thread?: ConversationThread;
      turnId: string;
      sentenceIndex: number;
      chunkIndex: number;
      pcmBase64: string;
      sampleRateHz: number;
      text: string;
    }
  | {
      type: "turn.completed";
      thread?: ConversationThread;
      turnId: string;
      userText: string;
      assistantText: string;
      metrics: ServerTurnMetrics;
    }
  | {
      /** Friendly, non-blocking nudge that this session is a good length to wrap up. */
      type: "session.soft_limit";
      thread?: ConversationThread;
      reason: "turns" | "duration";
      message: string;
    }
  | {
      type: "rescue.suggestions";
      thread?: ConversationThread;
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
      type: "assist.translation";
      thread?: ConversationThread;
      requestId: string;
      turnId: string;
      /** Traditional Chinese translation of the AI reply. */
      translation: string;
    }
  | {
      type: "assist.rewrite";
      thread?: ConversationThread;
      requestId: string;
      turnId: string;
      /** One formal and one casual way to say what the user said. */
      suggestions: RewriteSuggestion[];
    }
  | {
      type: "assist.failed";
      thread?: ConversationThread;
      requestId: string;
      turnId: string;
      kind: AssistKind;
      /** Friendly Traditional Chinese message, safe to show as is. */
      message: string;
    }
  | {
      type: "expression.saved";
      requestId: string;
      /** Row id in `saved_expressions`. */
      expressionId: string;
    }
  | {
      type: "expression.failed";
      requestId: string;
      /** Friendly Traditional Chinese message, safe to show as is. */
      message: string;
    }
  | {
      /** The brainstorm partner's first line follows as a normal assistant stream. */
      type: "brainstorm.opened";
      requestId: string;
      startedAt: string;
      openingTurnId: string;
    }
  | {
      type: "brainstorm.closed";
      requestId: string;
    }
  | {
      type: "brainstorm.failed";
      requestId: string;
      /** Friendly Traditional Chinese message, safe to show as is. */
      message: string;
    }
  | {
      /** The coach's one-line invitation follows as a normal assistant stream. */
      type: "session.summary_ready";
      requestId: string;
      promptTurnId: string;
    }
  | {
      type: "session.debrief.ready";
      requestId: string;
      debrief: SessionDebrief;
    }
  | {
      type: "session.debrief.failed";
      requestId: string;
      /** Friendly Traditional Chinese message, safe to show as is. */
      message: string;
    }
  | {
      type: "turn.error";
      thread?: ConversationThread;
      turnId?: string;
      code: VoiceErrorCode;
      message: string;
      recoverable: boolean;
    };
