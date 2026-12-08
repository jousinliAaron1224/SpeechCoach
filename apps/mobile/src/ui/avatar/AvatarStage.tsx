/**
 * The voice-only conversation stage: a faceless, flat head-and-shoulders character
 * centred between the floating top bar and the voice dock, with no text at all.
 *
 * The character itself never moves. The halo behind it shows the turn without words:
 * - its colour follows the turn, matching the mic button;
 * - idle: a very slow breath;
 * - playing: an uneven speech-like swell on each beat, with sound ripples drifting
 *   outward.
 * Under Reduce Motion the halo only softly pulses its opacity while the AI speaks.
 */
import React, { memo, useCallback, useEffect } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
  type FrameInfo,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Ellipse, Path, Rect } from "react-native-svg";
import type { VoiceGender } from "@speechcoach/protocol";
import type { ConversationPhase } from "../../session/createConversationController";
import { colors, effects, radii, springs } from "../theme";
import {
  AVATAR_ACCESSIBILITY_LABELS,
  AVATAR_ASPECT,
  AVATAR_VIEWBOX,
  HAIR,
  HALO_CENTRE,
  HEAD,
  MOTION,
  NECK,
  NECKLINE,
  SHOULDERS_PATH,
  avatarWidth,
  breath,
  ripple,
  speechPulse,
} from "./avatarModel";

export interface AvatarStageProps {
  /** Gender of the AI voice; only the hair silhouette changes. */
  gender: VoiceGender;
  phase: ConversationPhase;
  /** Space covered by the floating top bar. */
  topPadding: number;
  /** Space covered by the floating voice dock. */
  bottomPadding: number;
}

/** Hair colour by voice: blonde for the female voices, brown for the male ones. */
const HAIR_COLORS: Record<VoiceGender, string> = {
  female: colors.avatarHairBlonde,
  male: colors.avatarHairBrown,
};

const PALETTE = {
  skin: colors.avatarSkin,
  skinShade: colors.avatarSkinShade,
  shirt: colors.avatarShirt,
} as const;

/** The halo behind the bust takes the colour of the turn, matching the mic button. */
const HALO_COLORS: Record<ConversationPhase, string> = {
  idle: colors.brandHalo,
  recording: colors.voiceListeningHalo,
  processing: colors.voiceThinkingSoft,
  playing: colors.brandHalo,
};
/** The idle halo is quieter than the active ones. */
const HALO_IDLE_OPACITY = 0.7;
/** Halo swell over one idle breath. */
const HALO_BREATH_SWELL = 0.02;
/** Under Reduce Motion the speaking halo pulses between this opacity and full. */
const HALO_STILL_PULSE_LOW = 0.5;

const FADE_CALM = {
  duration: effects.calmMs,
  reduceMotion: ReduceMotion.Never,
} as const;

const RIPPLE_OFFSETS = [0, 0.5] as const;
const VIEWBOX = `0 0 ${AVATAR_VIEWBOX.width} ${AVATAR_VIEWBOX.height}`;

export const AvatarStage = memo(function AvatarStage({
  gender,
  phase,
  topPadding,
  bottomPadding,
}: AvatarStageProps) {
  const windowSize = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const width = avatarWidth({
    windowWidth: windowSize.width,
    windowHeight: windowSize.height,
    topPadding,
    bottomPadding,
  });
  const height = width * AVATAR_ASPECT;

  const clock = useSharedValue(0);
  // How strongly the halo breathes and pulses with speech right now, 0 to 1.
  const breathe = useSharedValue(0);
  const talk = useSharedValue(0);
  const haloColor = useSharedValue<string>(HALO_COLORS[phase]);
  const haloOpacity = useSharedValue(phase === "idle" ? HALO_IDLE_OPACITY : 1);
  const rippleVisibility = useSharedValue(0);

  // One UI-thread clock drives every loop, so the motions stay in step and blend.
  // The callback is stable: a new one would restart the clock and make the bust jump.
  const tick = useCallback(
    (frame: FrameInfo) => {
      "worklet";
      clock.value = frame.timeSinceFirstFrame;
    },
    [clock],
  );
  const frameCallback = useFrameCallback(tick, false);
  useEffect(() => {
    // The halo only moves while idle or speaking, so the clock rests otherwise
    frameCallback.setActive(
      !reduceMotion && (phase === "idle" || phase === "playing"),
    );
  }, [frameCallback, reduceMotion, phase]);

  // Ease the halo's motion in and out with the turn. Under Reduce Motion it rests.
  useEffect(() => {
    const targets: [SharedValue<number>, number][] = [
      [breathe, phase === "idle" ? 1 : 0],
      [talk, phase === "playing" ? 1 : 0],
    ];
    for (const [value, target] of targets) {
      value.value = reduceMotion ? 0 : withSpring(target, springs.gentle);
    }
  }, [phase, reduceMotion, breathe, talk]);

  // Colour and opacity: calm fades that never bounce.
  useEffect(() => {
    haloColor.value = withTiming(HALO_COLORS[phase], FADE_CALM);
    rippleVisibility.value = withTiming(
      phase === "playing" && !reduceMotion ? 1 : 0,
      FADE_CALM,
    );

    const restingOpacity = phase === "idle" ? HALO_IDLE_OPACITY : 1;
    if (reduceMotion && phase === "playing") {
      haloOpacity.value = withRepeat(
        withTiming(HALO_STILL_PULSE_LOW, {
          duration: effects.breathingMs / 2,
          easing: Easing.inOut(Easing.sin),
          reduceMotion: ReduceMotion.Never,
        }),
        -1,
        true,
        undefined,
        ReduceMotion.Never,
      );
    } else {
      haloOpacity.value = withTiming(restingOpacity, FADE_CALM);
    }
    return () => {
      cancelAnimation(haloOpacity);
    };
  }, [phase, reduceMotion, haloColor, haloOpacity, rippleVisibility]);

  const haloSize = width;
  const unit = width / AVATAR_VIEWBOX.width;
  const haloFrame = {
    width: haloSize,
    height: haloSize,
    left: HALO_CENTRE.x * unit - haloSize / 2,
    top: HALO_CENTRE.y * unit - haloSize / 2,
  };

  const haloStyle = useAnimatedStyle(() => {
    const t = clock.value;
    const swell =
      talk.value * MOTION.haloTalkSwell * speechPulse(t) +
      breathe.value * HALO_BREATH_SWELL * breath(t, effects.breathingMs);
    return {
      backgroundColor: haloColor.value,
      opacity: haloOpacity.value,
      transform: [{ scale: 1 + swell }],
    };
  });

  const hair = HAIR[gender];
  const hairColor = HAIR_COLORS[gender];
  const layerSize = { width, height };

  return (
    <View
      style={[styles.root, { paddingTop: topPadding, paddingBottom: bottomPadding }]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={AVATAR_ACCESSIBILITY_LABELS[phase]}
    >
      <View style={layerSize}>
        {RIPPLE_OFFSETS.map((offset) => (
          <Ripple
            key={offset}
            offset={offset}
            clock={clock}
            visibility={rippleVisibility}
            frame={haloFrame}
          />
        ))}
        <Animated.View style={[styles.disc, haloFrame, haloStyle]} />

        <Svg style={StyleSheet.absoluteFill} width={width} height={height} viewBox={VIEWBOX}>
          {hair.back ? <Path d={hair.back} fill={hairColor} /> : null}
          <Rect
            x={NECK.x}
            y={NECK.y}
            width={NECK.width}
            height={NECK.height}
            rx={NECK.radius}
            fill={PALETTE.skinShade}
          />
          <Path d={SHOULDERS_PATH} fill={PALETTE.shirt} />
          <Ellipse
            cx={NECKLINE.cx}
            cy={NECKLINE.cy}
            rx={NECKLINE.rx}
            ry={NECKLINE.ry}
            fill={PALETTE.skinShade}
          />
          <Ellipse cx={HEAD.cx} cy={HEAD.cy} rx={HEAD.rx} ry={HEAD.ry} fill={PALETTE.skin} />
          <Path d={hair.front} fill={hairColor} />
        </Svg>
      </View>
    </View>
  );
});

/** One soft sound ripple drifting outward from behind the head while the AI speaks. */
function Ripple({
  offset,
  clock,
  visibility,
  frame,
}: {
  offset: number;
  clock: SharedValue<number>;
  visibility: SharedValue<number>;
  frame: { width: number; height: number; left: number; top: number };
}) {
  const style = useAnimatedStyle(() => {
    const wave = ripple(clock.value, offset);
    return {
      opacity: visibility.value * wave.opacity,
      transform: [{ scale: wave.scale }],
    };
  });
  return <Animated.View style={[styles.disc, styles.ripple, frame, style]} />;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.canvas,
    pointerEvents: "none",
  },
  disc: {
    position: "absolute",
    borderRadius: radii.pill,
  },
  ripple: {
    backgroundColor: colors.brandHalo,
  },
});
