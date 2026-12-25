/**
 * Level-2 help under a tapped bubble: the Chinese translation of an AI reply, or the
 * two better ways to say a user line (正式職場 / 同事口語), each with a save mark.
 * Presentational only: `bubbleAssistModel` decides what is shown and the conversation
 * controller sends the requests.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useEffect, useRef } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type {
  BubbleAssistView,
  RewriteSuggestionView,
} from "../../session/bubbleAssistModel";
import { playHaptic } from "../haptics";
import { RegisterChip } from "../rescue/RescueSuggestionCard";
import {
  colors,
  iconSizes,
  opacities,
  radii,
  sizes,
  spacing,
  typography,
} from "../theme";
import { SoftPressable } from "./SoftPressable";

export interface BubbleAssistPanelProps {
  view: BubbleAssistView;
  /**
   * Asks for the help. Called when the panel opens (it only exists while its bubble is
   * open) and from the retry button; asking again for an answer already here is free.
   */
  onRequest: () => void;
  /** Left out where nothing is saved: the suggestions then have no save button. */
  onToggleSave?: (suggestionIndex: number) => void;
}

export function BubbleAssistPanel({
  view,
  onRequest,
  onToggleSave,
}: BubbleAssistPanelProps) {
  // Opening the bubble is the request: nothing is fetched for bubbles nobody tapped
  useEffect(() => {
    onRequest();
    // Only on opening; a retry is an explicit tap
  }, []);

  return (
    <View style={styles.panel}>
      <Text style={styles.title}>{view.title}</Text>
      {view.status === "loading" ? (
        <ActivityIndicator
          accessibilityLabel="載入中"
          size="small"
          color={colors.brandPrimary}
          style={styles.loading}
        />
      ) : view.status === "failed" ? (
        <View style={styles.failure}>
          <Text style={styles.failureText}>{view.message}</Text>
          <SoftPressable
            accessibilityRole="button"
            accessibilityLabel="再試一次"
            onPress={onRequest}
            style={styles.touchTarget}
          >
            <View style={styles.retryChip}>
              <Text style={styles.retryLabel}>再試一次</Text>
            </View>
          </SoftPressable>
        </View>
      ) : view.kind === "translation" ? (
        <Text style={styles.translation}>{view.translation}</Text>
      ) : (
        <View style={styles.suggestions}>
          {view.suggestions.map((suggestion, index) => (
            <SuggestionRow
              key={suggestion.register}
              suggestion={suggestion}
              onToggleSave={onToggleSave ? () => onToggleSave(index) : undefined}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function SuggestionRow({
  suggestion,
  onToggleSave,
}: {
  suggestion: RewriteSuggestionView;
  onToggleSave?: () => void;
}) {
  const { save } = suggestion;
  return (
    <View style={styles.suggestion}>
      <View style={styles.suggestionCopy}>
        <RegisterChip register={suggestion.register} />
        <Text style={styles.english} accessibilityLanguage="en-US">
          {suggestion.english}
        </Text>
        {suggestion.chineseNote ? (
          <Text style={styles.note}>{suggestion.chineseNote}</Text>
        ) : null}
        {save.failureMessage ? (
          <Text style={styles.failureText}>{save.failureMessage}</Text>
        ) : null}
      </View>
      {onToggleSave ? (
        <SaveToggle
          saved={save.saved}
          busy={save.busy}
          registerLabel={suggestion.registerLabel}
          onPress={onToggleSave}
        />
      ) : null}
    </View>
  );
}

export function SaveToggle({
  saved,
  busy,
  registerLabel,
  onPress,
}: {
  saved: boolean;
  busy: boolean;
  registerLabel: string;
  onPress: () => void;
}) {
  // A confirmed save is felt, not only seen
  const wasSaved = useRef(saved);
  useEffect(() => {
    if (saved && !wasSaved.current && !busy) playHaptic("saved");
    wasSaved.current = saved;
  }, [saved, busy]);

  return (
    <SoftPressable
      accessibilityRole="button"
      accessibilityLabel={saved ? `取消收藏${registerLabel}說法` : `收藏${registerLabel}說法`}
      accessibilityState={{ selected: saved, busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={styles.touchTarget}
    >
      <View style={[styles.saveCircle, busy && styles.busy]}>
        <Ionicons
          name={saved ? "bookmark" : "bookmark-outline"}
          size={SAVE_ICON_SIZE}
          color={saved ? colors.accentWarmGold : colors.inkSecondary}
        />
      </View>
    </SoftPressable>
  );
}

const SAVE_ICON_SIZE = iconSizes.lg;

const styles = StyleSheet.create({
  panel: {
    alignSelf: "stretch",
    gap: spacing.sm,
    backgroundColor: colors.containerLow,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  title: {
    ...typography.labelSmall,
    color: colors.inkSecondary,
  },
  loading: {
    alignSelf: "flex-start",
    paddingVertical: spacing.xs,
  },
  translation: {
    ...typography.chineseBody,
    color: colors.inkPrimary,
  },
  failure: {
    gap: spacing.xs,
    alignItems: "flex-start",
  },
  failureText: {
    ...typography.chineseSmall,
    color: colors.inkSecondary,
  },
  retryChip: {
    height: sizes.smallControl,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.containerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  retryLabel: {
    ...typography.labelSmall,
    color: colors.inkPrimary,
  },
  suggestions: {
    gap: spacing.sm,
  },
  suggestion: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.containerLowest,
    borderRadius: radii.sm,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
  },
  suggestionCopy: {
    flex: 1,
    alignItems: "flex-start",
    gap: spacing.xs,
  },
  english: {
    ...typography.englishBody,
    color: colors.inkPrimary,
  },
  note: {
    ...typography.chineseSmall,
    color: colors.inkSecondary,
  },
  // Transparent padding around a visually small control, up to the minimum touch target.
  touchTarget: {
    minWidth: sizes.minTouchTarget,
    minHeight: sizes.minTouchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  saveCircle: {
    width: sizes.smallControl,
    height: sizes.smallControl,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  busy: {
    opacity: opacities.disabled,
  },
});
