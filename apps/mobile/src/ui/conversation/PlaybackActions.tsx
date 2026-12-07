import Ionicons from "@expo/vector-icons/Ionicons";
import { TTS_SPEED_OPTIONS, type TtsSpeed } from "@speechcoach/protocol";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
} from "react-native-reanimated";
import { playHaptic } from "../haptics";
import { colors, iconSizes, radii, sizes, spacing, typography } from "../theme";
import { formatSpeedLabel } from "./conversationLogic";
import { SoftPressable } from "./SoftPressable";
import { useFadeProgress } from "./useFadeProgress";

export interface PlaybackActionsProps {
  /** False hides the replay button (nothing to play again yet). */
  canReplay: boolean;
  isReplaying: boolean;
  /** False while the conversation is busy and a replay cannot start right now. */
  replayAvailableNow: boolean;
  ttsSpeed: TtsSpeed;
  onReplay: () => void;
  onSelectTtsSpeed: (speed: TtsSpeed) => void;
}

const ICON_SIZE = iconSizes.sm;
const DISABLED_OPACITY = 0.5;

/**
 * The compact action row under the newest AI reply: hear it again, and how fast the
 * AI partner speaks. Controls look small but each keeps a full-size touch target.
 */
export function PlaybackActions({
  canReplay,
  isReplaying,
  replayAvailableNow,
  ttsSpeed,
  onReplay,
  onSelectTtsSpeed,
}: PlaybackActionsProps) {
  const replayDisabled = !isReplaying && !replayAvailableNow;

  return (
    <View style={styles.row}>
      {canReplay ? (
        <SoftPressable
          accessibilityRole="button"
          accessibilityLabel={isReplaying ? "停止重播" : "重播這句回應"}
          aria-disabled={replayDisabled}
          disabled={replayDisabled}
          onPress={onReplay}
          style={styles.touchTarget}
        >
          <ReplayChip isReplaying={isReplaying} disabled={replayDisabled} />
        </SoftPressable>
      ) : null}

      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="AI 說話速度"
        style={styles.speedGroup}
      >
        {TTS_SPEED_OPTIONS.map((speed) => (
          <SpeedChip
            key={speed}
            speed={speed}
            selected={speed === ttsSpeed}
            onSelect={onSelectTtsSpeed}
          />
        ))}
      </View>
    </View>
  );
}

function ReplayChip({
  isReplaying,
  disabled,
}: {
  isReplaying: boolean;
  disabled: boolean;
}) {
  const progress = useFadeProgress(isReplaying);
  const chipStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      progress.value,
      [0, 1],
      [colors.containerHigh, colors.brandSoft],
    ),
  }));
  const tint = isReplaying ? colors.brandPrimary : colors.inkPrimary;

  return (
    <Animated.View
      style={[styles.chip, chipStyle, disabled && styles.chipDisabled]}
    >
      <Ionicons
        name={isReplaying ? "stop" : "volume-medium"}
        size={ICON_SIZE}
        color={tint}
      />
      <Text style={[styles.chipLabel, { color: tint }]}>
        {isReplaying ? "停止" : "重播"}
      </Text>
    </Animated.View>
  );
}

function SpeedChip({
  speed,
  selected,
  onSelect,
}: {
  speed: TtsSpeed;
  selected: boolean;
  onSelect: (speed: TtsSpeed) => void;
}) {
  const progress = useFadeProgress(selected);
  const chipStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      progress.value,
      [0, 1],
      [colors.containerHigh, colors.brandPrimary],
    ),
  }));
  const labelStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      progress.value,
      [0, 1],
      [colors.inkPrimary, colors.onBrand],
    ),
  }));

  return (
    <SoftPressable
      accessibilityRole="radio"
      accessibilityLabel={`語速 ${speed.toFixed(1)} 倍`}
      aria-checked={selected}
      onPress={() => {
        if (selected) return;
        playHaptic("selectionChanged");
        onSelect(speed);
      }}
      style={styles.touchTarget}
    >
      <Animated.View style={[styles.chip, chipStyle]}>
        <Animated.Text style={[styles.speedLabel, labelStyle]}>
          {formatSpeedLabel(speed)}
        </Animated.Text>
      </Animated.View>
    </SoftPressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: spacing.md,
  },
  speedGroup: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: spacing.xs,
  },
  // Transparent padding around a visually small control, up to the minimum touch target.
  touchTarget: {
    minWidth: sizes.minTouchTarget,
    minHeight: sizes.minTouchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    minWidth: sizes.minTouchTarget,
    height: sizes.smallControl,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.containerHigh,
  },
  chipDisabled: {
    opacity: DISABLED_OPACITY,
  },
  chipLabel: {
    ...typography.labelSmall,
    color: colors.inkPrimary,
  },
  speedLabel: {
    ...typography.labelSmall,
    fontVariant: typography.numeric.fontVariant,
    color: colors.inkPrimary,
  },
});
