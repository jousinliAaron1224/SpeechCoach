import type {
  Accent,
  CustomCharacterFields,
  Difficulty,
  ExpressionRegister,
  PersonaId,
  RewriteSuggestion,
  SavedCustomCharacter,
  SessionDebrief,
  TargetBand,
  TrainingMode,
} from "@speechcoach/protocol";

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

/**
 * Shape of the jsonb column `messages.assist_cache`: bubble help already worked out for
 * a message, so nobody pays for it twice. The assistant row of a turn holds
 * `translation`; the user row holds `rewrite` (exactly one formal and one casual entry,
 * in that order). Keys are added by merging, never by replacing the whole value.
 */
export interface MessageAssistCache {
  /** Traditional Chinese translation of the AI reply. */
  translation?: string;
  /** More natural ways to say what the user said. */
  rewrite?: RewriteSuggestion[];
}

/** The character conversation a session row records (Ticket 06). */
export interface SessionScenarioRecord {
  personaId: PersonaId;
  trainingMode: TrainingMode;
  difficulty: Difficulty | null;
  targetBand: TargetBand | null;
  accent: Accent;
  /** Prepared scenario id, IELTS practice type or daily-life character id; null when user-written. */
  scenarioKey: string | null;
  /** The saved custom character practised, when there is one. */
  customCharacterId: string | null;
  /** Generated details and the brief, stored as `sessions.scenario_brief`. */
  scenarioBrief: Record<string, unknown>;
}

export interface SessionStore {
  startSession(input: {
    userId: string;
    chineseRescueEnabled: boolean;
    /** Absent for a conversation that did not start from a character. */
    scenario?: SessionScenarioRecord;
  }): Promise<string>;
  recordTurn(turn: RecordedTurn): Promise<void>;
  completeSession(input: {
    sessionId: string;
    telemetry: SessionTelemetry;
  }): Promise<void>;
  /** Merges `patch` into the assist cache of one message, keeping what is already there. */
  mergeAssistCache(input: {
    sessionId: string;
    turnId: string;
    role: "user" | "assistant";
    patch: MessageAssistCache;
  }): Promise<void>;
  /** Keeps the look back at a coached conversation, in `sessions.debrief_json`. */
  saveDebrief(input: { sessionId: string; debrief: SessionDebrief }): Promise<void>;
}

export interface NewSavedExpression {
  userId: string;
  english: string;
  chineseNote: string;
  register: ExpressionRegister | null;
  /** Conversation and turn the expression came from, when known. */
  sourceSessionId: string | null;
  sourceTurnId: string | null;
}

export interface SavedExpressionRef {
  id: string;
  /** Whether cached audio is already attached to the row. */
  hasAudio: boolean;
}

export interface SavedExpressionAudio {
  pcmBytes: Uint8Array;
  sampleRateHz: number;
}

/** The user's collection of expressions; written only by the gateway. */
export interface SavedExpressionStore {
  /**
   * Saves the expression without audio. A user keeps each English sentence once: when
   * it is already in their collection the existing row is returned untouched.
   */
  findOrCreateSavedExpression(input: NewSavedExpression): Promise<SavedExpressionRef>;
  /** Caches the spoken sentence for a saved expression so replays never call TTS. */
  attachSavedExpressionAudio(input: {
    userId: string;
    expressionId: string;
    audio: SavedExpressionAudio;
  }): Promise<void>;
}

export class CustomCharacterNotFoundError extends Error {
  constructor() {
    super("Custom character not found");
    this.name = "CustomCharacterNotFoundError";
  }
}

/** Character selection data: custom characters and recent daily-life draws. */
export interface ScenarioStore {
  /** Daily-life character ids of the user's most recent sessions, newest first. */
  listRecentLifeCharacterIds(userId: string, limit: number): Promise<string[]>;
  /** The user's custom characters, most recently changed first. */
  listCustomCharacters(userId: string): Promise<SavedCustomCharacter[]>;
  /** Null when the character does not exist or belongs to someone else. */
  getCustomCharacter(userId: string, characterId: string): Promise<SavedCustomCharacter | null>;
  /**
   * Creates a custom character, or updates the user's own one when `characterId` is
   * given (throws `CustomCharacterNotFoundError` when there is no such character).
   */
  saveCustomCharacter(input: {
    userId: string;
    fields: CustomCharacterFields;
    characterId?: string;
  }): Promise<SavedCustomCharacter>;
}

export interface GatewayPersistence {
  auth: AuthVerifier;
  store: SessionStore;
  expressions: SavedExpressionStore;
  scenarios: ScenarioStore;
}
