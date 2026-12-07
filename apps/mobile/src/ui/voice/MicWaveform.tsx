/**
 * The fine waveform inside the mic while the user speaks: a few slim bars whose
 * heights follow the recent microphone level on the UI thread.
 */
import React, { memo } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { colors, radii, spacing, springs } from "../theme";
import { LEVEL_FADE_MS } from "./useMicLevel";
import { WAVEFORM_BAR_COUNT, barLevel } from "./voiceLevels";

const BAR_WIDTH = 3;
const BAR_GAP = 3;
/** Silence still shows a row of dots, so the mic visibly keeps listening. */
const BAR_MIN_HEIGHT = spacing.xs + 1;
const BAR_MAX_HEIGHT = spacing.xxl + spacing.xs;

const BAR_INDEXES = Array.from({ length: WAVEFORM_BAR_COUNT }, (_, index) => index);

export interface MicWaveformProps {
  /** Recent mic levels, newest first (see useMicLevel). */
  history: SharedValue<number[]>;
  reduceMotion: boolean;
}

export const MicWaveform = memo(function MicWaveform({
  history,
  reduceMotion,
}: MicWaveformProps) {
  return (
    <View style={styles.row}>
      {BAR_INDEXES.map((index) => (
        <WaveformBar
          key={index}
          index={index}
          history={history}
          reduceMotion={reduceMotion}
        />
      ))}
    </View>
  );
});

function WaveformBar({
  index,
  history,
  reduceMotion,
}: MicWaveformProps & { index: number }) {
  const style = useAnimatedStyle(() => {
    const target =
      BAR_MIN_HEIGHT +
      (BAR_MAX_HEIGHT - BAR_MIN_HEIGHT) *
        barLevel(history.value, index, WAVEFORM_BAR_COUNT);
    return {
      // Reduce Motion keeps the waveform but glides between heights without bounce.
      height: reduceMotion
        ? withTiming(target, {
            duration: LEVEL_FADE_MS,
            reduceMotion: ReduceMotion.Never,
          })
        : withSpring(target, springs.snappy),
    };
  });

  return <Animated.View style={[styles.bar, style]} />;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: BAR_GAP,
    height: BAR_MAX_HEIGHT,
  },
  bar: {
    width: BAR_WIDTH,
    height: BAR_MIN_HEIGHT,
    borderRadius: radii.pill,
    backgroundColor: colors.onBrand,
  },
});
