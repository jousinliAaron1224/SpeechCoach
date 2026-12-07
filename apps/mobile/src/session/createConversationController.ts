import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
  RecordingGestureMode,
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
  ttfaMs?: number;
  gatewayMetrics?: ServerTurnMetrics;
}

export interface ConversationViewState {
  connectionStatus: ConnectionStatus;
  region: string | null;
  providerMode: "live" | "mock" | null;
  phase: ConversationPhase;
  gestureMode: RecordingGestureMode;
  activeTurnId: string | null;
  liveUserTranscript: string;
  messages: readonly ChatBubbleMessage[];
  lastTtfaMs: number | null;
  bannerMessage: string | null;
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
  start(onChunk: (pcmBase64: string) => void): Promise<void>;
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
  onTurnTtfaMeasured?: (telemetry: TurnTtfaTelemetry) => void;
}

export interface ConversationController {
  connect(): void;
  getState(): ConversationViewState;
  subscribe(listener: () => void): () => void;
  setGestureMode(mode: RecordingGestureMode): void;
  onMicPressIn(): Promise<void>;
  onMicPressOut(): Promise<void>;
  onMicTap(): Promise<void>;
  dispose(): Promise<void>;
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
  } = options;

  let socket: GatewaySocketHandle | null = null;
  let turnCounter = 0;
  let speechStoppedAtMs: number | null = null;
  let serverCompletedTurnId: string | null = null;
  let playbackActiveTurnId: string | null = null;
  let pendingRecorderStart: Promise<void> | null = null;
  const measuredTurns = new Set<string>();
  const turnTtfaByTurnId = new Map<string, number>();

  let state: ConversationViewState = {
    connectionStatus: "disconnected",
    region: null,
    providerMode: null,
    phase: "idle",
    gestureMode: "hold",
    activeTurnId: null,
    liveUserTranscript: "",
    messages: [],
    lastTtfaMs: null,
    bannerMessage: null,
  };

  const listeners = new Set<() => void>();

  const setState = (patch: Partial<ConversationViewState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) {
      listener();
    }
  };

  const upsertMessage = (updated: ChatBubbleMessage) => {
    const existingIdx = state.messages.findIndex((m) => m.id === updated.id);
    if (existingIdx === -1) {
      setState({ messages: [...state.messages, updated] });
      return;
    }
    const next = [...state.messages];
    next[existingIdx] = { ...next[existingIdx]!, ...updated };
    setState({ messages: next });
  };

  const beginRecordingTurn = async (mode: RecordingGestureMode) => {
    if (state.connectionStatus !== "connected" || state.phase !== "idle") {
      return;
    }
    turnCounter += 1;
    const turnId = `turn-${turnCounter}`;
    speechStoppedAtMs = null;
    serverCompletedTurnId = null;
    playbackActiveTurnId = null;

    setState({
      phase: "recording",
      activeTurnId: turnId,
      liveUserTranscript: "",
      bannerMessage: null,
    });

    socket?.send({
      type: "turn.start",
      turnId,
      mode,
      sampleRateHz: recorder.sampleRateHz,
      clientStartedAtMs: Math.round(now()),
    });

    const startTask = recorder.start((pcmBase64) => {
      if (state.phase !== "recording" || state.activeTurnId !== turnId) return;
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
      setState({
        phase: "idle",
        activeTurnId: null,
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
    if (state.phase !== "recording" || !state.activeTurnId) {
      return;
    }
    const turnId = state.activeTurnId;
    setState({
      phase: "processing",
    });

    if (pendingRecorderStart) {
      await pendingRecorderStart.catch(() => {});
    }
    await recorder.stop();
    const stoppedAt = now();
    speechStoppedAtMs = stoppedAt;

    socket?.send({
      type: "turn.stop",
      turnId,
      clientStoppedAtMs: Math.round(stoppedAt),
    });
  };

  const handleGatewayEvent = (event: GatewayToClientEvent) => {
    switch (event.type) {
      case "session.ready": {
        setState({
          connectionStatus: "connected",
          region: event.region,
          providerMode: event.providerMode,
        });
        break;
      }
      case "transcript.interim": {
        if (event.turnId !== state.activeTurnId) return;
        setState({ liveUserTranscript: event.text });
        break;
      }
      case "transcript.final": {
        setState({ liveUserTranscript: "" });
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
        player.enqueueChunk({
          turnId: event.turnId,
          pcmBase64: event.pcmBase64,
          sampleRateHz: event.sampleRateHz,
          onFirstAudioStarted() {
            if (!measuredTurns.has(event.turnId) && speechStoppedAtMs !== null) {
              measuredTurns.add(event.turnId);
              const ttfaMs = Math.max(0, Math.round(now() - speechStoppedAtMs));
              turnTtfaByTurnId.set(event.turnId, ttfaMs);
              setState({
                phase: "playing",
                lastTtfaMs: ttfaMs,
              });
              const existingAssistant = state.messages.find(
                (m) => m.id === `${event.turnId}:assistant`,
              );
              if (existingAssistant) {
                upsertMessage({ ...existingAssistant, ttfaMs });
              }
              onTurnTtfaMeasured?.({ turnId: event.turnId, ttfaMs });
            } else {
              setState({ phase: "playing" });
            }
          },
          onDrained(drainedTurnId) {
            if (playbackActiveTurnId === drainedTurnId) {
              playbackActiveTurnId = null;
            }
            if (serverCompletedTurnId === drainedTurnId) {
              setState({
                phase: "idle",
                activeTurnId: null,
              });
            }
          },
        });
        break;
      }
      case "turn.completed": {
        serverCompletedTurnId = event.turnId;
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
          setState({
            phase: "idle",
            activeTurnId: null,
          });
        }
        break;
      }
      case "turn.error": {
        player.stopAll();
        playbackActiveTurnId = null;
        serverCompletedTurnId = null;
        setState({
          phase: "idle",
          activeTurnId: null,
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
      setState({ connectionStatus: "connecting", bannerMessage: null });
      socket = transport.connect({
        onOpen() {
          socket?.send({ type: "session.start" });
        },
        onEvent: handleGatewayEvent,
        onClose() {
          setState({
            connectionStatus: "disconnected",
            phase: "idle",
            activeTurnId: null,
          });
        },
      });
    },

    getState() {
      return state;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    setGestureMode(mode) {
      if (state.phase !== "idle") return;
      setState({ gestureMode: mode });
    },

    async onMicPressIn() {
      if (state.gestureMode !== "hold") return;
      await beginRecordingTurn("hold");
    },

    async onMicPressOut() {
      if (state.gestureMode !== "hold") return;
      await commitRecordingTurn();
    },

    async onMicTap() {
      if (state.gestureMode !== "tap") return;
      if (state.phase === "idle") {
        await beginRecordingTurn("tap");
      } else if (state.phase === "recording") {
        await commitRecordingTurn();
      }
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
