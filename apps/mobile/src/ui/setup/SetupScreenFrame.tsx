import Ionicons from "@expo/vector-icons/Ionicons";
import { StatusBar } from "expo-status-bar";
import React, { type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SoftPressable } from "../conversation/SoftPressable";
import { colors, iconSizes, radii, sizes, spacing, typography } from "../theme";

export interface SetupScreenFrameProps {
  title: string;
  /** Shows a back button before the title. */
  onBack?: () => void;
  /** A control at the right end of the header. */
  headerAccessory?: ReactNode;
  children: ReactNode;
  /** Pinned under the scrolling content, above the home indicator. */
  footer?: ReactNode;
}

/**
 * The plain page used before a conversation: a title row, scrolling content on the
 * canvas, and an optional footer for the main buttons. Text fields stay above the keyboard.
 */
export function SetupScreenFrame({
  title,
  onBack,
  headerAccessory,
  children,
  footer,
}: SetupScreenFrameProps) {
  const insets = useSafeAreaInsets();
  const sidePadding = {
    paddingLeft: spacing.xl + insets.left,
    paddingRight: spacing.xl + insets.right,
  };
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.screen}
    >
      <StatusBar style="dark" />
      <View style={[styles.header, sidePadding, { paddingTop: insets.top + spacing.sm }]}>
        {onBack ? <HeaderIconButton icon="chevron-back" label="返回" onPress={onBack} /> : null}
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        {headerAccessory}
      </View>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          sidePadding,
          { paddingBottom: (footer ? spacing.lg : spacing.xxxl) + (footer ? 0 : insets.bottom) },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      >
        {children}
      </ScrollView>
      {footer ? (
        <View
          style={[
            styles.footer,
            sidePadding,
            { paddingBottom: Math.max(insets.bottom, spacing.lg) },
          ]}
        >
          {footer}
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

type IoniconName = React.ComponentProps<typeof Ionicons>["name"];

export function HeaderIconButton({
  icon,
  label,
  onPress,
}: {
  icon: IoniconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <SoftPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.touchTarget}
    >
      <View style={styles.iconButton}>
        <Ionicons name={icon} size={iconSizes.lg} color={colors.inkPrimary} />
      </View>
    </SoftPressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: sizes.minTouchTarget,
    paddingBottom: spacing.sm,
  },
  title: {
    ...typography.title,
    flex: 1,
    color: colors.inkPrimary,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingTop: spacing.sm,
  },
  footer: {
    paddingTop: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.canvas,
  },
  touchTarget: {
    minWidth: sizes.minTouchTarget,
    minHeight: sizes.minTouchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  iconButton: {
    width: sizes.smallControl,
    height: sizes.smallControl,
    borderRadius: radii.pill,
    backgroundColor: colors.containerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
});
