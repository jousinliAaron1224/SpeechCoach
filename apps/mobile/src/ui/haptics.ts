/**
 * Haptic feedback matrix (UI_UX_DESIGN_RESEARCH.md section 3.3).
 * Every cue is paired with a visual change, so the user can feel whose turn it is
 * without watching the screen. Failures are ignored: haptics are never essential.
 */
import * as Haptics from "expo-haptics";
import { Platform } from "react-native";
import type { HapticCue } from "../session/createConversationController";

/** Cues raised by the interface itself, on top of the ones the conversation raises. */
export type InterfaceHapticCue =
  | HapticCue
  | "enteredCancelZone"
  | "selectionChanged"
  | "saved";

export function playHaptic(cue: InterfaceHapticCue): void {
  if (Platform.OS === "web") return;
  void run(cue).catch(() => {});
}

function run(cue: InterfaceHapticCue): Promise<void> {
  switch (cue) {
    case "recordingStarted":
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    case "turnSent":
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    case "enteredCancelZone":
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    case "recordingCancelled":
      // The finger already felt the warning when it entered the cancel zone
      return Promise.resolve();
    case "recordingLocked":
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    case "replyAudioStarted":
    case "selectionChanged":
      return Haptics.selectionAsync();
    case "rescueCardShown":
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    case "saved":
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }
}
