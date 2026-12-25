/**
 * 教練覆盤: the user's own thinking put in order, one thing said clearly, and up to two
 * better ways to say something, each to listen to or save. Shown in place of the conversation once the user wraps up.
 */
import {
  EXPRESSION_REGISTER_LABELS,
  type DebriefUpgrade,
  type SpeakingOutline,
} from "@speechcoach/protocol";
import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { saveToggleViewFor, type SaveToggleView } from "../session/bubbleAssistModel";
import type {
  ConversationController,
  ConversationViewState,
  DebriefViewState,
} from "../session/createConversationController";
import { SaveToggle } from "../ui/conversation/BubbleAssistPanel";
import { NoteList } from "../ui/conversation/NoteList";
import { AuditionButton } from "../ui/rescue/RescueSuggestionCard";
import { SetupScreenFrame } from "../ui/setup/SetupScreenFrame";
import { ActionButton, FieldLabel, GentleNotice } from "../ui/setup/setupControls";
import { colors, radii, spacing, typography } from "../ui/theme";

export interface CoachDebriefScreenProps {
  controller: ConversationController;
  view: DebriefViewState;
  bubbleAssist: ConversationViewState["bubbleAssist"];
  /** Back to the character list. */
  onDone: () => void;
}

export function CoachDebriefScreen({
  controller,
  view,
  bubbleAssist,
  onDone,
}: CoachDebriefScreenProps) {
  const failed = view.status === "failed";
  return (
    <SetupScreenFrame
      title="教練覆盤"
      footer={
        <>
          {failed ? <ActionButton label="再試一次" onPress={controller.requestDebrief} /> : null}
          <ActionButton
            label="完成"
            variant={failed ? "secondary" : "primary"}
            onPress={onDone}
          />
        </>
      }
    >
      {view.status === "loading" ? (
        <View accessible accessibilityLabel="教練覆盤準備中" aria-busy style={styles.loading}>
          <ActivityIndicator color={colors.brandPrimary} />
        </View>
      ) : view.status === "failed" ? (
        <GentleNotice message={view.message} />
      ) : (
        <>
          {view.debrief.outline ? (
            <>
              <FieldLabel>我的觀點</FieldLabel>
              <OutlineCard outline={view.debrief.outline} />
            </>
          ) : null}
          <FieldLabel>講得清楚</FieldLabel>
          <View style={styles.card}>
            <Text style={styles.strength}>{view.debrief.strength}</Text>
          </View>
          {view.debrief.upgrades.length > 0 ? <FieldLabel>換個說法</FieldLabel> : null}
          <View style={styles.upgrades}>
            {view.debrief.upgrades.map((upgrade, index) => (
              <UpgradeCard
                key={upgrade.original}
                upgrade={upgrade}
                position={index + 1}
                isAuditioning={view.auditioningIndex === index}
                save={saveToggleViewFor(bubbleAssist, upgrade.upgraded)}
                onAudition={() => controller.auditionDebriefUpgrade(index)}
                onToggleSave={() =>
                  controller.toggleSavedExpression({
                    register: upgrade.register,
                    english: upgrade.upgraded,
                    chineseNote: upgrade.chineseNote,
                  })
                }
              />
            ))}
          </View>
        </>
      )}
    </SetupScreenFrame>
  );
}

function OutlineCard({ outline }: { outline: SpeakingOutline }) {
  const rows = [
    { label: "主要論點", lines: [outline.mainPoint] },
    { label: "理由", lines: outline.reasons },
    { label: "例子", lines: outline.examples },
    { label: "結論", lines: outline.conclusion ? [outline.conclusion] : [] },
  ].filter((row) => row.lines.length > 0);
  return (
    <View style={[styles.card, styles.outline]}>
      {rows.map((row) => (
        <View key={row.label} style={styles.outlineRow}>
          <Text style={styles.outlineLabel}>{row.label}</Text>
          {row.lines.length > 1 ? (
            <NoteList notes={row.lines} />
          ) : (
            <Text style={styles.strength} accessibilityLanguage="en-US">
              {row.lines[0]}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

function UpgradeCard({
  upgrade,
  position,
  isAuditioning,
  save,
  onAudition,
  onToggleSave,
}: {
  upgrade: DebriefUpgrade;
  position: number;
  isAuditioning: boolean;
  save: SaveToggleView;
  onAudition: () => void;
  onToggleSave: () => void;
}) {
  return (
    <View style={styles.card}>
      <Text style={styles.original} accessibilityLanguage="en-US">
        {upgrade.original}
      </Text>
      <Text style={styles.upgraded} accessibilityLanguage="en-US">
        {upgrade.upgraded}
      </Text>
      <View style={styles.bottomRow}>
        <Text style={styles.note}>{upgrade.chineseNote}</Text>
        <AuditionButton
          position={position}
          isAuditioning={isAuditioning}
          onPress={onAudition}
        />
        <SaveToggle
          saved={save.saved}
          busy={save.busy}
          registerLabel={EXPRESSION_REGISTER_LABELS[upgrade.register]}
          onPress={onToggleSave}
        />
      </View>
      {save.failureMessage ? <Text style={styles.note}>{save.failureMessage}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  loading: {
    minHeight: 220,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.containerLowest,
  },
  outline: {
    gap: spacing.lg,
  },
  outlineRow: {
    gap: spacing.xs,
  },
  outlineLabel: {
    ...typography.labelSmall,
    color: colors.brandPrimary,
  },
  strength: {
    ...typography.chineseBody,
    color: colors.inkPrimary,
  },
  upgrades: {
    gap: spacing.md,
  },
  original: {
    ...typography.chineseBody,
    color: colors.inkSecondary,
  },
  upgraded: {
    ...typography.englishBodyStrong,
    color: colors.inkPrimary,
  },
  bottomRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  note: {
    ...typography.chineseSmall,
    flex: 1,
    color: colors.inkSecondary,
  },
});
