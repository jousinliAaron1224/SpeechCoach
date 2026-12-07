/**
 * Wires the pure gesture steps (voiceGestureZones) to one pan gesture on the mic.
 *
 * The gesture runs on the UI thread and is configured once: everything that changes
 * between renders is read from shared values, never from the gesture's own config.
 * Reconfiguring the handler while a finger is down (the conversation flips to
 * "recording" a moment after every press) would risk interrupting the hold.
 */
import type { RecordingGestureMode } from "@speechcoach/protocol";
import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  usePanGesture,
  type PanGesture,
  type PanGestureConfig,
} from "react-native-gesture-handler";
import { useSharedValue, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { ConversationPhase } from "../../session/createConversationController";
import { playHaptic } from "../haptics";
import { sizes, spacing } from "../theme";
import {
  beginVoiceGesture,
  endVoiceGesture,
  interruptVoiceGesture,
  moveVoiceGesture,
  type VoiceGestureEffect,
  type VoiceGestureSession,
  type VoiceGestureStep,
  type VoiceGestureThresholds,
} from "./voiceGestureZones";

export const VOICE_GESTURE_THRESHOLDS: VoiceGestureThresholds = {
  cancelDistance: sizes.swipeCancelDistance,
  lockDistance: sizes.swipeLockDistance,
  cancelReleaseSlack: spacing.md,
  // A tap may roll around on the button, but not slide off it.
  tapSlop: sizes.micButton / 2,
};

export interface VoiceGestureInput {
  phase: ConversationPhase;
  gestureMode: RecordingGestureMode;
  isRecordingLocked: boolean;
  disabled: boolean;
  onPressIn: () => void;
  onPressOut: () => void;
  onTap: () => void;
  onCancel: () => void;
  onLock: () => void;
}

export interface VoiceGestureState {
  gesture: PanGesture;
  /** Where the current touch stands; drives every swipe affordance. */
  session: SharedValue<VoiceGestureSession>;
  /** Finger travel since touch down (left and up are negative). */
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  /**
   * True while the user's microphone is live. Follows the conversation phase, but
   * drops the instant the finger lets go, so the halo can collapse right away
   * instead of waiting for the phase to come back around through React.
   */
  listening: SharedValue<boolean>;
}

export function useVoiceGesture(input: VoiceGestureInput): VoiceGestureState {
  const isRecording = input.phase === "recording";
  const holdToTalk = input.gestureMode === "hold" && !input.isRecordingLocked;
  const inputEnabled = !input.disabled;

  const session = useSharedValue<VoiceGestureSession>("none");
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const listening = useSharedValue(isRecording);
  const holdToTalkValue = useSharedValue(holdToTalk);
  const inputEnabledValue = useSharedValue(inputEnabled);

  useEffect(() => {
    listening.value = isRecording;
  }, [isRecording, listening]);
  useEffect(() => {
    holdToTalkValue.value = holdToTalk;
  }, [holdToTalk, holdToTalkValue]);
  useEffect(() => {
    inputEnabledValue.value = inputEnabled;
  }, [inputEnabled, inputEnabledValue]);

  // The gesture keeps one stable entry point into React; the latest callbacks are
  // looked up when an effect arrives, so new props never rebuild the gesture.
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });

  const raise = useCallback((effect: VoiceGestureEffect) => {
    const handlers = latest.current;
    switch (effect) {
      case "pressIn":
        handlers.onPressIn();
        break;
      case "pressOut":
        handlers.onPressOut();
        break;
      case "cancel":
        handlers.onCancel();
        break;
      case "lock":
        handlers.onLock();
        break;
      case "tap":
        handlers.onTap();
        break;
      case "enteredCancelZone":
        playHaptic("enteredCancelZone");
        break;
    }
  }, []);

  const config = useMemo<PanGestureConfig>(() => {
    const commit = (step: VoiceGestureStep) => {
      "worklet";
      session.value = step.session;
      const effect = step.effect;
      if (effect === null) return;
      // Letting go ends the user's turn: close the halo now, not a render later.
      if (effect === "pressOut" || effect === "cancel" || effect === "tap") {
        listening.value = false;
      }
      scheduleOnRN(raise, effect);
    };

    return {
      // Recognise the press itself, not only a drag.
      minDistance: 0,
      onBegin: () => {
        "worklet";
        dragX.value = 0;
        dragY.value = 0;
        commit(beginVoiceGesture(inputEnabledValue.value, holdToTalkValue.value));
      },
      onUpdate: (event) => {
        "worklet";
        dragX.value = event.translationX;
        dragY.value = event.translationY;
        const step = moveVoiceGesture(
          session.value,
          event.translationX,
          event.translationY,
          listening.value,
          VOICE_GESTURE_THRESHOLDS,
        );
        if (step.session !== session.value || step.effect !== null) commit(step);
      },
      // Runs for every ending (lift, failure, cancellation), including a press that
      // never moved, which some platforms report as a failed pan rather than an end.
      onFinalize: () => {
        "worklet";
        commit(endVoiceGesture(session.value));
        dragX.value = 0;
        dragY.value = 0;
      },
      onTouchesCancel: () => {
        "worklet";
        session.value = interruptVoiceGesture(session.value);
      },
    };
  }, [
    dragX,
    dragY,
    holdToTalkValue,
    inputEnabledValue,
    listening,
    raise,
    session,
  ]);

  const gesture = usePanGesture(config);

  return { gesture, session, dragX, dragY, listening };
}
