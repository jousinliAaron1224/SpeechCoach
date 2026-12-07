import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { colors, effects, spacing, typography } from "../theme";
import { bubbleStyles } from "./bubbleStyles";

const DOT_COUNT = 3;
const DOT_SIZE = 8;
const DOT_REST_OPACITY = 0.3;
const DOT_PEAK_OPACITY = 0.9;
/** Shown without animation when the user prefers reduced motion. */
const DOT_STILL_OPACITY = 0.6;

/**
 * A quiet "thinking" bubble on the AI partner's side: three soft dots that take turns
 * brightening. It bridges the short wait before the first words of the reply.
 */
export function ThinkingBubble() {
  return (
    <View style={[bubbleStyles.row, bubbleStyles.rowAssistant]}>
      <View
        accessible
        accessibilityLabel="AI 夥伴正在想怎麼回應"
        accessibilityLiveRegion="polite"
        style={[
          bubbleStyles.bubble,
          bubbleStyles.bubbleAssistant,
          styles.bubble,
        ]}
      >
        {Array.from({ length: DOT_COUNT }, (_, index) => (
          <ThinkingDot key={index} index={index} />
        ))}
      </View>
    </View>
  );
}

function ThinkingDot({ index }: { index: number }) {
  const reducedMotion = useReducedMotion();
  const opacity = useSharedValue(
    reducedMotion ? DOT_STILL_OPACITY : DOT_REST_OPACITY,
  );

  useEffect(() => {
    if (reducedMotion) return;
    // Opacity only (an effect, not movement): each dot brightens a beat after the last.
    opacity.value = withDelay(
      index * effects.fastMs,
      withRepeat(
        withSequence(
          withTiming(DOT_PEAK_OPACITY, { duration: effects.calmMs }),
          withTiming(DOT_REST_OPACITY, {
            duration: effects.calmMs + effects.fastMs * (DOT_COUNT - 1),
          }),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(opacity);
  }, [index, opacity, reducedMotion]);

  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return <Animated.View style={[styles.dot, animatedStyle]} />;
}

const styles = StyleSheet.create({
  bubble: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    // Same height as a one-line reply, so the bubble does not jump when words arrive.
    minHeight: typography.englishBody.lineHeight + spacing.md * 2,
  },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    backgroundColor: colors.voiceThinking,
  },
});
