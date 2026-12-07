import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useContext, useMemo, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import type { DevTelemetryState } from "../../session/createConversationController";
import { colors, elevation, hitSlopFor, radii, sizes, spacing } from "../theme";
import {
  TURN_TIMING_COLUMNS,
  buildTurnTimingRows,
  formatConnectionStatus,
  formatMs,
  formatProviderMode,
  isWithinTtfaBudget,
} from "./devTelemetryFormat";

export interface DevTelemetryHudProps {
  /** Renders nothing at all when false. */
  visible: boolean;
  telemetry: DevTelemetryState;
  /** Address of the voice gateway this build talks to. */
  gatewayUrl: string;
  onClose: () => void;
  /**
   * Where the panel may start, measured from the top edge of the screen. Pass the height
   * reported by the top bar (`ConversationTopBar.onLayoutHeight`) so the panel sits just
   * below it. When omitted, the panel guesses: safe-area inset plus a typical bar height.
   */
  topOffset?: number;
}

const ICON_SIZE = 16;
const HEADER_ICON_BOX = 28;
const FONT_SIZE = 11;
const LINE_HEIGHT = 16;
const TURNS_MAX_HEIGHT = 168;
/** Fallback when the screen does not say where its top bar ends: a typical bar height. */
const ASSUMED_TOP_BAR_HEIGHT = sizes.minTouchTarget + spacing.xxl;

const MONOSPACE = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "ui-monospace, Menlo, Consolas, monospace",
});

/**
 * Engineers-only overlay with the numbers the product itself never shows: time to first
 * audio, per-turn stage timings, provider mode, connection and gateway address.
 *
 * It looks deliberately unlike the product (dark panel, monospace, English labels) so it
 * can never be mistaken for a consumer feature. It floats over the screen and only the
 * panel itself takes touches; it is opaque so the numbers stay readable, and collapses
 * to a one-line pill to see what is underneath. Renders nothing when not visible.
 */
export function DevTelemetryHud({
  visible,
  telemetry,
  gatewayUrl,
  onClose,
  topOffset,
}: DevTelemetryHudProps) {
  const [collapsed, setCollapsed] = useState(false);
  // Read through the context (not the hook) so the panel also works without a provider.
  const insets = useContext(SafeAreaInsetsContext);
  const rows = useMemo(
    () => buildTurnTimingRows(telemetry.turns),
    [telemetry.turns],
  );

  if (!visible) return null;

  // The screen knows exactly where its top bar ends; without that, estimate it.
  const panelTop = topOffset ?? (insets?.top ?? 0) + ASSUMED_TOP_BAR_HEIGHT;

  const ttfaStyle = isWithinTtfaBudget(telemetry.lastTtfaMs)
    ? styles.valueGood
    : styles.valueWarm;

  return (
    <View style={[styles.layer, { paddingTop: panelTop + spacing.xs }]}>
      <View style={[styles.panel, collapsed && styles.panelCollapsed]}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              collapsed
                ? "Expand developer telemetry"
                : "Collapse developer telemetry"
            }
            aria-expanded={!collapsed}
            hitSlop={hitSlopFor(HEADER_ICON_BOX)}
            onPress={() => setCollapsed((current) => !current)}
            style={styles.headerToggle}
          >
            <Ionicons
              name={collapsed ? "chevron-forward" : "chevron-down"}
              size={ICON_SIZE}
              color={colors.accentWarmGold}
            />
            <Text style={styles.heading}>DEV</Text>
            {collapsed ? (
              <Text style={[styles.value, ttfaStyle]}>
                TTFA {formatMs(telemetry.lastTtfaMs)}
              </Text>
            ) : (
              <Text style={styles.heading}>TELEMETRY</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close developer telemetry"
            hitSlop={hitSlopFor(HEADER_ICON_BOX)}
            onPress={onClose}
            style={styles.headerIcon}
          >
            <Ionicons name="close" size={ICON_SIZE} color={colors.onBrand} />
          </Pressable>
        </View>

        {collapsed ? null : (
          <>
            <View style={styles.facts}>
              <Fact
                label="TTFA"
                value={formatMs(telemetry.lastTtfaMs)}
                valueStyle={ttfaStyle}
              />
              <Fact
                label="provider"
                value={formatProviderMode(telemetry.providerMode)}
              />
              <Fact
                label="conn"
                value={formatConnectionStatus(telemetry.connectionStatus)}
                valueStyle={
                  telemetry.connectionStatus === "connected"
                    ? styles.valueGood
                    : styles.valueWarm
                }
              />
              <Fact label="gateway" value={gatewayUrl} selectable />
            </View>

            <View style={styles.table}>
              <View style={styles.tableRow}>
                <Text style={[styles.label, styles.turnCell]}>turn</Text>
                {TURN_TIMING_COLUMNS.map((column) => (
                  <Text
                    key={column.key}
                    style={[styles.label, styles.numberCell]}
                  >
                    {column.header}
                  </Text>
                ))}
              </View>
              {rows.length === 0 ? (
                <Text style={styles.label}>no turns yet</Text>
              ) : (
                <ScrollView style={styles.turns} nestedScrollEnabled>
                  {rows.map((row) => (
                    <View key={row.turnId} style={styles.tableRow}>
                      <Text
                        numberOfLines={1}
                        style={[styles.value, styles.turnCell]}
                      >
                        {row.label}
                      </Text>
                      {TURN_TIMING_COLUMNS.map((column) => (
                        <Text
                          key={column.key}
                          style={[
                            styles.value,
                            styles.numberCell,
                            column.key === "ttfa" &&
                              (row.ttfaWithinBudget
                                ? styles.valueGood
                                : styles.valueWarm),
                          ]}
                        >
                          {row[column.key]}
                        </Text>
                      ))}
                    </View>
                  ))}
                </ScrollView>
              )}
              <Text style={styles.legend}>
                ms · LLM¹ first token · LLMˢ first sentence · GW gateway TTFA
              </Text>
            </View>
          </>
        )}
      </View>
    </View>
  );
}

function Fact({
  label,
  value,
  valueStyle,
  selectable,
}: {
  label: string;
  value: string;
  valueStyle?: StyleProp<TextStyle>;
  selectable?: boolean;
}) {
  return (
    <View style={styles.factRow}>
      <Text style={[styles.label, styles.factLabel]}>{label}</Text>
      <Text
        selectable={selectable}
        style={[styles.value, styles.factValue, valueStyle]}
      >
        {value}
      </Text>
    </View>
  );
}

const mono = {
  fontFamily: MONOSPACE,
  fontSize: FONT_SIZE,
  lineHeight: LINE_HEIGHT,
  fontVariant: ["tabular-nums"],
} as const;

const styles = StyleSheet.create({
  // Covers the screen but only the panel itself takes touches.
  layer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "flex-end",
    paddingHorizontal: spacing.md,
    pointerEvents: "box-none",
  },
  panel: {
    alignSelf: "stretch",
    padding: spacing.md,
    gap: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.inkPrimary,
    ...elevation.floating,
  },
  panelCollapsed: {
    alignSelf: "flex-end",
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  headerToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: HEADER_ICON_BOX,
  },
  headerIcon: {
    width: HEADER_ICON_BOX,
    height: HEADER_ICON_BOX,
    alignItems: "center",
    justifyContent: "center",
  },
  heading: {
    ...mono,
    fontWeight: "700",
    letterSpacing: 1,
    color: colors.accentWarmGold,
  },
  label: {
    ...mono,
    color: colors.accentWarmGold,
  },
  value: {
    ...mono,
    color: colors.onBrand,
  },
  valueGood: {
    color: colors.brandSoft,
  },
  valueWarm: {
    color: colors.accentWarmGoldSoft,
  },
  facts: {
    gap: spacing.xxs,
  },
  factRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  factLabel: {
    width: 64,
  },
  factValue: {
    flex: 1,
  },
  table: {
    gap: spacing.xxs,
  },
  tableRow: {
    flexDirection: "row",
    gap: spacing.xs,
  },
  turns: {
    maxHeight: TURNS_MAX_HEIGHT,
  },
  turnCell: {
    flex: 2,
  },
  numberCell: {
    flex: 1,
    textAlign: "right",
  },
  legend: {
    ...mono,
    color: colors.brandSoft,
  },
});
