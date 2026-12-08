/**
 * Small controls shared by the pages before a conversation: field names, choice chips,
 * a two-way switch, text boxes and buttons. Tonal surfaces only, no outlines.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SoftPressable } from "../conversation/SoftPressable";
import { playHaptic } from "../haptics";
import {
  colors,
  iconSizes,
  opacities,
  radii,
  sizes,
  spacing,
  typography,
} from "../theme";

/** Comfortable height for chips, fields and main buttons; never under the touch minimum. */
const CONTROL_HEIGHT = Math.max(48, sizes.minTouchTarget);

/** A field name above its options. */
export function FieldLabel({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={styles.fieldLabel}>
      {children}
    </Text>
  );
}

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
}

/**
 * Wrapping chips. Single choice by default; with `multiple` every chip toggles on its own.
 * Chips that cannot be picked right now (a full multi-select) are dimmed.
 */
export function ChoiceChips<T extends string>({
  label,
  options,
  selected,
  onSelect,
  multiple = false,
  isDisabled,
}: {
  /** The field name, read out by screen readers. */
  label: string;
  options: ReadonlyArray<ChoiceOption<T>>;
  selected: readonly T[];
  onSelect: (value: T) => void;
  multiple?: boolean;
  isDisabled?: (value: T) => boolean;
}) {
  return (
    <View
      accessibilityRole={multiple ? undefined : "radiogroup"}
      accessibilityLabel={label}
      style={styles.chips}
    >
      {options.map((option) => {
        const active = selected.includes(option.value);
        const disabled = !active && (isDisabled?.(option.value) ?? false);
        return (
          <Pressable
            key={option.value}
            accessibilityRole={multiple ? "checkbox" : "radio"}
            accessibilityLabel={option.label}
            aria-checked={active}
            aria-disabled={disabled}
            disabled={disabled}
            onPress={() => {
              if (!active || multiple) playHaptic("selectionChanged");
              onSelect(option.value);
            }}
            style={({ pressed }) => [
              styles.chip,
              active && styles.chipActive,
              pressed && styles.pressed,
              disabled && styles.disabled,
            ]}
          >
            <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Two side-by-side choices on one track, e.g. 選項／用一段話描述. */
export function SegmentedSwitch<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly [ChoiceOption<T>, ChoiceOption<T>];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="tablist" style={styles.segmented}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            aria-selected={active}
            onPress={() => {
              if (!active) playHaptic("selectionChanged");
              onChange(option.value);
            }}
            style={({ pressed }) => [
              styles.segment,
              active && styles.segmentActive,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.segmentLabel, active && styles.segmentLabelActive]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A text field on a tonal surface; focus shows as a deeper tone instead of an outline. */
export function TextBox({
  large = false,
  onFocus,
  onBlur,
  style,
  ...props
}: TextInputProps & { large?: boolean }) {
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={colors.inkSecondary}
      selectionColor={colors.brandPrimary}
      multiline={large}
      textAlignVertical={large ? "top" : "center"}
      {...props}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={[
        styles.field,
        large && styles.fieldLarge,
        focused && styles.fieldFocused,
        style,
      ]}
    />
  );
}

/** A one-line field with a round send button at its end. */
export function TextBoxWithSubmit({
  value,
  onChangeText,
  placeholder,
  onSubmit,
  submitLabel,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  onSubmit: () => void;
  /** Read out by screen readers only. */
  submitLabel: string;
}) {
  const canSubmit = value.trim().length > 0;
  return (
    <View style={styles.submitRow}>
      <TextBox
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        accessibilityLabel={placeholder}
        returnKeyType="go"
        onSubmitEditing={() => {
          if (canSubmit) onSubmit();
        }}
        style={styles.submitField}
      />
      <SoftPressable
        accessibilityRole="button"
        accessibilityLabel={submitLabel}
        aria-disabled={!canSubmit}
        disabled={!canSubmit}
        onPress={onSubmit}
        style={[styles.submitButton, !canSubmit && styles.disabled]}
      >
        <Ionicons name="arrow-forward" size={iconSizes.lg} color={colors.onBrand} />
      </SoftPressable>
    </View>
  );
}

export function ActionButton({
  label,
  onPress,
  variant = "primary",
  disabled = false,
  loading = false,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary";
  disabled?: boolean;
  /** Shows a spinner in place of the label and takes no presses. */
  loading?: boolean;
}) {
  const primary = variant === "primary";
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-disabled={inactive}
      aria-busy={loading}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary ? styles.buttonPrimary : styles.buttonSecondary,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={primary ? colors.onBrand : colors.brandPrimary} />
      ) : (
        <Text style={primary ? styles.buttonLabelPrimary : styles.buttonLabelSecondary}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/** A friendly message after something did not work; warm gold, never alarm red. */
export function GentleNotice({ message }: { message: string }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Ionicons name="leaf-outline" size={iconSizes.md} color={colors.accentWarmGold} />
      <Text style={styles.noticeText}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fieldLabel: {
    ...typography.label,
    color: colors.inkPrimary,
    marginTop: spacing.xxl,
    marginBottom: spacing.md,
  },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  chip: {
    minHeight: sizes.minTouchTarget,
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    backgroundColor: colors.containerLowest,
  },
  chipActive: {
    backgroundColor: colors.brandSoft,
  },
  chipLabel: {
    ...typography.label,
    color: colors.inkSecondary,
  },
  chipLabelActive: {
    color: colors.brandPrimary,
  },
  segmented: {
    flexDirection: "row",
    backgroundColor: colors.containerHigh,
    borderRadius: radii.md,
    padding: spacing.xs,
  },
  segment: {
    flex: 1,
    minHeight: CONTROL_HEIGHT - spacing.xs * 2,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
  },
  segmentActive: {
    backgroundColor: colors.containerLowest,
  },
  segmentLabel: {
    ...typography.label,
    color: colors.inkSecondary,
  },
  segmentLabelActive: {
    color: colors.inkPrimary,
  },
  field: {
    minHeight: CONTROL_HEIGHT,
    borderRadius: radii.md,
    backgroundColor: colors.containerLowest,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    ...typography.chineseBody,
    color: colors.inkPrimary,
  },
  fieldLarge: {
    minHeight: 160,
  },
  fieldFocused: {
    backgroundColor: colors.containerHigh,
  },
  submitRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  submitField: {
    flex: 1,
  },
  submitButton: {
    width: CONTROL_HEIGHT,
    height: CONTROL_HEIGHT,
    borderRadius: radii.pill,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  button: {
    minHeight: CONTROL_HEIGHT,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  buttonPrimary: {
    backgroundColor: colors.brandPrimary,
  },
  buttonSecondary: {
    backgroundColor: colors.brandSoft,
  },
  buttonLabelPrimary: {
    ...typography.label,
    color: colors.onBrand,
  },
  buttonLabelSecondary: {
    ...typography.label,
    color: colors.brandPrimary,
  },
  notice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.accentWarmGoldSoft,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  noticeText: {
    ...typography.chineseBody,
    flex: 1,
    color: colors.inkPrimary,
  },
  pressed: {
    opacity: opacities.pressed,
  },
  disabled: {
    opacity: opacities.disabled,
  },
});
