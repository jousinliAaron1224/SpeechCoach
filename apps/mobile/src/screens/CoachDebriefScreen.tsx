/**
 * 教練覆盤: one thing said clearly and up to two better ways to say something, each to
 * listen to or save. Shown in place of the conversation once the user wraps up.
 */
import {
  EXPRESSION_REGISTER_LABELS,
  type DebriefUpgrade,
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
