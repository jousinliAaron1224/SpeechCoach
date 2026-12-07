/**
 * The voice-only conversation stage: a faceless, flat head-and-shoulders character
 * centred between the floating top bar and the voice dock, with no text at all.
 *
 * The character shows the turn without words:
 * - idle: very slow breathing;
 * - recording: leans in and tilts its head toward the user, then holds still;
 * - processing: a slow, thoughtful rocking of the head;
 * - playing: a soft, uneven speech-like bob with the halo swelling on each beat and
 *   sound ripples drifting outward.
 * Under Reduce Motion nothing moves; only the halo's opacity softly pulses while the
 * AI speaks, and its colour still follows the turn.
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
import type { ConversationPhase } from "../../session/createConversationController";
import { colors, effects, radii, springs } from "../theme";
import {
  AVATAR_ACCESSIBILITY_LABELS,
  AVATAR_ASPECT,
  AVATAR_VIEWBOX,
  HAIR,
  HALO_CENTRE,
  HALO_WIDTH_SHARE,
  HEAD,
  MOTION,
  NECK,
  NECKLINE,
  SHOULDERS_PATH,
  avatarWidth,
  breath,
  headPivotOffset,
  mixHex,
  motionWeightsFor,
  ripple,
  speechBob,
  swing,
  type AvatarGender,
} from "./avatarModel";

export interface AvatarStageProps {
  /** Gender of the AI voice; only the hair silhouette changes. */
  gender: AvatarGender;
  phase: ConversationPhase;
  /** Space covered by the floating top bar. */
  topPadding: number;
  /** Space covered by the floating voice dock. */
  bottomPadding: number;
}

/**
 * Three warm, flat tones derived from the theme (no new tokens): forest-green hair,
 * a light warm-sand skin (canvas mixed with warm gold) with a deeper shade for the
 * neck, and a soft sage top (canvas mixed with the brand green).
 */
const PALETTE = {
  hair: colors.brandPrimary,
  skin: mixHex(colors.canvas, colors.accentWarmGold, 0.34),
  skinShade: mixHex(colors.canvas, colors.accentWarmGold, 0.46),
  shirt: mixHex(colors.canvas, colors.brandPrimary, 0.4),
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
  // How strongly each motion runs right now, 0 to 1 (see motionWeightsFor).
  const breathe = useSharedValue(0);
  const talk = useSharedValue(0);
  const sway = useSharedValue(0);
  const lean = useSharedValue(0);
  const haloColor = useSharedValue<string>(HALO_COLORS[phase]);
  const haloOpacity = useSharedValue(1);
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
    frameCallback.setActive(!reduceMotion);
  }, [frameCallback, reduceMotion]);

  // Movement: spring each motion's strength toward the new turn's, so states melt
  // into each other. Under Reduce Motion everything rests at zero.
  useEffect(() => {
    const weights = motionWeightsFor(phase);
    const targets: [SharedValue<number>, number][] = [
      [breathe, weights.breathe],
      [talk, weights.talk],
      [sway, weights.sway],
      [lean, weights.lean],
    ];
    for (const [value, target] of targets) {
      value.value = reduceMotion ? 0 : withSpring(target, springs.gentle);
    }
  }, [phase, reduceMotion, breathe, talk, sway, lean]);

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

  const haloSize = width * HALO_WIDTH_SHARE;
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
      talk.value * MOTION.haloTalkSwell * speechBob(t) +
      breathe.value * HALO_BREATH_SWELL * breath(t, effects.breathingMs);
    return {
      backgroundColor: haloColor.value,
      opacity: haloOpacity.value,
      transform: [{ scale: 1 + swell }],
    };
  });

  const bodyStyle = useAnimatedStyle(() => {
    const rise =
      breathe.value * MOTION.breatheRise * width * breath(clock.value, effects.breathingMs);
    return {
      transform: [
        { translateY: -rise },
        { scale: 1 + lean.value * MOTION.leanScale },
      ],
    };
  });

  const pivot = headPivotOffset(width);
  const headStyle = useAnimatedStyle(() => {
    const t = clock.value;
    const bob = talk.value * speechBob(t);
    const rocking = swing(t, MOTION.swayPeriodMs);
    const lift = -bob * MOTION.talkRise * width + lean.value * MOTION.leanDrop * width;
    const drift = sway.value * MOTION.swayDrift * width * rocking;
    const tilt =
      talk.value * MOTION.talkTiltDeg * swing(t, MOTION.talkTiltPeriodMs) +
      sway.value * MOTION.swayDeg * rocking +
      lean.value * MOTION.leanTiltDeg;
    // Rotate around the top of the neck: move there, turn, move back.
    return {
      transform: [
        { translateX: pivot.x + drift },
        { translateY: pivot.y + lift },
        { rotate: `${tilt}deg` },
        { translateX: -pivot.x },
        { translateY: -pivot.y },
      ],
    };
  });

  const hair = HAIR[gender];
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

        <Animated.View style={[StyleSheet.absoluteFill, bodyStyle]}>
          {hair.back ? (
            <Animated.View style={[StyleSheet.absoluteFill, headStyle]}>
              <Svg width={width} height={height} viewBox={VIEWBOX}>
                <Path d={hair.back} fill={PALETTE.hair} />
              </Svg>
            </Animated.View>
          ) : null}

          <Svg style={StyleSheet.absoluteFill} width={width} height={height} viewBox={VIEWBOX}>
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
          </Svg>

          <Animated.View style={[StyleSheet.absoluteFill, headStyle]}>
            <Svg width={width} height={height} viewBox={VIEWBOX}>
              <Ellipse cx={HEAD.cx} cy={HEAD.cy} rx={HEAD.rx} ry={HEAD.ry} fill={PALETTE.skin} />
              <Path d={hair.front} fill={PALETTE.hair} />
            </Svg>
          </Animated.View>
        </Animated.View>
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
