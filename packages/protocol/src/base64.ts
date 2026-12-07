const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const BASE64_LOOKUP = (() => {
  const table = new Int16Array(256).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

export function bytesToBase64(bytes: Uint8Array): string {
  let output = "";
  const len = bytes.byteLength;
  let i = 0;

  while (i + 2 < len) {
    const triplet = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    output +=
      BASE64_ALPHABET[(triplet >> 18) & 63]! +
      BASE64_ALPHABET[(triplet >> 12) & 63]! +
      BASE64_ALPHABET[(triplet >> 6) & 63]! +
      BASE64_ALPHABET[triplet & 63]!;
    i += 3;
  }

  const remaining = len - i;
  if (remaining === 1) {
    const val = bytes[i]! << 16;
    output +=
      BASE64_ALPHABET[(val >> 18) & 63]! +
      BASE64_ALPHABET[(val >> 12) & 63]! +
      "==";
  } else if (remaining === 2) {
    const val = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    output +=
      BASE64_ALPHABET[(val >> 18) & 63]! +
      BASE64_ALPHABET[(val >> 12) & 63]! +
      BASE64_ALPHABET[(val >> 6) & 63]! +
      "=";
  }

  return output;
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[\r\n\s]/g, "");
  if (clean.length === 0) return new Uint8Array(0);

  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const outputLength = Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  const output = new Uint8Array(outputLength);

  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_LOOKUP[clean.charCodeAt(i) & 255] ?? 0;
    const c1 = BASE64_LOOKUP[clean.charCodeAt(i + 1) & 255] ?? 0;
    const c2 =
      clean[i + 2] === "=" ? 0 : (BASE64_LOOKUP[clean.charCodeAt(i + 2) & 255] ?? 0);
    const c3 =
      clean[i + 3] === "=" ? 0 : (BASE64_LOOKUP[clean.charCodeAt(i + 3) & 255] ?? 0);

    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIdx < outputLength) output[outIdx++] = (triplet >> 16) & 255;
    if (outIdx < outputLength) output[outIdx++] = (triplet >> 8) & 255;
    if (outIdx < outputLength) output[outIdx++] = triplet & 255;
  }

  return output;
}
