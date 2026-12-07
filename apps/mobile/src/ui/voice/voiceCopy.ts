/**
 * Words the voice dock speaks for itself (Traditional Chinese): what a screen reader
 * announces for the mic, the swipe hints, and the mode switch. The visible label and
 * hint under the mic come from the conversation, not from here.
 *
 * Plain TypeScript without React Native imports so the wording can be unit tested.
 */
import type { RecordingGestureMode } from "@speechcoach/protocol";
import type { ConversationPhase } from "../../session/createConversationController";

export const voiceCopy = {
  swipeToCancel: "左滑取消",
  releaseToCancel: "放開就取消",
  swipeToLock: "上滑鎖定",
  modeSwitchLabel: "說話方式",
  modeHold: "按住說話",
  modeTap: "點一下說話",
} as const;

export interface MicAccessibilityInput {
  phase: ConversationPhase;
  gestureMode: RecordingGestureMode;
  isRecordingLocked: boolean;
  disabled: boolean;
}

/** What the mic button is called right now, so the state is clear without seeing it. */
export function resolveMicAccessibilityLabel(input: MicAccessibilityInput): string {
  if (input.disabled) return "麥克風，暫時無法使用";
  switch (input.phase) {
    case "recording":
      if (input.isRecordingLocked) return "正在聽你說，已鎖定免持，點一下送出";
      return input.gestureMode === "hold"
        ? "正在聽你說，放開就送出"
        : "正在聽你說，點一下送出";
    case "processing":
      return "正在理解你說的話";
    case "playing":
      return "夥伴正在回應";
    case "idle":
      return input.gestureMode === "hold"
        ? "麥克風，按住說話"
        : "麥克風，點一下開始說話";
  }
}

/**
 * Extra guidance for assistive technology. In hold mode it explains the toggle that
 * replaces holding (see resolveAccessibilityActivation).
 */
export function resolveMicAccessibilityHint(
  input: MicAccessibilityInput,
): string | undefined {
  if (input.disabled) return undefined;
  if (input.phase === "processing" || input.phase === "playing") return undefined;
  if (input.gestureMode === "hold" && !input.isRecordingLocked) {
    return input.phase === "recording"
      ? "點兩下送出"
      : "點兩下開始說話，說完再點兩下送出";
  }
  return undefined;
}
