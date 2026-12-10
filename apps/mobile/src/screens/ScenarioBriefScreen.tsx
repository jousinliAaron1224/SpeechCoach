/**
 * 前情提要: four fixed lines, one sentence each, then 開始 (and 換一個 for daily life).
 */
import type { ScenarioBrief } from "@speechcoach/protocol";
import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type {
  BriefViewState,
  ScenarioFlowController,
} from "../scenario/createScenarioFlowController";
import { SetupScreenFrame } from "../ui/setup/SetupScreenFrame";
import { ActionButton, GentleNotice } from "../ui/setup/setupControls";
import { colors, radii, spacing, typography } from "../ui/theme";

const BRIEF_FIELDS: ReadonlyArray<{ key: keyof ScenarioBrief; label: string }> = [
  { key: "youAre", label: "你是誰" },
  { key: "theyAre", label: "對方是誰" },
  { key: "situation", label: "發生什麼事" },
  { key: "yourGoal", label: "你的目標" },
];

export interface ScenarioBriefScreenProps {
  flow: ScenarioFlowController;
  brief: BriefViewState;
}

export function ScenarioBriefScreen({ flow, brief }: ScenarioBriefScreenProps) {
  const preparing = brief.status === "preparing";
  const starting = brief.status === "starting";
  const failed = brief.status === "failed";

  const footer = failed ? (
    <ActionButton label="再試一次" onPress={flow.retryPrepare} />
  ) : (
    <>
      <ActionButton
        label="開始"
        onPress={flow.begin}
        disabled={preparing}
        loading={starting}
      />
      {brief.canDrawAnother ? (
        <ActionButton
          label="換一個"
          variant="secondary"
          onPress={flow.drawAnother}
          disabled={preparing || starting}
        />
      ) : null}
    </>
  );

  return (
    <SetupScreenFrame title={brief.title} onBack={() => flow.back()} footer={footer}>
      <Text accessibilityRole="header" style={styles.heading}>
        前情提要
      </Text>
      <View style={styles.card}>
        {preparing ? (
          <View
            accessible
            accessibilityLabel="前情提要準備中"
            aria-busy
            style={styles.loading}
          >
            <ActivityIndicator color={colors.brandPrimary} />
          </View>
        ) : failed || !brief.brief ? (
          <GentleNotice message={brief.failureMessage ?? ""} />
        ) : (
          BRIEF_FIELDS.map((field, index) => (
            <View key={field.key} style={[styles.row, index > 0 && styles.rowSpaced]}>
              <Text style={styles.rowLabel}>{field.label}</Text>
              <Text style={styles.rowText}>{brief.brief?.[field.key]}</Text>
            </View>
          ))
        )}
      </View>
      {!failed && brief.failureMessage ? (
        <View style={styles.noticeGap}>
          <GentleNotice message={brief.failureMessage} />
        </View>
      ) : null}
    </SetupScreenFrame>
  );
}

const styles = StyleSheet.create({
  heading: {
    ...typography.label,
    color: colors.inkSecondary,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
  },
  card: {
    padding: spacing.xl,
    borderRadius: radii.sheet,
    backgroundColor: colors.containerLowest,
  },
  loading: {
    minHeight: 220,
    alignItems: "center",
    justifyContent: "center",
  },
  row: {
    gap: spacing.xs,
  },
  rowSpaced: {
    marginTop: spacing.xl,
  },
  rowLabel: {
    ...typography.labelSmall,
    color: colors.brandPrimary,
  },
  rowText: {
    ...typography.chineseBody,
    color: colors.inkPrimary,
  },
  noticeGap: {
    marginTop: spacing.lg,
  },
});
