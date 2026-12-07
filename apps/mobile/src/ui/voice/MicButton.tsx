/**
 * The round microphone and its four voice states.
 *
 * Whose turn it is shows in two separate signals: the user's voice drives the OUTER
 * ring and the waveform, the partner's reply pulses INSIDE the button. Idle breathes
 * slowly, and the short wait in between is calm slate blue with flowing dots.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { memo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, type PanGesture } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import type { ConversationPhase } from "../../session/createConversationController";
import {
  colors,
  effects,
  elevation,
  iconSizes,
  radii,
  sizes,
  spacing,
  springs,
} from "../theme";
import { MicWaveform } from "./MicWaveform";
import { ThinkingDots } from "./ThinkingDots";
import { VOICE_GESTURE_THRESHOLDS } from "./useVoiceGesture";
import { followOffset, type VoiceGestureSession } from "./voiceGestureZones";
import {
  FADE_FAST,
  RING_COLLAPSE,
  useLoopingValue,
  type ReadableValue,
} from "./voiceMotion";

const MIC_SIZE = sizes.micButton;
/** Room around the mic for the halo and the listening ring at full reach. */
const HALO_ROOM = spacing.lg;
export const MIC_STAGE_SIZE = MIC_SIZE + HALO_ROOM * 2;

const ICON_SIZE = iconSizes.mic;
const LOCK_BADGE_SIZE = spacing.xxl - spacing.xs;

// Listening ring: a thin rim at silence, out to the edge of the stage when loud.
const RING_REST_SCALE = 1.1;
const RING_MAX_SCALE = MIC_STAGE_SIZE / MIC_SIZE;
/** Reduce Motion: the ring keeps one size and answers the voice with opacity only. */
const RING_STILL_SCALE = 1.2;
const RING_STILL_MIN_OPACITY = 0.5;

// Idle halo: one slow breath every `effects.breathingMs`.
const HALO_REST_SCALE = 1.06;
const HALO_SWELL = 0.2;
const HALO_STILL_SCALE = 1.16;
const HALO_EXHALE_FADE = 0.45;

// Reply pulse: stays inside the button, quicker than the idle breath.
const PULSE_PERIOD_MS = effects.breathingMs / 2;
const PULSE_REST_SCALE = 0.52;
const PULSE_SWELL = 0.36;
const PULSE_REST_OPACITY = 0.12;
const PULSE_GLOW = 0.16;

const HOLD_SCALE = 1.08;
/** How far the inner ring layer travels compared with the outer one. */
const INNER_RING_REACH = 0.5;
const TAP_SCALE = 0.95;
/** How far the mic drifts after the finger while swiping. */
const FOLLOW_DISTANCE = spacing.md;

const FILL_BY_PHASE: Record<ConversationPhase, string> = {
  idle: colors.brandPrimary,
  recording: colors.voiceListening,
  processing: colors.voiceThinking,
  playing: colors.brandPrimary,
};

export interface MicButtonProps {
  phase: ConversationPhase;
  disabled: boolean;
  isRecordingLocked: boolean;
  reduceMotion: boolean;
  gesture: PanGesture;
  session: SharedValue<VoiceGestureSession>;
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  /** True while the user's microphone is live (see useVoiceGesture). */
  listening: SharedValue<boolean>;
  /** 0 to 1 as the finger settles into the cancel zone. */
  cancelArmed: ReadableValue<number>;
  level: SharedValue<number>;
  levelHistory: SharedValue<number[]>;
  accessibilityLabel: string;
  accessibilityHint?: string;
  /** Screen reader or switch control activated the button. */
  onAccessibilityActivate: () => void;
}

const ACCESSIBILITY_ACTIONS = [{ name: "activate" }] as const;

export const MicButton = memo(function MicButton({
  phase,
  disabled,
  isRecordingLocked,
  reduceMotion,
  gesture,
  session,
  dragX,
  dragY,
  listening,
  cancelArmed,
  level,
  levelHistory,
  accessibilityLabel,
  accessibilityHint,
  onAccessibilityActivate,
}: MicButtonProps) {
  const resting = phase === "idle" && !disabled;
  const restFill = disabled ? colors.containerHigh : FILL_BY_PHASE[phase];
  const glyphColor = disabled ? colors.inkTertiary : colors.onBrand;
  const busy = phase === "processing";

  const breath = useLoopingValue(
    resting && !reduceMotion,
    effects.breathingMs,
    "breathe",
  );
  const ringOpen = useDerivedValue(() =>
    withTiming(listening.value ? 1 : 0, RING_COLLAPSE),
  );

  // The whole mic leans after the finger, then springs home when it lets go.
  const followStyle = useAnimatedStyle(() => {
    if (reduceMotion) return { transform: [{ translateX: 0 }, { translateY: 0 }] };
    const swiping =
      session.value === "holding" || session.value === "cancelArmed";
    return {
      transform: [
        {
          translateX: swiping
            ? followOffset(
                dragX.value,
                VOICE_GESTURE_THRESHOLDS.cancelDistance,
                FOLLOW_DISTANCE,
              )
            : withSpring(0, springs.voiceMic),
        },
        {
          translateY: swiping
            ? followOffset(
                dragY.value,
                VOICE_GESTURE_THRESHOLDS.lockDistance,
                FOLLOW_DISTANCE,
              )
            : withSpring(0, springs.voiceMic),
        },
      ],
    };
  });

  const haloVisibility = useAnimatedStyle(() => ({
    opacity: withTiming(resting ? 1 : 0, FADE_FAST),
  }));
  const haloBreath = useAnimatedStyle(() => {
    if (reduceMotion) return { transform: [{ scale: HALO_STILL_SCALE }] };
    return {
      opacity: 1 - HALO_EXHALE_FADE * breath.value,
      transform: [{ scale: HALO_REST_SCALE + HALO_SWELL * breath.value }],
    };
  });

  const ringStyle = useAnimatedStyle(() => {
    if (reduceMotion) {
      return {
        opacity:
          ringOpen.value *
          (RING_STILL_MIN_OPACITY + (1 - RING_STILL_MIN_OPACITY) * level.value),
        transform: [{ scale: RING_STILL_SCALE }],
      };
    }
    const reach = RING_REST_SCALE + (RING_MAX_SCALE - RING_REST_SCALE) * level.value;
    return {
      opacity: ringOpen.value,
      // Scaling down with `ringOpen` tucks the ring behind the button as it closes.
      transform: [{ scale: 1 + (reach - 1) * ringOpen.value }],
    };
  });
  // Inner layer of the double ring: follows the same loudness with half the reach
  const innerRingStyle = useAnimatedStyle(() => {
    const reach =
      RING_REST_SCALE +
      (RING_MAX_SCALE - RING_REST_SCALE) * INNER_RING_REACH * level.value;
    return {
      opacity: ringOpen.value * (1 - cancelArmed.value),
      transform: [{ scale: 1 + (reach - 1) * ringOpen.value }],
    };
  });
  const ringCalmStyle = useAnimatedStyle(() => ({ opacity: 1 - cancelArmed.value }));
  const ringDangerStyle = useAnimatedStyle(() => ({ opacity: cancelArmed.value }));

  const faceStyle = useAnimatedStyle(() => {
    const held = session.value === "holding" || session.value === "cancelArmed";
    // Expanded for the whole recording (held, locked hands-free, or tap mode), not only under a finger
    const scale =
      held || listening.value ? HOLD_SCALE : session.value === "tapping" ? TAP_SCALE : 1;
    return {
      backgroundColor: withTiming(restFill, FADE_FAST),
      transform: [
        { scale: reduceMotion ? 1 : withSpring(scale, springs.voiceMic) },
      ],
    };
  });
  const faceDangerStyle = useAnimatedStyle(() => ({ opacity: cancelArmed.value }));
  const waveformStyle = useAnimatedStyle(() => ({ opacity: 1 - cancelArmed.value }));
  const discardGlyphStyle = useAnimatedStyle(() => ({ opacity: cancelArmed.value }));

  const lockBadgeStyle = useAnimatedStyle(() => {
    const shown = isRecordingLocked || session.value === "locked";
    return {
      opacity: withTiming(shown ? 1 : 0, FADE_FAST),
      transform: [
        {
          scale: reduceMotion ? 1 : withSpring(shown ? 1 : 0.6, springs.snappy),
        },
      ],
    };
  });

  return (
    <View style={styles.stage}>
      <Animated.View style={[styles.mover, followStyle]}>
        <Animated.View style={[styles.behind, haloVisibility]}>
          <Animated.View style={[styles.disc, styles.halo, haloBreath]} />
        </Animated.View>

        <Animated.View style={[styles.behind, ringStyle]}>
          <Animated.View style={[styles.disc, styles.ring, ringCalmStyle]} />
          <Animated.View style={[styles.disc, styles.ringDanger, ringDangerStyle]} />
        </Animated.View>

        <Animated.View style={[styles.behind, innerRingStyle]}>
          <View style={[styles.disc, styles.ring]} />
        </Animated.View>

        <GestureDetector gesture={gesture} touchAction="none" userSelect="none">
          <Animated.View
            accessible
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={accessibilityHint}
            accessibilityState={{ disabled, busy }}
            aria-disabled={disabled}
            aria-busy={busy}
            accessibilityActions={ACCESSIBILITY_ACTIONS}
            onAccessibilityAction={onAccessibilityActivate}
            style={[styles.face, !disabled && elevation.floating, faceStyle]}
          >
            <Animated.View style={[styles.disc, styles.faceDanger, faceDangerStyle]} />

            <FadeLayer visible={phase === "idle"}>
              <Ionicons name="mic" size={ICON_SIZE} color={glyphColor} />
            </FadeLayer>

            <FadeLayer visible={phase === "recording"}>
              <Animated.View style={waveformStyle}>
                <MicWaveform history={levelHistory} reduceMotion={reduceMotion} />
              </Animated.View>
              <Animated.View style={[styles.layer, discardGlyphStyle]}>
                <Ionicons name="trash-outline" size={ICON_SIZE - 4} color={glyphColor} />
              </Animated.View>
            </FadeLayer>

            <FadeLayer visible={phase === "processing"}>
              <ThinkingDots
                active={phase === "processing"}
                reduceMotion={reduceMotion}
              />
            </FadeLayer>

            <FadeLayer visible={phase === "playing"}>
              <ReplyPulse
                active={phase === "playing" && !disabled}
                reduceMotion={reduceMotion}
              />
              <Ionicons name="volume-medium" size={ICON_SIZE} color={glyphColor} />
            </FadeLayer>

            <Animated.View style={[styles.lockBadge, lockBadgeStyle]}>
              <Ionicons
                name="lock-closed"
                size={LOCK_BADGE_SIZE / 2}
                color={colors.voiceListening}
              />
            </Animated.View>
          </Animated.View>
        </GestureDetector>
      </Animated.View>
    </View>
  );
});

/** One of the button's contents; they cross-fade so a state change never pops. */
function FadeLayer({ visible, children }: { visible: boolean; children: ReactNode }) {
  const style = useAnimatedStyle(() => ({
    opacity: withTiming(visible ? 1 : 0, FADE_FAST),
  }));
  return <Animated.View style={[styles.layer, style]}>{children}</Animated.View>;
}

/** The partner's voice: a soft glow that swells inside the button, never outside it. */
function ReplyPulse({ active, reduceMotion }: { active: boolean; reduceMotion: boolean }) {
  const pulse = useLoopingValue(active && !reduceMotion, PULSE_PERIOD_MS, "breathe");
  const style = useAnimatedStyle(() => {
    if (reduceMotion) {
      return {
        opacity: PULSE_REST_OPACITY + PULSE_GLOW / 2,
        transform: [{ scale: PULSE_REST_SCALE + PULSE_SWELL / 2 }],
      };
    }
    return {
      opacity: PULSE_REST_OPACITY + PULSE_GLOW * pulse.value,
      transform: [{ scale: PULSE_REST_SCALE + PULSE_SWELL * pulse.value }],
    };
  });
  return <Animated.View style={[styles.disc, styles.replyPulse, style]} />;
}

const styles = StyleSheet.create({
  stage: {
    width: MIC_STAGE_SIZE,
    height: MIC_STAGE_SIZE,
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "box-none",
  },
  mover: {
    width: MIC_SIZE,
    height: MIC_SIZE,
    pointerEvents: "box-none",
  },
  /** Layers that sit behind the button and never take touches. */
  behind: {
    position: "absolute",
    top: 0,
    left: 0,
    width: MIC_SIZE,
    height: MIC_SIZE,
    pointerEvents: "none",
  },
  disc: {
    position: "absolute",
    top: 0,
    left: 0,
    width: MIC_SIZE,
    height: MIC_SIZE,
    borderRadius: radii.pill,
  },
  halo: {
    backgroundColor: colors.brandHalo,
  },
  ring: {
    backgroundColor: colors.voiceListeningHalo,
  },
  ringDanger: {
    backgroundColor: colors.dangerSoft,
  },
  face: {
    width: MIC_SIZE,
    height: MIC_SIZE,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  faceDanger: {
    backgroundColor: colors.danger,
    pointerEvents: "none",
  },
  layer: {
    position: "absolute",
    top: 0,
    left: 0,
    width: MIC_SIZE,
    height: MIC_SIZE,
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "none",
  },
  replyPulse: {
    backgroundColor: colors.brandSoft,
  },
  lockBadge: {
    position: "absolute",
    top: -spacing.xxs,
    right: -spacing.xxs,
    width: LOCK_BADGE_SIZE,
    height: LOCK_BADGE_SIZE,
    borderRadius: radii.pill,
    backgroundColor: colors.containerLowest,
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "none",
  },
});
