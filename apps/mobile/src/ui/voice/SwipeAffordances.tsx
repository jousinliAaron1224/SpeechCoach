/**
 * Quiet hints that appear only while the user is holding the mic and speaking:
 * "swipe left to cancel" beside it and "swipe up to lock" above it. They are the
 * escape hatches of hold-to-talk, so they stay out of the way until a hold begins
 * and the cancel hint turns to the danger colour only once the finger is in the zone.
 *
 * Purely visual: the gesture itself lives in useVoiceGesture.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { memo } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { colors, iconSizes, radii, spacing, typography } from "../theme";
import { VOICE_GESTURE_THRESHOLDS } from "./useVoiceGesture";
import { voiceCopy } from "./voiceCopy";
import { swipeProgress, type VoiceGestureSession } from "./voiceGestureZones";
import { FADE_FAST, type ReadableValue } from "./voiceMotion";

const HINT_ICON_SIZE = iconSizes.sm;
/** The hints drift a little with the finger, as if being pulled along. */
const NUDGE_DISTANCE = spacing.sm;

export interface SwipeHintProgress {
  /** 0 to 1: the swipe hints are on screen (holding the mic while it is live). */
  hints: ReadableValue<number>;
  /** 0 to 1: the finger has settled inside the cancel zone. */
  cancelArmed: ReadableValue<number>;
}

export function useSwipeHintProgress(
  session: SharedValue<VoiceGestureSession>,
  listening: SharedValue<boolean>,
): SwipeHintProgress {
  const hints = useDerivedValue(() => {
    const holding =
      session.value === "holding" || session.value === "cancelArmed";
    return withTiming(holding && listening.value ? 1 : 0, FADE_FAST);
  });
  const cancelArmed = useDerivedValue(() =>
    withTiming(session.value === "cancelArmed" ? 1 : 0, FADE_FAST),
  );
  return { hints, cancelArmed };
}

export interface SwipeAffordanceProps extends SwipeHintProgress {
  /** Finger travel along this hint's axis (left or up is negative). */
  drag: SharedValue<number>;
  reduceMotion: boolean;
}

/** Sits to the left of the mic, in the same place as the optional leading control. */
export const CancelAffordance = memo(function CancelAffordance({
  hints,
  cancelArmed,
  drag,
  reduceMotion,
}: SwipeAffordanceProps) {
  const containerStyle = useAnimatedStyle(() => {
    const pull = Math.min(
      1,
      swipeProgress(drag.value, VOICE_GESTURE_THRESHOLDS.cancelDistance),
    );
    return {
      opacity: hints.value,
      transform: [{ translateX: reduceMotion ? 0 : -NUDGE_DISTANCE * pull }],
    };
  });
  const calmStyle = useAnimatedStyle(() => ({ opacity: 1 - cancelArmed.value }));
  const armedStyle = useAnimatedStyle(() => ({ opacity: cancelArmed.value }));

  return (
    <Animated.View
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.cancel, containerStyle]}
    >
      <Animated.View style={[styles.hintRow, calmStyle]}>
        <Ionicons
          name="chevron-back"
          size={HINT_ICON_SIZE}
          color={colors.inkSecondary}
        />
        <Text style={styles.hintText}>{voiceCopy.swipeToCancel}</Text>
      </Animated.View>
      <Animated.View style={[styles.hintRow, styles.stacked, armedStyle]}>
        <Ionicons name="trash-outline" size={HINT_ICON_SIZE} color={colors.danger} />
        <Text style={[styles.hintText, styles.dangerText]}>
          {voiceCopy.releaseToCancel}
        </Text>
      </Animated.View>
    </Animated.View>
  );
});

/** Floats just above the mic; fades away while the finger is cancelling instead. */
export const LockAffordance = memo(function LockAffordance({
  hints,
  cancelArmed,
  drag,
  reduceMotion,
}: SwipeAffordanceProps) {
  const containerStyle = useAnimatedStyle(() => {
    const pull = Math.min(
      1,
      swipeProgress(drag.value, VOICE_GESTURE_THRESHOLDS.lockDistance),
    );
    return {
      opacity: hints.value * (1 - cancelArmed.value),
      transform: [{ translateY: reduceMotion ? 0 : -NUDGE_DISTANCE * pull }],
    };
  });

  return (
    <Animated.View
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.lock, containerStyle]}
    >
      <View style={styles.lockPill}>
        <Ionicons
          name="lock-open-outline"
          size={HINT_ICON_SIZE}
          color={colors.inkSecondary}
        />
        <Text style={styles.hintText}>{voiceCopy.swipeToLock}</Text>
      </View>
      <Ionicons name="chevron-up" size={HINT_ICON_SIZE} color={colors.inkSecondary} />
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  cancel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingRight: spacing.xs,
    pointerEvents: "none",
  },
  hintRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xxs,
  },
  stacked: {
    position: "absolute",
    right: spacing.xs,
  },
  hintText: {
    ...typography.labelSmall,
    color: colors.inkSecondary,
  },
  dangerText: {
    color: colors.danger,
  },
  lock: {
    position: "absolute",
    bottom: "100%",
    // Tucked into the halo room, so the hint stays close to the thumb.
    marginBottom: -spacing.sm,
    left: -spacing.xxxl,
    right: -spacing.xxxl,
    alignItems: "center",
    gap: spacing.xxs,
    pointerEvents: "none",
  },
  lockPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + spacing.xxs,
    borderRadius: radii.pill,
    backgroundColor: colors.containerHigh,
  },
});
