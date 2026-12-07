/**
 * One suggested sentence inside the Chinese rescue sheet: the English line the user can
 * read aloud (the visual lead), what it means in Chinese, its tone, and a listen button.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  EXPRESSION_REGISTER_LABELS,
  type ExpressionRegister,
  type RescueSuggestion,
} from "@speechcoach/protocol";
import React, { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { colors, effects, radii, sizes, spacing, typography } from "../theme";

export interface RescueSuggestionCardProps {
  suggestion: RescueSuggestion;
  /** 1-based position in the list, spoken by screen readers to tell the buttons apart. */
  position: number;
  /** The audio preview of this sentence is requested or playing. */
  isAuditioning: boolean;
  /** Starts the preview, or stops it when it is already playing (the owner toggles). */
  onAudition: () => void;
}

export function RescueSuggestionCard({
  suggestion,
  position,
  isAuditioning,
  onAudition,
}: RescueSuggestionCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.copy}>
        <Text style={styles.english} accessibilityLanguage="en-US">
          {suggestion.english}
        </Text>
        {/* Tone and meaning share a row, so three suggestions fit in half a screen. */}
        <View style={styles.meaningRow}>
          {suggestion.register ? (
            <RegisterChip register={suggestion.register} />
          ) : null}
          <Text style={styles.chinese}>{suggestion.chineseMeaning}</Text>
        </View>
      </View>
      <AuditionButton
        position={position}
        isAuditioning={isAuditioning}
        onPress={onAudition}
      />
    </View>
  );
}

/**
 * Tone label. Both tones are good choices, so the two chips carry the same weight and
 * differ only in hue and icon: sage for formal, warm gold for casual.
 */
function RegisterChip({ register }: { register: ExpressionRegister }) {
  const isFormal = register === "formal";
  return (
    <View style={[styles.chip, isFormal ? styles.chipFormal : styles.chipCasual]}>
      <Ionicons
        name={isFormal ? "briefcase-outline" : "chatbubbles-outline"}
        size={CHIP_ICON_SIZE}
        color={isFormal ? colors.brandPrimary : colors.accentWarmGold}
      />
      <Text
        style={[
          styles.chipLabel,
          isFormal ? styles.chipLabelFormal : styles.chipLabelCasual,
        ]}
      >
        {EXPRESSION_REGISTER_LABELS[register]}
      </Text>
    </View>
  );
}

function AuditionButton({
  position,
  isAuditioning,
  onPress,
}: {
  position: number;
  isAuditioning: boolean;
  onPress: () => void;
}) {
  // Colour and opacity only, so a timing curve (never a bouncy spring).
  const playing = useSharedValue(isAuditioning ? 1 : 0);
  useEffect(() => {
    playing.value = withTiming(isAuditioning ? 1 : 0, {
      duration: effects.fastMs,
    });
  }, [isAuditioning, playing]);

  const circleStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      playing.value,
      [0, 1],
      [colors.brandSoft, colors.brandPrimary],
    ),
  }));
  const speakerStyle = useAnimatedStyle(() => ({ opacity: 1 - playing.value }));
  const stopStyle = useAnimatedStyle(() => ({ opacity: playing.value }));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        isAuditioning ? `停止播放第 ${position} 句` : `試聽第 ${position} 句`
      }
      onPress={onPress}
      style={({ pressed }) => [styles.audition, pressed && styles.pressed]}
    >
      <Animated.View style={[styles.auditionCircle, circleStyle]}>
        <Animated.View style={[styles.auditionIcon, speakerStyle]}>
          <Ionicons
            name="volume-medium"
            size={SPEAKER_ICON_SIZE}
            color={colors.brandPrimary}
          />
        </Animated.View>
        <Animated.View style={[styles.auditionIcon, stopStyle]}>
          <Ionicons name="stop" size={STOP_ICON_SIZE} color={colors.onBrand} />
        </Animated.View>
      </Animated.View>
      <Text
        numberOfLines={1}
        style={[styles.auditionCaption, isAuditioning && styles.auditionCaptionPlaying]}
      >
        {isAuditioning ? "播放中" : "試聽"}
      </Text>
    </Pressable>
  );
}

const CHIP_ICON_SIZE = 14;
const SPEAKER_ICON_SIZE = 22;
const STOP_ICON_SIZE = 18;

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.containerLowest,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    paddingLeft: spacing.lg,
    paddingRight: spacing.md,
  },
  copy: {
    flex: 1,
    gap: spacing.xs,
  },
  english: {
    ...typography.englishBody,
    color: colors.inkPrimary,
  },
  meaningRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  chinese: {
    ...typography.chineseSmall,
    flex: 1,
    // Lines up with the chip label beside it.
    paddingVertical: spacing.xxs / 2,
    color: colors.inkSecondary,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
  },
  chipFormal: {
    backgroundColor: colors.brandSoft,
  },
  chipCasual: {
    backgroundColor: colors.accentWarmGoldSoft,
  },
  chipLabel: {
    ...typography.labelSmall,
  },
  chipLabelFormal: {
    color: colors.brandPrimary,
  },
  chipLabelCasual: {
    color: colors.inkPrimary,
  },
  audition: {
    minWidth: sizes.minTouchTarget,
    alignItems: "center",
    gap: spacing.xxs,
  },
  pressed: {
    opacity: 0.72,
  },
  auditionCircle: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  auditionIcon: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  auditionCaption: {
    ...typography.labelSmall,
    color: colors.inkSecondary,
  },
  auditionCaptionPlaying: {
    color: colors.brandPrimary,
  },
});
