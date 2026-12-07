/**
 * Pure gesture maths for the microphone: hold to talk, swipe left to cancel,
 * swipe up to lock hands-free, and plain taps.
 *
 * One touch on the mic is a "session" that moves through the states below. Each step
 * returns the next state plus at most one effect, so every callback to the screen is
 * raised exactly once, whatever order the platform delivers its touch events in.
 *
 * Every function carries the "worklet" directive so the gesture can run it on the UI
 * thread (the JS thread is busy streaming audio while recording). The directive is an
 * inert string anywhere else, which keeps this module plain TypeScript for tests: it
 * must not import React Native.
 */
import type { RecordingGestureMode } from "@speechcoach/protocol";
import type { ConversationPhase } from "../../session/createConversationController";

export type VoiceGestureSession =
  /** No finger on the mic, or this touch is being ignored. */
  | "none"
  /** Hold-to-talk in progress; lifting the finger sends. */
  | "holding"
  /** Finger is inside the cancel zone; lifting the finger discards. */
  | "cancelArmed"
  /** Crossed the lock threshold; lifting the finger changes nothing. */
  | "locked"
  /** A tap in progress; lifting the finger counts as a tap. */
  | "tapping"
  /** The finger wandered off or the system took the touch; lifting does nothing. */
  | "tapAborted";

export type VoiceGestureEffect =
  | "pressIn"
  | "pressOut"
  | "cancel"
  | "lock"
  | "tap"
  | "enteredCancelZone";

export interface VoiceGestureStep {
  session: VoiceGestureSession;
  effect: VoiceGestureEffect | null;
}

export interface VoiceGestureThresholds {
  /** Leftward travel that enters the cancel zone. */
  cancelDistance: number;
  /** Upward travel that locks the recording. */
  lockDistance: number;
  /**
   * How far back toward the mic the finger must come to leave the cancel zone.
   * Without this slack a finger resting on the edge would flicker in and out
   * (and buzz the warning haptic each time).
   */
  cancelReleaseSlack: number;
  /** How far a tap may wander before it no longer counts as a tap. */
  tapSlop: number;
}

// Order matters below: a worklet captures the worklets it calls when it is defined,
// so helpers must come before the functions that use them.

/**
 * Progress from 0 (finger at rest) to uncapped 1+ (threshold reached) of a swipe
 * toward the negative direction of an axis. Travel the other way counts as 0.
 */
export function swipeProgress(translation: number, distance: number): number {
  "worklet";
  if (!(distance > 0) || !(translation < 0)) return 0;
  return -translation / distance;
}

/**
 * How far the mic drifts after the finger: it follows a fraction of the way and
 * stops at `maxFollow`, so it hints at the direction without leaving the thumb zone.
 */
export function followOffset(
  translation: number,
  distance: number,
  maxFollow: number,
): number {
  "worklet";
  return -Math.min(1, swipeProgress(translation, distance)) * maxFollow;
}

/** Finger down. `holdToTalk` is false in tap mode and while a recording is locked. */
export function beginVoiceGesture(
  inputEnabled: boolean,
  holdToTalk: boolean,
): VoiceGestureStep {
  "worklet";
  if (!inputEnabled) return { session: "none", effect: null };
  if (holdToTalk) return { session: "holding", effect: "pressIn" };
  return { session: "tapping", effect: null };
}

/**
 * Finger moved. Translations are relative to where the finger went down
 * (left and up are negative). `swipeActionsArmed` is true only while a recording is
 * actually running, so a press the conversation ignored can neither cancel nor lock.
 */
export function moveVoiceGesture(
  session: VoiceGestureSession,
  translationX: number,
  translationY: number,
  swipeActionsArmed: boolean,
  thresholds: VoiceGestureThresholds,
): VoiceGestureStep {
  "worklet";
  switch (session) {
    case "holding": {
      if (!swipeActionsArmed) return { session, effect: null };
      const cancel = swipeProgress(translationX, thresholds.cancelDistance);
      const lock = swipeProgress(translationY, thresholds.lockDistance);
      // On a diagonal drag that crosses both at once, the axis travelled further
      // wins; a tie goes to cancel because it can still be undone by sliding back.
      if (cancel >= 1 && cancel >= lock) {
        return { session: "cancelArmed", effect: "enteredCancelZone" };
      }
      if (lock >= 1) return { session: "locked", effect: "lock" };
      return { session, effect: null };
    }
    case "cancelArmed": {
      const leaveAt = thresholds.cancelDistance - thresholds.cancelReleaseSlack;
      if (-translationX < leaveAt) return { session: "holding", effect: null };
      return { session, effect: null };
    }
    case "tapping": {
      const travelled = Math.hypot(translationX, translationY);
      if (travelled > thresholds.tapSlop) {
        return { session: "tapAborted", effect: null };
      }
      return { session, effect: null };
    }
    default:
      return { session, effect: null };
  }
}

/** Finger lifted, or the gesture ended for any other reason. Always ends the session. */
export function endVoiceGesture(session: VoiceGestureSession): VoiceGestureStep {
  "worklet";
  switch (session) {
    case "holding":
      return { session: "none", effect: "pressOut" };
    case "cancelArmed":
      return { session: "none", effect: "cancel" };
    case "tapping":
      return { session: "none", effect: "tap" };
    default:
      return { session: "none", effect: null };
  }
}

/**
 * The system took the touch away (an alert, a system gesture). A tap must not fire
 * by accident; a hold still resolves on end so speech already recorded is not lost.
 */
export function interruptVoiceGesture(
  session: VoiceGestureSession,
): VoiceGestureSession {
  "worklet";
  return session === "tapping" ? "tapAborted" : session;
}

export type AccessibilityActivation = "tap" | "pressIn" | "pressOut" | null;

/**
 * Screen readers and switch controls cannot hold and drag, so their single
 * "activate" action works as a toggle: in hold mode the first activation starts
 * talking and the next one sends.
 */
export function resolveAccessibilityActivation(input: {
  disabled: boolean;
  gestureMode: RecordingGestureMode;
  isRecordingLocked: boolean;
  phase: ConversationPhase;
}): AccessibilityActivation {
  if (input.disabled) return null;
  if (input.gestureMode === "tap" || input.isRecordingLocked) return "tap";
  return input.phase === "recording" ? "pressOut" : "pressIn";
}
