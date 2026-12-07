/**
 * Low-key switch between "hold to talk" and "tap to talk".
 *
 * It used to be a full-width bar above the mic; here it is a small tonal pill under
 * the mic's label so the stage belongs to the conversation and the mic. The choice is a
 * preference, so it stays reachable (also for people who cannot hold and drag), but
 * it steps back while a turn is in progress, when it cannot be changed anyway.
 */
import type { RecordingGestureMode } from "@speechcoach/protocol";
import React, { memo } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import Animated, { useAnimatedStyle, withTiming } from "react-native-reanimated";
import { playHaptic } from "../haptics";
import { colors, hitSlopFor, radii, sizes, spacing, typography } from "../theme";
import { voiceCopy } from "./voiceCopy";
import { FADE_CALM } from "./voiceMotion";

const OPTIONS: readonly { mode: RecordingGestureMode; label: string }[] = [
  { mode: "hold", label: voiceCopy.modeHold },
  { mode: "tap", label: voiceCopy.modeTap },
];

const DIMMED_OPACITY = 0.45;
const SEGMENT_HEIGHT = sizes.smallControl - spacing.xs;
const VERTICAL_SLOP = hitSlopFor(SEGMENT_HEIGHT);
const SEGMENT_HIT_SLOP = { top: VERTICAL_SLOP, bottom: VERTICAL_SLOP } as const;

export interface GestureModeSwitchProps {
  mode: RecordingGestureMode;
  /** False while a turn is in progress: the mode can only change between turns. */
  enabled: boolean;
  onChange: (mode: RecordingGestureMode) => void;
}

export const GestureModeSwitch = memo(function GestureModeSwitch({
  mode,
  enabled,
  onChange,
}: GestureModeSwitchProps) {
  const dimStyle = useAnimatedStyle(() => ({
    opacity: withTiming(enabled ? 1 : DIMMED_OPACITY, FADE_CALM),
  }));

  return (
    <Animated.View
      accessibilityRole="radiogroup"
      accessibilityLabel={voiceCopy.modeSwitchLabel}
      style={[styles.track, dimStyle]}
    >
      {OPTIONS.map((option) => {
        const selected = option.mode === mode;
        return (
          <Pressable
            key={option.mode}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: selected, disabled: !enabled }}
            aria-checked={selected}
            aria-disabled={!enabled}
            disabled={!enabled}
            hitSlop={SEGMENT_HIT_SLOP}
            onPress={() => {
              if (selected) return;
              playHaptic("selectionChanged");
              onChange(option.mode);
            }}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text style={[styles.label, selected && styles.labelSelected]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  track: {
    flexDirection: "row",
    alignSelf: "center",
    padding: spacing.xxs,
    borderRadius: radii.pill,
    backgroundColor: colors.containerLow,
  },
  segment: {
    minHeight: SEGMENT_HEIGHT,
    minWidth: sizes.minTouchTarget * 2,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentSelected: {
    backgroundColor: colors.containerHigh,
  },
  label: {
    ...typography.chineseSmall,
    color: colors.inkSecondary,
  },
  labelSelected: {
    color: colors.inkPrimary,
    fontWeight: "600",
  },
});
