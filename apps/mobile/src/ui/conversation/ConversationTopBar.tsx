import Ionicons from "@expo/vector-icons/Ionicons";
import { BlurView } from "expo-blur";
import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
} from "react-native-reanimated";
import { playHaptic } from "../haptics";
import type { ConversationDisplayMode } from "../../session/displayModeStore";
import {
  colors,
  elevation,
  iconSizes,
  opacities,
  radii,
  sizes,
  spacing,
  typography,
} from "../theme";
import {
  createTapSequenceDetector,
  pickBarMaterial,
  type BarMaterial,
} from "./conversationLogic";
import { SoftPressable } from "./SoftPressable";
import { useFadeProgress } from "./useFadeProgress";

export interface ConversationTopBarProps {
  /** The character's name, shown on the left. */
  title: string;
  /** Shows a back button before the title (back to the character list). */
  onBack?: () => void;
  /** Safe-area inset at the top of the screen (status bar, Dynamic Island). */
  topInset: number;
  chineseRescueEnabled: boolean;
  onToggleChineseRescue: (enabled: boolean) => void;
  onOpenSettings: () => void;
  /** Shows 結束 at the right end (a conversation that is wrapped up with the coach). */
  onEnd?: () => void;
  endDisabled?: boolean;
  /** Whether the transcript or the voice-only character is on screen. */
  displayMode: ConversationDisplayMode;
  onToggleDisplayMode: () => void;
  /** Five quick taps on the title; the screen opens the developer panel. */
  onSecretGesture: () => void;
  /**
   * Total height the bar covers, measured from the top edge of the screen (it includes
   * `topInset`). Pass it to the message list as its top padding.
   */
  onLayoutHeight?: (height: number) => void;
}

const ICON_SIZE = iconSizes.lg;
const TOGGLE_ICON_SIZE = iconSizes.sm;
const BLUR_INTENSITY = 40;
/** Keeps the warm paper tone on top of the neutral system blur. */
const BLUR_TINT_OPACITY = 0.5;

/**
 * Floating, translucent context bar above the conversation. It positions itself at the
 * top of its parent and lets touches beside the capsule fall through to the list.
 * Glass is used here because the bar floats over content; the content itself never is glass.
 */
export function ConversationTopBar({
  title,
  onBack,
  topInset,
  chineseRescueEnabled,
  onToggleChineseRescue,
  onOpenSettings,
  onEnd,
  endDisabled = false,
  displayMode,
  onToggleDisplayMode,
  onSecretGesture,
  onLayoutHeight,
}: ConversationTopBarProps) {
  const material = useBarMaterial();
  const registerTitleTap = useMemo(() => createTapSequenceDetector(), []);
  const reportedHeight = useRef<number | null>(null);

  const handleLayout = (event: LayoutChangeEvent) => {
    const height = Math.round(event.nativeEvent.layout.height);
    if (height === reportedHeight.current) return;
    reportedHeight.current = height;
    onLayoutHeight?.(height);
  };

  return (
    <View
      onLayout={handleLayout}
      style={[styles.root, { paddingTop: topInset + spacing.xs }]}
    >
      <View
        style={[styles.capsule, material !== "glass" && styles.capsuleLift]}
      >
        <BarSurface material={material} hasLeadingButton={onBack !== undefined}>
          {onBack ? (
            <SoftPressable
              accessibilityRole="button"
              accessibilityLabel="回到角色列表"
              onPress={onBack}
              style={styles.touchTarget}
            >
              <View style={styles.iconButton}>
                <Ionicons
                  name="chevron-back"
                  size={ICON_SIZE}
                  color={colors.inkPrimary}
                />
              </View>
            </SoftPressable>
          ) : null}
          {/*
            The title doubles as the hidden entrance to the developer panel, so it must
            not look or announce itself as a control: no press feedback, header role,
            and no keyboard focus stop (a focus ring would give it away).
          */}
          <Pressable
            accessibilityRole="header"
            accessibilityLabel={title}
            // No keyboard focus stop on any platform: `focusable` covers Android,
            // `tabIndex` covers web (react-native-web's Pressable only honours that one).
            focusable={false}
            tabIndex={-1}
            android_disableSound
            onPress={() => {
              if (registerTitleTap(Date.now())) onSecretGesture();
            }}
            style={styles.titleArea}
          >
            <Text numberOfLines={1} style={styles.title}>
              {title}
            </Text>
          </Pressable>

          <ChineseRescueToggle
            enabled={chineseRescueEnabled}
            onToggle={onToggleChineseRescue}
          />

          {/* The icon shows the view a tap switches to. */}
          <SoftPressable
            accessibilityRole="button"
            accessibilityLabel={
              displayMode === "transcript" ? "切換成只講話" : "切換成顯示對話文字"
            }
            onPress={() => {
              playHaptic("selectionChanged");
              onToggleDisplayMode();
            }}
            style={styles.touchTarget}
          >
            <View style={styles.iconButton}>
              <Ionicons
                name={
                  displayMode === "transcript"
                    ? "person-outline"
                    : "chatbubbles-outline"
                }
                size={ICON_SIZE}
                color={colors.inkPrimary}
              />
            </View>
          </SoftPressable>

          <SoftPressable
            accessibilityRole="button"
            accessibilityLabel="設定"
            onPress={onOpenSettings}
            style={styles.touchTarget}
          >
            <View style={styles.iconButton}>
              <Ionicons
                name="settings-outline"
                size={ICON_SIZE}
                color={colors.inkPrimary}
              />
            </View>
          </SoftPressable>

          {onEnd ? (
            <SoftPressable
              accessibilityRole="button"
              accessibilityLabel="結束"
              aria-disabled={endDisabled}
              disabled={endDisabled}
              onPress={onEnd}
              style={styles.touchTarget}
            >
              <View style={[styles.endPill, endDisabled && styles.disabled]}>
                <Text style={styles.endLabel}>結束</Text>
              </View>
            </SoftPressable>
          ) : null}
        </BarSurface>
      </View>
    </View>
  );
}

export function ChineseRescueToggle({
  enabled,
  onToggle,
}: {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  // Colour change only, so a timing fade rather than a spring (never bouncy).
  const progress = useFadeProgress(enabled);

  const pillStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      progress.value,
      [0, 1],
      [colors.containerLow, colors.brandSoft],
    ),
  }));

  const tint = enabled ? colors.brandPrimary : colors.inkSecondary;

  return (
    <SoftPressable
      accessibilityRole="switch"
      accessibilityLabel="中文求救"
      accessibilityHint={
        enabled
          ? "已開啟，卡住時可以直接說中文。點一下關閉"
          : "已關閉，目前維持全英文對話。點一下開啟"
      }
      aria-checked={enabled}
      onPress={() => {
        playHaptic("selectionChanged");
        onToggle(!enabled);
      }}
      style={styles.touchTarget}
    >
      <Animated.View style={[styles.togglePill, pillStyle]}>
        {/* The mark carries the on/off state too, so it never depends on colour alone. */}
        <Ionicons
          name={enabled ? "checkmark-circle" : "ellipse-outline"}
          size={TOGGLE_ICON_SIZE}
          color={tint}
        />
        <Text style={[styles.toggleLabel, { color: tint }]}>中文求救</Text>
      </Animated.View>
    </SoftPressable>
  );
}

function BarSurface({
  material,
  hasLeadingButton,
  children,
}: {
  material: BarMaterial;
  /** A button sits at the left end, so the surface needs no extra inset there. */
  hasLeadingButton: boolean;
  children: React.ReactNode;
}) {
  const surface = [styles.surface, hasLeadingButton && styles.surfaceLeadingButton];
  if (material === "glass") {
    return (
      <GlassView glassEffectStyle="regular" style={surface}>
        {children}
      </GlassView>
    );
  }
  if (material === "blur") {
    return (
      <View style={[surface, styles.surfaceClip]}>
        <BlurView
          tint="light"
          intensity={BLUR_INTENSITY}
          style={StyleSheet.absoluteFill}
        />
        <View style={[StyleSheet.absoluteFill, styles.blurTint]} />
        {children}
      </View>
    );
  }
  return (
    <View
      style={[
        surface,
        material === "solid" ? styles.surfaceSolid : styles.surfaceOverlay,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * Liquid Glass where the system has it, otherwise a blur, otherwise a canvas tint.
 * Falls back to an opaque surface when the user turned on Reduce Transparency.
 */
function useBarMaterial(): BarMaterial {
  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    // Only iOS has this setting; react-native-web does not implement the query at all.
    if (Platform.OS !== "ios") return;
    let cancelled = false;
    AccessibilityInfo.isReduceTransparencyEnabled()
      .then((enabled) => {
        if (!cancelled) setReduceTransparency(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      setReduceTransparency,
    );
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);

  const liquidGlassAvailable = useMemo(() => {
    if (Platform.OS !== "ios") return false;
    try {
      // The second check guards early iOS 26 builds where the glass API is missing.
      return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
    } catch {
      return false;
    }
  }, []);

  return pickBarMaterial({
    platform: Platform.OS,
    liquidGlassAvailable,
    reduceTransparency,
  });
}

const styles = StyleSheet.create({
  root: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
    // Only the capsule takes touches; the list stays scrollable beside and under it.
    pointerEvents: "box-none",
  },
  capsule: {
    borderRadius: radii.pill,
  },
  // Soft lift for the non-glass materials. Skipped on Android, where an elevation
  // shadow shows through a translucent surface as a grey box.
  capsuleLift: Platform.OS === "android" ? {} : elevation.floating,
  surface: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: radii.pill,
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xxs,
    gap: spacing.xs,
  },
  surfaceLeadingButton: {
    paddingLeft: spacing.xs,
  },
  surfaceClip: {
    overflow: "hidden",
  },
  surfaceOverlay: {
    backgroundColor: colors.glassOverlay,
  },
  surfaceSolid: {
    backgroundColor: colors.containerHigh,
  },
  blurTint: {
    backgroundColor: colors.glassOverlay,
    opacity: BLUR_TINT_OPACITY,
  },
  titleArea: {
    flex: 1,
    minHeight: sizes.minTouchTarget,
    justifyContent: "center",
    // react-native-web gives every Pressable a pointer cursor; the title must not hint at it.
    cursor: "auto",
  },
  title: {
    ...typography.heading,
    color: colors.inkPrimary,
  },
  // Transparent padding around a visually small control, up to the minimum touch target.
  touchTarget: {
    minWidth: sizes.minTouchTarget,
    minHeight: sizes.minTouchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  togglePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    height: sizes.smallControl,
    paddingLeft: spacing.sm,
    paddingRight: spacing.md,
    borderRadius: radii.pill,
  },
  endPill: {
    height: sizes.smallControl,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.brandPrimary,
  },
  endLabel: {
    ...typography.labelSmall,
    color: colors.onBrand,
  },
  disabled: {
    opacity: opacities.disabled,
  },
  toggleLabel: {
    ...typography.labelSmall,
  },
  iconButton: {
    width: sizes.smallControl,
    height: sizes.smallControl,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
