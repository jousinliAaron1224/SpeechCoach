/**
 * Floating voice dock: the round microphone in the thumb zone, its one-line label,
 * and a low-key switch between hold-to-talk and tap-to-talk.
 *
 * There is no white panel and no divider. The dock pins itself to the bottom of its
 * parent and floats over the conversation on a gradient that feathers into the
 * canvas, so the conversation appears to slide under it. The parent should be the
 * screen's root view; `onLayoutHeight` tells the screen how much to pad the list.
 *
 * Presentational: plain props in, callbacks out. It re-renders only when props
 * change; mic loudness and finger movement stay on the UI thread.
 */
import type { RecordingGestureMode } from "@speechcoach/protocol";
import { LinearGradient } from "expo-linear-gradient";
import React, { memo, useCallback, useRef, type ReactNode } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
} from "react-native-reanimated";
import type { ConversationPhase } from "../../session/createConversationController";
import { colors, spacing, typography } from "../theme";
import { GestureModeSwitch } from "./GestureModeSwitch";
import { MIC_STAGE_SIZE, MicButton } from "./MicButton";
import {
  CancelAffordance,
  LockAffordance,
  useSwipeHintProgress,
} from "./SwipeAffordances";
import { useMicLevel } from "./useMicLevel";
import { useVoiceGesture } from "./useVoiceGesture";
import {
  resolveMicAccessibilityHint,
  resolveMicAccessibilityLabel,
} from "./voiceCopy";
import { resolveAccessibilityActivation } from "./voiceGestureZones";

export interface VoiceDockProps {
  phase: ConversationPhase;
  gestureMode: RecordingGestureMode;
  isRecordingLocked: boolean;
  /** True when not connected: the mic is visibly inactive and ignores input. */
  disabled: boolean;
  /** The single line under the mic. */
  label: string;
  /**
   * Live mic loudness, 0 to 1. Pass a stable function: the dock subscribes once and
   * resubscribes whenever its identity changes.
   */
  subscribeMicLevel: (listener: (level: number) => void) => () => void;
  /** Hold mode: finger down. */
  onPressIn: () => void;
  /** Hold mode: finger up (normal send). */
  onPressOut: () => void;
  /** Tap mode, and a tap while the recording is locked. */
  onTap: () => void;
  /** Released inside the cancel zone. */
  onCancel: () => void;
  /** Crossed the lock threshold. */
  onLock: () => void;
  onGestureModeChange: (mode: RecordingGestureMode) => void;
  /** Safe-area bottom inset. */
  bottomInset: number;
  /** Optional small control left of the mic. */
  leading?: ReactNode;
  /** Optional small control right of the mic. */
  trailing?: ReactNode;
  /**
   * Reports how much of the bottom of the screen the dock covers, feathered top edge
   * included. Pad the list's bottom by this and the last message stays fully clear.
   */
  onLayoutHeight?: (height: number) => void;
}

/** How far above the dock the conversation starts fading into the canvas. */
const FEATHER_RISE = spacing.xxl;
/**
 * The fade finishes this far inside the dock, just above the mic, so the button and
 * its caption always rest on calm, solid canvas while the dock's top edge stays soft.
 */
const FEATHER_SETTLE = spacing.xl;
const FEATHER_COLORS = [colors.canvasTransparent, colors.canvas] as const;

export const VoiceDock = memo(function VoiceDock({
  phase,
  gestureMode,
  isRecordingLocked,
  disabled,
  label,
  subscribeMicLevel,
  onPressIn,
  onPressOut,
  onTap,
  onCancel,
  onLock,
  onGestureModeChange,
  bottomInset,
  leading,
  trailing,
  onLayoutHeight,
}: VoiceDockProps) {
  const reduceMotion = useReducedMotion();
  const isRecording = phase === "recording";

  const { gesture, session, dragX, dragY, listening } = useVoiceGesture({
    phase,
    gestureMode,
    isRecordingLocked,
    disabled,
    onPressIn,
    onPressOut,
    onTap,
    onCancel,
    onLock,
  });
  const { level, history } = useMicLevel(subscribeMicLevel, isRecording, reduceMotion);
  const { hints, cancelArmed } = useSwipeHintProgress(session, listening);

  // The side controls make way for the swipe hints while the user is holding.
  const sideControlsStyle = useAnimatedStyle(() => ({ opacity: 1 - hints.value }));
  // Inside the cancel zone the only message is "let go to cancel"; the usual label
  // (which talks about sending) steps aside so the two never contradict each other.
  const captionStyle = useAnimatedStyle(() => ({ opacity: 1 - cancelArmed.value }));

  const accessibilityInput = { phase, gestureMode, isRecordingLocked, disabled };
  const activation = resolveAccessibilityActivation(accessibilityInput);
  const handleAccessibilityActivate = useCallback(() => {
    if (activation === "tap") onTap();
    else if (activation === "pressIn") onPressIn();
    else if (activation === "pressOut") onPressOut();
  }, [activation, onTap, onPressIn, onPressOut]);

  const reportedHeight = useRef<number | null>(null);
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height + FEATHER_RISE;
      if (reportedHeight.current === height) return;
      reportedHeight.current = height;
      onLayoutHeight?.(height);
    },
    [onLayoutHeight],
  );

  return (
    <View onLayout={handleLayout} style={styles.dock}>
      <LinearGradient colors={FEATHER_COLORS} style={styles.feather} />
      <View style={styles.ground} />

      <View style={styles.content}>
        <View style={styles.stageRow}>
          <View style={styles.side}>
            <Animated.View style={[styles.leading, sideControlsStyle]}>
              {leading}
            </Animated.View>
            <CancelAffordance
              hints={hints}
              cancelArmed={cancelArmed}
              drag={dragX}
              reduceMotion={reduceMotion}
            />
          </View>

          <View style={styles.micColumn}>
            <LockAffordance
              hints={hints}
              cancelArmed={cancelArmed}
              drag={dragY}
              reduceMotion={reduceMotion}
            />
            <MicButton
              phase={phase}
              disabled={disabled}
              isRecordingLocked={isRecordingLocked}
              reduceMotion={reduceMotion}
              gesture={gesture}
              session={session}
              dragX={dragX}
              dragY={dragY}
              listening={listening}
              cancelArmed={cancelArmed}
              level={level}
              levelHistory={history}
              accessibilityLabel={resolveMicAccessibilityLabel(accessibilityInput)}
              accessibilityHint={resolveMicAccessibilityHint(accessibilityInput)}
              onAccessibilityActivate={handleAccessibilityActivate}
            />
          </View>

          <View style={styles.side}>
            <Animated.View style={[styles.trailing, sideControlsStyle]}>
              {trailing}
            </Animated.View>
          </View>
        </View>

        <View style={{ paddingBottom: bottomInset + spacing.md }}>
          <Animated.View style={captionStyle}>
            <Text accessibilityLiveRegion="polite" style={styles.label}>
              {label}
            </Text>
          </Animated.View>

          <View style={styles.modeSwitch}>
            <GestureModeSwitch
              mode={gestureMode}
              enabled={phase === "idle"}
              onChange={onGestureModeChange}
            />
          </View>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  dock: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    // The feathered area beside and above the mic still scrolls the list beneath;
    // only the controls and the caption block below them take touches.
    pointerEvents: "box-none",
  },
  feather: {
    position: "absolute",
    top: -FEATHER_RISE,
    left: 0,
    right: 0,
    height: FEATHER_RISE + FEATHER_SETTLE,
    pointerEvents: "none",
  },
  /** Same colour as the canvas: it reads as the page itself, not as a panel. */
  ground: {
    position: "absolute",
    // One point of overlap hides any seam between the fade and the solid ground.
    top: FEATHER_SETTLE - 1,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.canvas,
    pointerEvents: "none",
  },
  content: {
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.xl,
    pointerEvents: "box-none",
  },
  stageRow: {
    flexDirection: "row",
    alignItems: "center",
    pointerEvents: "box-none",
  },
  side: {
    flex: 1,
    alignSelf: "stretch",
    justifyContent: "center",
    pointerEvents: "box-none",
  },
  leading: {
    alignItems: "flex-end",
    paddingRight: spacing.lg,
    pointerEvents: "box-none",
  },
  trailing: {
    alignItems: "flex-start",
    paddingLeft: spacing.lg,
    pointerEvents: "box-none",
  },
  micColumn: {
    width: MIC_STAGE_SIZE,
    height: MIC_STAGE_SIZE,
    pointerEvents: "box-none",
  },
  label: {
    ...typography.label,
    color: colors.inkPrimary,
    textAlign: "center",
    // The label is empty while the mic is simply ready; keep its line so the dock never jumps.
    minHeight: typography.label.lineHeight,
  },
  modeSwitch: {
    marginTop: spacing.md,
  },
});
