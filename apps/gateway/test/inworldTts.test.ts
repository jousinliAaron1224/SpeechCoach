import { afterEach, describe, expect, it, vi } from "vitest";
import { encodePcm16MonoWav, stripWavHeaderIfPresent } from "@speechcoach/protocol";
import {
  createInworldRealtimeTtsProvider,
  decodeInworldNdjsonLine,
} from "../src/providers/inworldTts.js";

describe("Inworld TTS streaming & WAV header stripping", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requests headerless PCM encoding and strips any per-chunk WAV headers defensively", async () => {
    const pcm1 = new Uint8Array([10, 0, 20, 0, 30, 0, 40, 0]);
    const pcm2 = new Uint8Array([50, 0, 60, 0, 70, 0, 80, 0]);
    const pcm3 = new Uint8Array([90, 0, 100, 0, 110, 0, 120, 0]);

    // Simulate a response where EVERY chunk carries a 44-byte RIFF/WAVE header
    const wav1 = encodePcm16MonoWav(pcm1, 24_000);
    const wav2 = encodePcm16MonoWav(pcm2, 24_000);
    const wav3 = encodePcm16MonoWav(pcm3, 24_000);

    const ndjson = [
      JSON.stringify({ result: { audioContent: Buffer.from(wav1).toString("base64") } }),
      JSON.stringify({ result: { audioContent: Buffer.from(wav2).toString("base64") } }),
      JSON.stringify({ result: { audioContent: Buffer.from(wav3).toString("base64") } }),
    ].join("\n");

    let capturedBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(ndjson));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }),
    );

    const provider = createInworldRealtimeTtsProvider({
      apiKey: "test-key",
      sampleRateHz: 24_000,
    });

    const received: Uint8Array[] = [];
    for await (const chunk of provider.synthesizeStream({
      text: "Hello there.",
      signal: new AbortController().signal,
    })) {
      received.push(chunk.pcmBytes);
    }

    expect(capturedBody).toMatchObject({
      audioConfig: {
        audioEncoding: "PCM",
        sampleRateHertz: 24_000,
      },
    });
    expect(received).toHaveLength(3);
    expect(Array.from(received[0]!)).toEqual(Array.from(pcm1));
    expect(Array.from(received[1]!)).toEqual(Array.from(pcm2));
    expect(Array.from(received[2]!)).toEqual(Array.from(pcm3));
  });

  it("strips extended WAV headers containing extra subchunks (e.g. JUNK/LIST) before data", () => {
    const pcm = new Uint8Array([1, 2, 3, 4, 5, 6]);
    // Build RIFF + WAVE + JUNK(8 bytes) + fmt (16 bytes) + data(6 bytes)
    const junkPayload = new Uint8Array(8);
    const fmtPayload = new Uint8Array(16);
    const totalLength = 12 + (8 + junkPayload.length) + (8 + fmtPayload.length) + (8 + pcm.length);
    const extendedWav = new Uint8Array(totalLength);
    const view = new DataView(extendedWav.buffer);
    const writeAscii = (offset: number, s: string) => {
      for (let i = 0; i < s.length; i += 1) {
        extendedWav[offset + i] = s.charCodeAt(i);
      }
    };

    writeAscii(0, "RIFF");
    view.setUint32(4, totalLength - 8, true);
    writeAscii(8, "WAVE");

    let offset = 12;
    writeAscii(offset, "JUNK");
    view.setUint32(offset + 4, junkPayload.length, true);
    offset += 8 + junkPayload.length;

    writeAscii(offset, "fmt ");
    view.setUint32(offset + 4, fmtPayload.length, true);
    offset += 8 + fmtPayload.length;

    writeAscii(offset, "data");
    view.setUint32(offset + 4, pcm.length, true);
    extendedWav.set(pcm, offset + 8);

    const stripped = stripWavHeaderIfPresent(extendedWav);
    expect(Array.from(stripped)).toEqual(Array.from(pcm));
  });

  it("preserves 16-bit sample alignment when odd byte counts span across raw PCM chunks", () => {
    const line1 = JSON.stringify({
      result: { audioContent: Buffer.from([1, 2, 3]).toString("base64") },
    });
    const line2 = JSON.stringify({
      result: { audioContent: Buffer.from([4, 5, 6]).toString("base64") },
    });

    const first = decodeInworldNdjsonLine(line1, null);
    expect(first).not.toBeNull();
    expect(Array.from(first!.pcmBytes)).toEqual([1, 2]);
    expect(first!.nextOddByte).toBe(3);

    const second = decodeInworldNdjsonLine(line2, first!.nextOddByte);
    expect(second).not.toBeNull();
    expect(Array.from(second!.pcmBytes)).toEqual([3, 4, 5, 6]);
    expect(second!.nextOddByte).toBeNull();
  });
});
