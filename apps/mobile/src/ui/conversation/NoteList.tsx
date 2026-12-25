import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing, typography } from "../theme";

/** The learner's tidied notes, one per line. */
export function NoteList({ notes }: { notes: readonly string[] }) {
  return (
    <View style={styles.list}>
      {notes.map((note) => (
        <View key={note} style={styles.item}>
          <View style={styles.dot} />
          <Text style={styles.text}>{note}</Text>
        </View>
      ))}
    </View>
  );
}

const DOT_SIZE = 5;

const styles = StyleSheet.create({
  list: {
    gap: spacing.sm,
  },
  item: {
    flexDirection: "row",
    gap: spacing.md,
  },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: radii.pill,
    marginTop: (typography.chineseBody.lineHeight - DOT_SIZE) / 2,
    backgroundColor: colors.brandPrimary,
  },
  text: {
    ...typography.chineseBody,
    flex: 1,
    color: colors.inkPrimary,
  },
});
