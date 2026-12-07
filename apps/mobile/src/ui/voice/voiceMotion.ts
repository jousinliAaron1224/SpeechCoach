/**
 * Motion helpers shared by the voice dock.
 *
 * Colour and opacity changes are fades that never bounce, and they keep running
 * under Reduce Motion: Reanimated would otherwise skip them to the end state, and a
 * fade is exactly what replaces movement there. Movement itself (springs, loops) is
 * switched off by the components when Reduce Motion is on.
 */
import { useEffect } from "react";
import {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { effects } from "../theme";

/** A shared or derived value that a component only reads. */
export interface ReadableValue<Value> {
  readonly value: Value;
}

export const FADE_FAST = {
  duration: effects.fastMs,
  reduceMotion: ReduceMotion.Never,
} as const;

export const FADE_CALM = {
  duration: effects.calmMs,
  reduceMotion: ReduceMotion.Never,
} as const;

/**
 * The listening halo closes this fast when the user lets go: the handover has to
 * feel instant (under 100 ms), well before the reply starts.
 */
export const RING_COLLAPSE = {
  duration: 90,
  reduceMotion: ReduceMotion.Never,
} as const;

/**
 * A value that runs 0 to 1 for as long as `active` is true, then holds still.
 * "breathe" eases there and back (one full breath takes `periodMs`); "flow" runs
 * forward at a steady pace and starts over.
 */
export function useLoopingValue(
  active: boolean,
  periodMs: number,
  shape: "breathe" | "flow",
): SharedValue<number> {
  const progress = useSharedValue(0);

  useEffect(() => {
    if (!active) return;
    progress.value = 0;
    progress.value =
      shape === "breathe"
        ? withRepeat(
            withTiming(1, {
              duration: periodMs / 2,
              easing: Easing.inOut(Easing.sin),
            }),
            -1,
            true,
          )
        : withRepeat(
            withTiming(1, { duration: periodMs, easing: Easing.linear }),
            -1,
            false,
          );
    return () => {
      cancelAnimation(progress);
    };
  }, [active, periodMs, shape, progress]);

  return progress;
}
