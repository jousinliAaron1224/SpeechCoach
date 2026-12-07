import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, typography } from "../theme";
import { bubbleStyles } from "./bubbleStyles";

export interface LiveDraftBubbleProps {
  /** What has been heard so far; may still be empty. */
  transcript: string;
}

/**
 * The user's words as they are being heard: a soft, translucent sage draft on the
 * user's side. Deliberately not a red recording block, and it carries no helper text.
 */
export function LiveDraftBubble({ transcript }: LiveDraftBubbleProps) {
  const hasTranscript = transcript.trim().length > 0;

  return (
    <View style={[bubbleStyles.row, bubbleStyles.rowUser]}>
      <View
        accessible
        accessibilityLabel={
          hasTranscript ? `正在聽你說：${transcript}` : "正在聽你說"
        }
        style={[bubbleStyles.bubble, styles.bubble]}
      >
        <Text style={styles.transcript}>{hasTranscript ? transcript : "…"}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    // Translucent green over the warm canvas gives the soft sage "draft" tone.
    backgroundColor: colors.brandHalo,
    borderBottomRightRadius: bubbleStyles.bubbleUser.borderBottomRightRadius,
  },
  transcript: {
    ...typography.englishBody,
    color: colors.inkPrimary,
  },
});
