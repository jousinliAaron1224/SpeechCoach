/**
 * Conversation stage: the message list (or, in voice-only mode, a faceless character
 * with no text at all) fills the screen, the top bar floats over its top and the voice
 * dock over its bottom. The list is padded by the measured heights
 * of whatever floats over it, so nothing a learner needs to read is ever covered.
 *
 * Composition only: every piece is presentational and the conversation controller
 * owns the behaviour. Must be rendered under `GestureHandlerRootView` and
 * `SafeAreaProvider` (see App.tsx).
 */
import { StatusBar } from "expo-status-bar";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AccountController } from "../auth/createAccountController";
import type { SavedExpressionsStore } from "../collection/savedExpressionsStore";
import { voiceGenderOf } from "@speechcoach/protocol";
import type { ConversationController } from "../session/createConversationController";
import type { DisplayModeStore } from "../session/displayModeStore";
import { AvatarStage } from "../ui/avatar/AvatarStage";
import {
  BrainstormButton,
  BrainstormSheet,
  ConversationTopBar,
  MessageList,
  NoticeBanner,
  PRACTICE_STRIP_HEIGHT,
  PlaybackActions,
  PracticeStrip,
  SessionEndSheet,
} from "../ui/conversation";
import { useBubbleAssistExtras } from "../ui/conversation/useBubbleAssistExtras";
import { DevTelemetryHud } from "../ui/dev";
import { RescueSheet } from "../ui/rescue/RescueSheet";
import { colors, sizes, spacing } from "../ui/theme";
import { VoiceDock } from "../ui/voice/VoiceDock";
import { CoachDebriefScreen } from "./CoachDebriefScreen";
import { SettingsSheet } from "./SettingsSheet";

export interface ConversationScreenProps {
  controller: ConversationController;
  account: AccountController;
  /** The remembered choice between the transcript and voice only. */
  displayModeStore: DisplayModeStore;
  /** Shown only in the hidden developer panel. */
  gatewayUrl: string;
  /** The character's name, shown in the top bar. */
  title: string;
  /** Ends this conversation and goes back to the character list. */
  onExit: () => void;
  /** The voice the character speaks with; picks the voice-only figure. */
  characterVoiceId?: string | null;
  /** "我的收藏", opened from the settings sheet; null without an account backend. */
  savedExpressions?: SavedExpressionsStore | null;
  /** The podcast notes to glance at. */
  notes?: readonly string[];
  /** 結束 leads to the takeaway or the coach's debrief. */
  endsWithDebrief?: boolean;
}

const NO_NOTES: readonly string[] = [];

// First-frame guesses, replaced as soon as the bar and the dock report their real
// heights; they only keep the first paint from starting underneath them.
const ESTIMATED_TOP_BAR_HEIGHT = sizes.minTouchTarget + spacing.md;
const ESTIMATED_DOCK_HEIGHT = 244;

export function ConversationScreen({
  controller,
  account,
  displayModeStore,
  gatewayUrl,
  title,
  onExit,
  characterVoiceId,
  savedExpressions = null,
  notes = NO_NOTES,
  endsWithDebrief = false,
}: ConversationScreenProps) {
  const insets = useSafeAreaInsets();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );

  const displayMode = useSyncExternalStore(
    displayModeStore.subscribe,
    displayModeStore.getState,
    displayModeStore.getState,
  );

  const renderBubbleExtras = useBubbleAssistExtras(controller, state.bubbleAssist);

  const [settingsVisible, setSettingsVisible] = useState(false);
  const [endChoiceVisible, setEndChoiceVisible] = useState(false);
  const [devPanelVisible, setDevPanelVisible] = useState(false);

  const [topBarHeight, setTopBarHeight] = useState(
    () => insets.top + ESTIMATED_TOP_BAR_HEIGHT,
  );
  const [dockHeight, setDockHeight] = useState(
    () => insets.bottom + ESTIMATED_DOCK_HEIGHT,
  );
  const [noticeHeight, setNoticeHeight] = useState(0);
  const [rescueSheetHeight, setRescueSheetHeight] = useState(0);

  const handleNoticeLayout = useCallback((event: LayoutChangeEvent) => {
    setNoticeHeight(Math.round(event.nativeEvent.layout.height));
  }, []);

  // The dock is memoised and its gesture runs on the UI thread, so it gets handlers
  // that stay the same for the life of the controller.
  const mic = useMemo(
    () => ({
      pressIn: () => void controller.onMicPressIn(),
      pressOut: () => void controller.onMicPressOut(),
      tap: () => void controller.onMicTap(),
      cancel: () => void controller.cancelRecording(),
    }),
    [controller],
  );

  const openSettings = useCallback(() => setSettingsVisible(true), []);
  const closeSettings = useCallback(() => setSettingsVisible(false), []);
  const toggleDevPanel = useCallback(
    () => setDevPanelVisible((visible) => !visible),
    [],
  );
  const closeDevPanel = useCallback(() => setDevPanelVisible(false), []);

  // While the rescue suggestions are open the newest messages rest above the sheet,
  // so the line being answered stays in view.
  const listBottomPadding =
    dockHeight + (state.rescueCard ? rescueSheetHeight : 0);

  if (state.debrief) {
    return (
      <CoachDebriefScreen
        controller={controller}
        view={state.debrief}
        bubbleAssist={state.bubbleAssist}
        onDone={onExit}
      />
    );
  }

  const inTakeaway = state.summaryPhase === "active";
  const canBrainstorm = endsWithDebrief && state.summaryPhase === "off";
  const showStrip = notes.length > 0 || canBrainstorm || inTakeaway;
  // While the side chat is in front, the discussion behind it rests as it was left
  const phase = state.brainstorm ? "idle" : state.phase;
  const headerHeight = topBarHeight + (showStrip ? PRACTICE_STRIP_HEIGHT : 0);
  const hasSpoken = state.messages.some(
    (message) => message.role === "user" && !message.isRescueTurn,
  );
  const chooseEnding = () => {
    // The takeaway was already chosen; ending it early goes to the debrief
    if (state.summaryPhase !== "off") controller.requestDebrief();
    else setEndChoiceVisible(true);
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {displayMode === "voiceOnly" ? (
        <AvatarStage
          gender={voiceGenderOf(characterVoiceId ?? state.voiceId)}
          phase={phase}
          topPadding={headerHeight + noticeHeight}
          bottomPadding={dockHeight + sizes.minTouchTarget}
        />
      ) : (
        <MessageList
          messages={state.messages}
          liveUserTranscript={state.brainstorm ? "" : state.liveUserTranscript}
          phase={phase}
          canReplayLastReply={state.canReplayLastReply}
          isReplayingLastReply={!state.brainstorm && state.isReplayingLastReply}
          ttsSpeed={state.ttsSpeed}
          onReplayLastReply={controller.replayLastReply}
          onSelectTtsSpeed={controller.setTtsSpeed}
          topPadding={headerHeight + noticeHeight}
          bottomPadding={listBottomPadding}
          renderBubbleExtras={renderBubbleExtras}
        />
      )}

      {displayMode === "voiceOnly" && state.canReplayLastReply ? (
        <View style={[styles.voiceOnlyActions, { bottom: dockHeight }]}>
          <PlaybackActions
            canReplay
            isReplaying={state.isReplayingLastReply}
            replayAvailableNow={state.phase === "idle"}
            ttsSpeed={state.ttsSpeed}
            onReplay={controller.replayLastReply}
            onSelectTtsSpeed={controller.setTtsSpeed}
          />
        </View>
      ) : null}

      <ConversationTopBar
        title={title}
        onBack={onExit}
        topInset={insets.top}
        chineseRescueEnabled={state.chineseRescueEnabled}
        onToggleChineseRescue={controller.setChineseRescueEnabled}
        onOpenSettings={openSettings}
        onEnd={endsWithDebrief && hasSpoken ? chooseEnding : undefined}
        endDisabled={state.phase === "recording" || state.phase === "processing"}
        displayMode={displayMode}
        onToggleDisplayMode={displayModeStore.toggle}
        onSecretGesture={toggleDevPanel}
        onLayoutHeight={setTopBarHeight}
      />

      <View
        onLayout={handleNoticeLayout}
        style={[styles.notice, { top: headerHeight }]}
      >
        <NoticeBanner
          connectionNotice={state.connectionNotice}
          bannerMessage={state.bannerMessage}
          onRetryConnection={controller.retryConnection}
        />
      </View>

      {showStrip ? (
        <PracticeStrip
          notes={notes}
          topOffset={topBarHeight}
          trailing={
            canBrainstorm ? (
              <BrainstormButton
                disabled={
                  state.connectionStatus !== "connected" ||
                  phase === "recording" ||
                  phase === "processing"
                }
                onPress={controller.openBrainstorm}
              />
            ) : null
          }
          takeaway={inTakeaway}
          recording={state.phase === "recording"}
        />
      ) : null}

      {/* Under the dock in the stack, so the dock's swipe hints are never covered. */}
      <RescueSheet
        card={state.rescueCard}
        onAudition={controller.auditionRescueSuggestion}
        onDismiss={controller.dismissRescueCard}
        bottomOffset={dockHeight}
        topOffset={headerHeight}
        onLayoutHeight={setRescueSheetHeight}
      />

      <VoiceDock
        phase={phase}
        gestureMode={state.gestureMode}
        isRecordingLocked={state.isRecordingLocked}
        disabled={state.connectionStatus !== "connected"}
        label={state.brainstorm ? "" : state.micLabel}
        subscribeMicLevel={controller.subscribeMicLevel}
        onPressIn={mic.pressIn}
        onPressOut={mic.pressOut}
        onTap={mic.tap}
        onCancel={mic.cancel}
        onLock={controller.lockRecording}
        onGestureModeChange={controller.setGestureMode}
        bottomInset={insets.bottom}
        onLayoutHeight={setDockHeight}
      />

      {state.brainstorm ? (
        <BrainstormSheet
          controller={controller}
          state={state}
          view={state.brainstorm}
          notes={notes}
          topInset={insets.top}
          dock={{
            onPressIn: mic.pressIn,
            onPressOut: mic.pressOut,
            onTap: mic.tap,
            onCancel: mic.cancel,
            bottomInset: insets.bottom,
          }}
        />
      ) : null}

      {devPanelVisible ? (
        <DevTelemetryPanel
          controller={controller}
          gatewayUrl={gatewayUrl}
          topOffset={topBarHeight}
          onClose={closeDevPanel}
        />
      ) : null}

      <SessionEndSheet
        visible={endChoiceVisible}
        onClose={() => setEndChoiceVisible(false)}
        onSummary={() => {
          setEndChoiceVisible(false);
          controller.startSummary();
        }}
        onDebrief={() => {
          setEndChoiceVisible(false);
          controller.requestDebrief();
        }}
      />

      <SettingsSheet
        visible={settingsVisible}
        onClose={closeSettings}
        controller={controller}
        account={account}
        savedExpressions={savedExpressions}
      />
    </View>
  );
}

/**
 * Engineers only, and only after the secret gesture: it is not mounted otherwise, so
 * the screen neither shows nor re-renders for timing numbers.
 */
function DevTelemetryPanel({
  controller,
  gatewayUrl,
  topOffset,
  onClose,
}: {
  controller: ConversationController;
  gatewayUrl: string;
  topOffset: number;
  onClose: () => void;
}) {
  const telemetry = useSyncExternalStore(
    controller.subscribe,
    controller.getDevTelemetry,
    controller.getDevTelemetry,
  );
  return (
    <DevTelemetryHud
      visible
      telemetry={telemetry}
      gatewayUrl={gatewayUrl}
      topOffset={topOffset}
      onClose={onClose}
    />
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  // Hear it again and speaking speed, between the character and the dock.
  voiceOnlyActions: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    pointerEvents: "box-none",
  },
  // Floats just under the top bar; only the notice card itself takes touches.
  notice: {
    position: "absolute",
    left: 0,
    right: 0,
    pointerEvents: "box-none",
  },
});
