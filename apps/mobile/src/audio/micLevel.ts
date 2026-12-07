/**
 * Turns raw microphone audio into a single "how loud is the user right now" number for
 * the voice halo and waveform. Pure functions, so the mapping can be tested without a device.
 *
 * Loudness is measured as RMS and placed on a decibel scale because hearing is
 * logarithmic: on a linear scale normal speech would barely move the halo while a
 * cough would pin it.
 */

/** Room hiss and breathing sit below this; it maps to level 0. */
export const MIC_LEVEL_FLOOR_DB = -55;
/** A raised voice close to the phone; it maps to level 1. */
export const MIC_LEVEL_CEILING_DB = -5;

const PCM16_FULL_SCALE = 32_768;

/**
 * RMS loudness of 16-bit little-endian mono PCM in decibels relative to full scale
 * (0 = as loud as the format allows, more negative = quieter).
 * Returns -Infinity for digital silence or when there is no whole sample.
 */
export function pcm16RmsDecibels(pcmBytes: Uint8Array): number {
  const sampleCount = pcmBytes.byteLength >> 1;
  if (sampleCount === 0) return Number.NEGATIVE_INFINITY;

  let sumOfSquares = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const unsigned = pcmBytes[i * 2]! | (pcmBytes[i * 2 + 1]! << 8);
    const sample = unsigned >= PCM16_FULL_SCALE ? unsigned - 65_536 : unsigned;
    sumOfSquares += sample * sample;
  }
  if (sumOfSquares === 0) return Number.NEGATIVE_INFINITY;

  const rms = Math.sqrt(sumOfSquares / sampleCount) / PCM16_FULL_SCALE;
  return 20 * Math.log10(rms);
}

/**
 * Maps a loudness in decibels (relative to full scale) onto 0..1, evenly per decibel.
 * With the floor and ceiling above, normal speech lands around 0.4 to 0.8.
 */
export function decibelsToMicLevel(decibels: number): number {
  if (Number.isNaN(decibels)) return 0;
  const level =
    (decibels - MIC_LEVEL_FLOOR_DB) / (MIC_LEVEL_CEILING_DB - MIC_LEVEL_FLOOR_DB);
  return Math.min(1, Math.max(0, level));
}

/** Microphone level (0 = silence, 1 = loud) of one buffer of 16-bit little-endian mono PCM. */
export function pcm16MicLevel(pcmBytes: Uint8Array): number {
  return decibelsToMicLevel(pcm16RmsDecibels(pcmBytes));
}
