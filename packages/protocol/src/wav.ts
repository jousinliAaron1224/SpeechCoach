const WAV_HEADER_BYTES = 44;

/**
 * Wraps raw 16-bit signed little-endian mono PCM bytes in a standard 44-byte RIFF WAV header.
 */
export function encodePcm16MonoWav(pcmBytes: Uint8Array, sampleRateHz: number): Uint8Array {
  const evenLength = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  const totalLength = WAV_HEADER_BYTES + evenLength;
  const output = new Uint8Array(totalLength);
  const view = new DataView(output.buffer);

  writeAscii(output, 0, "RIFF");
  view.setUint32(4, 36 + evenLength, true);
  writeAscii(output, 8, "WAVE");
  writeAscii(output, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (Mono)
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * 2, true); // ByteRate = SampleRate * NumChannels * BytesPerSample
  view.setUint16(32, 2, true); // BlockAlign = NumChannels * BytesPerSample
  view.setUint16(34, 16, true); // BitsPerSample = 16
  writeAscii(output, 36, "data");
  view.setUint32(40, evenLength, true);

  output.set(pcmBytes.subarray(0, evenLength), WAV_HEADER_BYTES);
  return output;
}

/**
 * Strips a leading RIFF/WAVE header (standard 44-byte or extended with extra chunks
 * such as LIST/JUNK/fact) if a TTS provider includes one on a PCM/LINEAR16 chunk.
 */
export function stripWavHeaderIfPresent(bytes: Uint8Array): Uint8Array {
  if (
    bytes.byteLength < WAV_HEADER_BYTES ||
    bytes[0] !== 0x52 || // 'R'
    bytes[1] !== 0x49 || // 'I'
    bytes[2] !== 0x46 || // 'F'
    bytes[3] !== 0x46 || // 'F'
    bytes[8] !== 0x57 || // 'W'
    bytes[9] !== 0x41 || // 'A'
    bytes[10] !== 0x56 || // 'V'
    bytes[11] !== 0x45 // 'E'
  ) {
    return bytes;
  }

  // Walk RIFF subchunks starting after "RIFF" + size(4) + "WAVE" (offset 12)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const isDataChunk =
      bytes[offset] === 0x64 && // 'd'
      bytes[offset + 1] === 0x61 && // 'a'
      bytes[offset + 2] === 0x74 && // 't'
      bytes[offset + 3] === 0x61; // 'a'
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;

    if (isDataChunk) {
      // Streaming WAV headers often set dataSize to 0 or 0xFFFFFFFF; clamp to available bytes.
      if (
        chunkSize > 0 &&
        chunkSize < 0xffffffff &&
        payloadOffset + chunkSize <= bytes.byteLength
      ) {
        return bytes.subarray(payloadOffset, payloadOffset + chunkSize);
      }
      return bytes.subarray(payloadOffset);
    }

    // RIFF subchunks are word-aligned (padded to an even byte boundary)
    const paddedSize = chunkSize + (chunkSize % 2);
    if (paddedSize < 0 || payloadOffset + paddedSize > bytes.byteLength) {
      break;
    }
    offset = payloadOffset + paddedSize;
  }

  return bytes.subarray(WAV_HEADER_BYTES);
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    target[offset + i] = text.charCodeAt(i);
  }
}
