import type { RescueSuggestion } from "@speechcoach/protocol";

export const RESCUE_LINE_SEPARATOR = "|||";
export const MIN_RESCUE_SUGGESTIONS = 2;
export const MAX_RESCUE_SUGGESTIONS = 3;

export const RESCUE_SYSTEM_PROMPT = [
  "You are SpeechCoach's expression helper for a Mandarin speaker practising spoken English at work.",
  "The user's latest message is in Chinese, or mixes Chinese and English, because they are looking for a way to say something in English.",
  "Do NOT reply to the conversation and do NOT continue the dialogue.",
  "Using the conversation so far as context, write exactly 3 different natural spoken English sentences the user could say next to express what they mean.",
  "Each sentence must be something the user says in first person, at most 20 words, natural for a workplace conversation.",
  `Output exactly 3 lines and nothing else. Each line has the format: English sentence ${RESCUE_LINE_SEPARATOR} 繁體中文語意說明（15 字以內）`,
  "No numbering, no bullets, no quotes, no markdown.",
  "Never judge, label, or comment on the user's English level.",
].join(" ");

const HAN_CHARACTER = /\p{Script=Han}/u;

export function containsChinese(text: string): boolean {
  return HAN_CHARACTER.test(text);
}

export function parseRescueSuggestions(rawLlmOutput: string): RescueSuggestion[] {
  const suggestions: RescueSuggestion[] = [];
  for (const rawLine of rawLlmOutput.split(/\r?\n/)) {
    const separatorAt = rawLine.indexOf(RESCUE_LINE_SEPARATOR);
    if (separatorAt === -1) continue;
    const english = rawLine
      .slice(0, separatorAt)
      .replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, "")
      .trim()
      .replace(/^["“]|["”]$/g, "")
      .trim();
    const chineseMeaning = rawLine
      .slice(separatorAt + RESCUE_LINE_SEPARATOR.length)
      .trim();
    if (english.length === 0 || chineseMeaning.length === 0) continue;
    if (containsChinese(english)) continue;
    if (suggestions.some((s) => s.english === english)) continue;
    suggestions.push({ english, chineseMeaning });
    if (suggestions.length === MAX_RESCUE_SUGGESTIONS) break;
  }
  return suggestions;
}
