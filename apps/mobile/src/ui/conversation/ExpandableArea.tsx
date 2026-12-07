import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Platform,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { effects, springs } from "../theme";

const CLOSING_SPRING = { ...springs.snappy, overshootClamping: true };

export interface ExpandableAreaProps {
  expanded: boolean;
  children: React.ReactNode;
}

/**
 * Opens in place under a bubble: the height springs open (spatial change) while the
 * content fades in (effect change). The content is measured off-flow, so the area also
 * follows later size changes, e.g. when a translation arrives inside it.
 *
 * Hidden controls must never be reachable: the moment it starts closing, the area is
 * taken away from touch, screen readers and keyboard focus; once closed it is unmounted.
 * With Reduce Motion the height changes at once and only the fade remains.
 */
export function ExpandableArea({ expanded, children }: ExpandableAreaProps) {
  const reducedMotion = useReducedMotion();
  const [mounted, setMounted] = useState(expanded);
  const height = useSharedValue(0);
  const opacity = useSharedValue(0);
  const measuredHeight = useRef(0);

  if (expanded && !mounted) setMounted(true);

  const unmount = useCallback(() => setMounted(false), []);

  const openTo = (target: number) => {
    height.value = reducedMotion ? target : withSpring(target, springs.snappy);
  };

  useEffect(() => {
    if (expanded) {
      opacity.value = withTiming(1, { duration: effects.fastMs });
      // Re-opened before the closing spring finished: the content is still measured.
      if (measuredHeight.current > 0) openTo(measuredHeight.current);
      return;
    }
    opacity.value = withTiming(0, { duration: effects.fastMs });
    if (reducedMotion) {
      height.value = 0;
      setMounted(false);
      return;
    }
    // Clamped on the way down: a height must not swing below zero, and the spring then
    // counts as finished the moment the area is shut, so unmounting does not wait for an
    // invisible settling tail.
    height.value = withSpring(0, CLOSING_SPRING, (finished) => {
      "worklet";
      if (finished) scheduleOnRN(unmount);
    });
    // Only a change of `expanded` starts an animation; the other values are stable.
  }, [expanded]);

  const handleContentLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    measuredHeight.current = next;
    if (expanded) openTo(next);
  };

  const animatedStyle = useAnimatedStyle(() => ({
    height: height.value,
    opacity: opacity.value,
  }));

  if (!mounted) return null;

  return (
    <Animated.View
      // While closing, the controls are on their way out: no taps, no screen reader,
      // no keyboard focus. (State props that work on iOS, Android and web.)
      aria-hidden={!expanded}
      accessibilityElementsHidden={!expanded}
      importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
      {...(Platform.OS === "web" ? { inert: !expanded } : null)}
      style={[
        styles.clip,
        expanded ? styles.interactive : styles.inert,
        animatedStyle,
      ]}
    >
      <View onLayout={handleContentLayout} style={styles.content}>
        {children}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: {
    alignSelf: "stretch",
    overflow: "hidden",
  },
  interactive: {
    pointerEvents: "auto",
  },
  inert: {
    pointerEvents: "none",
  },
  // Out of flow so its natural height can be measured while the clip is still closed.
  content: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
  },
});
