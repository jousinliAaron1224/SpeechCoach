import Constants from "expo-constants";
import { StatusBar } from "expo-status-bar";
import { TTS_SPEED_OPTIONS } from "@speechcoach/protocol";
import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import {
  type AccountController,
  createAccountController,
} from "./src/auth/createAccountController";
import { createSupabaseAuthClient } from "./src/auth/supabaseAuthClient";
import { createNativeStreamingRecorder } from "./src/audio/pcmAudioRecorder";
import { createStreamingAudioPlayer } from "./src/audio/streamingAudioPlayer";
import {
  type ChatBubbleMessage,
  type ConversationController,
  type RescueCardViewState,
  createConversationController,
} from "./src/session/createConversationController";
import { SettingsSheet, formatSpeed } from "./src/screens/SettingsSheet";
import {
  createWebSocketGatewayTransport,
  resolveGatewayWsUrl,
} from "./src/transport/wsGatewayTransport";

export default function App() {
  const gatewayUrl = useMemo(() => {
    const manifestDebuggerHost = (
      Constants.manifest2 as
        | { extra?: { expoGo?: { debuggerHost?: string } } }
        | null
        | undefined
    )?.extra?.expoGo?.debuggerHost;
    const hostHint =
      Constants.expoConfig?.hostUri ??
      manifestDebuggerHost ??
      Constants.experienceUrl ??
      Constants.linkingUri ??
      null;
    return resolveGatewayWsUrl(hostHint);
  }, []);

  const controllerRef = useRef<ConversationController | null>(null);

  const account = useMemo(
    () =>
      createAccountController({
        client: createSupabaseAuthClient(),
        onUserSwitched() {
          // A different user signed in or out: start clean so nothing from the previous
          // account stays on screen or keeps being recorded, then reconnect as them.
          void (async () => {
            const stored = await account.loadPreferences();
            const active = controllerRef.current;
            if (!active) return;
            active.applyStoredPreferences({ voiceId: null, ...stored });
            active.startFreshConversation();
          })();
        },
      }),
    [],
  );

  const controller = useMemo(
    () =>
      createConversationController({
        transport: createWebSocketGatewayTransport(gatewayUrl),
        recorder: createNativeStreamingRecorder(),
        player: createStreamingAudioPlayer(),
        getAccessToken: () => account.getAccessToken(),
        onPreferencesChanged(preferences) {
          void account.savePreferences(preferences);
        },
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
    [gatewayUrl, account],
  );

  useEffect(() => {
    controllerRef.current = controller;
    let cancelled = false;
    void (async () => {
      // Anonymous trial needs no registration: sign-in is restored or created silently
      await account.start();
      const stored = await account.loadPreferences();
      if (cancelled) return;
      if (stored) controller.applyStoredPreferences(stored);
      controller.connect();
    })();
    return () => {
      cancelled = true;
      controllerRef.current = null;
      void controller.dispose();
    };
  }, [controller, account]);

  return (
    <ConversationScreen
      controller={controller}
      account={account}
      gatewayUrl={gatewayUrl}
    />
  );
}

export function ConversationScreen({
  controller,
  account,
  gatewayUrl,
}: {
  controller: ConversationController;
  account: AccountController;
  gatewayUrl?: string;
}) {
  const [settingsVisible, setSettingsVisible] = useState(false);
  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView> | null>(
    null,
  );

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );

  useEffect(() => {
    scrollViewRef.current?.scrollToEnd({ animated: true });
  }, [
    state.messages.length,
    state.liveUserTranscript,
    state.phase,
    state.rescueCard,
  ]);

  const canSwitchMode = state.phase === "idle";
  const isReadyToSpeak =
    state.connectionStatus === "connected" &&
    (state.phase === "idle" || state.phase === "recording");

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <View style={styles.container}>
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
              accessibilityRole="button"
              accessibilityLabel="設定"
              onPress={() => setSettingsVisible(true)}
              style={styles.settingsButton}
            >
              <Text style={styles.settingsButtonText}>設定</Text>
            </Pressable>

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
              <Text style={styles.connectionText}>{state.connectionLabel}</Text>
            </Pressable>
          </View>
        </View>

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

        {state.bannerMessage ? (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{state.bannerMessage}</Text>
          </View>
        ) : state.connectionStatus === "disconnected" && gatewayUrl ? (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              無法連線至語音閘道（{gatewayUrl}），請確認電腦已執行 npm run dev:gateway 且手機與電腦在同一 Wi-Fi。
            </Text>
          </View>
        ) : null}

        {state.rescueCard ? (
          <RescueCard
            card={state.rescueCard}
            canAudition={
              state.connectionStatus === "connected" && state.phase === "idle"
            }
            onAudition={(index) => controller.auditionRescueSuggestion(index)}
            onDismiss={() => controller.dismissRescueCard()}
          />
        ) : null}

        <View style={styles.dock}>
          <View style={styles.rescueToggleRow}>
            <View style={styles.rescueToggleCopy}>
              <Text style={styles.rescueToggleLabel}>
                {state.chineseRescueLabel}
              </Text>
              <Text style={styles.rescueToggleHint}>
                {state.chineseRescueEnabled
                  ? "想不到怎麼說時，直接講中文就好"
                  : "目前維持全英文對話"}
              </Text>
            </View>
            <Switch
              accessibilityLabel={state.chineseRescueLabel}
              value={state.chineseRescueEnabled}
              onValueChange={(enabled) =>
                controller.setChineseRescueEnabled(enabled)
              }
              trackColor={{ false: "#D8D4C9", true: "#1E4D42" }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.playbackRow}>
            <Pressable
              accessibilityRole="button"
              disabled={
                !state.canReplayLastReply ||
                (state.phase !== "idle" && state.phase !== "playing")
              }
              onPress={() => controller.replayLastReply()}
              style={[
                styles.playbackChip,
                !state.canReplayLastReply && styles.playbackChipDisabled,
              ]}
            >
              <Text style={styles.playbackChipText}>🔁 重播上一句</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`AI 說話速度 ${formatSpeed(state.ttsSpeed)}`}
              onPress={() => {
                const currentIndex = TTS_SPEED_OPTIONS.indexOf(state.ttsSpeed);
                controller.setTtsSpeed(
                  TTS_SPEED_OPTIONS[
                    (currentIndex + 1) % TTS_SPEED_OPTIONS.length
                  ]!,
                );
              }}
              style={styles.playbackChip}
            >
              <Text style={styles.playbackChipText}>
                語速 {formatSpeed(state.ttsSpeed)}
              </Text>
            </Pressable>
          </View>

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
            <Text style={styles.micButtonLabel}>{state.micLabel}</Text>
            <Text style={styles.micButtonHint}>{state.micHint}</Text>
          </Pressable>
        </View>
      </View>

      <SettingsSheet
        visible={settingsVisible}
        onClose={() => setSettingsVisible(false)}
        controller={controller}
        account={account}
      />
    </SafeAreaView>
  );
}

function RescueCard({
  card,
  canAudition,
  onAudition,
  onDismiss,
}: {
  card: RescueCardViewState;
  canAudition: boolean;
  onAudition: (suggestionIndex: number) => void;
  onDismiss: () => void;
}) {
  return (
    <View style={styles.rescueSheet}>
      <View style={styles.rescueSheetHeader}>
        <Text style={styles.rescueSheetTitle}>{card.title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="收起建議"
          onPress={onDismiss}
          style={styles.rescueDismiss}
        >
          <Text style={styles.rescueDismissText}>收起</Text>
        </Pressable>
      </View>

      {card.suggestions.map((suggestion, index) => {
        const isAuditioning = card.auditioningIndex === index;
        return (
          <View key={`${index}:${suggestion.english}`} style={styles.rescueItem}>
            <View style={styles.rescueItemCopy}>
              <Text style={styles.rescueEnglish}>{suggestion.english}</Text>
              <Text style={styles.rescueChinese}>
                {suggestion.chineseMeaning}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`試聽：${suggestion.english}`}
              disabled={!canAudition}
              onPress={() => onAudition(index)}
              style={[
                styles.rescueAudition,
                isAuditioning && styles.rescueAuditionActive,
              ]}
            >
              <Text style={styles.rescueAuditionText}>
                {isAuditioning ? "播放中" : "🔊 試聽"}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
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
  rescueSheet: {
    marginHorizontal: 12,
    marginBottom: 8,
    backgroundColor: "#E4F0EB",
    borderRadius: 28,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 8,
  },
  rescueSheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  rescueSheetTitle: {
    fontSize: 15,
    lineHeight: 23,
    fontWeight: "600",
    color: "#1E4D42",
  },
  rescueDismiss: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  rescueDismissText: {
    fontSize: 13,
    color: "#56635F",
  },
  rescueItem: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 10,
    gap: 8,
  },
  rescueItemCopy: {
    flex: 1,
  },
  rescueEnglish: {
    fontSize: 17,
    lineHeight: 25,
    color: "#1A2421",
  },
  rescueChinese: {
    fontSize: 13,
    lineHeight: 20,
    letterSpacing: 0,
    color: "#56635F",
    marginTop: 2,
  },
  rescueAudition: {
    minWidth: 64,
    minHeight: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F2EFE8",
    paddingHorizontal: 8,
  },
  rescueAuditionActive: {
    backgroundColor: "#E4F0EB",
  },
  rescueAuditionText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#1E4D42",
  },
  settingsButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  settingsButtonText: {
    fontSize: 13,
    lineHeight: 20,
    fontWeight: "600",
    color: "#1E4D42",
  },
  playbackRow: {
    flexDirection: "row",
    gap: 8,
  },
  playbackChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: "#F2EFE8",
    alignItems: "center",
    justifyContent: "center",
  },
  playbackChipDisabled: {
    opacity: 0.5,
  },
  playbackChipText: {
    fontSize: 13,
    lineHeight: 20,
    fontWeight: "600",
    color: "#1A2421",
    fontVariant: ["tabular-nums"],
  },
  rescueToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    gap: 12,
  },
  rescueToggleCopy: {
    flex: 1,
  },
  rescueToggleLabel: {
    fontSize: 14,
    lineHeight: 21,
    fontWeight: "600",
    color: "#1A2421",
  },
  rescueToggleHint: {
    fontSize: 13,
    lineHeight: 20,
    color: "#56635F",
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
