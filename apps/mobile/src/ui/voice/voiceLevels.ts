/**
 * Pure maths that turns the live microphone loudness into the waveform bars.
 *
 * The bars show a short history of the level, newest in the centre and older samples
 * rippling outward on both sides, so one loudness number still reads as moving sound
 * rather than seven bars rising and falling in step.
 *
 * Worklet-safe and free of React Native imports, like voiceGestureZones.
 */

export const WAVEFORM_BAR_COUNT = 7;

/** Samples kept: the centre bar plus one per step outward. */
export const LEVEL_HISTORY_LENGTH = Math.ceil(WAVEFORM_BAR_COUNT / 2);

/** How much each step away from the centre lowers a bar, for a soft tapered outline. */
const OUTWARD_TAPER = 0.14;

/** Loudness as a safe 0..1 number; anything unusable counts as silence. */
export function clampLevel(level: number): number {
  "worklet";
  if (!(level > 0)) return 0;
  return level > 1 ? 1 : level;
}

export function emptyLevelHistory(): number[] {
  return new Array<number>(LEVEL_HISTORY_LENGTH).fill(0);
}

/** Adds the newest level at the front and drops the oldest. Does not mutate. */
export function pushLevel(history: readonly number[], level: number): number[] {
  const next = [clampLevel(level)];
  for (let i = 0; i < LEVEL_HISTORY_LENGTH - 1; i += 1) {
    next.push(history[i] ?? 0);
  }
  return next;
}

/** Height of one bar as 0..1, mirrored around the centre bar. */
export function barLevel(
  history: readonly number[],
  barIndex: number,
  barCount: number,
): number {
  "worklet";
  const stepsFromCentre = Math.round(Math.abs(barIndex - (barCount - 1) / 2));
  const sample = history[stepsFromCentre] ?? 0;
  const taper = Math.max(0, 1 - OUTWARD_TAPER * stepsFromCentre);
  return clampLevel(sample) * taper;
}
