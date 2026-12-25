/**
 * Home: the built-in characters and 自訂角色 last. Picking one opens its setup.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import { PERSONA_CATALOG, type PersonaId } from "@speechcoach/protocol";
import React, { type ComponentProps } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SoftPressable } from "../ui/conversation/SoftPressable";
import { HeaderIconButton, SetupScreenFrame } from "../ui/setup/SetupScreenFrame";
import { colors, iconSizes, radii, sizes, spacing, typography } from "../ui/theme";

type IoniconName = ComponentProps<typeof Ionicons>["name"];

const PERSONA_ICONS: Record<PersonaId, IoniconName> = {
  colleague: "people-outline",
  ielts_coach: "school-outline",
  podcast_coach: "headset-outline",
  manager: "briefcase-outline",
  overseas_client: "globe-outline",
  interviewer: "id-card-outline",
  daily_life: "shuffle-outline",
  custom: "add",
};

export interface CharacterListScreenProps {
  onOpenCharacter: (personaId: PersonaId) => void;
  onOpenSettings: () => void;
}

export function CharacterListScreen({
  onOpenCharacter,
  onOpenSettings,
}: CharacterListScreenProps) {
  return (
    <SetupScreenFrame
      title="角色"
      headerAccessory={
        <HeaderIconButton icon="settings-outline" label="設定" onPress={onOpenSettings} />
      }
    >
      <View style={styles.grid}>
        {PERSONA_CATALOG.map((entry) => {
          const custom = entry.personaId === "custom";
          return (
            <SoftPressable
              key={entry.personaId}
              accessibilityRole="button"
              accessibilityLabel={entry.label}
              pressedScale={0.97}
              onPress={() => onOpenCharacter(entry.personaId)}
              style={[styles.card, custom && styles.cardCustom]}
            >
              <View style={[styles.badge, custom && styles.badgeCustom]}>
                <Ionicons
                  name={PERSONA_ICONS[entry.personaId]}
                  size={iconSizes.xl}
                  color={custom ? colors.onBrand : colors.brandPrimary}
                />
              </View>
              <Text numberOfLines={2} style={styles.label}>
                {entry.label.replace(" ", "\n")}
              </Text>
            </SoftPressable>
          );
        })}
      </View>
    </SetupScreenFrame>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: spacing.md,
  },
  card: {
    width: "48%",
    minHeight: 132,
    padding: spacing.lg,
    borderRadius: radii.sheet,
    backgroundColor: colors.containerLowest,
    justifyContent: "space-between",
    gap: spacing.md,
  },
  cardCustom: {
    backgroundColor: colors.brandSoft,
  },
  badge: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    borderRadius: radii.pill,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeCustom: {
    backgroundColor: colors.brandPrimary,
  },
  label: {
    ...typography.heading,
    color: colors.inkPrimary,
  },
});
