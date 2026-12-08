/**
 * "我的收藏": every saved expression, newest first, each with its tone, Chinese note
 * and a play button for its cached audio. Opens over the settings sheet's content.
 * Presentational only; `savedExpressionsStore` owns loading and playback.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useEffect, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type {
  SavedExpressionRow,
  SavedExpressionsStore,
} from "../../collection/savedExpressionsStore";
import { playHaptic } from "../haptics";
import { RegisterChip } from "../rescue/RescueSuggestionCard";
import {
  colors,
  hitSlopFor,
  iconSizes,
  opacities,
  radii,
  sizes,
  spacing,
  typography,
} from "../theme";

export const SAVED_EXPRESSIONS_TITLE = "我的收藏";
const EMPTY_LINE = "還沒有收藏的句子";

export interface SavedExpressionsPageProps {
  store: SavedExpressionsStore;
  onBack: () => void;
  onClose: () => void;
  /** Horizontal and bottom safe-area padding of the sheet. */
  insets: { left: number; right: number; bottom: number };
  style?: StyleProp<ViewStyle>;
}

export function SavedExpressionsPage({
  store,
  onBack,
  onClose,
  insets,
  style,
}: SavedExpressionsPageProps) {
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);

  // Read again on every visit, so sentences saved in the conversation are there
  useEffect(() => {
    void store.load();
    return () => store.stop();
  }, [store]);

  const horizontal = {
    paddingLeft: spacing.xl + insets.left,
    paddingRight: spacing.xl + insets.right,
  };

  return (
    <View accessibilityViewIsModal style={[styles.page, style]}>
      <View style={[styles.header, horizontal]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回設定"
          hitSlop={hitSlopFor(sizes.smallControl)}
          onPress={onBack}
          style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
        >
          <Ionicons name="chevron-back" size={HEADER_ICON_SIZE} color={colors.inkPrimary} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>
          {SAVED_EXPRESSIONS_TITLE}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="關閉設定"
          hitSlop={hitSlopFor(sizes.smallControl)}
          onPress={onClose}
          style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={HEADER_ICON_SIZE} color={colors.inkPrimary} />
        </Pressable>
      </View>

      {state.status === "ready" ? (
        <FlatList
          data={state.rows}
          keyExtractor={(row) => row.id}
          renderItem={({ item }) => (
            <SavedExpressionCard
              row={item}
              onTogglePlay={() => void store.togglePlay(item.id)}
            />
          )}
          ListEmptyComponent={<Text style={styles.empty}>{EMPTY_LINE}</Text>}
          contentContainerStyle={[
            styles.list,
            horizontal,
            { paddingBottom: spacing.xxxl + insets.bottom },
          ]}
        />
      ) : state.status === "failed" ? (
        <View style={[styles.centered, horizontal]}>
          <Text style={styles.message}>{state.failureMessage}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="再試一次"
            onPress={() => void store.load()}
            style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          >
            <Text style={styles.retryLabel}>再試一次</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.centered}>
          <ActivityIndicator
            accessibilityLabel="載入中"
            color={colors.brandPrimary}
          />
        </View>
      )}
    </View>
  );
}

function SavedExpressionCard({
  row,
  onTogglePlay,
}: {
  row: SavedExpressionRow;
  onTogglePlay: () => void;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.copy}>
        {row.register ? <RegisterChip register={row.register} /> : null}
        <Text style={styles.english} accessibilityLanguage="en-US">
          {row.english}
        </Text>
        {row.chineseNote ? <Text style={styles.note}>{row.chineseNote}</Text> : null}
        {row.failureMessage ? (
          <Text style={styles.note}>{row.failureMessage}</Text>
        ) : null}
      </View>
      <PlayButton row={row} onPress={onTogglePlay} />
    </View>
  );
}

function PlayButton({ row, onPress }: { row: SavedExpressionRow; onPress: () => void }) {
  const active = row.playback !== "idle";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={active ? "停止播放" : `播放 ${row.english}`}
      accessibilityState={{ disabled: !row.canPlay, busy: row.playback === "preparing" }}
      disabled={!row.canPlay}
      onPress={() => {
        playHaptic("selectionChanged");
        onPress();
      }}
      style={({ pressed }) => [
        styles.playButton,
        active ? styles.playButtonActive : styles.playButtonIdle,
        pressed && styles.pressed,
        !row.canPlay && styles.disabled,
      ]}
    >
      {row.playback === "preparing" ? (
        <ActivityIndicator size="small" color={colors.onBrand} />
      ) : (
        <Ionicons
          name={active ? "stop" : "play"}
          size={active ? STOP_ICON_SIZE : PLAY_ICON_SIZE}
          color={active ? colors.onBrand : colors.brandPrimary}
        />
      )}
    </Pressable>
  );
}

const HEADER_ICON_SIZE = iconSizes.lg;
const PLAY_ICON_SIZE = iconSizes.xl;
const STOP_ICON_SIZE = iconSizes.md;

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: sizes.minTouchTarget,
    paddingTop: spacing.xl,
    paddingBottom: spacing.sm,
  },
  headerButton: {
    width: sizes.smallControl,
    height: sizes.smallControl,
    borderRadius: radii.pill,
    backgroundColor: colors.containerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    ...typography.title,
    flex: 1,
    color: colors.inkPrimary,
  },
  pressed: {
    opacity: opacities.pressed,
  },
  disabled: {
    opacity: opacities.disabled,
  },
  list: {
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  empty: {
    ...typography.chineseBody,
    color: colors.inkSecondary,
    paddingTop: spacing.xl,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.md,
  },
  message: {
    ...typography.chineseBody,
    color: colors.inkSecondary,
    textAlign: "center",
  },
  retryButton: {
    minHeight: sizes.minTouchTarget,
    paddingHorizontal: spacing.xl,
    alignItems: "center",
    justifyContent: "center",
  },
  retryLabel: {
    ...typography.label,
    color: colors.brandPrimary,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.containerLowest,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    paddingLeft: spacing.lg,
    paddingRight: spacing.md,
  },
  copy: {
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
  playButton: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  playButtonIdle: {
    backgroundColor: colors.brandSoft,
  },
  playButtonActive: {
    backgroundColor: colors.brandPrimary,
  },
});
