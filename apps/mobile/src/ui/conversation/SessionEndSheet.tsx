import React from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActionButton } from "../setup/setupControls";
import { colors, radii, sizes, spacing } from "../theme";

export interface SessionEndSheetProps {
  visible: boolean;
  onClose: () => void;
  onSummary: () => void;
  onDebrief: () => void;
}

/** The two ways to finish a conversation with the podcast coach. */
export function SessionEndSheet({
  visible,
  onClose,
  onSummary,
  onDebrief,
}: SessionEndSheetProps) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="繼續對話"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          accessibilityViewIsModal
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}
        >
          <ActionButton label="先做 2 分鐘脫稿總結" onPress={onSummary} />
          <ActionButton label="直接看教練覆盤" variant="secondary" onPress={onDebrief} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "center",
    backgroundColor: colors.scrim,
  },
  sheet: {
    width: "100%",
    maxWidth: sizes.sheetMaxWidth,
    gap: spacing.md,
    paddingTop: spacing.xl,
    paddingHorizontal: spacing.xl,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    backgroundColor: colors.canvas,
  },
});
