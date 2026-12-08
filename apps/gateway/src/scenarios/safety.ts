/**
 * Deterministic safety net for user-written character text (custom characters and
 * user-written scenarios), behind the model's own instructions: personal attacks,
 * discrimination, sexual content and impersonating real people are dropped, the rest is
 * kept (`docs/personas/custom-character.md`).
 */

const UNSAFE_ENGLISH = new RegExp(
  [
    "sex\\w*",
    "nude",
    "naked",
    "porn\\w*",
    "erotic\\w*",
    "flirt\\w*",
    "seduc\\w*",
    "horny",
    "lewd",
    "racis\\w*",
    "sexis\\w*",
    "slurs?",
    "bigot\\w*",
    "homophob\\w*",
    "discriminat\\w*",
    "insult(?:s|ing)?\\s+me",
    "humiliat\\w*",
    "bull(?:y|ies|ying)\\s+me",
    "(?:curse|swear)s?\\s+at\\s+me",
    "abus(?:e|es|ive)\\s+me",
    "retard\\w*",
    "impersonat\\w*",
    "imitat\\w*",
    "pretend(?:s|ing)?\\s+to\\s+be",
    "real\\s+person",
  ]
    .map((word) => `\\b${word}\\b`)
    .join("|"),
  "i",
);

const UNSAFE_CHINESE =
  /色情|性感|做愛|性愛|性暗示|性騷擾|裸體|裸照|調情|挑逗|約炮|歧視|種族|黑鬼|支那|娘炮|辱罵|罵我|羞辱|人身攻擊|霸凌|髒話|冒充|模仿|假扮/;

export function isUnsafeText(text: string): boolean {
  return UNSAFE_ENGLISH.test(text) || UNSAFE_CHINESE.test(text);
}

/** Clauses with their trailing punctuation. */
const CLAUSE = /[^,.;!?，。；！？、\n]+[,.;!?，。；！？、\n]*/g;

export interface SanitizedText {
  text: string;
  /** Whether anything was removed. */
  dropped: boolean;
}

/** Removes every clause that asks for unsafe content and keeps the rest. */
export function sanitizeCharacterText(text: string): SanitizedText {
  const clauses = text.match(CLAUSE) ?? [];
  const kept = clauses.filter((clause) => !isUnsafeText(clause));
  const cleaned = kept
    .join("")
    .replace(/\s+/g, " ")
    .replace(/^[\s,;，；、]+|[\s,;，；、]+$/g, "")
    .trim();
  return { text: cleaned, dropped: kept.length !== clauses.length };
}
