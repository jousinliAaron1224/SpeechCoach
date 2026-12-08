/**
 * SpeechCoach design tokens ("Warm Editorial Calm").
 * Source of truth: UI_UX_DESIGN_RESEARCH.md section 3 and SPEC.md section 8.
 * Components take every colour, size and spring from here; no raw hex values elsewhere.
 */
import { Platform, type TextStyle } from "react-native";

export const colors = {
  // Canvas and tonal surface ladder (replaces 1px borders and drop shadows).
  canvas: "#F8F6F1",
  containerLowest: "#FFFFFF",
  containerLow: "#F2EFE8",
  containerHigh: "#EAE6DC",
  glassOverlay: "rgba(248, 246, 241, 0.82)",
  /** Fully transparent canvas, for gradients that feather into the canvas. */
  canvasTransparent: "rgba(248, 246, 241, 0)",

  // Ink (all verified WCAG AA on the surfaces above).
  inkPrimary: "#1A2421",
  inkSecondary: "#56635F",
  /** Auxiliary labels only; never body copy. */
  inkTertiary: "#74817C",
  onBrand: "#FFFFFF",

  // Brand and voice states.
  brandPrimary: "#1E4D42",
  brandSoft: "#E4F0EB",
  voiceListening: "#C95B3C",
  voiceListeningHalo: "rgba(201, 91, 60, 0.18)",
  voiceThinking: "#3B6E8C",
  voiceThinkingSoft: "rgba(59, 110, 140, 0.14)",
  brandHalo: "rgba(30, 77, 66, 0.14)",
  accentWarmGold: "#C4842D",
  accentWarmGoldSoft: "#FDF4E7",

  // Voice-only character: flat tones, no outlines.
  /** Golden blonde, for the female voices. */
  avatarHairBlonde: "#C9963F",
  /** Warm brown, for the male voices. */
  avatarHairBrown: "#6B4630",
  avatarSkin: "#E6CFAE",
  avatarSkinShade: "#E0C297",
  avatarShirt: "#A1B2AB",

  hairline: "rgba(26, 36, 33, 0.08)",
  /** Only while the finger is inside the swipe-to-cancel zone. */
  danger: "#B83B2A",
  dangerSoft: "rgba(184, 59, 42, 0.12)",
  scrim: "rgba(26, 36, 33, 0.28)",
} as const;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
  xxxl: 40,
} as const;

export const radii = {
  sm: 10,
  md: 16,
  /** Chat bubbles. */
  bubble: 22,
  /** Bottom sheets (top corners). */
  sheet: 28,
  pill: 999,
} as const;

export const sizes = {
  /** Central round microphone button. */
  micButton: 76,
  /** Minimum touch target (Apple HIG 44pt, Android 48dp). */
  minTouchTarget: Platform.OS === "android" ? 48 : 44,
  /** Visual size of small secondary controls; pad with hitSlop up to minTouchTarget. */
  smallControl: 34,
  /** Finger travel to the left that cancels a recording. */
  swipeCancelDistance: 72,
  /** Finger travel upward that locks a recording hands-free. */
  swipeLockDistance: 56,
  /** Widest a bottom sheet grows on tablets and the web. */
  sheetMaxWidth: 640,
} as const;

/** Icon sizes; pick the step that matches the text or control the icon sits with. */
export const iconSizes = {
  xs: 14,
  sm: 16,
  md: 18,
  lg: 20,
  xl: 22,
  xxl: 28,
  /** Glyph inside the round microphone button. */
  mic: 32,
} as const;

/** Opacity feedback shared by every pressable surface. */
export const opacities = {
  pressed: 0.72,
  disabled: 0.5,
} as const;

/**
 * Bilingual type scale: English learning text is the visual lead (17/25),
 * Traditional Chinese interface copy and translations sit at 13 to 15pt.
 */
export const typography = {
  /** English conversation text in bubbles. */
  englishBody: { fontSize: 17, lineHeight: 25, letterSpacing: 0.1 },
  englishBodyStrong: {
    fontSize: 17,
    lineHeight: 25,
    letterSpacing: 0.1,
    fontWeight: "600",
  },
  /** Chinese translations, notes and helper copy. */
  chineseBody: { fontSize: 15, lineHeight: 23, letterSpacing: 0 },
  chineseSmall: { fontSize: 13, lineHeight: 20, letterSpacing: 0 },
  /** Screen and sheet titles. */
  title: { fontSize: 20, lineHeight: 28, letterSpacing: 0, fontWeight: "700" },
  heading: { fontSize: 17, lineHeight: 24, letterSpacing: 0, fontWeight: "600" },
  /** Buttons and chips. */
  label: { fontSize: 15, lineHeight: 20, letterSpacing: 0, fontWeight: "600" },
  labelSmall: { fontSize: 13, lineHeight: 18, letterSpacing: 0, fontWeight: "600" },
  /** Timers and counters. */
  numeric: {
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ["tabular-nums"],
  },
} as const satisfies Record<string, TextStyle>;

/** Spatial springs (movement, scale, expansion): a slight, natural bounce. */
export const springs = {
  /** Button feedback, bubble action row expansion. */
  snappy: { stiffness: 420, damping: 32, mass: 0.9 },
  /** Rescue sheet slide, card transitions. */
  gentle: { stiffness: 260, damping: 28, mass: 1.0 },
  /** Microphone expansion and lock transition. */
  voiceMic: { stiffness: 320, damping: 24, mass: 0.85 },
} as const;

/** Effect timings (colour, opacity): never bounce. Use with `withTiming`. */
export const effects = {
  fastMs: 180,
  calmMs: 280,
  /** Idle breathing halo period. */
  breathingMs: 3200,
} as const;

/** Soft elevation for floating controls; surfaces otherwise separate by tone, not shadow. */
export const elevation = {
  floating: {
    shadowColor: "#1A2421",
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
} as const;

/** Extends a small control's touch area to the minimum target size. */
export function hitSlopFor(visualSize: number): number {
  return Math.max(0, Math.ceil((sizes.minTouchTarget - visualSize) / 2));
}
