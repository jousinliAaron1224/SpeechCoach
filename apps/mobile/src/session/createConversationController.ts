import {
  DEFAULT_TTS_SPEED,
  type TtsSpeed,
} from "@speechcoach/protocol";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
  RecordingGestureMode,
  RescueSuggestion,
  ServerTurnMetrics,
} from "@speechcoach/protocol";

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
  /** @deprecated Developer telemetry; moving to `getDevTelemetry()`. Do not render. */
  ttfaMs?: number;
  /** @deprecated Developer telemetry; moving to `getDevTelemetry()`. Do not render. */
  gatewayMetrics?: ServerTurnMetrics;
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
  /** @deprecated Carries developer wording; use `connectionNotice`. */
  connectionLabel: string;
  /** Null while connected or first connecting; otherwise a friendly notice. */
  connectionNotice: ConnectionNotice | null;
  phase: ConversationPhase;
  gestureMode: RecordingGestureMode;
  /** A hold-to-talk recording was locked hands-free; a tap on the mic now ends and sends it. */
  isRecordingLocked: boolean;
  micLabel: string;
  micHint: string;
  liveUserTranscript: string;
  messages: readonly ChatBubbleMessage[];
  /** @deprecated Developer telemetry; use `getDevTelemetry()`. */
  lastTtfaMs: number | null;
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
}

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
    onFirstAudioStarted: () => void;
    onDrained: (turnId: string) => void;
  }): void;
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
  dispose(): Promise<void>;
}

interface InternalCoreState {
  connectionStatus: ConnectionStatus;
  providerMode: "live" | "mock" | null;
  phase: ConversationPhase;
  gestureMode: RecordingGestureMode;
  liveUserTranscript: string;
  messages: readonly ChatBubbleMessage[];
  lastTtfaMs: number | null;
  bannerMessage: string | null;
  chineseRescueEnabled: boolean;
  rescue: {
    turnId: string;
    suggestions: readonly RescueSuggestion[];
    auditioningIndex: number | null;
  } | null;
  ttsSpeed: TtsSpeed;
  voiceId: string | null;
  canReplayLastReply: boolean;
}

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
  } = options;

  let socket: GatewaySocketHandle | null = null;
  let turnCounter = 0;
  let activeTurnId: string | null = null;
  let speechStoppedAtMs: number | null = null;
  let serverCompletedTurnId: string | null = null;
  let playbackActiveTurnId: string | null = null;
  let pendingRecorderStart: Promise<void> | null = null;
  let auditionCounter = 0;
  let activeAudition: {
    requestId: string;
    serverCompleted: boolean;
    playbackPending: boolean;
  } | null = null;
  /** Audio of the reply still arriving; becomes replayable once its turn completes. */
  let incomingReplyAudio: CachedReplyAudio | null = null;
  let lastReplyAudio: CachedReplyAudio | null = null;
  let activeConnectionId: object | null = null;
  let replayCounter = 0;
  let activeReplayId: string | null = null;
  const measuredTurns = new Set<string>();
  const turnTtfaByTurnId = new Map<string, number>();

  let core: InternalCoreState = {
    connectionStatus: "disconnected",
    providerMode: null,
    phase: "idle",
    gestureMode: "hold",
    liveUserTranscript: "",
    messages: [],
    lastTtfaMs: null,
    bannerMessage: null,
    chineseRescueEnabled: options.initialChineseRescueEnabled ?? true,
    rescue: null,
    ttsSpeed: DEFAULT_TTS_SPEED,
    voiceId: null,
    canReplayLastReply: false,
  };

  let viewSnapshot: ConversationViewState = deriveViewState(core);
  const listeners = new Set<() => void>();

  const updateCore = (patch: Partial<InternalCoreState>) => {
    core = { ...core, ...patch };
    viewSnapshot = deriveViewState(core);
    for (const listener of listeners) {
      listener();
    }
  };

  const upsertMessage = (updated: ChatBubbleMessage) => {
    const existingIdx = core.messages.findIndex((m) => m.id === updated.id);
    if (existingIdx === -1) {
      updateCore({ messages: [...core.messages, updated] });
      return;
    }
    const next = [...core.messages];
    next[existingIdx] = { ...next[existingIdx]!, ...updated };
    updateCore({ messages: next });
  };

  const clearAuditionIndicator = () => {
    activeAudition = null;
    if (core.rescue && core.rescue.auditioningIndex !== null) {
      updateCore({ rescue: { ...core.rescue, auditioningIndex: null } });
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
    if (core.phase === "playing") {
      updateCore({ phase: "idle" });
    }
  };

  const beginRecordingTurn = async (mode: RecordingGestureMode) => {
    if (core.connectionStatus !== "connected" || core.phase !== "idle") {
      return;
    }
    stopAudition();
    turnCounter += 1;
    const turnId = `turn-${turnCounter}`;
    activeTurnId = turnId;
    speechStoppedAtMs = null;
    serverCompletedTurnId = null;
    playbackActiveTurnId = null;

    updateCore({
      phase: "recording",
      liveUserTranscript: "",
      bannerMessage: null,
    });

    socket?.send({
      type: "turn.start",
      turnId,
      mode,
      sampleRateHz: recorder.sampleRateHz,
    });

    const startTask = recorder.start((pcmBase64) => {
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
    });
    pendingRecorderStart = startTask;

    try {
      await startTask;
    } catch (err) {
      socket?.send({ type: "turn.cancel", turnId });
      if (activeTurnId === turnId) {
        activeTurnId = null;
      }
      updateCore({
        phase: "idle",
        bannerMessage:
          err instanceof Error ? err.message : "無法啟用麥克風，請檢查權限設定。",
      });
    } finally {
      if (pendingRecorderStart === startTask) {
        pendingRecorderStart = null;
      }
    }
  };

  const commitRecordingTurn = async () => {
    if (core.phase !== "recording" || !activeTurnId) {
      return;
    }
    const turnId = activeTurnId;
    updateCore({
      phase: "processing",
    });

    if (pendingRecorderStart) {
      await pendingRecorderStart.catch(() => {});
    }
    await recorder.stop();
    speechStoppedAtMs = now();

    socket?.send({
      type: "turn.stop",
      turnId,
    });
  };

  const handleGatewayEvent = (event: GatewayToClientEvent) => {
    switch (event.type) {
      case "session.ready": {
        updateCore({
          connectionStatus: "connected",
          providerMode: event.providerMode,
        });
        break;
      }
      case "transcript.interim": {
        if (event.turnId !== activeTurnId) return;
        updateCore({ liveUserTranscript: event.text });
        break;
      }
      case "transcript.final": {
        updateCore({ liveUserTranscript: "" });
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
          ttfaMs: turnTtfaByTurnId.get(event.turnId),
        });
        break;
      }
      case "assistant.audio.chunk": {
        playbackActiveTurnId = event.turnId;
        if (incomingReplyAudio?.turnId !== event.turnId) {
          incomingReplyAudio = { turnId: event.turnId, chunks: [] };
        }
        incomingReplyAudio.chunks.push({
          pcmBase64: event.pcmBase64,
          sampleRateHz: event.sampleRateHz,
        });
        player.enqueueChunk({
          turnId: event.turnId,
          pcmBase64: event.pcmBase64,
          sampleRateHz: event.sampleRateHz,
          onFirstAudioStarted() {
            if (!measuredTurns.has(event.turnId) && speechStoppedAtMs !== null) {
              measuredTurns.add(event.turnId);
              const ttfaMs = Math.max(0, Math.round(now() - speechStoppedAtMs));
              turnTtfaByTurnId.set(event.turnId, ttfaMs);
              updateCore({
                phase: "playing",
                lastTtfaMs: ttfaMs,
              });
              const existingAssistant = core.messages.find(
                (m) => m.id === `${event.turnId}:assistant`,
              );
              if (existingAssistant) {
                upsertMessage({ ...existingAssistant, ttfaMs });
              }
              onTurnTtfaMeasured?.({ turnId: event.turnId, ttfaMs });
            } else {
              updateCore({ phase: "playing" });
            }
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
        if (incomingReplyAudio?.turnId === event.turnId) {
          // Only a reply that finished cleanly replaces the replayable one
          lastReplyAudio = incomingReplyAudio;
          incomingReplyAudio = null;
          if (!core.canReplayLastReply) {
            updateCore({ canReplayLastReply: true });
          }
        }
        upsertMessage({
          id: `${event.turnId}:assistant`,
          turnId: event.turnId,
          role: "assistant",
          text: event.assistantText,
          isStreaming: false,
          ttfaMs: turnTtfaByTurnId.get(event.turnId),
          gatewayMetrics: event.metrics,
        });
        if (playbackActiveTurnId !== event.turnId) {
          activeTurnId = null;
          updateCore({ phase: "idle" });
        }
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
        updateCore({
          phase: "idle",
          liveUserTranscript: "",
          bannerMessage: event.message,
        });
        break;
      }
    }
  };

  return {
    connect() {
      socket?.close();
      // Each connection gets its own identity so a late event from a replaced socket
      // (for example its close) cannot disturb the new one.
      const connectionId = {};
      activeConnectionId = connectionId;
      const isCurrent = () => activeConnectionId === connectionId;
      updateCore({ connectionStatus: "connecting", bannerMessage: null });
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
          if (!isCurrent()) return;
          activeTurnId = null;
          incomingReplyAudio = null;
          stopReplay();
          stopAudition();
          updateCore({
            connectionStatus: "disconnected",
            phase: "idle",
            // A new gateway session cannot audition the old suggestions
            rescue: null,
          });
        },
      });
    },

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
      await beginRecordingTurn("hold");
    },

    async onMicPressOut() {
      if (core.gestureMode !== "hold") return;
      await commitRecordingTurn();
    },

    async onMicTap() {
      if (core.gestureMode !== "tap") return;
      if (core.phase === "idle") {
        await beginRecordingTurn("tap");
      } else if (core.phase === "recording") {
        await commitRecordingTurn();
      }
    },

    setChineseRescueEnabled(enabled) {
      if (core.chineseRescueEnabled === enabled) return;
      if (!enabled) {
        stopAudition();
      }
      updateCore({
        chineseRescueEnabled: enabled,
        rescue: enabled ? core.rescue : null,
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
      updateCore({ phase: "playing" });
      for (const chunk of cached.chunks) {
        player.enqueueChunk({
          turnId: replayId,
          pcmBase64: chunk.pcmBase64,
          sampleRateHz: chunk.sampleRateHz,
          onFirstAudioStarted() {},
          onDrained(drainedId) {
            if (drainedId !== replayId || activeReplayId !== replayId) return;
            activeReplayId = null;
            updateCore({ phase: "idle" });
          },
        });
      }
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
      stopReplay();
      stopAudition();
      player.stopAll();
      incomingReplyAudio = null;
      lastReplyAudio = null;
      activeTurnId = null;
      updateCore({
        messages: [],
        rescue: null,
        liveUserTranscript: "",
        lastTtfaMs: null,
        canReplayLastReply: false,
        phase: "idle",
      });
      this.connect();
    },

    // Design-system contract stubs: behaviour is implemented test-first.
    async cancelRecording() {},
    lockRecording() {},
    retryConnection() {
      this.connect();
    },
    subscribeMicLevel() {
      return () => {};
    },
    getDevTelemetry() {
      return {
        providerMode: core.providerMode,
        connectionStatus: core.connectionStatus,
        lastTtfaMs: core.lastTtfaMs,
        turns: [],
      };
    },

    async dispose() {
      if (pendingRecorderStart) {
        await pendingRecorderStart.catch(() => {});
      }
      await recorder.stop();
      player.stopAll();
      socket?.close();
      socket = null;
    },
  };
}

function deriveViewState(core: InternalCoreState): ConversationViewState {
  const micCopy = resolveMicCopy(
    core.phase,
    core.gestureMode,
    core.rescue !== null,
  );
  const connectionLabel =
    core.connectionStatus === "connected"
      ? `已連線${core.providerMode === "mock" ? "（本機模擬）" : ""}`
      : core.connectionStatus === "connecting"
        ? "連線中…"
        : "離線・點此重連";

  return {
    connectionStatus: core.connectionStatus,
    connectionLabel,
    connectionNotice: null,
    phase: core.phase,
    gestureMode: core.gestureMode,
    isRecordingLocked: false,
    micLabel: micCopy.label,
    micHint: micCopy.hint,
    liveUserTranscript: core.liveUserTranscript,
    messages: core.messages,
    lastTtfaMs: core.lastTtfaMs,
    bannerMessage: core.bannerMessage,
    chineseRescueEnabled: core.chineseRescueEnabled,
    chineseRescueLabel: "即時切中文求救",
    rescueCard: core.rescue
      ? {
          title: "你可以這樣說",
          suggestions: core.rescue.suggestions,
          auditioningIndex: core.rescue.auditioningIndex,
        }
      : null,
    ttsSpeed: core.ttsSpeed,
    voiceId: core.voiceId,
    canReplayLastReply: core.canReplayLastReply,
    isReplayingLastReply: false,
  };
}

function resolveMicCopy(
  phase: ConversationPhase,
  mode: RecordingGestureMode,
  hasRescueCard: boolean,
): { label: string; hint: string } {
  switch (phase) {
    case "recording":
      return {
        label: mode === "hold" ? "放開結束發言" : "點擊結束發言",
        hint: "慢慢思考沒關係，停頓不會自動切斷",
      };
    case "processing":
      return {
        label: "正在理解並生成回應…",
        hint: "句級切分極低延遲串流處理中",
      };
    case "playing":
      return {
        label: "AI 夥伴回應播報中…",
        hint: "播放完畢即可接續下一輪對話",
      };
    case "idle":
      if (hasRescueCard) {
        return {
          label: mode === "hold" ? "按住跟著唸這句接續對話" : "點擊開始跟著唸這句接續對話",
          hint: "挑一句順口的唸出來，對話就會自然接下去",
        };
      }
      return {
        label: mode === "hold" ? "按住開始說英文" : "點擊開始說英文",
        hint:
          mode === "hold"
            ? "按住麥克風說話，講完再鬆手"
            : "點一下開始錄音，講完再點一下送出",
      };
  }
}
