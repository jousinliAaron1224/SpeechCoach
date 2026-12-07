import React, { useEffect, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { colors, effects } from "../theme";
import {
  advanceStreamingSegment,
  initialStreamingSegment,
} from "./conversationLogic";

export interface StreamingTextProps {
  text: string;
  /** True while more words are still arriving. */
  isStreaming: boolean;
  style: StyleProp<TextStyle>;
}

/**
 * Reply text whose newest words fade in softly while the voice is speaking them.
 *
 * Text cannot be partly transparent inside one paragraph on every platform, so the
 * paragraph is laid out twice with identical wording: the bottom layer shows the settled
 * words (the newest ones are there but invisible, keeping the line breaks stable), and a
 * top layer shows only the newest words and fades in as a whole.
 */
export function StreamingText({
  text,
  isStreaming,
  style,
}: StreamingTextProps) {
  const [segment, setSegment] = useState(() =>
    initialStreamingSegment(text, isStreaming, Date.now()),
  );

  // Derived during render (not in an effect) so new words never flash at full
  // strength for a frame before their fade starts.
  let current = segment;
  if (segment.text !== text) {
    current = advanceStreamingSegment(
      segment,
      text,
      Date.now(),
      effects.calmMs,
    );
    setSegment(current);
  }

  const isFading = current.settledLength < current.text.length;

  // Once the last words have faded in, drop the second layer again.
  useEffect(() => {
    if (isStreaming || !isFading) return;
    const timer = setTimeout(() => {
      setSegment((latest) => ({
        ...latest,
        settledLength: latest.text.length,
      }));
    }, effects.calmMs);
    return () => clearTimeout(timer);
  }, [isStreaming, isFading, current.index]);

  const settled = current.text.slice(0, current.settledLength);
  const arriving = current.text.slice(current.settledLength);

  return (
    <View>
      <Text style={style}>
        {settled}
        {isFading ? <Text style={styles.invisible}>{arriving}</Text> : null}
      </Text>
      {isFading ? (
        <Animated.Text
          key={current.index}
          entering={FadeIn.duration(effects.calmMs)}
          // Screen readers already get the full sentence from the layer below.
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
          style={[style, styles.arrivingLayer]}
        >
          <Text style={styles.invisible}>{settled}</Text>
          {arriving}
        </Animated.Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  invisible: {
    color: colors.canvasTransparent,
  },
  arrivingLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    pointerEvents: "none",
  },
});
