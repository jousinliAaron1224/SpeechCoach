/**
 * Setup of a built-in character: the interviewer's job first, then difficulty (or the
 * IELTS target band), accent, and a scenario type or the user's own. Daily life has
 * no scenario types and goes straight to its brief.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  ACCENTS,
  ACCENT_LABELS,
  SENIORITIES,
  SENIORITY_LABELS,
  personaCatalogEntry,
  type Difficulty,
  type TargetBand,
} from "@speechcoach/protocol";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ScenarioFlowController } from "../scenario/createScenarioFlowController";
import {
  JOB_ROLE_OPTIONS,
  canFinishJobSetup,
  customScenarioPlaceholderFor,
  drawsRandomCharacter,
  levelChoiceFor,
  scenarioFieldLabelFor,
  type SetupDraft,
} from "../scenario/selectionModel";
import { SoftPressable } from "../ui/conversation/SoftPressable";
import { SetupScreenFrame } from "../ui/setup/SetupScreenFrame";
import {
  ActionButton,
  ChoiceChips,
  FieldLabel,
  TextBox,
  TextBoxWithSubmit,
} from "../ui/setup/setupControls";
import { colors, iconSizes, radii, spacing, typography } from "../ui/theme";

const ACCENT_OPTIONS = ACCENTS.map((accent) => ({ value: accent, label: ACCENT_LABELS[accent] }));
const SENIORITY_OPTIONS = SENIORITIES.map((seniority) => ({
  value: seniority,
  label: SENIORITY_LABELS[seniority],
}));
const ROLE_OPTIONS = JOB_ROLE_OPTIONS.map((role) => ({ value: role, label: role }));

export interface CharacterSetupScreenProps {
  flow: ScenarioFlowController;
  setup: SetupDraft;
}

export function CharacterSetupScreen({ flow, setup }: CharacterSetupScreenProps) {
  const entry = personaCatalogEntry(setup.personaId);
  const back = () => flow.back();

  if (setup.step === "job") {
    return (
      <SetupScreenFrame
        title={entry.label}
        onBack={back}
        footer={
          <ActionButton
            label="下一步"
            disabled={!canFinishJobSetup(setup.job)}
            onPress={flow.finishJobSetup}
          />
        }
      >
        <FieldLabel>職位</FieldLabel>
        <ChoiceChips
          label="職位"
          options={ROLE_OPTIONS}
          selected={setup.job.pickedRole ? [setup.job.pickedRole] : []}
          onSelect={flow.pickJobRole}
        />
        <View style={styles.gap} />
        <TextBox
          value={setup.job.typedRole}
          onChangeText={flow.typeJobRole}
          placeholder="自己輸入"
          accessibilityLabel="自己輸入職位"
          autoCapitalize="words"
        />

        <FieldLabel>年資</FieldLabel>
        <ChoiceChips
          label="年資"
          options={SENIORITY_OPTIONS}
          selected={setup.job.seniority ? [setup.job.seniority] : []}
          onSelect={flow.setSeniority}
        />

        <FieldLabel>職缺內容</FieldLabel>
        <TextBox
          large
          value={setup.job.jobDescription}
          onChangeText={flow.setJobDescription}
          accessibilityLabel="職缺內容"
        />
      </SetupScreenFrame>
    );
  }

  const level = levelChoiceFor(setup.personaId);
  const randomDraw = drawsRandomCharacter(setup.personaId);

  return (
    <SetupScreenFrame
      title={entry.label}
      onBack={back}
      footer={
        randomDraw ? <ActionButton label="下一步" onPress={flow.drawLifeCharacter} /> : undefined
      }
    >
      <FieldLabel>{level.label}</FieldLabel>
      {level.kind === "targetBand" ? (
        <ChoiceChips<TargetBand>
          label={level.label}
          options={level.options}
          selected={[setup.targetBand]}
          onSelect={flow.setTargetBand}
        />
      ) : (
        <ChoiceChips<Difficulty>
          label={level.label}
          options={level.options}
          selected={[setup.difficulty]}
          onSelect={flow.setDifficulty}
        />
      )}

      <FieldLabel>口音</FieldLabel>
      <ChoiceChips
        label="口音"
        options={ACCENT_OPTIONS}
        selected={[setup.accent]}
        onSelect={flow.setAccent}
      />

      {randomDraw ? null : (
        <>
          <FieldLabel>{scenarioFieldLabelFor(setup.personaId)}</FieldLabel>
          <View style={styles.scenarioList}>
            {entry.scenarios.map((scenario) => (
              <SoftPressable
                key={scenario.id}
                accessibilityRole="button"
                accessibilityLabel={scenario.label}
                pressedScale={0.98}
                onPress={() => flow.chooseScenario(scenario.id)}
                style={styles.scenarioRow}
              >
                <Text style={styles.scenarioLabel}>{scenario.label}</Text>
                {scenario.group ? (
                  <Ionicons
                    name="people-outline"
                    size={iconSizes.md}
                    color={colors.inkSecondary}
                  />
                ) : null}
                <Ionicons
                  name="chevron-forward"
                  size={iconSizes.md}
                  color={colors.inkTertiary}
                />
              </SoftPressable>
            ))}
          </View>
          <View style={styles.gap} />
          <TextBoxWithSubmit
            value={setup.customScenarioText}
            onChangeText={flow.setCustomScenarioText}
            placeholder={customScenarioPlaceholderFor(setup.personaId)}
            onSubmit={flow.submitOwnScenario}
            submitLabel="下一步"
          />
        </>
      )}
    </SetupScreenFrame>
  );
}

const styles = StyleSheet.create({
  gap: {
    height: spacing.md,
  },
  scenarioList: {
    gap: spacing.sm,
  },
  scenarioRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 56,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.containerLowest,
  },
  scenarioLabel: {
    ...typography.chineseBody,
    flex: 1,
    color: colors.inkPrimary,
  },
});
