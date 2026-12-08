const SENTENCE_END_PUNCTUATION = new Set([".", "!", "?", ";", "。", "！", "？", "；"]);
const CLAUSE_PUNCTUATION = new Set([",", "，"]);
// Only split on commas for long opening clauses so short sentences stay intact
// for smooth Inworld TTS-2-Flash prosody (each flush is synthesized independently).
const MIN_CLAUSE_SPLIT_LENGTH = 60;

export class SentenceChunker {
  private buffer = "";
  private hasEmittedChunk = false;

  push(delta: string): string[] {
    this.buffer += delta;
    const chunks: string[] = [];

    let scanIndex = 0;
    while (scanIndex < this.buffer.length) {
      const char = this.buffer[scanIndex]!;
      const nextChar = this.buffer[scanIndex + 1];

      if (SENTENCE_END_PUNCTUATION.has(char)) {
        // Avoid splitting decimal numbers like "1.5" or abbreviations mid-token when followed immediately by alphanumerics
        const isMidTokenDot =
          char === "." && nextChar !== undefined && /[0-9A-Za-z]/.test(nextChar);
        if (!isMidTokenDot && (nextChar === undefined || /\s/.test(nextChar) || SENTENCE_END_PUNCTUATION.has(nextChar))) {
          // Consume consecutive terminal punctuation (e.g. "?!" or "...")
          let endIndex = scanIndex + 1;
          while (
            endIndex < this.buffer.length &&
            SENTENCE_END_PUNCTUATION.has(this.buffer[endIndex]!)
          ) {
            endIndex += 1;
          }
          // Wait if we're at the exact end of buffer and might still receive trailing punctuation/digits (unless whitespace already arrived)
          if (char === "." && endIndex === this.buffer.length) {
            break;
          }
          const extracted = this.buffer.slice(0, endIndex).trim();
          this.buffer = this.buffer.slice(endIndex).trimStart();
          scanIndex = 0;
          if (extracted.length > 0) {
            this.hasEmittedChunk = true;
            chunks.push(extracted);
          }
          continue;
        }
      } else if (
        !this.hasEmittedChunk &&
        CLAUSE_PUNCTUATION.has(char) &&
        scanIndex + 1 >= MIN_CLAUSE_SPLIT_LENGTH &&
        nextChar !== undefined &&
        /\s/.test(nextChar)
      ) {
        const extracted = this.buffer.slice(0, scanIndex + 1).trim();
        this.buffer = this.buffer.slice(scanIndex + 1).trimStart();
        scanIndex = 0;
        if (extracted.length > 0) {
          this.hasEmittedChunk = true;
          chunks.push(extracted);
        }
        continue;
      }

      scanIndex += 1;
    }

    return chunks;
  }

  flush(): string | null {
    const remaining = this.buffer.trim();
    this.buffer = "";
    if (remaining.length > 0) {
      this.hasEmittedChunk = true;
      return remaining;
    }
    return null;
  }
}
