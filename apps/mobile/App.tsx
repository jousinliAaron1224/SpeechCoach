import { useAudioRecorder } from "@siteed/expo-audio-studio";
import { StatusBar } from "expo-status-bar";
import React, {
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { createStudioStreamingRecorder } from "./src/audio/pcmAudioRecorder";
import { createStreamingAudioPlayer } from "./src/audio/streamingAudioPlayer";
import {
  type ChatBubbleMessage,
  type ConversationPhase,
  createConversationController,
} from "./src/session/createConversationController";
import { createWebSocketGatewayTransport } from "./src/transport/wsGatewayTransport";

export default function App() {
  const studioRecorder = useAudioRecorder();
  const studioRecorderRef = useRef(studioRecorder);
  studioRecorderRef.current = studioRecorder;

  const scrollViewRef = useRef<ScrollView | null>(null);

  const controller = useMemo(
    () =>
      createConversationController({
        transport: createWebSocketGatewayTransport(),
        recorder: createStudioStreamingRecorder(() => studioRecorderRef.current),
        player: createStreamingAudioPlayer(),
        onTurnTtfaMeasured({ turnId, ttfaMs }) {
          console.info(
            JSON.stringify({
              event: "turn.ttfa",
              turnId,
              ttfaMs,
              underOneSecond: ttfaMs < 1_000,
            }),
          );
        },
      }),
    [],
  );

  useEffect(() => {
    controller.connect();
    return () => {
      void controller.dispose();
    };
  }, [controller]);

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );

  useEffect(() => {
    scrollViewRef.current?.scrollToEnd({ animated: true });
  }, [state.messages.length, state.liveUserTranscript, state.phase]);

  const canSwitchMode = state.phase === "idle";
  const isReadyToSpeak =
    state.connectionStatus === "connected" &&
    (state.phase === "idle" || state.phase === "recording");

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <View style={styles.container}>
        {/* Top Header & TTFA Telemetry Strip */}
        <View style={styles.header}>
          <View>
            <Text style={styles.brandTitle}>SpeechCoach</Text>
            <Text style={styles.brandSubtitle}>低壓力職場英文對話夥伴</Text>
          </View>

          <View style={styles.headerRight}>
            {state.lastTtfaMs !== null ? (
              <View
                style={[
                  styles.ttfaBadge,
                  state.lastTtfaMs < 1000
                    ? styles.ttfaBadgeFast
                    : styles.ttfaBadgeWarm,
                ]}
              >
                <Text style={styles.ttfaBadgeText}>
                  TTFA {state.lastTtfaMs} ms
                </Text>
              </View>
            ) : null}

            <Pressable
              onPress={() => {
                if (state.connectionStatus === "disconnected") {
                  controller.connect();
                }
              }}
              style={[
                styles.connectionPill,
                state.connectionStatus === "connected"
                  ? styles.connectionOnline
                  : styles.connectionOffline,
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  state.connectionStatus === "connected"
                    ? styles.dotOnline
                    : styles.dotOffline,
                ]}
              />
              <Text style={styles.connectionText}>
                {state.connectionStatus === "connected"
                  ? `已連線${state.providerMode === "mock" ? "（本機模擬）" : ""}`
                  : state.connectionStatus === "connecting"
                    ? "連線中…"
                    : "離線・點此重連"}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Conversation Stream */}
        <ScrollView
          ref={scrollViewRef}
          style={styles.chatScroll}
          contentContainerStyle={styles.chatContent}
        >
          {state.messages.length === 0 && state.phase === "idle" ? (
            <View style={styles.welcomeCard}>
              <Text style={styles.welcomeTitle}>準備好就可以開始開口</Text>
              <Text style={styles.welcomeBody}>
                試著用英文聊聊今天的工作進度、跨國會議開場，或任何想練習的話題。思考停頓時系統絕不會搶話打斷你。
              </Text>
            </View>
          ) : null}

          {state.messages.map((msg) => (
            <MessageBubble key={msg.id} message={msg} />
          ))}

          {state.phase === "recording" ? (
            <View style={styles.liveRecordingBubble}>
              <Text style={styles.liveRecordingLabel}>
                正在聆聽（思考停頓不會中斷）
              </Text>
              <Text style={styles.liveRecordingText}>
                {state.liveUserTranscript.length > 0
                  ? state.liveUserTranscript
                  : "請直接開口說英文…"}
              </Text>
            </View>
          ) : null}
        </ScrollView>

        {/* Recoverable Notice Banner */}
        {state.bannerMessage ? (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{state.bannerMessage}</Text>
          </View>
        ) : null}

        {/* Dual-Gesture Recording Dock */}
        <View style={styles.dock}>
          <View style={styles.modeSwitch}>
            <Pressable
              disabled={!canSwitchMode}
              onPress={() => controller.setGestureMode("hold")}
              style={[
                styles.modeOption,
                state.gestureMode === "hold" && styles.modeOptionActive,
              ]}
            >
              <Text
                style={[
                  styles.modeOptionText,
                  state.gestureMode === "hold" && styles.modeOptionTextActive,
                ]}
              >
                按住說話
              </Text>
            </Pressable>

            <Pressable
              disabled={!canSwitchMode}
              onPress={() => controller.setGestureMode("tap")}
              style={[
                styles.modeOption,
                state.gestureMode === "tap" && styles.modeOptionActive,
              ]}
            >
              <Text
                style={[
                  styles.modeOptionText,
                  state.gestureMode === "tap" && styles.modeOptionTextActive,
                ]}
              >
                點擊開始／結束
              </Text>
            </Pressable>
          </View>

          <Pressable
            disabled={!isReadyToSpeak}
            onPressIn={() => {
              void controller.onMicPressIn();
            }}
            onPressOut={() => {
              void controller.onMicPressOut();
            }}
            onPress={() => {
              void controller.onMicTap();
            }}
            style={({ pressed }) => [
              styles.micButton,
              state.phase === "recording" && styles.micButtonRecording,
              !isReadyToSpeak && styles.micButtonDisabled,
              pressed && state.gestureMode === "hold" && styles.micButtonPressed,
            ]}
          >
            <Text style={styles.micButtonLabel}>
              {resolveMicLabel(state.phase, state.gestureMode)}
            </Text>
            <Text style={styles.micButtonHint}>
              {resolveMicSubHint(state.phase, state.gestureMode)}
            </Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

function MessageBubble({ message }: { message: ChatBubbleMessage }) {
  const isUser = message.role === "user";
  return (
    <View
      style={[
        styles.bubbleWrapper,
        isUser ? styles.bubbleWrapperUser : styles.bubbleWrapperAssistant,
      ]}
    >
      <View
        style={[
          styles.bubble,
          isUser ? styles.bubbleUser : styles.bubbleAssistant,
        ]}
      >
        <Text
          style={[
            styles.bubbleText,
            isUser ? styles.bubbleTextUser : styles.bubbleTextAssistant,
          ]}
        >
          {message.text}
          {message.isStreaming ? " ▍" : ""}
        </Text>
      </View>

      {!isUser && message.ttfaMs !== undefined ? (
        <Text style={styles.metricsCaption}>
          端到端 TTFA {message.ttfaMs} ms
          {message.gatewayMetrics
            ? ` · STT ${message.gatewayMetrics.sttFinalizeMs} ms · LLM ${message.gatewayMetrics.llmFirstSentenceMs} ms · TTS ${message.gatewayMetrics.ttsFirstAudioMs} ms`
            : ""}
        </Text>
      ) : null}
    </View>
  );
}

function resolveMicLabel(
  phase: ConversationPhase,
  mode: "hold" | "tap",
): string {
  switch (phase) {
    case "recording":
      return mode === "hold" ? "放開結束發言" : "點擊結束發言";
    case "processing":
      return "正在理解並生成回應…";
    case "playing":
      return "AI 夥伴回應播報中…";
    case "idle":
      return mode === "hold" ? "按住開始說英文" : "點擊開始說英文";
  }
}

function resolveMicSubHint(
  phase: ConversationPhase,
  mode: "hold" | "tap",
): string {
  switch (phase) {
    case "recording":
      return "慢慢思考沒關係，停頓不會自動切斷";
    case "processing":
      return "句級切分極低延遲串流處理中";
    case "playing":
      return "播放完畢即可接續下一輪對話";
    case "idle":
      return mode === "hold"
        ? "按住麥克風說話，講完再鬆手"
        : "點一下開始錄音，講完再點一下送出";
  }
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#F7F6F2",
  },
  container: {
    flex: 1,
    backgroundColor: "#F7F6F2",
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#E6E3DA",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  brandTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#1D2624",
    letterSpacing: -0.3,
  },
  brandSubtitle: {
    fontSize: 12,
    color: "#63706C",
    marginTop: 2,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  ttfaBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  ttfaBadgeFast: {
    backgroundColor: "#E1F3EB",
  },
  ttfaBadgeWarm: {
    backgroundColor: "#F6EBD9",
  },
  ttfaBadgeText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#1B5E43",
  },
  connectionPill: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    gap: 6,
  },
  connectionOnline: {
    backgroundColor: "#ECEAE3",
  },
  connectionOffline: {
    backgroundColor: "#F9E3DF",
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  dotOnline: {
    backgroundColor: "#1F8A5B",
  },
  dotOffline: {
    backgroundColor: "#C84B31",
  },
  connectionText: {
    fontSize: 12,
    fontWeight: "500",
    color: "#2E3835",
  },
  chatScroll: {
    flex: 1,
  },
  chatContent: {
    paddingHorizontal: 18,
    paddingVertical: 20,
    gap: 14,
  },
  welcomeCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E8E5DC",
  },
  welcomeTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#1D2624",
    marginBottom: 8,
  },
  welcomeBody: {
    fontSize: 14,
    lineHeight: 21,
    color: "#55625E",
  },
  bubbleWrapper: {
    maxWidth: "86%",
  },
  bubbleWrapperUser: {
    alignSelf: "flex-end",
    alignItems: "flex-end",
  },
  bubbleWrapperAssistant: {
    alignSelf: "flex-start",
    alignItems: "flex-start",
  },
  bubble: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 18,
  },
  bubbleUser: {
    backgroundColor: "#1F4E43",
    borderBottomRightRadius: 4,
  },
  bubbleAssistant: {
    backgroundColor: "#FFFFFF",
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: "#E5E2D9",
  },
  bubbleText: {
    fontSize: 16,
    lineHeight: 23,
  },
  bubbleTextUser: {
    color: "#FFFFFF",
  },
  bubbleTextAssistant: {
    color: "#1D2624",
  },
  metricsCaption: {
    marginTop: 5,
    fontSize: 11,
    color: "#73807B",
    paddingHorizontal: 4,
  },
  liveRecordingBubble: {
    alignSelf: "flex-end",
    maxWidth: "88%",
    backgroundColor: "#EBF4F1",
    borderWidth: 1,
    borderColor: "#B7D9CE",
    borderRadius: 16,
    paddingHorizontal: 15,
    paddingVertical: 12,
  },
  liveRecordingLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: "#1F6F58",
    marginBottom: 4,
  },
  liveRecordingText: {
    fontSize: 15,
    lineHeight: 21,
    color: "#22332E",
  },
  banner: {
    marginHorizontal: 18,
    marginBottom: 8,
    backgroundColor: "#FDF3E7",
    borderColor: "#ECC89B",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bannerText: {
    fontSize: 13,
    color: "#6B4A1E",
  },
  dock: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 18,
    backgroundColor: "#FFFFFF",
    borderTopWidth: 1,
    borderTopColor: "#E6E3DA",
    gap: 12,
  },
  modeSwitch: {
    flexDirection: "row",
    backgroundColor: "#F1EFE8",
    borderRadius: 12,
    padding: 4,
  },
  modeOption: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: "center",
  },
  modeOptionActive: {
    backgroundColor: "#FFFFFF",
  },
  modeOptionText: {
    fontSize: 13,
    fontWeight: "500",
    color: "#65716D",
  },
  modeOptionTextActive: {
    color: "#1D2624",
    fontWeight: "600",
  },
  micButton: {
    backgroundColor: "#1F4E43",
    borderRadius: 20,
    paddingVertical: 18,
    paddingHorizontal: 20,
    alignItems: "center",
  },
  micButtonPressed: {
    backgroundColor: "#173D34",
  },
  micButtonRecording: {
    backgroundColor: "#C84B31",
  },
  micButtonDisabled: {
    backgroundColor: "#9BA7A3",
  },
  micButtonLabel: {
    fontSize: 17,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  micButtonHint: {
    fontSize: 12,
    color: "rgba(255,255,255,0.85)",
    marginTop: 4,
  },
});
