import {
  FlashList,
  type FlashListRef,
  type ListRenderItem,
} from "@shopify/flash-list";
import type { TtsSpeed } from "@speechcoach/protocol";
import { LinearGradient } from "expo-linear-gradient";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import type {
  ChatBubbleMessage,
  ConversationPhase,
} from "../../session/createConversationController";
import { colors, spacing } from "../theme";
import {
  INITIAL_SCROLL_PIN_STATE,
  findLatestAssistantMessageId,
  nextScrollPinState,
  shouldShowDraftBubble,
  shouldShowThinkingBubble,
} from "./conversationLogic";
import { LiveDraftBubble } from "./LiveDraftBubble";
import { MessageBubbleRow } from "./MessageBubbleRow";
import type { PlaybackActionsProps } from "./PlaybackActions";
import { ThinkingBubble } from "./ThinkingBubble";
import { WelcomeCard } from "./WelcomeCard";

export interface MessageListProps {
  messages: readonly ChatBubbleMessage[];
  /** What is being heard right now; shown as a soft draft on the user's side. */
  liveUserTranscript: string;
  phase: ConversationPhase;
  canReplayLastReply: boolean;
  isReplayingLastReply: boolean;
  ttsSpeed: TtsSpeed;
  onReplayLastReply: () => void;
  onSelectTtsSpeed: (speed: TtsSpeed) => void;
  /** Height covered by the floating top bar; content starts below it. */
  topPadding: number;
  /** Height covered by the voice stage at the bottom; content ends above it. */
  bottomPadding: number;
  /**
   * More rows under an expanded bubble (translation, better ways to say it, save).
   * Return null for a message with nothing to add, so its bubble stays plain text
   * instead of opening an empty area.
   */
  renderBubbleExtras?: (message: ChatBubbleMessage) => React.ReactNode;
}

/** Everything a row needs besides its own message; handed to rows through `extraData`. */
interface RowContext {
  expandedMessageId: string | null;
  latestAssistantId: string | null;
  playback: PlaybackActionsProps;
  onToggleExpanded: (messageId: string) => void;
  renderBubbleExtras: MessageListProps["renderBubbleExtras"];
}

const SCROLL_EVENT_THROTTLE_MS = 16;
/** Solid canvas behind the status bar, then a fade under the floating top bar. */
const TOP_FEATHER_STOPS = [0.3, 1] as const;
/** A short fade, then solid canvas behind the microphone so text never shows through it. */
const BOTTOM_FEATHER_STOPS = [0, 0.45] as const;

/**
 * The conversation: clean two-sided bubbles (level 1), with a compact action area that
 * opens in place when a bubble is tapped (level 2). Nothing here scores or corrects.
 *
 * Fills its parent. The top bar and the voice stage float over it, so its edges are
 * feathered into the canvas with gradients instead of divider lines.
 */
export function MessageList({
  messages,
  liveUserTranscript,
  phase,
  canReplayLastReply,
  isReplayingLastReply,
  ttsSpeed,
  onReplayLastReply,
  onSelectTtsSpeed,
  topPadding,
  bottomPadding,
  renderBubbleExtras,
}: MessageListProps) {
  const listRef = useRef<FlashListRef<ChatBubbleMessage>>(null);
  const scrollPin = useRef(INITIAL_SCROLL_PIN_STATE);
  const [expandedMessageId, setExpandedMessageId] = useState<string | null>(
    null,
  );

  const lastMessage = messages[messages.length - 1];

  // Remember the newest message at the moment the user starts a turn, so a finished
  // reply at the end of the list can be told apart from the reply still to come.
  const turnInProgress = phase === "recording" || phase === "processing";
  const [turnStart, setTurnStart] = useState({
    inProgress: turnInProgress,
    lastMessageId: lastMessage?.id ?? null,
  });
  if (turnStart.inProgress !== turnInProgress) {
    setTurnStart({
      inProgress: turnInProgress,
      lastMessageId: lastMessage?.id ?? null,
    });
  }

  const showDraft = shouldShowDraftBubble(phase, liveUserTranscript);
  const showThinking = shouldShowThinkingBubble({
    phase,
    lastMessage,
    lastMessageIdAtTurnStart: turnStart.lastMessageId,
  });
  // A character conversation opens with the character speaking: no welcome while that line is on its way
  const showWelcome = messages.length === 0 && !turnInProgress;

  const onToggleExpanded = useCallback((messageId: string) => {
    setExpandedMessageId((current) =>
      current === messageId ? null : messageId,
    );
  }, []);

  const latestAssistantId = useMemo(
    () => findLatestAssistantMessageId(messages),
    [messages],
  );

  // A replay can only start while nothing else is being said or heard.
  const replayAvailableNow = phase === "idle";

  const rowContext = useMemo<RowContext>(
    () => ({
      expandedMessageId,
      latestAssistantId,
      playback: {
        canReplay: canReplayLastReply,
        isReplaying: isReplayingLastReply,
        replayAvailableNow,
        ttsSpeed,
        onReplay: onReplayLastReply,
        onSelectTtsSpeed,
      },
      onToggleExpanded,
      renderBubbleExtras,
    }),
    [
      expandedMessageId,
      latestAssistantId,
      canReplayLastReply,
      isReplayingLastReply,
      replayAvailableNow,
      ttsSpeed,
      onReplayLastReply,
      onSelectTtsSpeed,
      onToggleExpanded,
      renderBubbleExtras,
    ],
  );

  const scrollToEnd = useCallback(() => {
    void listRef.current?.scrollToEnd({ animated: true });
  }, []);

  // A new bubble, the draft or the thinking dots mean the conversation moved on:
  // always bring the newest content into view, even if the user had scrolled back.
  useEffect(() => {
    scrollPin.current = { ...scrollPin.current, pinnedToEnd: true };
    scrollToEnd();
  }, [messages.length, showDraft, showThinking, scrollToEnd]);

  // Growth inside the newest content (streaming words, a longer draft, an opening
  // action area) follows along only while the user is still reading at the end.
  const handleContentSizeChange = useCallback(() => {
    if (scrollPin.current.pinnedToEnd) scrollToEnd();
  }, [scrollToEnd]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      scrollPin.current = nextScrollPinState(scrollPin.current, {
        offsetY: contentOffset.y,
        contentHeight: contentSize.height,
        viewportHeight: layoutMeasurement.height,
      });
    },
    [],
  );

  const header = (
    <View style={{ paddingTop: topPadding + spacing.md }}>
      {showWelcome ? <WelcomeCard /> : null}
    </View>
  );

  const footer = (
    <View style={{ paddingBottom: bottomPadding + spacing.md }}>
      {showDraft ? (
        <LiveDraftBubble
          transcript={liveUserTranscript}
        />
      ) : null}
      {showThinking ? <ThinkingBubble /> : null}
    </View>
  );

  return (
    <View style={styles.root}>
      <FlashList
        ref={listRef}
        data={messages}
        extraData={rowContext}
        renderItem={renderRow}
        keyExtractor={keyOfMessage}
        getItemType={typeOfMessage}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        onScroll={handleScroll}
        scrollEventThrottle={SCROLL_EVENT_THROTTLE_MS}
        onContentSizeChange={handleContentSizeChange}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      />

      {/* Feathered edges: content dissolves under the floating bars, no divider lines. */}
      <LinearGradient
        colors={[colors.canvas, colors.canvasTransparent]}
        locations={TOP_FEATHER_STOPS}
        style={[styles.feather, styles.featherTop, { height: topPadding }]}
      />
      <LinearGradient
        colors={[colors.canvasTransparent, colors.canvas]}
        locations={BOTTOM_FEATHER_STOPS}
        style={[
          styles.feather,
          styles.featherBottom,
          { height: bottomPadding },
        ]}
      />
    </View>
  );
}

const renderRow: ListRenderItem<ChatBubbleMessage> = ({ item, extraData }) => {
  const context = extraData as RowContext;
  return (
    // Keyed by message so a recycled row never carries another bubble's open state
    // or half-finished fade.
    <MessageBubbleRow
      key={item.id}
      message={item}
      expanded={context.expandedMessageId === item.id}
      onToggleExpanded={context.onToggleExpanded}
      playback={item.id === context.latestAssistantId ? context.playback : null}
      extras={context.renderBubbleExtras?.(item) ?? null}
    />
  );
};

function keyOfMessage(message: ChatBubbleMessage): string {
  return message.id;
}

function typeOfMessage(message: ChatBubbleMessage): string {
  return message.role;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  feather: {
    position: "absolute",
    left: 0,
    right: 0,
    pointerEvents: "none",
  },
  featherTop: {
    top: 0,
  },
  featherBottom: {
    bottom: 0,
  },
});
