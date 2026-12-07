/**
 * Pure geometry, sizing and motion rules for the voice-only avatar.
 * Kept free of React Native imports so the rules can be unit tested; the motion
 * curves are worklets because the avatar's animated styles call them on the UI thread.
 *
 * The bust is drawn in a fixed 200 x 220 box and scaled to the screen. It has no face:
 * a flat head, hair, neck and shoulders only.
 */

export type AvatarGender = "female" | "male";
export type AvatarPhase = "idle" | "recording" | "processing" | "playing";

/** The drawing box every bust shape is written in. */
export const AVATAR_VIEWBOX = { width: 200, height: 220 } as const;
/** Height of the bust for each point of width. */
export const AVATAR_ASPECT = AVATAR_VIEWBOX.height / AVATAR_VIEWBOX.width;

/** The head, a slightly tall oval. */
export const HEAD = { cx: 100, cy: 92, rx: 44, ry: 48 } as const;
/** The neck, a rounded column tucked under the head and into the collar. */
export const NECK = { x: 84, y: 118, width: 32, height: 44, radius: 12 } as const;
/** A soft round neckline cut into the shirt, in the neck's tone. */
export const NECKLINE = { cx: 100, cy: 158, rx: 18, ry: 10 } as const;
/** Shoulders and chest: a wide pill cut off by the bottom of the box. */
export const SHOULDERS_PATH =
  "M22 220 V200 C22 176 44 160 74 158 H126 C156 160 178 176 178 200 V220 Z";

/**
 * Where the head turns and bobs from: the top of the neck, so the head rocks on it
 * like a real one instead of spinning around its own middle.
 */
export const HEAD_PIVOT = { x: 100, y: 138 } as const;
/** Centre of the halo and the sound ripples: just behind the head. */
export const HALO_CENTRE = { x: 100, y: 100 } as const;
/** Halo diameter, as a share of the bust width. */
export const HALO_WIDTH_SHARE = 1;

interface HairShapes {
  /** Drawn behind the shoulders and neck (long hair), or absent. */
  readonly back: string | null;
  /** Drawn over the head: the crown and fringe. */
  readonly front: string;
}

/**
 * The only difference between the two characters is the hair silhouette: long hair
 * that frames the head and rests on the shoulders, or a short cut with a swept fringe.
 */
export const HAIR: Record<AvatarGender, HairShapes> = {
  female: {
    back:
      "M40 100 C40 52 68 30 100 30 C132 30 160 52 160 100 V158 " +
      "C160 170 154 178 142 178 H58 C46 178 40 170 40 158 Z",
    front:
      "M50 100 C46 58 70 38 100 38 C130 38 154 58 150 100 " +
      "C149 103 146 103 145 100 C143 86 138 74 128 64 " +
      "C120 70 110 72 102 62 C92 74 74 78 62 78 " +
      "C58 86 56 94 55 100 C54 103 51 103 50 100 Z",
  },
  male: {
    back: null,
    front:
      "M54 98 C46 60 68 34 102 34 C134 34 154 58 146 96 " +
      "C144 98 141 97 140 94 C138 82 134 74 126 70 " +
      "C110 76 84 74 68 66 C63 74 60 84 60 96 " +
      "C59 99 55 100 54 98 Z",
  },
};

/** Share of the window width the bust takes on a phone. */
const WIDTH_SHARE = 0.55;
/** The bust never grows past this on tablets and the web. */
export const AVATAR_MAX_WIDTH = 280;
/**
 * Share of the free height the bust may fill, so the halo and ripples around it
 * keep clear of the floating bars.
 */
const HEIGHT_SHARE = 0.6;

/** Bust width in points for the free area between the floating bars. */
export function avatarWidth(input: {
  windowWidth: number;
  windowHeight: number;
  topPadding: number;
  bottomPadding: number;
}): number {
  const freeHeight = Math.max(
    0,
    input.windowHeight - input.topPadding - input.bottomPadding,
  );
  const byWidth = input.windowWidth * WIDTH_SHARE;
  const byHeight = (freeHeight * HEIGHT_SHARE) / AVATAR_ASPECT;
  return Math.max(0, Math.floor(Math.min(byWidth, byHeight, AVATAR_MAX_WIDTH)));
}

/**
 * How strongly each motion runs in a phase, from 0 (off) to 1 (full). The component
 * springs between these so one state melts into the next.
 */
export interface MotionWeights {
  /** Very slow rise and fall of the whole bust. */
  breathe: number;
  /** Speech-like bob of the head, with the halo pulsing along. */
  talk: number;
  /** Slow thoughtful rocking of the head. */
  sway: number;
  /** Leaning in and tilting the head toward the user, then holding still. */
  lean: number;
}

const PHASE_WEIGHTS: Record<AvatarPhase, MotionWeights> = {
  idle: { breathe: 1, talk: 0, sway: 0, lean: 0 },
  recording: { breathe: 0, talk: 0, sway: 0, lean: 1 },
  processing: { breathe: 0.4, talk: 0, sway: 1, lean: 0 },
  playing: { breathe: 0.3, talk: 1, sway: 0, lean: 0 },
};

export function motionWeightsFor(phase: AvatarPhase): MotionWeights {
  return PHASE_WEIGHTS[phase];
}

/** Motion sizes, as shares of the bust width (or degrees), so every screen size matches. */
export const MOTION = {
  /** Breathing rise of the whole bust. */
  breatheRise: 0.012,
  /** Height of the strongest speech bob. */
  talkRise: 0.022,
  /** Head rock while talking, in degrees. */
  talkTiltDeg: 1.4,
  /** Period of the talking head rock; deliberately out of step with the beats. */
  talkTiltPeriodMs: 2300,
  /** Head rock while thinking, in degrees. */
  swayDeg: 3.5,
  /** Small side drift of the head while thinking. */
  swayDrift: 0.006,
  swayPeriodMs: 5200,
  /** Head tilt while listening, in degrees. */
  leanTiltDeg: -5,
  /** The listening bust comes this much closer (scale). */
  leanScale: 0.035,
  /** The listening head dips toward the user. */
  leanDrop: 0.01,
  /** Halo swell at the strongest speech beat. */
  haloTalkSwell: 0.04,
  /** One sound ripple's trip from the halo edge outward. */
  ripplePeriodMs: 2800,
  rippleStartScale: 0.92,
  rippleEndScale: 1.32,
} as const;

/**
 * One syllable-like beat of the talking bob: how long it lasts and how high it lifts
 * the head (0 is a pause). Uneven lengths and heights, with short pauses between
 * phrases, so the loop reads as speech rather than a metronome.
 */
export interface SpeechBeat {
  readonly ms: number;
  readonly lift: number;
}

export const SPEECH_BEATS: readonly SpeechBeat[] = [
  { ms: 230, lift: 0.9 },
  { ms: 170, lift: 0.5 },
  { ms: 260, lift: 0.75 },
  { ms: 150, lift: 0.35 },
  { ms: 310, lift: 1 },
  { ms: 380, lift: 0 },
  { ms: 190, lift: 0.6 },
  { ms: 240, lift: 0.85 },
  { ms: 160, lift: 0.4 },
  { ms: 210, lift: 0.7 },
  { ms: 290, lift: 0.95 },
  { ms: 170, lift: 0.45 },
  { ms: 460, lift: 0 },
  { ms: 220, lift: 0.8 },
  { ms: 180, lift: 0.55 },
  { ms: 330, lift: 0.9 },
  { ms: 300, lift: 0 },
];

export const SPEECH_CYCLE_MS = SPEECH_BEATS.reduce((sum, beat) => sum + beat.ms, 0);

/**
 * Speech bob at a moment, 0 to 1. Each beat is a smooth hump (sin squared) that
 * starts and ends at rest with no jolt, so beats join seamlessly.
 */
export function speechBob(timeMs: number): number {
  "worklet";
  let t = timeMs % SPEECH_CYCLE_MS;
  if (t < 0) t += SPEECH_CYCLE_MS;
  for (let index = 0; index < SPEECH_BEATS.length; index += 1) {
    const beat = SPEECH_BEATS[index]!;
    if (t < beat.ms) {
      const hump = Math.sin((Math.PI * t) / beat.ms);
      return beat.lift * hump * hump;
    }
    t -= beat.ms;
  }
  return 0;
}

/** A slow, even breath, 0 (out) to 1 (in) and back over one period. */
export function breath(timeMs: number, periodMs: number): number {
  "worklet";
  return 0.5 - 0.5 * Math.cos((2 * Math.PI * timeMs) / periodMs);
}

/** A smooth swing from -1 to 1 and back over one period. */
export function swing(timeMs: number, periodMs: number): number {
  "worklet";
  return Math.sin((2 * Math.PI * timeMs) / periodMs);
}

/**
 * One sound ripple at a moment: how far it has travelled (scale) and how visible it
 * still is. `offset` (0 to 1) staggers ripples along the same loop.
 */
export function ripple(
  timeMs: number,
  offset: number,
): { scale: number; opacity: number } {
  "worklet";
  const raw = timeMs / MOTION.ripplePeriodMs + offset;
  const progress = raw - Math.floor(raw);
  const fade = 1 - progress;
  // Fade in over the first tenth so a ripple never pops into view.
  const appear = Math.min(1, progress * 10);
  return {
    scale:
      MOTION.rippleStartScale +
      (MOTION.rippleEndScale - MOTION.rippleStartScale) * progress,
    opacity: appear * fade * fade,
  };
}

/**
 * Distance in points from the centre of a bust layer `width` wide to the head pivot.
 * The head turns around the pivot by translating there, rotating and translating
 * back, which every platform (the web included) handles the same way.
 */
export function headPivotOffset(width: number): { x: number; y: number } {
  const scale = width / AVATAR_VIEWBOX.width;
  return {
    x: (HEAD_PIVOT.x - AVATAR_VIEWBOX.width / 2) * scale,
    y: (HEAD_PIVOT.y - AVATAR_VIEWBOX.height / 2) * scale,
  };
}

/**
 * Mixes two `#RRGGBB` colours: `amount` 0 gives `from`, 1 gives `to`. Used to derive
 * the avatar's opaque tones from the theme's tokens without adding new ones.
 */
export function mixHex(from: string, to: string, amount: number): string {
  const a = parseHex(from);
  const b = parseHex(to);
  const t = Math.min(1, Math.max(0, amount));
  const channel = (index: number) =>
    Math.round(a[index]! + (b[index]! - a[index]!) * t);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

function parseHex(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) throw new Error(`Expected a #RRGGBB colour, got ${hex}`);
  const value = parseInt(match[1]!, 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** Screen-reader description of what the character is doing (no visible text). */
export const AVATAR_ACCESSIBILITY_LABELS: Record<AvatarPhase, string> = {
  idle: "AI 夥伴正在等你開口",
  recording: "AI 夥伴正在聆聽",
  processing: "AI 夥伴正在思考",
  playing: "AI 夥伴正在說話",
};
