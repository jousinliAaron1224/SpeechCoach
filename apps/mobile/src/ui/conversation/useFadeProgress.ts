import { useEffect } from "react";
import {
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { effects } from "../theme";

/**
 * 0 → 1 progress for an on/off colour change. Colour and opacity are "effects":
 * they fade on a fixed short timing and never bounce like spatial springs do.
 */
export function useFadeProgress(active: boolean): SharedValue<number> {
  const progress = useSharedValue(active ? 1 : 0);
  useEffect(() => {
    progress.value = withTiming(active ? 1 : 0, { duration: effects.fastMs });
  }, [active, progress]);
  return progress;
}
