import React from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ChatBubbleMessage } from "../../session/createConversationController";
import { playHaptic } from "../haptics";
import { colors, spacing, typography } from "../theme";
import { bubbleStyles } from "./bubbleStyles";
import { ExpandableArea } from "./ExpandableArea";
import { PlaybackActions, type PlaybackActionsProps } from "./PlaybackActions";
import { SoftPressable } from "./SoftPressable";
import { StreamingText } from "./StreamingText";

export interface MessageBubbleRowProps {
  message: ChatBubbleMessage;
  /** The action area under this bubble is open. */
  expanded: boolean;
  onToggleExpanded: (messageId: string) => void;
  /** Replay and speed controls; only the newest AI reply gets them. */
  playback: PlaybackActionsProps | null;
  /** More rows from the screen (translation, better ways to say it, save). */
  extras: React.ReactNode;
}

/** A bubble is a large surface: it gives only slightly under the finger. */
const BUBBLE_PRESSED_SCALE = 0.98;

/**
 * One message. Level 1 is just the clean bubble; tapping it opens level 2, a compact
 * action area in place. A bubble with nothing to offer is plain text, not a dead button.
 */
export function MessageBubbleRow({
  message,
  expanded,
  onToggleExpanded,
  playback,
  extras,
}: MessageBubbleRowProps) {
  const isUser = message.role === "user";
  const isRescue = isUser && message.isRescueTurn === true;
  const hasExtras = extras !== null && extras !== undefined && extras !== false;
  const canExpand = playback !== null || hasExtras;
  const isOpen = expanded && canExpand;

  const bubbleStyle = [
    bubbleStyles.bubble,
    isUser ? bubbleStyles.bubbleUser : bubbleStyles.bubbleAssistant,
    isRescue && styles.bubbleRescue,
  ];

  const body = isRescue ? (
    <Text style={styles.rescueText}>{message.text}</Text>
  ) : isUser ? (
    <Text style={bubbleStyles.textUser}>{message.text}</Text>
  ) : (
    <StreamingText
      text={message.text}
      isStreaming={message.isStreaming}
      style={bubbleStyles.textAssistant}
    />
  );

  const speaker = isRescue ? "你用中文說" : isUser ? "你說" : "AI 夥伴說";
  const accessibilityLabel = `${speaker}：${message.text}`;

  return (
    <View
      style={[
        bubbleStyles.row,
        isUser ? bubbleStyles.rowUser : bubbleStyles.rowAssistant,
      ]}
    >
      {canExpand ? (
        <SoftPressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={isOpen ? "點一下收合選項" : "點一下展開更多選項"}
          aria-expanded={isOpen}
          pressedScale={BUBBLE_PRESSED_SCALE}
          onPress={() => {
            playHaptic("selectionChanged");
            onToggleExpanded(message.id);
          }}
          style={bubbleStyle}
        >
          {body}
        </SoftPressable>
      ) : (
        <View
          accessible
          accessibilityLabel={accessibilityLabel}
          style={bubbleStyle}
        >
          {body}
        </View>
      )}

      <ExpandableArea expanded={isOpen}>
        <View
          style={[
            styles.actionArea,
            isUser ? styles.actionAreaUser : styles.actionAreaAssistant,
          ]}
        >
          {playback ? <PlaybackActions {...playback} /> : null}
          {hasExtras ? <View style={styles.extras}>{extras}</View> : null}
        </View>
      </ExpandableArea>
    </View>
  );
}

const styles = StyleSheet.create({
  // A turn spoken in Chinese sits on the soft sage used for gentle guidance,
  // so it reads as "asked for help", never as a mistake.
  bubbleRescue: {
    backgroundColor: colors.brandSoft,
  },
  rescueText: {
    ...typography.chineseBody,
    color: colors.inkPrimary,
  },
  // Rows stack here; anything the screen adds through `extras` lands under the
  // built-in actions and gets the full row width.
  actionArea: {
    paddingTop: spacing.xs,
    gap: spacing.sm,
  },
  actionAreaAssistant: {
    alignItems: "flex-start",
  },
  actionAreaUser: {
    alignItems: "flex-end",
  },
  extras: {
    alignSelf: "stretch",
    gap: spacing.sm,
  },
});
