import type { ExpressionRegister } from "@speechcoach/protocol";

/**
 * Line format the helper prompts ask the model for, one suggested sentence per line:
 *
 *   [formal] English sentence ||| 繁體中文說明
 *   [casual] English sentence ||| 繁體中文說明
 *
 * A line format (rather than JSON) keeps the output short and survives the small
 * formatting liberties fast models take: numbering, bullets, quotes, a missing label.
 */
export const EXPRESSION_LINE_SEPARATOR = "|||";

export interface ParsedExpressionLine {
  /** Present only when the model labelled the line with a tone we recognise. */
  register?: ExpressionRegister;
  english: string;
  chinese: string;
}

const HAN_CHARACTER = /\p{Script=Han}/u;

export function containsChinese(text: string): boolean {
  return HAN_CHARACTER.test(text);
}

const LIST_MARKER = /^\s*(?:[-*•]|\d+[.)、])\s*/;
/** `[label]` or `【label】`: always a label, never part of a spoken sentence. */
const SQUARE_LABEL = /^(?:\[([^\]|]{1,24})\]|【([^】|]{1,24})】)\s*[:：-]?\s*/;
/** `(label)` or `label:` could be ordinary text, so it only counts for a known tone. */
const LOOSE_LABEL =
  /^(?:[(（]\s*(formal|casual|informal)\s*[)）]\s*[:：-]?|(formal|casual|informal)\s*[:：])\s*/i;

const REGISTER_BY_LABEL: Record<string, ExpressionRegister> = {
  formal: "formal",
  正式: "formal",
  正式職場: "formal",
  casual: "casual",
  informal: "casual",
  口語: "casual",
  同事口語: "casual",
};

function registerForLabel(label: string): ExpressionRegister | undefined {
  const key = label.trim().toLowerCase();
  return Object.hasOwn(REGISTER_BY_LABEL, key) ? REGISTER_BY_LABEL[key] : undefined;
}

/**
 * Parses one model output line. Returns null for lines that are not a suggestion at all
 * (chatter, a missing half, Chinese where the English sentence should be). An unknown
 * tone label is dropped while the suggestion itself is kept.
 */
export function parseExpressionLine(rawLine: string): ParsedExpressionLine | null {
  const separatorAt = rawLine.indexOf(EXPRESSION_LINE_SEPARATOR);
  if (separatorAt === -1) return null;

  let englishPart = rawLine.slice(0, separatorAt).replace(LIST_MARKER, "");
  let register: ExpressionRegister | undefined;
  const squareLabel = SQUARE_LABEL.exec(englishPart);
  if (squareLabel) {
    register = registerForLabel(squareLabel[1] ?? squareLabel[2] ?? "");
    englishPart = englishPart.slice(squareLabel[0].length);
  } else {
    const looseLabel = LOOSE_LABEL.exec(englishPart);
    if (looseLabel) {
      register = registerForLabel(looseLabel[1] ?? looseLabel[2] ?? "");
      englishPart = englishPart.slice(looseLabel[0].length);
    }
  }

  const english = englishPart
    .trim()
    .replace(/^["“]|["”]$/g, "")
    .trim();
  const chinese = rawLine
    .slice(separatorAt + EXPRESSION_LINE_SEPARATOR.length)
    .trim();
  if (english.length === 0 || chinese.length === 0) return null;
  if (containsChinese(english)) return null;
  return register ? { register, english, chinese } : { english, chinese };
}
