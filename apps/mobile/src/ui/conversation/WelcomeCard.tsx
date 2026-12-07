import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, iconSizes, radii, sizes, spacing, typography } from "../theme";

const MIC_ICON_SIZE = iconSizes.xl;

/**
 * Empty-state invitation: a warm, tonal card (no outline) with a single line.
 * By product rule the interface carries no helper notes or subtitles.
 */
export function WelcomeCard() {
  return (
    <View style={styles.card}>
      <View style={styles.micBadge}>
        <Ionicons name="mic" size={MIC_ICON_SIZE} color={colors.brandPrimary} />
      </View>
      <Text accessibilityRole="header" style={styles.title}>
        用英文聊聊吧
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.lg,
    padding: spacing.xl,
    borderRadius: radii.sheet,
    backgroundColor: colors.containerLowest,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  micBadge: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    borderRadius: radii.pill,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    ...typography.title,
    color: colors.inkPrimary,
    flexShrink: 1,
  },
});
