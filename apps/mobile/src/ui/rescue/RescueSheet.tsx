/**
 * Chinese rescue sheet ("即時切中文求救滑出卡").
 *
 * A non-blocking half-height drawer: no scrim and no Modal. It is an absolutely
 * positioned view that covers only its own area, so the AI's last line stays visible and
 * touchable above it and the microphone stays usable below it (the user answers by
 * holding the mic and reading one of the suggestions aloud).
 *
 * Must be rendered inside a `GestureHandlerRootView` (the drag-to-dismiss gesture needs it).
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { RescueCardViewState } from "../../session/createConversationController";
import {
  colors,
  effects,
  elevation,
  hitSlopFor,
  iconSizes,
  opacities,
  radii,
  sizes,
  spacing,
  springs,
  typography,
} from "../theme";
import { RescueSuggestionCard } from "./RescueSuggestionCard";
import {
  rescueSheetDragOffset,
  rescueSheetMaxHeight,
  shouldDismissRescueSheet,
} from "./rescueSheetModel";

export interface RescueSheetProps {
  /** The suggestions to show; null slides the sheet away. */
  card: RescueCardViewState | null;
  /** Plays the preview of a suggestion, or stops it when it is already playing. */
  onAudition: (suggestionIndex: number) => void;
  /** The user closed the sheet (close button, swipe down, or the screen reader escape). */
  onDismiss: () => void;
  /** Distance from the screen bottom to sit above the floating voice dock. */
  bottomOffset: number;
  /**
   * Height covered by the floating top bar. The sheet sizes itself within what is left
   * below it, so some of the conversation always stays visible between the two.
   */
  topOffset?: number;
  /**
   * Reports how much of the screen the open sheet covers above `bottomOffset`. Add it
   * to the list's bottom padding so the newest messages rest just above the sheet.
   */
  onLayoutHeight?: (height: number) => void;
}

export function RescueSheet({
  card,
  onAudition,
  onDismiss,
  bottomOffset,
  topOffset = 0,
  onLayoutHeight,
}: RescueSheetProps) {
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const maxHeight = rescueSheetMaxHeight({
    windowHeight: Math.max(0, windowHeight - topOffset),
    bottomOffset,
  });
  /** How far below its resting place the closed sheet waits, fully behind the clip edge. */
  const travel = maxHeight + OVERSHOOT_SKIRT;

  // The last card stays on screen while the sheet animates away.
  const [retainedCard, setRetainedCard] = useState(card);
  if (card !== null && card !== retainedCard) setRetainedCard(card);
  const shownCard = card ?? retainedCard;
  const isOpen = card !== null;

  /** 0 = away, 1 = resting above the dock. */
  const progress = useSharedValue(0);
  /** Extra downward offset while a finger drags the sheet. */
  const dragY = useSharedValue(0);
  const sheetHeight = useSharedValue(maxHeight);

  const reportedHeight = useRef<number | null>(null);

  const forgetCard = useCallback(() => setRetainedCard(null), []);

  useEffect(() => {
    if (reduceMotion) {
      // Reduce Motion: a plain fade stands in for the slide, so it must not be skipped.
      const fade = { duration: effects.calmMs, reduceMotion: ReduceMotion.Never };
      if (isOpen) {
        dragY.value = 0;
        progress.value = withTiming(1, fade);
      } else {
        progress.value = withTiming(0, fade, (finished) => {
          "worklet";
          if (finished) scheduleOnRN(forgetCard);
        });
      }
      return;
    }
    if (isOpen) {
      dragY.value = withSpring(0, springs.gentle);
      progress.value = withSpring(1, springs.gentle);
    } else {
      progress.value = withSpring(0, springs.gentle, (finished) => {
        "worklet";
        if (finished) scheduleOnRN(forgetCard);
      });
    }
  }, [isOpen, reduceMotion, progress, dragY, forgetCard]);

  // Screen reader users cannot see the sheet arrive, so say that it did.
  const title = card?.title ?? null;
  const suggestionCount = card?.suggestions.length ?? 0;
  useEffect(() => {
    if (title === null || Platform.OS === "web") return;
    AccessibilityInfo.announceForAccessibility(
      `${title}，有 ${suggestionCount} 個建議說法`,
    );
  }, [title, suggestionCount]);

  // The gesture worklets keep one stable function, whatever callback the owner passes.
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);
  const requestDismiss = useCallback(() => onDismissRef.current(), []);

  // The suggestions scroll only when they do not fit; then a drag on them must scroll,
  // so swipe-to-dismiss moves to the header alone.
  const [listViewportHeight, setListViewportHeight] = useState(0);
  const [listContentHeight, setListContentHeight] = useState(0);
  const isScrollable = listContentHeight > listViewportHeight + 1;

  const headerDrag = useDismissDrag({
    enabled: isOpen,
    dragY,
    sheetHeight,
    requestDismiss,
  });
  const bodyDrag = useDismissDrag({
    enabled: isOpen && !isScrollable,
    dragY,
    sheetHeight,
    requestDismiss,
  });

  const sheetStyle = useAnimatedStyle(() => {
    if (reduceMotion) {
      return {
        opacity: progress.value,
        transform: [{ translateY: dragY.value }],
      };
    }
    return {
      opacity: 1,
      transform: [{ translateY: (1 - progress.value) * travel + dragY.value }],
    };
  });
  const featherStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, progress.value)),
  }));

  if (shownCard === null) return null;

  return (
    <View
      style={[
        styles.anchor,
        { bottom: bottomOffset - FEATHER_HEIGHT },
        // While sliding away the sheet must not swallow touches meant for the screen.
        isOpen ? styles.touchThrough : styles.untouchable,
      ]}
    >
      <View style={[styles.clip, styles.touchThrough]}>
        <Animated.View
          style={[styles.sheet, { maxHeight: maxHeight + OVERSHOOT_SKIRT }, sheetStyle]}
          onLayout={(event) => {
            const height = Math.max(
              0,
              event.nativeEvent.layout.height - OVERSHOOT_SKIRT,
            );
            sheetHeight.value = height;
            if (reportedHeight.current !== height) {
              reportedHeight.current = height;
              onLayoutHeight?.(height);
            }
          }}
          onAccessibilityEscape={onDismiss}
        >
          <GestureDetector gesture={headerDrag}>
            <View style={styles.header}>
              <View style={styles.handle} />
              <View style={styles.titleRow}>
                <Text accessibilityRole="header" style={styles.title}>
                  {shownCard.title}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="收起建議"
                  hitSlop={hitSlopFor(sizes.smallControl)}
                  onPress={onDismiss}
                  style={({ pressed }) => [
                    styles.closeButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name="close"
                    size={CLOSE_ICON_SIZE}
                    color={colors.brandPrimary}
                  />
                </Pressable>
              </View>
            </View>
          </GestureDetector>

          <GestureDetector
            gesture={bodyDrag}
            touchAction={isScrollable ? "pan-y" : "none"}
          >
            <View style={styles.body}>
              {isScrollable ? (
                // Suggestions scrolling under the title dissolve instead of being cut off.
                <View style={[styles.listFadeTop, styles.untouchable]}>
                  <LinearGradient
                    colors={[colors.brandSoft, colors.canvasTransparent]}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
              ) : null}
              <ScrollView
                style={styles.list}
                contentContainerStyle={styles.listContent}
                scrollEnabled={isScrollable}
                showsVerticalScrollIndicator={isScrollable}
                onLayout={(event) =>
                  setListViewportHeight(event.nativeEvent.layout.height)
                }
                onContentSizeChange={(_width, height) =>
                  setListContentHeight(height)
                }
              >
                {shownCard.suggestions.map((suggestion, index) => (
                  <RescueSuggestionCard
                    key={`${index}:${suggestion.english}`}
                    suggestion={suggestion}
                    position={index + 1}
                    isAuditioning={shownCard.auditioningIndex === index}
                    onAudition={() => onAudition(index)}
                  />
                ))}
              </ScrollView>
              {isScrollable ? (
                <View style={[styles.listFadeBottom, styles.untouchable]}>
                  <LinearGradient
                    colors={[colors.canvasTransparent, colors.brandSoft]}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
              ) : null}
            </View>
          </GestureDetector>
        </Animated.View>
      </View>

      <Animated.View style={[styles.feather, styles.untouchable, featherStyle]}>
        <LinearGradient
          colors={[colors.brandSoft, colors.canvasTransparent]}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

/**
 * Drag-down-to-dismiss. The sheet follows the finger on the UI thread; letting go either
 * closes it or lets it spring back.
 */
function useDismissDrag({
  enabled,
  dragY,
  sheetHeight,
  requestDismiss,
}: {
  enabled: boolean;
  dragY: SharedValue<number>;
  sheetHeight: SharedValue<number>;
  requestDismiss: () => void;
}) {
  return usePanGesture({
    enabled,
    // Downward travel only, and only after a clear drag, so taps on the buttons inside
    // and upward scrolling are left alone.
    activeOffsetY: DRAG_ACTIVATION_DISTANCE,
    onUpdate: (event) => {
      "worklet";
      dragY.value = rescueSheetDragOffset(event.translationY);
    },
    onDeactivate: (event) => {
      "worklet";
      const dismiss =
        !event.canceled &&
        shouldDismissRescueSheet({
          translationY: event.translationY,
          velocityY: event.velocityY,
          sheetHeight: sheetHeight.value,
        });
      if (dismiss) {
        // Stay where the finger left it; the owner clears `card` and the exit takes over.
        scheduleOnRN(requestDismiss);
        return;
      }
      dragY.value = withSpring(0, {
        ...springs.gentle,
        velocity: event.velocityY,
      });
    },
  });
}

/** Keeps the sheet readable on tablets and in wide web previews. */
const SHEET_MAX_WIDTH = sizes.sheetMaxWidth;
/** Hidden extension below the sheet, so a spring overshoot never uncovers a gap. */
const OVERSHOOT_SKIRT = spacing.lg;
/** Room above the sheet, inside the clip, for its soft shadow. */
const SHADOW_ROOM = spacing.xxl;
/** Sage that dissolves towards the voice dock instead of ending in a hard edge. */
const FEATHER_HEIGHT = spacing.xl;
/** Gap between the title and the first suggestion; the top fade lives inside it. */
const LIST_TOP_INSET = spacing.sm;
const LIST_FADE_HEIGHT = spacing.lg;
const DRAG_ACTIVATION_DISTANCE = 10;
const HANDLE_WIDTH = spacing.xxxl;
const HANDLE_HEIGHT = spacing.xs;
const CLOSE_ICON_SIZE = iconSizes.lg;

const styles = StyleSheet.create({
  anchor: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
  },
  touchThrough: {
    pointerEvents: "box-none",
  },
  untouchable: {
    pointerEvents: "none",
  },
  /** The sheet slides out from behind this box's bottom edge, never across the dock. */
  clip: {
    width: "100%",
    maxWidth: SHEET_MAX_WIDTH,
    overflow: "hidden",
    paddingTop: SHADOW_ROOM,
  },
  sheet: {
    backgroundColor: colors.brandSoft,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingBottom: OVERSHOOT_SKIRT,
    marginBottom: -OVERSHOOT_SKIRT,
    ...elevation.floating,
    // The sheet rises from the bottom, so its soft shadow falls upward.
    shadowOffset: { width: 0, height: -spacing.xs },
  },
  header: {
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.xl,
  },
  handle: {
    alignSelf: "center",
    width: HANDLE_WIDTH,
    height: HANDLE_HEIGHT,
    borderRadius: radii.pill,
    backgroundColor: colors.inkTertiary,
  },
  titleRow: {
    minHeight: sizes.minTouchTarget,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  title: {
    ...typography.heading,
    flex: 1,
    color: colors.inkPrimary,
  },
  closeButton: {
    width: sizes.smallControl,
    height: sizes.smallControl,
    borderRadius: radii.pill,
    backgroundColor: colors.brandHalo,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: opacities.pressed,
  },
  body: {
    flexShrink: 1,
  },
  list: {
    flexGrow: 0,
    flexShrink: 1,
  },
  listContent: {
    paddingTop: LIST_TOP_INSET,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  listFadeTop: {
    height: LIST_TOP_INSET,
    marginBottom: -LIST_TOP_INSET,
    zIndex: 1,
  },
  listFadeBottom: {
    height: LIST_FADE_HEIGHT,
    marginTop: -LIST_FADE_HEIGHT,
  },
  feather: {
    width: "100%",
    maxWidth: SHEET_MAX_WIDTH,
    height: FEATHER_HEIGHT,
  },
});
