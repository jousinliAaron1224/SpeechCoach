/**
 * Three softly flowing dots shown inside the mic while the reply is being prepared.
 * The wave travels left to right so the short wait reads as calm progress.
 */
import React, { memo } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import { colors, radii, spacing } from "../theme";
import { useLoopingValue } from "./voiceMotion";

const DOT_SIZE = spacing.sm;
const DOT_RISE = spacing.xs - 1;
const FLOW_PERIOD_MS = 1200;
/** How far behind its left neighbour each dot runs, as a share of the loop. */
const DOT_LAG = 0.18;
const DOT_REST_OPACITY = 0.4;
/** Still dots under Reduce Motion: a graded row instead of a moving wave. */
const STILL_OPACITIES = [1, 0.7, 0.45] as const;

const DOT_INDEXES = [0, 1, 2] as const;

export interface ThinkingDotsProps {
  /** Run the wave only while this layer is on screen. */
  active: boolean;
  reduceMotion: boolean;
}

export const ThinkingDots = memo(function ThinkingDots({
  active,
  reduceMotion,
}: ThinkingDotsProps) {
  const flow = useLoopingValue(active && !reduceMotion, FLOW_PERIOD_MS, "flow");

  return (
    <View style={styles.row}>
      {DOT_INDEXES.map((index) => (
        <Dot key={index} index={index} flow={flow} reduceMotion={reduceMotion} />
      ))}
    </View>
  );
});

function Dot({
  index,
  flow,
  reduceMotion,
}: {
  index: number;
  flow: SharedValue<number>;
  reduceMotion: boolean;
}) {
  const style = useAnimatedStyle(() => {
    if (reduceMotion) {
      return { opacity: STILL_OPACITIES[index] ?? 1 };
    }
    const turn = flow.value - index * DOT_LAG;
    const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * turn);
    return {
      opacity: DOT_REST_OPACITY + (1 - DOT_REST_OPACITY) * wave,
      transform: [{ translateY: -DOT_RISE * wave }],
    };
  });

  return <Animated.View style={[styles.dot, style]} />;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs + spacing.xxs,
  },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: radii.pill,
    backgroundColor: colors.onBrand,
  },
});
