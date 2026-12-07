import { StyleSheet } from "react-native";
import { colors, radii, spacing, typography } from "../theme";

/** Share of the row a bubble may take, leaving air on the other speaker's side. */
export const BUBBLE_MAX_WIDTH = "84%";

/**
 * Shapes shared by every kind of bubble (messages, live draft, thinking).
 * Surfaces separate from the canvas by tone alone: no borders, no shadows.
 */
export const bubbleStyles = StyleSheet.create({
  row: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  rowAssistant: {
    alignItems: "flex-start",
  },
  rowUser: {
    alignItems: "flex-end",
  },
  bubble: {
    maxWidth: BUBBLE_MAX_WIDTH,
    borderRadius: radii.bubble,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  // The corner nearest the speaker is tighter, which reads as a tail without drawing one.
  bubbleAssistant: {
    backgroundColor: colors.containerLowest,
    borderBottomLeftRadius: radii.sm,
  },
  bubbleUser: {
    backgroundColor: colors.brandPrimary,
    borderBottomRightRadius: radii.sm,
  },
  textAssistant: {
    ...typography.englishBody,
    color: colors.inkPrimary,
  },
  textUser: {
    ...typography.englishBody,
    color: colors.onBrand,
  },
});
