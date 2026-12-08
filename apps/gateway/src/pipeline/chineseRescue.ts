import type { RescueSuggestion } from "@speechcoach/protocol";
import {
  EXPRESSION_LINE_SEPARATOR,
  containsChinese,
  parseExpressionLine,
} from "./expressionLines.js";

export { containsChinese };

export const RESCUE_LINE_SEPARATOR = EXPRESSION_LINE_SEPARATOR;
export const MIN_RESCUE_SUGGESTIONS = 2;
export const MAX_RESCUE_SUGGESTIONS = 3;

// Kept short on purpose: the user is waiting mid-conversation for this answer.
export const RESCUE_SYSTEM_PROMPT = [
  "You are SpeechCoach's expression helper for a Mandarin speaker practising spoken English at work.",
  "The user switched to Chinese (or mixed Chinese and English) because they are stuck and asking for help on what to say next in this conversation.",
  "Do NOT reply as the conversation partner, and do NOT literally translate the user's Chinese words.",
  "Instead, read the full conversation history, understand the user's underlying intent or request (for example, they may be describing what they want to achieve or how they want to respond), and provide 3 natural spoken English replies the user can say right now to fit the situation and move the conversation forward.",
  "Each sentence must be something the user says in first person, at most 20 words, natural for a workplace conversation.",
  "Start each line with its tone: [formal] for polite workplace wording, [casual] for relaxed talk between colleagues. Include at least one of each.",
  `Output exactly 3 lines and nothing else. Each line has the format: [formal] English sentence ${RESCUE_LINE_SEPARATOR} 繁體中文語意說明（15 字以內）`,
  "No numbering, no bullets, no quotes, no markdown.",
  "Never judge, label, or comment on the user's English level.",
].join(" ");

/**
 * Reads the model's rescue lines. Tolerant by design: lines in the older unlabelled
 * `English ||| 中文` format still count (without a register), so a model that forgets
 * the tone label never costs the user their suggestions.
 */
export function parseRescueSuggestions(rawLlmOutput: string): RescueSuggestion[] {
  const suggestions: RescueSuggestion[] = [];
  for (const rawLine of rawLlmOutput.split(/\r?\n/)) {
    const line = parseExpressionLine(rawLine);
    if (!line) continue;
    if (suggestions.some((s) => s.english === line.english)) continue;
    suggestions.push({
      english: line.english,
      chineseMeaning: line.chinese,
      ...(line.register ? { register: line.register } : {}),
    });
    if (suggestions.length === MAX_RESCUE_SUGGESTIONS) break;
  }
  return suggestions;
}
