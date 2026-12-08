/**
 * 自訂角色: build a character from options or from one description (turned into the same
 * options to confirm), keep it, and pick a kept one again.
 */
import {
  ACCENTS,
  ACCENT_LABELS,
  CUSTOM_RELATIONSHIPS,
  CUSTOM_RELATIONSHIP_LABELS,
  CUSTOM_SPEAKING_STYLES,
  CUSTOM_SPEAKING_STYLE_LABELS,
  CUSTOM_TRAITS,
  CUSTOM_TRAIT_LABELS,
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  MAX_CUSTOM_TRAITS,
} from "@speechcoach/protocol";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import type {
  CustomCharacterViewState,
  ScenarioFlowController,
} from "../scenario/createScenarioFlowController";
import { customDraftToFields } from "../scenario/selectionModel";
import { SoftPressable } from "../ui/conversation/SoftPressable";
import { SetupScreenFrame } from "../ui/setup/SetupScreenFrame";
import {
  ActionButton,
  ChoiceChips,
  FieldLabel,
  GentleNotice,
  SegmentedSwitch,
  TextBox,
} from "../ui/setup/setupControls";
import { colors, radii, sizes, spacing, typography } from "../ui/theme";

const MODE_OPTIONS = [
  { value: "form", label: "選項" },
  { value: "describe", label: "用一段話描述" },
] as const;
const RELATIONSHIP_OPTIONS = CUSTOM_RELATIONSHIPS.map((value) => ({
  value,
  label: CUSTOM_RELATIONSHIP_LABELS[value],
}));
const TRAIT_OPTIONS = CUSTOM_TRAITS.map((value) => ({ value, label: CUSTOM_TRAIT_LABELS[value] }));
const STYLE_OPTIONS = CUSTOM_SPEAKING_STYLES.map((value) => ({
  value,
  label: CUSTOM_SPEAKING_STYLE_LABELS[value],
}));
const DIFFICULTY_OPTIONS = DIFFICULTIES.map((value) => ({ value, label: DIFFICULTY_LABELS[value] }));
const ACCENT_OPTIONS = ACCENTS.map((value) => ({ value, label: ACCENT_LABELS[value] }));

export interface CustomCharacterScreenProps {
  flow: ScenarioFlowController;
  custom: CustomCharacterViewState;
}

export function CustomCharacterScreen({ flow, custom }: CustomCharacterScreenProps) {
  const { draft } = custom;
  const complete = customDraftToFields(draft) !== null;
  const describing = custom.mode === "describe";

  const footer = describing ? (
    <ActionButton
      label="填入選項"
      onPress={flow.draftFromDescription}
      disabled={custom.description.trim().length === 0}
      loading={custom.isDrafting}
    />
  ) : (
    <View style={styles.footerRow}>
      <View style={styles.footerButton}>
        <ActionButton
          label={custom.matchesSaved ? "已儲存" : "儲存"}
          variant="secondary"
          onPress={flow.saveCustomCharacter}
          disabled={!complete || custom.matchesSaved}
          loading={custom.isSaving}
        />
      </View>
      <View style={styles.footerButton}>
        <ActionButton
          label="下一步"
          onPress={flow.prepareCustomCharacter}
          disabled={!complete}
        />
      </View>
    </View>
  );

  return (
    <SetupScreenFrame title="自訂角色" onBack={() => flow.back()} footer={footer}>
      <SegmentedSwitch
        options={MODE_OPTIONS}
        value={custom.mode}
        onChange={flow.setCustomMode}
      />

      {custom.notice ? (
        <View style={styles.noticeGap}>
          <GentleNotice message={custom.notice} />
        </View>
      ) : null}

      {describing ? (
        <View style={styles.describeGap}>
          <TextBox
            large
            value={custom.description}
            onChangeText={flow.setCustomDescription}
            accessibilityLabel="用一段話描述"
            style={styles.describeBox}
          />
        </View>
      ) : (
        <>
          {custom.savedCharacters.length > 0 ? (
            <>
              <FieldLabel>已儲存</FieldLabel>
              <View style={styles.savedList}>
                {custom.editingCharacterId !== null ? (
                  <SavedChip label="新角色" active={false} onPress={flow.startNewCustomCharacter} />
                ) : null}
                {custom.savedCharacters.map((saved) => (
                  <SavedChip
                    key={saved.characterId}
                    label={saved.fields.role}
                    active={saved.characterId === custom.editingCharacterId}
                    onPress={() => flow.pickSavedCharacter(saved.characterId)}
                  />
                ))}
              </View>
            </>
          ) : null}

          <FieldLabel>身分／職位</FieldLabel>
          <TextBox
            value={draft.role}
            onChangeText={(role) => flow.updateCustomDraft({ role })}
            accessibilityLabel="身分／職位"
          />

          <FieldLabel>和你的關係</FieldLabel>
          <ChoiceChips
            label="和你的關係"
            options={RELATIONSHIP_OPTIONS}
            selected={draft.relationship ? [draft.relationship] : []}
            onSelect={(relationship) => flow.updateCustomDraft({ relationship })}
          />

          <FieldLabel>性格</FieldLabel>
          <ChoiceChips
            label="性格"
            multiple
            options={TRAIT_OPTIONS}
            selected={draft.traits}
            onSelect={flow.toggleCustomTrait}
            isDisabled={() => draft.traits.length >= MAX_CUSTOM_TRAITS}
          />

          <FieldLabel>說話風格</FieldLabel>
          <ChoiceChips
            label="說話風格"
            options={STYLE_OPTIONS}
            selected={draft.speakingStyle ? [draft.speakingStyle] : []}
            onSelect={(speakingStyle) => flow.updateCustomDraft({ speakingStyle })}
          />

          <FieldLabel>難度</FieldLabel>
          <ChoiceChips
            label="難度"
            options={DIFFICULTY_OPTIONS}
            selected={[draft.difficulty]}
            onSelect={(difficulty) => flow.updateCustomDraft({ difficulty })}
          />

          <FieldLabel>口音</FieldLabel>
          <ChoiceChips
            label="口音"
            options={ACCENT_OPTIONS}
            selected={[draft.accent]}
            onSelect={(accent) => flow.updateCustomDraft({ accent })}
          />

          <FieldLabel>情境</FieldLabel>
          <TextBox
            large
            value={draft.scenario}
            onChangeText={(scenario) => flow.updateCustomDraft({ scenario })}
            accessibilityLabel="情境"
          />
        </>
      )}
    </SetupScreenFrame>
  );
}

function SavedChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <SoftPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-selected={active}
      onPress={onPress}
      style={[styles.savedChip, active && styles.savedChipActive]}
    >
      <Text
        numberOfLines={1}
        style={[styles.savedChipLabel, active && styles.savedChipLabelActive]}
      >
        {label}
      </Text>
    </SoftPressable>
  );
}

const styles = StyleSheet.create({
  footerRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  footerButton: {
    flex: 1,
  },
  noticeGap: {
    marginTop: spacing.lg,
  },
  describeGap: {
    marginTop: spacing.xl,
  },
  describeBox: {
    minHeight: 240,
  },
  savedList: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  savedChip: {
    maxWidth: "100%",
    minHeight: sizes.minTouchTarget,
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    backgroundColor: colors.containerLowest,
  },
  savedChipActive: {
    backgroundColor: colors.brandSoft,
  },
  savedChipLabel: {
    ...typography.label,
    color: colors.inkSecondary,
  },
  savedChipLabelActive: {
    color: colors.brandPrimary,
  },
});
