import React from "react";
import {
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { effects, springs } from "../theme";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** How far a control shrinks under the finger. Large surfaces use a smaller amount. */
const DEFAULT_PRESSED_SCALE = 0.94;
/** With Reduce Motion the control dims instead of moving. */
const REDUCED_MOTION_PRESSED_OPACITY = 0.7;

export interface SoftPressableProps extends Omit<
  PressableProps,
  "style" | "children"
> {
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  /** Scale while pressed (1 = no movement). */
  pressedScale?: number;
}

/**
 * Pressable with the shared press feedback: a small spring "give" under the finger,
 * or a plain dim when the user prefers reduced motion.
 */
export function SoftPressable({
  style,
  children,
  pressedScale = DEFAULT_PRESSED_SCALE,
  onPressIn,
  onPressOut,
  ...rest
}: SoftPressableProps) {
  const reducedMotion = useReducedMotion();
  const pressed = useSharedValue(0);

  const animatedStyle = useAnimatedStyle(() =>
    reducedMotion
      ? { opacity: 1 - pressed.value * (1 - REDUCED_MOTION_PRESSED_OPACITY) }
      : { transform: [{ scale: 1 - pressed.value * (1 - pressedScale) }] },
  );

  const animateTo = (target: number) => {
    pressed.value = reducedMotion
      ? withTiming(target, { duration: effects.fastMs })
      : withSpring(target, springs.snappy);
  };

  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(event: GestureResponderEvent) => {
        animateTo(1);
        onPressIn?.(event);
      }}
      onPressOut={(event: GestureResponderEvent) => {
        animateTo(0);
        onPressOut?.(event);
      }}
      style={[style, animatedStyle]}
    >
      {children}
    </AnimatedPressable>
  );
}
