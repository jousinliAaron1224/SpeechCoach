/**
 * The brainstorm side chat: a sheet over the main conversation, which stays mounted and
 * untouched behind it. Its warm header and the discussion showing above it keep the two
 * chats apart. Must be rendered under `GestureHandlerRootView`.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type {
  BrainstormViewState,
  ConversationController,
  ConversationViewState,
} from "../../session/createConversationController";
import { RescueSheet } from "../rescue/RescueSheet";
import { colors, elevation, iconSizes, opacities, radii, sizes, spacing, typography } from "../theme";
import { VoiceDock, type VoiceDockProps } from "../voice/VoiceDock";
import { BRAINSTORM_TARGET_SECONDS } from "./conversationLogic";
import { ChineseRescueToggle } from "./ConversationTopBar";
import { MessageList } from "./MessageList";
import { NoticeBanner } from "./NoticeBanner";
import { PRACTICE_STRIP_HEIGHT, PhaseTimer, PracticeStrip } from "./PracticeStrip";
import { SoftPressable } from "./SoftPressable";
import { useBubbleAssistExtras } from "./useBubbleAssistExtras";

export function BrainstormButton({
  disabled,
  onPress,
}: {
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <SoftPressable
      accessibilityRole="button"
      accessibilityLabel="腦力激盪"
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={styles.touchTarget}
    >
      <View style={[styles.openPill, disabled && styles.disabled]}>
        <Ionicons name="bulb-outline" size={iconSizes.sm} color={colors.accentWarmGold} />
        <Text style={styles.pillLabel}>腦力激盪</Text>
      </View>
    </SoftPressable>
  );
}

export interface BrainstormSheetProps {
  controller: ConversationController;
  state: ConversationViewState;
  view: BrainstormViewState;
  notes: readonly string[];
  topInset: number;
  /** The main dock's microphone; the side chat talks through the same one. */
  dock: Pick<
    VoiceDockProps,
    "onPressIn" | "onPressOut" | "onTap" | "onCancel" | "bottomInset"
  >;
}

const ESTIMATED_DOCK_HEIGHT = 244;
const LIST_TOP = PRACTICE_STRIP_HEIGHT;

export function BrainstormSheet({
  controller,
  state,
  view,
  notes,
  topInset,
  dock,
}: BrainstormSheetProps) {
  const [dockHeight, setDockHeight] = useState(dock.bottomInset + ESTIMATED_DOCK_HEIGHT);
  const [noticeHeight, setNoticeHeight] = useState(0);
  const [rescueHeight, setRescueHeight] = useState(0);
  const renderBubbleExtras = useBubbleAssistExtras(controller, state.bubbleAssist, {
    canSave: false,
  });

  return (
    <View accessibilityViewIsModal style={[styles.backdrop, { paddingTop: topInset + PEEK }]}>
      <View style={styles.sheet}>
        <View style={styles.header}>
          <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
            腦力激盪
          </Text>
          <PhaseTimer running targetSeconds={BRAINSTORM_TARGET_SECONDS} />
          <SoftPressable
            accessibilityRole="button"
            accessibilityLabel="回到討論"
            onPress={controller.closeBrainstorm}
            style={styles.touchTarget}
          >
            <View style={styles.returnPill}>
              <Text style={styles.returnLabel}>回到討論</Text>
            </View>
          </SoftPressable>
        </View>

        <View style={styles.body}>
          <MessageList
            messages={view.messages}
            liveUserTranscript={state.liveUserTranscript}
            phase={state.phase}
            canReplayLastReply={view.canReplayLastReply}
            isReplayingLastReply={state.isReplayingLastReply}
            ttsSpeed={state.ttsSpeed}
            onReplayLastReply={controller.replayLastReply}
            onSelectTtsSpeed={controller.setTtsSpeed}
            topPadding={LIST_TOP + noticeHeight}
            bottomPadding={dockHeight + (view.rescueCard ? rescueHeight : 0)}
            renderBubbleExtras={renderBubbleExtras}
          />

          <View
            onLayout={(event) => setNoticeHeight(Math.round(event.nativeEvent.layout.height))}
            style={styles.notice}
          >
            <NoticeBanner
              connectionNotice={state.connectionNotice}
              bannerMessage={state.bannerMessage}
              onRetryConnection={controller.retryConnection}
            />
          </View>

          <PracticeStrip
            notes={notes}
            topOffset={0}
            trailing={
              <ChineseRescueToggle
                enabled={state.chineseRescueEnabled}
                onToggle={controller.setChineseRescueEnabled}
              />
            }
          />

          <RescueSheet
            card={view.rescueCard}
            onAudition={controller.auditionRescueSuggestion}
            onDismiss={controller.dismissRescueCard}
            bottomOffset={dockHeight}
            topOffset={LIST_TOP}
            onLayoutHeight={setRescueHeight}
          />

          <VoiceDock
            {...dock}
            phase={state.phase}
            gestureMode={state.gestureMode}
            isRecordingLocked={state.isRecordingLocked}
            disabled={state.connectionStatus !== "connected"}
            label={state.micLabel}
            subscribeMicLevel={controller.subscribeMicLevel}
            onLock={controller.lockRecording}
            onGestureModeChange={controller.setGestureMode}
            onLayoutHeight={setDockHeight}
          />
        </View>
      </View>
    </View>
  );
}

/** How much of the discussion keeps showing above the sheet. */
const PEEK = spacing.xxl;

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.scrim,
  },
  sheet: {
    flex: 1,
    overflow: "hidden",
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    backgroundColor: colors.canvas,
    ...elevation.floating,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.accentWarmGoldSoft,
  },
  title: {
    ...typography.title,
    flex: 1,
    color: colors.inkPrimary,
  },
  body: {
    flex: 1,
  },
  notice: {
    position: "absolute",
    top: LIST_TOP,
    left: 0,
    right: 0,
    pointerEvents: "box-none",
  },
  touchTarget: {
    minHeight: sizes.minTouchTarget,
    justifyContent: "center",
  },
  openPill: {
    height: sizes.smallControl,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.accentWarmGoldSoft,
  },
  pillLabel: {
    ...typography.labelSmall,
    color: colors.inkPrimary,
  },
  returnPill: {
    height: sizes.smallControl,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.brandPrimary,
  },
  returnLabel: {
    ...typography.labelSmall,
    color: colors.containerLowest,
  },
  disabled: {
    opacity: opacities.disabled,
  },
});
