import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import type { ConnectionNotice } from "../../session/createConversationController";
import {
  colors,
  effects,
  elevation,
  iconSizes,
  radii,
  sizes,
  spacing,
  typography,
} from "../theme";
import { pickNotice } from "./conversationLogic";
import { SoftPressable } from "./SoftPressable";

export interface NoticeBannerProps {
  /** Friendly notice while the practice partner cannot be reached; null otherwise. */
  connectionNotice: ConnectionNotice | null;
  /** Session-length nudges and friendly errors. Shown when there is no connection notice. */
  bannerMessage: string | null;
  onRetryConnection: () => void;
}

const ICON_SIZE = iconSizes.md;

/**
 * A gentle floating notice in warm gold: never alarm red, never technical wording.
 * Renders nothing when there is nothing to say. It is a self-contained card with its
 * own side margins; the screen decides where it floats.
 */
export function NoticeBanner({
  connectionNotice,
  bannerMessage,
  onRetryConnection,
}: NoticeBannerProps) {
  const notice = pickNotice(connectionNotice, bannerMessage);
  if (!notice) return null;

  return (
    // Opacity only (an effect, not movement), so it is also fine with Reduce Motion.
    <Animated.View
      entering={FadeIn.duration(effects.calmMs)}
      exiting={FadeOut.duration(effects.fastMs)}
      accessibilityLiveRegion="polite"
      style={styles.card}
    >
      <Ionicons
        name={
          notice.kind === "connection"
            ? "cloud-offline-outline"
            : "leaf-outline"
        }
        size={ICON_SIZE}
        color={colors.accentWarmGold}
        style={styles.icon}
      />
      <Text accessibilityRole="text" style={styles.message}>
        {notice.message}
      </Text>
      {notice.canRetry ? (
        <SoftPressable
          accessibilityRole="button"
          accessibilityLabel="重試連線"
          onPress={onRetryConnection}
          style={styles.touchTarget}
        >
          <View style={styles.retryPill}>
            <Text style={styles.retryLabel}>重試</Text>
          </View>
        </SoftPressable>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    minHeight: sizes.minTouchTarget + spacing.sm * 2,
    borderRadius: radii.md,
    backgroundColor: colors.accentWarmGoldSoft,
    ...elevation.floating,
  },
  icon: {
    // Lines up with the first line of the message when it wraps.
    alignSelf: "flex-start",
    marginTop: (sizes.minTouchTarget - ICON_SIZE) / 2,
  },
  message: {
    ...typography.chineseBody,
    flex: 1,
    paddingVertical: spacing.xs,
    color: colors.inkPrimary,
  },
  // Transparent padding around the visually small button, up to the minimum touch target.
  touchTarget: {
    minWidth: sizes.minTouchTarget,
    minHeight: sizes.minTouchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  retryPill: {
    height: sizes.smallControl,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  retryLabel: {
    ...typography.labelSmall,
    color: colors.onBrand,
  },
});
