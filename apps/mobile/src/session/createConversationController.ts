import {
  DEFAULT_TTS_SPEED,
  type TtsSpeed,
} from "@speechcoach/protocol";
import type {
  ClientToGatewayMessage,
  ConversationThread,
  GatewayToClientEvent,
  PersonaClientMessage,
  PersonaGatewayEvent,
  RecordingGestureMode,
  RescueSuggestion,
  RewriteSuggestion,
  ServerTurnMetrics,
  SessionDebrief,
  VoiceErrorCode,
} from "@speechcoach/protocol";
import {
  INITIAL_BUBBLE_ASSIST_STATE,
  beginAssistRequest,
  beginRemove,
  beginSave,
  failSave,
  finishRemove,
  reduceBubbleAssistEvent,
  resetForNewConnection,
  type BubbleAssistState,
} from "./bubbleAssistModel";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";
export type ConversationPhase = "idle" | "recording" | "processing" | "playing";

export interface ChatBubbleMessage {
  id: string;
  turnId: string;
  role: "user" | "assistant";
  text: string;
  isStreaming: boolean;
  /** The user switched to Chinese here and got expression suggestions instead of an AI reply. */
  isRescueTurn?: boolean;
}

/** Gentle, jargon-free notice shown when the practice partner cannot be reached. */
export interface ConnectionNotice {
  message: string;
  /** True once automatic reconnection has given up and a "重試" button should be offered. */
  canRetry: boolean;
}

/**
 * Moments worth a touch of haptic feedback. The controller only names the moment;
 * the app maps each cue to a device vibration.
 */
export type HapticCue =
  | "recordingStarted"
  | "turnSent"
  | "recordingCancelled"
  | "recordingLocked"
  | "replyAudioStarted"
  | "rescueCardShown";

/** Numbers for the hidden developer panel. Never shown in the consumer interface. */
export interface DevTurnTelemetry {
  turnId: string;
  ttfaMs: number | null;
  gatewayMetrics: ServerTurnMetrics | null;
}

export interface DevTelemetryState {
  providerMode: "live" | "mock" | null;
  connectionStatus: ConnectionStatus;
  lastTtfaMs: number | null;
  /** Most recent turn last; capped at the latest 20 turns. */
  turns: readonly DevTurnTelemetry[];
}

export interface ConversationViewState {
  connectionStatus: ConnectionStatus;
  /** Null while connected or first connecting; otherwise a friendly notice. */
  connectionNotice: ConnectionNotice | null;
  phase: ConversationPhase;
  gestureMode: RecordingGestureMode;
  /** A hold-to-talk recording was locked hands-free; a tap on the mic now ends and sends it. */
  isRecordingLocked: boolean;
  micLabel: string;
  liveUserTranscript: string;
  messages: readonly ChatBubbleMessage[];
  bannerMessage: string | null;
  chineseRescueEnabled: boolean;
  chineseRescueLabel: string;
  rescueCard: RescueCardViewState | null;
  ttsSpeed: TtsSpeed;
  /** null means the gateway's default voice. */
  voiceId: string | null;
  canReplayLastReply: boolean;
  /** The latest AI reply is being played again right now. */
  isReplayingLastReply: boolean;
  /** Translations, better ways to say it and saves of tapped bubbles (see bubbleAssistModel). */
  bubbleAssist: BubbleAssistState;
  /**
   * Podcast coach: the brainstorm side chat while it is open. `messages`, `rescueCard` and
   * `canReplayLastReply` above stay those of the main conversation; the microphone, the
   * phase and the live transcript belong to whichever is in front.
   */
  brainstorm: BrainstormViewState | null;
  summaryPhase: SummaryPhase;
  /** The coach's look back; null until the user asks for it. */
  debrief: DebriefViewState | null;
}

export interface BrainstormViewState {
  messages: readonly ChatBubbleMessage[];
  rescueCard: RescueCardViewState | null;
  canReplayLastReply: boolean;
}

/**
 * The unscripted takeaway: `preparing` until the coach takes the request, `active` from
 * the coach's invitation until the user has given it.
 */
export type SummaryPhase = "off" | "preparing" | "active";

export type DebriefViewState =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | {
      status: "ready";
      debrief: SessionDebrief;
      /** Index of the upgrade whose audio is requested or playing. */
      auditioningIndex: number | null;
    };

/** Preferences that follow the user across devices once stored in their profile. */
export interface ConversationPreferences {
  chineseRescueEnabled: boolean;
  ttsSpeed: TtsSpeed;
  voiceId: string | null;
}

export interface RescueCardViewState {
  title: string;
  suggestions: readonly RescueSuggestion[];
  /** Index of the suggestion whose audio preview is requested or playing. */
  auditioningIndex: number | null;
}

export interface GatewaySocketHandle {
  send(message: ClientToGatewayMessage): void;
  close(): void;
}

export interface GatewayTransport {
  connect(handlers: {
    onOpen: () => void;
    onEvent: (event: GatewayToClientEvent) => void;
    onClose: () => void;
  }): GatewaySocketHandle;
}

export interface StreamingAudioRecorder {
  readonly sampleRateHz: number;
  /**
   * `onLevel` receives the live microphone loudness (0 = silence, 1 = loud) several
   * times a second while recording, for the voice halo and waveform.
   */
  start(
    onChunk: (pcmBase64: string) => void,
    onLevel?: (level: number) => void,
  ): Promise<void>;
  stop(): Promise<void>;
}

export interface StreamingAudioPlayer {
  enqueueChunk(input: {
    turnId: string;
    pcmBase64: string;
    sampleRateHz: number;
    sentenceIndex?: number;
    onFirstAudioStarted: () => void;
    onDrained: (turnId: string) => void;
  }): void;
  /** Signals that no more audio chunks will arrive for this turn, flushing any buffered first sentence immediately. */
  markTurnAudioComplete?(turnId: string): void;
  stopAll(): void;
}

export interface TurnTtfaTelemetry {
  turnId: string;
  ttfaMs: number;
}

export interface CreateConversationControllerOptions {
  transport: GatewayTransport;
  recorder: StreamingAudioRecorder;
  player: StreamingAudioPlayer;
  now?: () => number;
  /** Used until the stored profile preferences arrive; the switch starts on by default. */
  initialChineseRescueEnabled?: boolean;
  /** Supplies the sign-in token sent to the gateway when a session starts. */
  getAccessToken?: () => Promise<string | null>;
  /** Called when the user changes a preference, so it can be saved to their profile. */
  onPreferencesChanged?: (preferences: ConversationPreferences) => void;
  onTurnTtfaMeasured?: (telemetry: TurnTtfaTelemetry) => void;
  /** Called at the moments that deserve haptic feedback. */
  onHaptic?: (cue: HapticCue) => void;
  /**
   * Schedules automatic reconnection attempts; returns a function that cancels the timer.
   * Defaults to `setTimeout`.
   */
  scheduleTimer?: (callback: () => void, delayMs: number) => () => void;
  /**
   * Removes a saved expression from the user's collection (the gateway only adds).
   * Without it a saved expression cannot be taken back from a bubble.
   */
  removeSavedExpression?: (expressionId: string) => Promise<void>;
}

export interface ConversationController {
  connect(): void;
  getState(): ConversationViewState;
  subscribe(listener: () => void): () => void;
  setGestureMode(mode: RecordingGestureMode): void;
  onMicPressIn(): Promise<void>;
  onMicPressOut(): Promise<void>;
  onMicTap(): Promise<void>;
  /** Swipe-to-cancel: throws away the recording in progress; nothing is sent as a turn. */
  cancelRecording(): Promise<void>;
  /** Swipe-up-to-lock: keeps a hold-to-talk recording going hands-free until the mic is tapped. */
  lockRecording(): void;
  /** Tries to reach the gateway again after the connection was lost. */
  retryConnection(): void;
  /**
   * Live microphone loudness (0..1) while recording, delivered outside `subscribe` so the
   * screen does not re-render on every sample. Emits 0 when recording ends.
   */
  subscribeMicLevel(listener: (level: number) => void): () => void;
  /** Snapshot for the hidden developer panel; changes are announced through `subscribe`. */
  getDevTelemetry(): DevTelemetryState;
  setChineseRescueEnabled(enabled: boolean): void;
  auditionRescueSuggestion(suggestionIndex: number): void;
  dismissRescueCard(): void;
  setTtsSpeed(speed: TtsSpeed): void;
  setVoiceId(voiceId: string): void;
  /** Applies preferences loaded from the profile, without saving them back. */
  applyStoredPreferences(preferences: Partial<ConversationPreferences>): void;
  /** Plays the latest AI reply again from the audio already received (no new synthesis). */
  replayLastReply(): void;
  /** Clears the conversation on screen and reconnects, e.g. after switching accounts. */
  startFreshConversation(): void;
  /**
   * Sends a character or scenario request on the live session. Returns false when there
   * is no live session to carry it, so the caller can wait for one.
   */
  sendPersonaMessage(message: PersonaClientMessage): boolean;
  /** Character and scenario answers from the gateway, after the controller has seen them. */
  subscribePersonaEvents(listener: (event: PersonaGatewayEvent) => void): () => void;
  /**
   * Leaves the current character conversation: whatever is being recorded or played stops,
   * replies still on their way are ignored, and the screen is cleared. Stays connected.
   */
  endConversation(): void;
  /**
   * A bubble was opened: asks for its translation (AI reply) or better ways to say it
   * (user line), unless the answer is already here or on its way.
   */
  requestBubbleAssist(messageId: string): void;
  /** Saves a suggested sentence to the user's collection, or removes it when saved. */
  toggleSavedExpression(suggestion: RewriteSuggestion, sourceTurnId?: string): void;
  /** Steps out to the brainstorm partner; the main conversation waits as it is. */
  openBrainstorm(): void;
  /** Back to the main conversation, exactly where it was left. */
  closeBrainstorm(): void;
  /** Asks the coach to invite the takeaway; giving it leads straight to the debrief. */
  startSummary(): void;
  /** Asks for the coach's look back, or asks again after it failed. */
  requestDebrief(): void;
  /** Plays an upgraded sentence of the debrief, or stops it when it is already playing. */
  auditionDebriefUpgrade(upgradeIndex: number): void;
  dispose(): Promise<void>;
}

/** Waits before the automatic reconnection attempts; once they are used up the user is asked. */
const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000] as const;

const DEV_TELEMETRY_TURN_LIMIT = 20;

const PERSONA_EVENT_TYPES: ReadonlySet<string> = new Set<PersonaGatewayEvent["type"]>([
  "scenario.brief",
  "scenario.failed",
  "scenario.started",
  "character.drafted",
  "character.saved",
  "character.listed",
  "character.failed",
]);

function isPersonaEvent(event: GatewayToClientEvent): event is PersonaGatewayEvent {
  return PERSONA_EVENT_TYPES.has(event.type);
}

/**
 * Errors with which the gateway ends the session on purpose. Reconnecting automatically
 * after these would be wrong: with SESSION_REPLACED two devices would keep kicking each
 * other out forever, and the other two would just be refused again.
 */
const SESSION_ENDING_ERROR_CODES: ReadonlySet<VoiceErrorCode> = new Set<VoiceErrorCode>([
  "AUTH_REQUIRED",
  "RATE_LIMITED",
  "SESSION_REPLACED",
]);

export const DEBRIEF_UNREACHABLE_MESSAGE = "目前連不上教練，請再試一次。";

const RECONNECTING_NOTICE: ConnectionNotice = {
  message: "網路暫時不太穩定，正在重新連線…",
  canRetry: false,
};

const UNREACHABLE_NOTICE: ConnectionNotice = {
  message: "目前連不上練習夥伴，請確認網路後再試一次。",
  canRetry: true,
};

interface InternalCoreState {
  connectionStatus: ConnectionStatus;
  connectionNotice: ConnectionNotice | null;
  phase: ConversationPhase;
  gestureMode: RecordingGestureMode;
  isRecordingLocked: boolean;
  liveUserTranscript: string;
  messages: readonly ChatBubbleMessage[];
  bannerMessage: string | null;
  chineseRescueEnabled: boolean;
  rescue: RescueState | null;
  ttsSpeed: TtsSpeed;
  voiceId: string | null;
  canReplayLastReply: boolean;
  isReplayingLastReply: boolean;
  bubbleAssist: BubbleAssistState;
  /** The conversation in front; `messages`, `rescue` and `canReplayLastReply` are its own. */
  thread: ConversationThread;
  /** The same of the other conversation, kept as it was left. */
  shelf: ThreadShelf;
  summaryPhase: SummaryPhase;
  debrief: DebriefViewState | null;
}

interface RescueState {
  turnId: string;
  suggestions: readonly RescueSuggestion[];
  auditioningIndex: number | null;
}

interface ThreadShelf {
  messages: readonly ChatBubbleMessage[];
  rescue: RescueState | null;
  canReplayLastReply: boolean;
}

const EMPTY_SHELF: ThreadShelf = { messages: [], rescue: null, canReplayLastReply: false };

interface CachedReplyAudio {
  turnId: string;
  chunks: Array<{ pcmBase64: string; sampleRateHz: number }>;
}

export function createConversationController(
  options: CreateConversationControllerOptions,
): ConversationController {
  const {
    transport,
    recorder,
    player,
    now = () => performance.now(),
    onTurnTtfaMeasured,
    getAccessToken,
    onPreferencesChanged,
    onHaptic,
    scheduleTimer = scheduleWithSetTimeout,
    removeSavedExpression,
  } = options;

  let socket: GatewaySocketHandle | null = null;
  let turnCounter = 0;
  let activeTurnId: string | null = null;
  let speechStoppedAtMs: number | null = null;
  let serverCompletedTurnId: string | null = null;
  let playbackActiveTurnId: string | null = null;
  /** A reply the user cut short while its audio was still arriving. */
  let mutedReplyTurnId: string | null = null;
  /** The reply whose first audio has already started, so its start is only marked once. */
  let replyStartedTurnId: string | null = null;
  /** Turns the user threw away on this connection; the gateway may still mention them. */
  const cancelledTurnIds = new Set<string>();
  let auditionCounter = 0;
  let activeAudition: {
    requestId: string;
    serverCompleted: boolean;
    playbackPending: boolean;
  } | null = null;
  /** Audio of the reply still arriving; becomes replayable once its turn completes. */
  let incomingReplyAudio: CachedReplyAudio | null = null;
  let lastReplyAudio: CachedReplyAudio | null = null;
  /** The replayable reply of the conversation that is not in front. */
  let shelvedReplyAudio: CachedReplyAudio | null = null;
  let brainstormCounter = 0;
  let brainstormRequestId: string | null = null;
  let brainstormOpeningTurnId: string | null = null;
  /** The side chat was asked for while a reply was being cut short; it opens right after. */
  let brainstormWanted = false;
  /** Side-chat turns still being answered when the user left: read, never played. */
  const leftBehindTurnIds = new Set<string>();
  let activeConnectionId: object | null = null;
  let replayCounter = 0;
  let activeReplayId: string | null = null;
  /** Automatic reconnection attempts used since the last ready session or manual connect. */
  let reconnectAttempts = 0;
  let cancelReconnectTimer: (() => void) | null = null;
  let recorderOpsInFlight = 0;
  let recorderTail: Promise<void> = Promise.resolve();
  let bubbleRequestCounter = 0;
  let wrapUpCounter = 0;
  let summaryRequestId: string | null = null;
  let debriefRequestId: string | null = null;

  let core: InternalCoreState = {
    connectionStatus: "disconnected",
    connectionNotice: null,
    phase: "idle",
    gestureMode: "hold",
    isRecordingLocked: false,
    liveUserTranscript: "",
    messages: [],
    bannerMessage: null,
    chineseRescueEnabled: options.initialChineseRescueEnabled ?? true,
    rescue: null,
    ttsSpeed: DEFAULT_TTS_SPEED,
    voiceId: null,
    canReplayLastReply: false,
    isReplayingLastReply: false,
    bubbleAssist: INITIAL_BUBBLE_ASSIST_STATE,
    thread: "main",
    shelf: EMPTY_SHELF,
    summaryPhase: "off",
    debrief: null,
  };

  let viewSnapshot: ConversationViewState = deriveViewState(core);
  let devTelemetry: DevTelemetryState = {
    providerMode: null,
    connectionStatus: core.connectionStatus,
    lastTtfaMs: null,
    turns: [],
  };
  const listeners = new Set<() => void>();
  const micLevelListeners = new Set<(level: number) => void>();
  const personaListeners = new Set<(event: PersonaGatewayEvent) => void>();

  /**
   * The only place state changes. Both snapshots keep their object identity unless
   * something in them really changed, because the screen and the developer panel read
   * them through `useSyncExternalStore`.
   */
  const commit = (
    corePatch: Partial<InternalCoreState>,
    devPatch: Partial<DevTelemetryState> = {},
  ) => {
    let changed = false;
    if (differs(core, corePatch)) {
      core = { ...core, ...corePatch };
      viewSnapshot = deriveViewState(core);
      changed = true;
    }
    const nextDevPatch = { ...devPatch, connectionStatus: core.connectionStatus };
    if (differs(devTelemetry, nextDevPatch)) {
      devTelemetry = { ...devTelemetry, ...nextDevPatch };
      changed = true;
    }
    if (!changed) return;
    for (const listener of listeners) {
      listener();
    }
  };

  const updateCore = (patch: Partial<InternalCoreState>) => commit(patch);

  /**
   * The phase as it is right now. Asynchronous flows read it through this after an
   * `await`, because the compiler would otherwise assume it still has the value checked
   * before waiting.
   */
  const currentPhase = (): ConversationPhase => core.phase;

  /** Developer numbers of one turn, added or updated; the list keeps only the latest turns. */
  const withTurnTelemetry = (
    turnId: string,
    patch: Partial<Omit<DevTurnTelemetry, "turnId">>,
  ): readonly DevTurnTelemetry[] => {
    const turns = devTelemetry.turns;
    const existing = turns.find((turn) => turn.turnId === turnId);
    if (existing) {
      return turns.map((turn) => (turn === existing ? { ...turn, ...patch } : turn));
    }
    return [...turns, { turnId, ttfaMs: null, gatewayMetrics: null, ...patch }].slice(
      -DEV_TELEMETRY_TURN_LIMIT,
    );
  };

  const emitMicLevel = (level: number) => {
    for (const listener of micLevelListeners) {
      listener(level);
    }
  };

  /**
   * Runs microphone starts and stops strictly one after another, in the order they were
   * asked for. A stop may be requested while the start is still waiting (for example on
   * the permission prompt), and after a cancel the user may speak again before the stop
   * has finished; without the queue the mic could stay open or the new recording be cut.
   */
  const runRecorderOp = (op: () => Promise<void>): Promise<void> => {
    const guarded = async () => {
      try {
        await op();
      } finally {
        recorderOpsInFlight -= 1;
      }
    };
    recorderOpsInFlight += 1;
    // Nothing pending: start right away rather than a tick later
    const run = recorderOpsInFlight === 1 ? guarded() : recorderTail.then(guarded);
    recorderTail = run.catch(() => {});
    return run;
  };

  /** Never rejects: a recorder that fails to stop must not strand the conversation. */
  const stopRecorder = (): Promise<void> =>
    runRecorderOp(() => recorder.stop()).catch(() => {});

  /**
   * Every way out of the "recording" phase passes through here, so the hands-free lock
   * is always released and the level meter always comes back to rest.
   */
  const leaveRecording = (patch: Partial<InternalCoreState>) => {
    updateCore({ ...patch, isRecordingLocked: false });
    emitMicLevel(0);
  };

  /** Ends a recording nobody will receive (lost connection, gateway error): the mic must not stay open. */
  const abandonRecordingInProgress = () => {
    if (core.phase !== "recording") return;
    leaveRecording({ phase: "idle", liveUserTranscript: "" });
    void stopRecorder();
  };

  const upsertMessage = (updated: ChatBubbleMessage) => {
    updateCore({ messages: withMessage(core.messages, updated) });
  };

  /** Brings the other conversation to the front and puts this one away as it is. */
  const swapThread = () => {
    const { messages, rescue, canReplayLastReply } = core;
    [lastReplyAudio, shelvedReplyAudio] = [shelvedReplyAudio, lastReplyAudio];
    updateCore({
      ...core.shelf,
      thread: core.thread === "main" ? "brainstorm" : "main",
      shelf: { messages, rescue, canReplayLastReply },
    });
  };

  const clearAuditionIndicator = () => {
    activeAudition = null;
    if (core.rescue && core.rescue.auditioningIndex !== null) {
      updateCore({ rescue: { ...core.rescue, auditioningIndex: null } });
    }
    if (core.debrief?.status === "ready" && core.debrief.auditioningIndex !== null) {
      updateCore({ debrief: { ...core.debrief, auditioningIndex: null } });
    }
  };

  const stopAudition = () => {
    if (!activeAudition) return;
    player.stopAll();
    clearAuditionIndicator();
  };

  const currentPreferences = (): ConversationPreferences => ({
    chineseRescueEnabled: core.chineseRescueEnabled,
    ttsSpeed: core.ttsSpeed,
    voiceId: core.voiceId,
  });

  const sendSessionStart = (
    target: GatewaySocketHandle,
    accessToken: string | null,
  ) => {
    target.send({
      type: "session.start",
      chineseRescueEnabled: core.chineseRescueEnabled,
      ttsSpeed: core.ttsSpeed,
      ...(core.voiceId !== null ? { voiceId: core.voiceId } : {}),
      ...(accessToken ? { accessToken } : {}),
    });
  };

  const sendPreferenceUpdate = (
    update: Omit<
      Extract<ClientToGatewayMessage, { type: "session.update" }>,
      "type"
    >,
  ) => {
    if (core.connectionStatus === "connected") {
      socket?.send({ type: "session.update", ...update });
    }
  };

  const stopReplay = () => {
    if (activeReplayId === null) return;
    activeReplayId = null;
    player.stopAll();
    updateCore({
      phase: core.phase === "playing" ? "idle" : core.phase,
      isReplayingLastReply: false,
    });
  };

  /**
   * One press on the microphone while something is playing cuts it short. For an AI reply
   * the rest of its audio is skipped but still kept, so the reply can be replayed in full;
   * the turn itself finishes normally on the gateway. Returns whether anything was stopped.
   */
  const interruptPlayback = (): boolean => {
    if (core.phase !== "playing") return false;
    if (activeReplayId !== null) {
      stopReplay();
      return true;
    }
    const turnId = playbackActiveTurnId ?? activeTurnId;
    player.stopAll();
    playbackActiveTurnId = null;
    if (turnId === null || serverCompletedTurnId === turnId) {
      activeTurnId = null;
      updateCore({ phase: "idle" });
    } else {
      // The gateway is still finishing this reply; a new turn can start once it has
      mutedReplyTurnId = turnId;
      updateCore({ phase: "processing" });
    }
    return true;
  };

  const openBrainstorm = () => {
    if (
      core.connectionStatus !== "connected" ||
      !socket ||
      core.thread !== "main" ||
      core.summaryPhase !== "off" ||
      core.debrief !== null ||
      (core.phase !== "idle" && core.phase !== "playing")
    ) {
      return;
    }
    stopAudition();
    interruptPlayback();
    if (currentPhase() !== "idle") {
      brainstormWanted = true;
      return;
    }
    brainstormCounter += 1;
    brainstormRequestId = `brainstorm-${brainstormCounter}`;
    swapThread();
    updateCore({ phase: "processing", liveUserTranscript: "", bannerMessage: null });
    socket.send({ type: "brainstorm.open", requestId: brainstormRequestId });
  };

  /** Puts the main conversation back in front, with nothing of the side chat still running. */
  const returnToMain = () => {
    if (core.thread !== "brainstorm") return;
    stopReplay();
    stopAudition();
    void cancelRecording();
    player.stopAll();
    if (activeTurnId !== null && activeTurnId !== serverCompletedTurnId) {
      if (activeTurnId === brainstormOpeningTurnId) {
        // The partner was cut off before it had said its line
        const openingTurnId = activeTurnId;
        cancelledTurnIds.add(openingTurnId);
        updateCore({ messages: core.messages.filter((m) => m.turnId !== openingTurnId) });
      } else {
        leftBehindTurnIds.add(activeTurnId);
      }
    }
    activeTurnId = null;
    playbackActiveTurnId = null;
    mutedReplyTurnId = null;
    incomingReplyAudio = null;
    speechStoppedAtMs = null;
    updateCore({ phase: "idle", liveUserTranscript: "", bannerMessage: null });
    swapThread();
  };

  const closeBrainstorm = () => {
    if (core.thread !== "brainstorm") return;
    returnToMain();
    brainstormCounter += 1;
    socket?.send({ type: "brainstorm.close", requestId: `brainstorm-${brainstormCounter}` });
  };

  /** A side-chat reply that finishes after the user went back still belongs in that chat. */
  const recordLeftBehind = (event: GatewayToClientEvent) => {
    const record = (message: ChatBubbleMessage) => {
      if (core.thread === "brainstorm") upsertMessage(message);
      else {
        const { shelf } = core;
        updateCore({ shelf: { ...shelf, messages: withMessage(shelf.messages, message) } });
      }
    };
    if (event.type === "transcript.final" && event.text.trim().length > 0) {
      record({
        id: `${event.turnId}:user`,
        turnId: event.turnId,
        role: "user",
        text: event.text,
        isStreaming: false,
      });
    } else if (event.type === "turn.completed") {
      leftBehindTurnIds.delete(event.turnId);
      record({
        id: `${event.turnId}:assistant`,
        turnId: event.turnId,
        role: "assistant",
        text: event.assistantText,
        isStreaming: false,
      });
    }
  };

  /** Clears the stage for wrapping up: nothing keeps playing or recording. */
  const quietStage = () => {
    stopReplay();
    stopAudition();
    void cancelRecording();
    interruptPlayback();
    updateCore({ rescue: null, bannerMessage: null });
  };

  const askForDebrief = () => {
    if (core.debrief !== null && core.debrief.status !== "failed") return;
    quietStage();
    summaryRequestId = null;
    if (core.connectionStatus !== "connected" || !socket) {
      updateCore({
        summaryPhase: "off",
        debrief: { status: "failed", message: DEBRIEF_UNREACHABLE_MESSAGE },
      });
      return;
    }
    wrapUpCounter += 1;
    debriefRequestId = `debrief-${wrapUpCounter}`;
    updateCore({ summaryPhase: "off", debrief: { status: "loading" } });
    socket.send({ type: "session.debrief.request", requestId: debriefRequestId });
  };

  const beginRecordingTurn = async (mode: RecordingGestureMode) => {
    if (core.connectionStatus !== "connected" || core.phase !== "idle") {
      return;
    }
    mutedReplyTurnId = null;
    stopAudition();
    turnCounter += 1;
    const turnId = `turn-${turnCounter}`;
    activeTurnId = turnId;
    speechStoppedAtMs = null;
    serverCompletedTurnId = null;
    playbackActiveTurnId = null;

    updateCore({
      phase: "recording",
      isRecordingLocked: false,
      liveUserTranscript: "",
      bannerMessage: null,
    });

    socket?.send({
      type: "turn.start",
      turnId,
      mode,
      sampleRateHz: recorder.sampleRateHz,
      ...(core.thread === "brainstorm" ? { thread: core.thread } : {}),
    });

    try {
      await runRecorderOp(() =>
        recorder.start(
          (pcmBase64) => {
            if (
              (core.phase !== "recording" && core.phase !== "processing") ||
              activeTurnId !== turnId
            ) {
              return;
            }
            socket?.send({
              type: "turn.audio",
              turnId,
              pcmBase64,
            });
          },
          (level) => {
            if (core.phase !== "recording" || activeTurnId !== turnId) return;
            // `level > 0` is also false for NaN, which then reads as silence
            emitMicLevel(level > 0 ? Math.min(1, level) : 0);
          },
        ),
      );
    } catch (err) {
      // Already cancelled or abandoned: that path told the gateway and queued the mic stop
      if (activeTurnId !== turnId) return;
      activeTurnId = null;
      cancelledTurnIds.add(turnId);
      socket?.send({ type: "turn.cancel", turnId });
      const wasRecording = currentPhase() === "recording";
      updateCore({
        phase: "idle",
        isRecordingLocked: false,
        liveUserTranscript: "",
        bannerMessage:
          err instanceof Error ? err.message : "無法啟用麥克風，請檢查權限設定。",
      });
      if (wasRecording) emitMicLevel(0);
      return;
    }

    // A quick release or a cancel may have ended the recording before the mic was ready
    if (activeTurnId === turnId && currentPhase() === "recording") {
      onHaptic?.("recordingStarted");
    }
  };

  const commitRecordingTurn = async () => {
    if (core.phase !== "recording" || !activeTurnId) {
      return;
    }
    const turnId = activeTurnId;
    leaveRecording({ phase: "processing" });
    onHaptic?.("turnSent");

    await stopRecorder();
    // The mic failed to start, the gateway reported an error, or the connection was lost meanwhile
    if (activeTurnId !== turnId) return;
    speechStoppedAtMs = now();

    socket?.send({
      type: "turn.stop",
      turnId,
    });
  };

  const cancelRecording = async () => {
    if (core.phase !== "recording" || !activeTurnId) {
      return;
    }
    const turnId = activeTurnId;
    activeTurnId = null;
    cancelledTurnIds.add(turnId);
    socket?.send({ type: "turn.cancel", turnId });
    leaveRecording({ phase: "idle", liveUserTranscript: "" });
    onHaptic?.("recordingCancelled");
    // Queued behind a start that is still in progress, so the mic is always closed again
    await stopRecorder();
  };

  /**
   * A turn cannot outlive its connection: whatever was being recorded or awaited is
   * dropped. Reply audio that is already queued in the player is left to finish.
   */
  const dropTurnInProgress = () => {
    // The side chat ends with the connection; what was said in it stays readable
    returnToMain();
    brainstormRequestId = null;
    brainstormWanted = false;
    leftBehindTurnIds.clear();
    activeTurnId = null;
    incomingReplyAudio = null;
    playbackActiveTurnId = null;
    abandonRecordingInProgress();
    stopAudition();
    updateCore({
      // A replay plays from audio already on the device and needs no connection
      phase: activeReplayId !== null ? "playing" : "idle",
      liveUserTranscript: "",
      // A new gateway session cannot audition the old suggestions
      rescue: null,
      ...(core.shelf.rescue ? { shelf: { ...core.shelf, rescue: null } } : {}),
      // and has not heard the conversation being wrapped up
      summaryPhase: "off",
      ...(core.debrief?.status === "loading"
        ? { debrief: { status: "failed", message: DEBRIEF_UNREACHABLE_MESSAGE } as const }
        : {}),
    });
    summaryRequestId = null;
    debriefRequestId = null;
  };

  const cancelPendingReconnect = () => {
    cancelReconnectTimer?.();
    cancelReconnectTimer = null;
  };

  const settleAfterConnectionLoss = (
    notice: ConnectionNotice,
    interruptReplay: boolean,
  ) => {
    if (interruptReplay) stopReplay();
    dropTurnInProgress();
    updateCore({
      connectionStatus: "disconnected",
      connectionNotice: notice,
      // The gateway forgot this connection's turns; answers already here are kept
      bubbleAssist: resetForNewConnection(core.bubbleAssist),
    });
  };

  const handleUnexpectedClose = () => {
    activeConnectionId = null;
    socket = null;
    // Losing a live session interrupts whatever was playing, as it always has. A
    // reconnection attempt that merely fails must not cut a replay started while offline.
    const hadLiveSession = core.connectionStatus === "connected";
    const delayMs = RECONNECT_DELAYS_MS[reconnectAttempts];
    if (delayMs === undefined) {
      settleAfterConnectionLoss(UNREACHABLE_NOTICE, hadLiveSession);
      return;
    }
    reconnectAttempts += 1;
    settleAfterConnectionLoss(RECONNECTING_NOTICE, hadLiveSession);
    cancelPendingReconnect();
    cancelReconnectTimer = scheduleTimer(() => {
      cancelReconnectTimer = null;
      openConnection();
    }, delayMs);
  };

  /** The gateway refused or replaced the session: stop here and let the user decide to retry. */
  const endSessionAfterRefusal = (message: string) => {
    // Detach first so the hang-up that follows is not mistaken for a dropped connection
    activeConnectionId = null;
    cancelPendingReconnect();
    socket?.close();
    socket = null;
    settleAfterConnectionLoss({ message, canRetry: true }, true);
  };

  /**
   * Takes everything of the current conversation off the screen and out of the speaker.
   * Turns still in flight are marked as thrown away, so their late events are ignored.
   */
  const clearConversation = (patch: Partial<InternalCoreState> = {}) => {
    stopReplay();
    stopAudition();
    if (core.phase === "recording" && activeTurnId !== null) {
      socket?.send({ type: "turn.cancel", turnId: activeTurnId });
    }
    for (const turnId of [activeTurnId, playbackActiveTurnId]) {
      if (turnId !== null) cancelledTurnIds.add(turnId);
    }
    abandonRecordingInProgress();
    player.stopAll();
    incomingReplyAudio = null;
    lastReplyAudio = null;
    shelvedReplyAudio = null;
    brainstormRequestId = null;
    brainstormWanted = false;
    leftBehindTurnIds.clear();
    activeTurnId = null;
    playbackActiveTurnId = null;
    serverCompletedTurnId = null;
    mutedReplyTurnId = null;
    speechStoppedAtMs = null;
    summaryRequestId = null;
    debriefRequestId = null;
    commit(
      {
        messages: [],
        rescue: null,
        liveUserTranscript: "",
        canReplayLastReply: false,
        isReplayingLastReply: false,
        bannerMessage: null,
        phase: "idle",
        bubbleAssist: INITIAL_BUBBLE_ASSIST_STATE,
        thread: "main",
        shelf: EMPTY_SHELF,
        summaryPhase: "off",
        debrief: null,
        ...patch,
      },
      { lastTtfaMs: null, turns: [] },
    );
  };

  const handlePersonaEvent = (event: PersonaGatewayEvent) => {
    if (event.type === "scenario.started") {
      // A new conversation: the character speaks first, as an AI-only turn with no
      // user bubble. Until its first words arrive the screen shows it thinking.
      clearConversation({ phase: "processing" });
      activeTurnId = event.openingTurnId;
    }
    for (const listener of personaListeners) {
      listener(event);
    }
  };

  const handleGatewayEvent = (event: GatewayToClientEvent) => {
    if (isPersonaEvent(event)) {
      handlePersonaEvent(event);
      return;
    }
    if (
      "turnId" in event &&
      typeof event.turnId === "string" &&
      cancelledTurnIds.has(event.turnId)
    ) {
      // The user threw this recording away; nothing about it belongs on screen
      return;
    }
    // Bubble help and saves keep their own state; turn completions also feed it
    const nextBubbleAssist = reduceBubbleAssistEvent(core.bubbleAssist, event);
    if (nextBubbleAssist !== core.bubbleAssist) {
      updateCore({ bubbleAssist: nextBubbleAssist });
    }
    if ("turnId" in event && event.turnId && leftBehindTurnIds.has(event.turnId)) {
      recordLeftBehind(event);
      return;
    }
    switch (event.type) {
      case "session.ready": {
        reconnectAttempts = 0;
        cancelPendingReconnect();
        commit(
          { connectionStatus: "connected", connectionNotice: null },
          { providerMode: event.providerMode },
        );
        break;
      }
      case "transcript.interim": {
        if (event.turnId !== activeTurnId) return;
        updateCore({ liveUserTranscript: event.text });
        break;
      }
      case "transcript.final": {
        updateCore({ liveUserTranscript: "" });
        // Nothing was said (an opening line has no user side): no empty bubble
        if (event.text.trim().length === 0) break;
        upsertMessage({
          id: `${event.turnId}:user`,
          turnId: event.turnId,
          role: "user",
          text: event.text,
          isStreaming: false,
        });
        break;
      }
      case "assistant.text.delta": {
        if (core.rescue) {
          // The AI picked the conversation back up, so the suggestions did their job
          stopAudition();
          updateCore({ rescue: null });
        }
        upsertMessage({
          id: `${event.turnId}:assistant`,
          turnId: event.turnId,
          role: "assistant",
          text: event.snapshot,
          isStreaming: true,
        });
        break;
      }
      case "assistant.audio.chunk": {
        if (incomingReplyAudio?.turnId !== event.turnId) {
          incomingReplyAudio = { turnId: event.turnId, chunks: [] };
        }
        incomingReplyAudio.chunks.push({
          pcmBase64: event.pcmBase64,
          sampleRateHz: event.sampleRateHz,
        });
        // The user cut this reply short: keep its audio for replay, play no more of it
        if (mutedReplyTurnId === event.turnId) break;
        playbackActiveTurnId = event.turnId;
        player.enqueueChunk({
          turnId: event.turnId,
          pcmBase64: event.pcmBase64,
          sampleRateHz: event.sampleRateHz,
          sentenceIndex: event.sentenceIndex,
          onFirstAudioStarted() {
            // Audio queued before its turn was dropped (error, lost connection) may
            // still start playing; it must not pull the stage back to "playing".
            if (playbackActiveTurnId !== event.turnId) return;
            if (replyStartedTurnId === event.turnId) {
              updateCore({ phase: "playing" });
              return;
            }
            replyStartedTurnId = event.turnId;
            onHaptic?.("replyAudioStarted");
            if (speechStoppedAtMs === null) {
              updateCore({ phase: "playing" });
              return;
            }
            const ttfaMs = Math.max(0, Math.round(now() - speechStoppedAtMs));
            commit(
              { phase: "playing" },
              {
                lastTtfaMs: ttfaMs,
                turns: withTurnTelemetry(event.turnId, { ttfaMs }),
              },
            );
            onTurnTtfaMeasured?.({ turnId: event.turnId, ttfaMs });
          },
          onDrained(drainedTurnId) {
            if (playbackActiveTurnId === drainedTurnId) {
              playbackActiveTurnId = null;
            }
            if (serverCompletedTurnId === drainedTurnId) {
              activeTurnId = null;
              updateCore({ phase: "idle" });
            }
          },
        });
        break;
      }
      case "turn.completed": {
        serverCompletedTurnId = event.turnId;
        player.markTurnAudioComplete?.(event.turnId);
        if (incomingReplyAudio?.turnId === event.turnId) {
          // Only a reply that finished cleanly replaces the replayable one
          lastReplyAudio = incomingReplyAudio;
          incomingReplyAudio = null;
          if (!core.canReplayLastReply) {
            updateCore({ canReplayLastReply: true });
          }
        }
        commit(
          {},
          { turns: withTurnTelemetry(event.turnId, { gatewayMetrics: event.metrics }) },
        );
        // The coach only listens to the takeaway: there is no reply to show
        const takeawayGiven = event.assistantText.length === 0;
        if (!takeawayGiven) {
          upsertMessage({
            id: `${event.turnId}:assistant`,
            turnId: event.turnId,
            role: "assistant",
            text: event.assistantText,
            isStreaming: false,
          });
        }
        if (mutedReplyTurnId === event.turnId) {
          mutedReplyTurnId = null;
        }
        if (playbackActiveTurnId !== event.turnId) {
          activeTurnId = null;
          updateCore({ phase: "idle" });
        }
        if (takeawayGiven && core.summaryPhase === "active") askForDebrief();
        if (brainstormWanted) {
          brainstormWanted = false;
          openBrainstorm();
        }
        break;
      }
      case "brainstorm.opened": {
        if (event.requestId !== brainstormRequestId || core.thread !== "brainstorm") {
          // The user went back before the partner was there
          cancelledTurnIds.add(event.openingTurnId);
          return;
        }
        brainstormOpeningTurnId = event.openingTurnId;
        activeTurnId = event.openingTurnId;
        speechStoppedAtMs = null;
        break;
      }
      case "brainstorm.failed": {
        if (event.requestId !== brainstormRequestId) return;
        returnToMain();
        updateCore({ bannerMessage: event.message });
        break;
      }
      case "session.summary_ready": {
        if (event.requestId !== summaryRequestId) return;
        summaryRequestId = null;
        activeTurnId = event.promptTurnId;
        speechStoppedAtMs = null;
        updateCore({ summaryPhase: "active", phase: "processing" });
        break;
      }
      case "session.debrief.ready": {
        if (event.requestId !== debriefRequestId) return;
        debriefRequestId = null;
        updateCore({
          debrief: { status: "ready", debrief: event.debrief, auditioningIndex: null },
        });
        break;
      }
      case "session.debrief.failed": {
        if (event.requestId !== debriefRequestId) return;
        debriefRequestId = null;
        updateCore({ debrief: { status: "failed", message: event.message } });
        break;
      }
      case "session.soft_limit": {
        updateCore({ bannerMessage: event.message });
        break;
      }
      case "rescue.suggestions": {
        if (event.turnId !== activeTurnId) return;
        activeTurnId = null;
        const userBubble = core.messages.find(
          (m) => m.id === `${event.turnId}:user`,
        );
        if (userBubble) {
          upsertMessage({ ...userBubble, isRescueTurn: true });
        }
        updateCore({
          phase: "idle",
          rescue: core.chineseRescueEnabled
            ? {
                turnId: event.turnId,
                suggestions: event.suggestions,
                auditioningIndex: null,
              }
            : null,
        });
        if (core.rescue) {
          onHaptic?.("rescueCardShown");
        }
        break;
      }
      case "rescue.audio.chunk": {
        const audition = activeAudition;
        if (!audition || audition.requestId !== event.requestId) return;
        audition.playbackPending = true;
        player.enqueueChunk({
          turnId: event.requestId,
          pcmBase64: event.pcmBase64,
          sampleRateHz: event.sampleRateHz,
          onFirstAudioStarted() {},
          onDrained(drainedId) {
            if (activeAudition !== audition || drainedId !== audition.requestId) {
              return;
            }
            audition.playbackPending = false;
            if (audition.serverCompleted) {
              clearAuditionIndicator();
            }
          },
        });
        break;
      }
      case "rescue.audio.completed": {
        const audition = activeAudition;
        if (!audition || audition.requestId !== event.requestId) return;
        audition.serverCompleted = true;
        player.markTurnAudioComplete?.(event.requestId);
        if (!audition.playbackPending) {
          clearAuditionIndicator();
        }
        break;
      }
      case "turn.error": {
        player.stopAll();
        activeReplayId = null;
        incomingReplyAudio = null;
        clearAuditionIndicator();
        activeTurnId = null;
        playbackActiveTurnId = null;
        serverCompletedTurnId = null;
        brainstormWanted = false;
        abandonRecordingInProgress();
        const sessionEnded = SESSION_ENDING_ERROR_CODES.has(event.code);
        updateCore({
          phase: "idle",
          liveUserTranscript: "",
          isReplayingLastReply: false,
          ...(core.summaryPhase === "preparing" ? { summaryPhase: "off" as const } : {}),
          // A refusal is explained once, by the connection notice below
          ...(sessionEnded ? {} : { bannerMessage: event.message }),
        });
        if (sessionEnded) {
          endSessionAfterRefusal(event.message);
        }
        break;
      }
      default:
        // Events this stage does not handle (bubble assist, saved expressions, or
        // anything a newer gateway adds) are not an error.
        break;
    }
  };

  function openConnection() {
    if (socket) {
      socket.close();
      dropTurnInProgress();
    }
    // Each connection gets its own identity so a late event from a replaced socket
    // (for example its close) cannot disturb the new one.
    const connectionId = {};
    activeConnectionId = connectionId;
    const isCurrent = () => activeConnectionId === connectionId;
    cancelledTurnIds.clear();
    updateCore({
      connectionStatus: "connecting",
      bubbleAssist: resetForNewConnection(core.bubbleAssist),
    });
    socket = transport.connect({
      onOpen() {
        const openedSocket = socket;
        if (!openedSocket || !isCurrent()) return;
        if (!getAccessToken) {
          sendSessionStart(openedSocket, null);
          return;
        }
        void getAccessToken()
          .catch(() => null)
          .then((accessToken) => {
            // A newer connect() may have replaced this socket while we waited
            if (isCurrent() && socket === openedSocket) {
              sendSessionStart(openedSocket, accessToken);
            }
          });
      },
      onEvent(event) {
        if (isCurrent()) handleGatewayEvent(event);
      },
      onClose() {
        if (isCurrent()) handleUnexpectedClose();
      },
    });
  }

  /** A connection the app or the user asked for: the automatic attempts start over. */
  const connectFromScratch = (noticeWhileConnecting: ConnectionNotice | null) => {
    cancelPendingReconnect();
    reconnectAttempts = 0;
    updateCore({ connectionNotice: noticeWhileConnecting, bannerMessage: null });
    openConnection();
  };

  const connect = () => connectFromScratch(null);

  return {
    connect,

    getState() {
      return viewSnapshot;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    setGestureMode(mode) {
      if (core.phase !== "idle") return;
      updateCore({ gestureMode: mode });
    },

    async onMicPressIn() {
      if (core.gestureMode !== "hold") return;
      if (interruptPlayback()) return;
      await beginRecordingTurn("hold");
    },

    async onMicPressOut() {
      // A locked recording continues hands-free after the finger lifts
      if (core.gestureMode !== "hold" || core.isRecordingLocked) return;
      await commitRecordingTurn();
    },

    async onMicTap() {
      if (core.isRecordingLocked) {
        await commitRecordingTurn();
        return;
      }
      if (core.gestureMode !== "tap") return;
      if (interruptPlayback()) return;
      if (core.phase === "idle") {
        await beginRecordingTurn("tap");
      } else if (core.phase === "recording") {
        await commitRecordingTurn();
      }
    },

    cancelRecording,

    lockRecording() {
      if (
        core.phase !== "recording" ||
        core.gestureMode !== "hold" ||
        core.isRecordingLocked
      ) {
        return;
      }
      updateCore({ isRecordingLocked: true });
      onHaptic?.("recordingLocked");
    },

    retryConnection() {
      connectFromScratch(RECONNECTING_NOTICE);
    },

    subscribeMicLevel(listener) {
      micLevelListeners.add(listener);
      return () => {
        micLevelListeners.delete(listener);
      };
    },

    getDevTelemetry() {
      return devTelemetry;
    },

    setChineseRescueEnabled(enabled) {
      if (core.chineseRescueEnabled === enabled) return;
      if (!enabled) {
        stopAudition();
      }
      updateCore({
        chineseRescueEnabled: enabled,
        ...(enabled ? {} : { rescue: null, shelf: { ...core.shelf, rescue: null } }),
      });
      sendPreferenceUpdate({ chineseRescueEnabled: enabled });
      onPreferencesChanged?.(currentPreferences());
    },

    setTtsSpeed(speed) {
      if (core.ttsSpeed === speed) return;
      updateCore({ ttsSpeed: speed });
      sendPreferenceUpdate({ ttsSpeed: speed });
      onPreferencesChanged?.(currentPreferences());
    },

    setVoiceId(voiceId) {
      if (core.voiceId === voiceId) return;
      updateCore({ voiceId });
      sendPreferenceUpdate({ voiceId });
      onPreferencesChanged?.(currentPreferences());
    },

    applyStoredPreferences(stored) {
      const next = { ...currentPreferences(), ...stored };
      const changed = {
        ...(next.chineseRescueEnabled !== core.chineseRescueEnabled
          ? { chineseRescueEnabled: next.chineseRescueEnabled }
          : {}),
        ...(next.ttsSpeed !== core.ttsSpeed ? { ttsSpeed: next.ttsSpeed } : {}),
        ...(next.voiceId !== core.voiceId ? { voiceId: next.voiceId } : {}),
      };
      if (Object.keys(changed).length === 0) return;
      if (changed.chineseRescueEnabled === false) {
        stopAudition();
      }
      updateCore({
        ...changed,
        rescue: next.chineseRescueEnabled ? core.rescue : null,
      });
      // "Back to the default voice" (null) takes effect with the next session start
      const { voiceId: changedVoiceId, ...otherChanges } = changed;
      const update = {
        ...otherChanges,
        ...(typeof changedVoiceId === "string" ? { voiceId: changedVoiceId } : {}),
      };
      if (Object.keys(update).length > 0) {
        sendPreferenceUpdate(update);
      }
    },

    replayLastReply() {
      if (activeReplayId !== null) {
        // Tapping again while it plays stops the replay
        stopReplay();
        return;
      }
      const cached = lastReplyAudio;
      if (
        !cached ||
        cached.chunks.length === 0 ||
        core.phase !== "idle"
      ) {
        return;
      }
      stopAudition();
      replayCounter += 1;
      const replayId = `replay-${replayCounter}`;
      activeReplayId = replayId;
      updateCore({ phase: "playing", isReplayingLastReply: true });
      for (const chunk of cached.chunks) {
        player.enqueueChunk({
          turnId: replayId,
          pcmBase64: chunk.pcmBase64,
          sampleRateHz: chunk.sampleRateHz,
          onFirstAudioStarted() {},
          onDrained(drainedId) {
            if (drainedId !== replayId || activeReplayId !== replayId) return;
            activeReplayId = null;
            updateCore({ phase: "idle", isReplayingLastReply: false });
          },
        });
      }
      player.markTurnAudioComplete?.(replayId);
    },

    auditionRescueSuggestion(suggestionIndex) {
      const rescue = core.rescue;
      if (
        !rescue ||
        core.connectionStatus !== "connected" ||
        core.phase !== "idle" ||
        !rescue.suggestions[suggestionIndex]
      ) {
        return;
      }
      stopAudition();
      auditionCounter += 1;
      const requestId = `audition-${auditionCounter}`;
      activeAudition = {
        requestId,
        serverCompleted: false,
        playbackPending: false,
      };
      updateCore({ rescue: { ...rescue, auditioningIndex: suggestionIndex } });
      socket?.send({
        type: "rescue.audition",
        requestId,
        turnId: rescue.turnId,
        suggestionIndex,
      });
    },

    dismissRescueCard() {
      if (!core.rescue) return;
      stopAudition();
      updateCore({ rescue: null });
    },

    startFreshConversation() {
      // Nothing of the previous account may keep being recorded or played
      clearConversation();
      connect();
    },

    sendPersonaMessage(message) {
      if (core.connectionStatus !== "connected" || !socket) return false;
      socket.send(message);
      return true;
    },

    subscribePersonaEvents(listener) {
      personaListeners.add(listener);
      return () => {
        personaListeners.delete(listener);
      };
    },

    endConversation() {
      clearConversation();
    },

    requestBubbleAssist(messageId) {
      if (core.connectionStatus !== "connected") return;
      const message = core.messages.find((m) => m.id === messageId);
      if (!message) return;
      bubbleRequestCounter += 1;
      const requestId = `assist-${bubbleRequestCounter}`;
      const { state, request } = beginAssistRequest(core.bubbleAssist, message, requestId);
      if (!request) return;
      updateCore({ bubbleAssist: state });
      socket?.send({ type: "assist.request", requestId, ...request });
    },

    toggleSavedExpression(suggestion, sourceTurnId) {
      const removal = beginRemove(core.bubbleAssist, suggestion.english);
      if (removal.expressionId !== null) {
        if (!removeSavedExpression) return;
        const { expressionId } = removal;
        updateCore({ bubbleAssist: removal.state });
        const settle = (outcome: { ok: true } | { ok: false }) => {
          updateCore({
            bubbleAssist: finishRemove(core.bubbleAssist, suggestion.english, outcome),
          });
        };
        void removeSavedExpression(expressionId).then(
          () => settle({ ok: true }),
          () => settle({ ok: false }),
        );
        return;
      }
      bubbleRequestCounter += 1;
      const requestId = `save-${bubbleRequestCounter}`;
      const { state, send } = beginSave(core.bubbleAssist, suggestion.english, requestId);
      if (!send) return;
      if (core.connectionStatus !== "connected" || !socket) {
        updateCore({ bubbleAssist: failSave(core.bubbleAssist, suggestion.english) });
        return;
      }
      updateCore({ bubbleAssist: state });
      socket.send({
        type: "expression.save",
        requestId,
        english: suggestion.english,
        chineseNote: suggestion.chineseNote,
        register: suggestion.register,
        ...(sourceTurnId !== undefined ? { sourceTurnId } : {}),
      });
    },

    openBrainstorm,

    closeBrainstorm,

    startSummary() {
      if (
        core.connectionStatus !== "connected" ||
        !socket ||
        core.summaryPhase !== "off" ||
        core.debrief !== null
      ) {
        return;
      }
      quietStage();
      wrapUpCounter += 1;
      summaryRequestId = `summary-${wrapUpCounter}`;
      // The coach is about to speak: no new recording until then
      updateCore({ summaryPhase: "preparing", phase: "processing" });
      socket.send({ type: "session.summary_start", requestId: summaryRequestId });
    },

    requestDebrief: askForDebrief,

    auditionDebriefUpgrade(upgradeIndex) {
      const view = core.debrief;
      if (view?.status !== "ready" || !view.debrief.upgrades[upgradeIndex]) return;
      const wasPlaying = view.auditioningIndex === upgradeIndex;
      stopAudition();
      if (wasPlaying || core.connectionStatus !== "connected" || !socket) return;
      auditionCounter += 1;
      const requestId = `audition-${auditionCounter}`;
      activeAudition = { requestId, serverCompleted: false, playbackPending: false };
      updateCore({ debrief: { ...view, auditioningIndex: upgradeIndex } });
      socket.send({ type: "debrief.audition", requestId, upgradeIndex });
    },

    async dispose() {
      // Detach first: the close that follows is ours and must not trigger a reconnection
      cancelPendingReconnect();
      activeConnectionId = null;
      activeTurnId = null;
      if (core.phase === "recording") {
        leaveRecording({ phase: "idle", liveUserTranscript: "" });
      }
      await stopRecorder();
      player.stopAll();
      socket?.close();
      socket = null;
    },
  };
}

function scheduleWithSetTimeout(callback: () => void, delayMs: number): () => void {
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
}

/** True when the patch would change at least one field of the current object. */
function differs<T extends object>(current: T, patch: Partial<T>): boolean {
  for (const key of Object.keys(patch) as Array<keyof T>) {
    if (current[key] !== patch[key]) return true;
  }
  return false;
}

/** The list with this message added, or updated in place. */
function withMessage(
  messages: readonly ChatBubbleMessage[],
  updated: ChatBubbleMessage,
): readonly ChatBubbleMessage[] {
  if (!messages.some((m) => m.id === updated.id)) return [...messages, updated];
  return messages.map((m) => (m.id === updated.id ? { ...m, ...updated } : m));
}

function rescueCardOf(rescue: RescueState | null): RescueCardViewState | null {
  return rescue
    ? {
        title: "你可以這樣說",
        suggestions: rescue.suggestions,
        auditioningIndex: rescue.auditioningIndex,
      }
    : null;
}

function deriveViewState(core: InternalCoreState): ConversationViewState {
  const inSideChat = core.thread === "brainstorm";
  const main = inSideChat ? core.shelf : core;
  return {
    connectionStatus: core.connectionStatus,
    connectionNotice: core.connectionNotice,
    phase: core.phase,
    gestureMode: core.gestureMode,
    isRecordingLocked: core.isRecordingLocked,
    micLabel: resolveMicLabel(core),
    liveUserTranscript: core.liveUserTranscript,
    messages: main.messages,
    bannerMessage: core.bannerMessage,
    chineseRescueEnabled: core.chineseRescueEnabled,
    chineseRescueLabel: "即時切中文求救",
    rescueCard: rescueCardOf(main.rescue),
    ttsSpeed: core.ttsSpeed,
    voiceId: core.voiceId,
    canReplayLastReply: main.canReplayLastReply,
    isReplayingLastReply: core.isReplayingLastReply,
    bubbleAssist: core.bubbleAssist,
    brainstorm: inSideChat
      ? {
          messages: core.messages,
          rescueCard: rescueCardOf(core.rescue),
          canReplayLastReply: core.canReplayLastReply,
        }
      : null,
    summaryPhase: core.summaryPhase,
    debrief: core.debrief,
  };
}

/**
 * The single line under the microphone button: one short status per state, never technical.
 * By product rule the interface carries no helper notes: there is no second line, and
 * nothing at all while the microphone is simply ready.
 */
function resolveMicLabel(core: InternalCoreState): string {
  const isHold = core.gestureMode === "hold";
  switch (core.phase) {
    case "recording":
      return isHold && !core.isRecordingLocked ? "放開送出" : "點一下送出";
    case "processing":
      return "思考中…";
    case "playing":
      return core.isReplayingLastReply ? "重播中…" : "回應中…";
    case "idle":
      if (core.connectionStatus !== "connected") {
        // The microphone cannot start a turn yet; say so instead of inviting a press
        return core.connectionNotice?.canRetry ? "暫時無法開始" : "連線中…";
      }
      // Ready to talk: the mode switch right below already says how, so no words here.
      return "";
  }
}
