/**
 * A slim row under the top bar for the podcast coach: the 今日筆記 drawer, and a timer during
 * the opening brainstorm and while the user gives the takeaway. Closed by default.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useEffect, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { colors, elevation, iconSizes, radii, sizes, spacing, typography } from "../theme";
import {
  BRAINSTORM_TARGET_SECONDS,
  SUMMARY_TARGET_SECONDS,
  formatElapsed,
} from "./conversationLogic";
import { ExpandableArea } from "./ExpandableArea";
import { NoteList } from "./NoteList";
import { SoftPressable } from "./SoftPressable";

/** Height of the closed row; the drawer opens over the conversation without moving it. */
export const PRACTICE_STRIP_HEIGHT = sizes.minTouchTarget + spacing.xs;

export interface PracticeStripProps {
  notes: readonly string[];
  /** Distance from the top of the screen (the top bar's height). */
  topOffset: number;
  /** The opening brainstorm is under way. */
  brainstorm: boolean;
  /** The unscripted takeaway is under way. */
  takeaway: boolean;
  recording: boolean;
}

export function PracticeStrip({
  notes,
  topOffset,
  brainstorm,
  takeaway,
  recording,
}: PracticeStripProps) {
  const { height: windowHeight } = useWindowDimensions();
  const [open, setOpen] = useState(false);

  // The takeaway is unscripted, so the notes start out of sight
  useEffect(() => {
    if (takeaway) setOpen(false);
  }, [takeaway]);

  return (
    <View style={[styles.root, { top: topOffset }]}>
      <View style={styles.row}>
        {notes.length > 0 ? (
          <SoftPressable
            accessibilityRole="button"
            accessibilityLabel="今日筆記"
            aria-expanded={open}
            onPress={() => setOpen((value) => !value)}
            style={styles.touchTarget}
          >
            <View style={styles.pill}>
              <Text style={styles.label}>今日筆記</Text>
              <Ionicons
                name={open ? "chevron-up" : "chevron-down"}
                size={iconSizes.xs}
                color={colors.inkSecondary}
              />
            </View>
          </SoftPressable>
        ) : null}
        {takeaway ? (
          <PhaseTimer key="takeaway" running={recording} targetSeconds={SUMMARY_TARGET_SECONDS} />
        ) : brainstorm ? (
          <PhaseTimer
            key="brainstorm"
            label="腦力激盪"
            running
            targetSeconds={BRAINSTORM_TARGET_SECONDS}
          />
        ) : null}
      </View>
      <ExpandableArea expanded={open}>
        <View style={styles.drawer}>
          <ScrollView
            style={{ maxHeight: windowHeight * MAX_DRAWER_SHARE }}
            contentContainerStyle={styles.drawerContent}
          >
            <NoteList notes={notes} />
          </ScrollView>
        </View>
      </ExpandableArea>
    </View>
  );
}

function PhaseTimer({
  label,
  running,
  targetSeconds,
}: {
  label?: string;
  running: boolean;
  targetSeconds: number;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const startedAt = Date.now();
    setSeconds(0);
    const timer = setInterval(
      () => setSeconds((Date.now() - startedAt) / 1000),
      TIMER_TICK_MS,
    );
    return () => clearInterval(timer);
  }, [running]);

  return (
    <View accessibilityRole="timer" style={styles.pill}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <Text style={styles.timer}>
        {formatElapsed(seconds)} / {formatElapsed(targetSeconds)}
      </Text>
    </View>
  );
}

const TIMER_TICK_MS = 250;
/** The drawer never covers more than this much of the screen. */
const MAX_DRAWER_SHARE = 0.36;

const styles = StyleSheet.create({
  root: {
    position: "absolute",
    left: 0,
    right: 0,
    paddingHorizontal: spacing.lg,
    pointerEvents: "box-none",
  },
  row: {
    height: PRACTICE_STRIP_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    pointerEvents: "box-none",
  },
  touchTarget: {
    minHeight: sizes.minTouchTarget,
    justifyContent: "center",
  },
  pill: {
    height: sizes.smallControl,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.containerHigh,
  },
  label: {
    ...typography.labelSmall,
    color: colors.inkPrimary,
  },
  timer: {
    ...typography.numeric,
    color: colors.inkPrimary,
  },
  drawer: {
    borderRadius: radii.md,
    backgroundColor: colors.containerLowest,
    // Room for the soft shadow inside the clipped area
    marginBottom: spacing.xl,
    ...elevation.floating,
  },
  drawerContent: {
    padding: spacing.lg,
  },
});
