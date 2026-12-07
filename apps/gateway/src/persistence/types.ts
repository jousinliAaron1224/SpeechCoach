export interface AuthenticatedUser {
  userId: string;
  isAnonymous: boolean;
}

export interface AuthVerifier {
  /** Resolves to null when the token is missing, expired or otherwise not valid. */
  verifyAccessToken(accessToken: string): Promise<AuthenticatedUser | null>;
}

/** Cost telemetry kept on every session row. */
export interface SessionTelemetry {
  durationSeconds: number;
  turnCount: number;
  estimatedTtsChars: number;
}

export interface RecordedTurn {
  sessionId: string;
  userId: string;
  turnId: string;
  userText: string;
  /** null for a rescue turn, where the AI did not reply. */
  assistantText: string | null;
  isRescueTurn: boolean;
  /** The complete synthesized reply, cached so replays never call TTS again. */
  assistantAudio: { pcmBytes: Uint8Array; sampleRateHz: number } | null;
  telemetry: SessionTelemetry;
}

export interface SessionStore {
  startSession(input: {
    userId: string;
    chineseRescueEnabled: boolean;
  }): Promise<string>;
  recordTurn(turn: RecordedTurn): Promise<void>;
  completeSession(input: {
    sessionId: string;
    telemetry: SessionTelemetry;
  }): Promise<void>;
}

export interface GatewayPersistence {
  auth: AuthVerifier;
  store: SessionStore;
}
