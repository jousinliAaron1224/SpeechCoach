/**
 * Feeds the live microphone loudness into Reanimated shared values.
 *
 * Samples arrive several times a second while recording. They go straight to the UI
 * thread; nothing here touches React state, so the dock does not re-render per sample.
 */
import { useEffect, useRef } from "react";
import {
  ReduceMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { springs } from "../theme";
import { clampLevel, emptyLevelHistory, pushLevel } from "./voiceLevels";

/** Fade between samples when Reduce Motion replaces the spring. */
export const LEVEL_FADE_MS = 120;

export interface MicLevelState {
  /** Smoothed loudness 0..1 for the halo ring. */
  level: SharedValue<number>;
  /** Recent raw samples, newest first, for the waveform bars. */
  history: SharedValue<number[]>;
}

export function useMicLevel(
  subscribeMicLevel: (listener: (level: number) => void) => () => void,
  isRecording: boolean,
  reduceMotion: boolean,
): MicLevelState {
  const level = useSharedValue(0);
  const history = useSharedValue<number[]>(emptyLevelHistory());
  // The history is built on the JS side and handed over whole, so the UI thread's
  // copy never has to be read back.
  const historyRef = useRef<number[]>(emptyLevelHistory());

  useEffect(() => {
    return subscribeMicLevel((raw) => {
      const next = clampLevel(raw);
      level.value = reduceMotion
        ? withTiming(next, {
            duration: LEVEL_FADE_MS,
            reduceMotion: ReduceMotion.Never,
          })
        : withSpring(next, springs.snappy);
      historyRef.current = pushLevel(historyRef.current, next);
      history.value = historyRef.current;
    });
  }, [subscribeMicLevel, reduceMotion, level, history]);

  // Start every recording from a flat line instead of the tail of the last one.
  useEffect(() => {
    if (isRecording) return;
    historyRef.current = emptyLevelHistory();
    history.value = historyRef.current;
    level.value = withTiming(0, {
      duration: LEVEL_FADE_MS,
      reduceMotion: ReduceMotion.Never,
    });
  }, [isRecording, level, history]);

  return { level, history };
}
