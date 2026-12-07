export { encodePcm16MonoWav, stripWavHeaderIfPresent } from "./wav";
export { bytesToBase64, base64ToBytes } from "./base64";

export type RecordingGestureMode = "hold" | "tap";

export type VoiceErrorCode =
  | "STT_FAILED"
  | "LLM_FAILED"
  | "TTS_FAILED"
  | "EMPTY_SPEECH"
  | "INVALID_MESSAGE"
  | "TURN_STATE_CONFLICT";

export interface ServerTurnMetrics {
  sttFinalizeMs: number;
  llmFirstTokenMs: number;
  llmFirstSentenceMs: number;
  ttsFirstAudioMs: number;
  gatewayTtfaMs: number;
}

export type ClientToGatewayMessage =
  | {
      type: "session.start";
      sessionId?: string;
    }
  | {
      type: "turn.start";
      turnId: string;
      mode: RecordingGestureMode;
      sampleRateHz: number;
      clientStartedAtMs: number;
    }
  | {
      type: "turn.audio";
      turnId: string;
      pcmBase64: string;
    }
  | {
      type: "turn.stop";
      turnId: string;
      clientStoppedAtMs: number;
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
      type: "turn.error";
      turnId?: string;
      code: VoiceErrorCode;
      message: string;
      recoverable: boolean;
    };
