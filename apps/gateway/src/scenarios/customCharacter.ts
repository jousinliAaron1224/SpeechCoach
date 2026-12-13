import {
  CUSTOM_RELATIONSHIPS,
  CUSTOM_SPEAKING_STYLES,
  CUSTOM_TRAITS,
  MAX_CUSTOM_TRAITS,
  isAccent,
  isDifficulty,
  type CustomCharacterFields,
  type CustomRelationship,
  type CustomSpeakingStyle,
  type CustomTrait,
} from "@speechcoach/protocol";
import { sanitizeCharacterText } from "./safety.js";

export const MAX_CUSTOM_ROLE_CHARS = 120;
export const MAX_CUSTOM_SCENARIO_CHARS = 500;
export const MAX_CHARACTER_DESCRIPTION_CHARS = 1000;
/** Role used when everything the user wrote for it had to be dropped. */
export const FALLBACK_CUSTOM_ROLE = "Business contact";

function isOneOf<T extends string>(options: readonly T[], value: unknown): value is T {
  return typeof value === "string" && options.some((option) => option === value);
}

/**
 * Checks custom character fields sent by a client. Returns null when they cannot be
 * used; unsafe wording is dropped rather than refused.
 */
export function parseCustomCharacterFields(value: unknown): CustomCharacterFields | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.role !== "string" || typeof raw.scenario !== "string") return null;
  if (!isOneOf(CUSTOM_RELATIONSHIPS, raw.relationship)) return null;
  if (!isOneOf(CUSTOM_SPEAKING_STYLES, raw.speakingStyle)) return null;
  if (!isDifficulty(raw.difficulty) || !isAccent(raw.accent)) return null;
  if (!Array.isArray(raw.traits) || raw.traits.length > MAX_CUSTOM_TRAITS) return null;
  if (!raw.traits.every((trait) => isOneOf(CUSTOM_TRAITS, trait))) return null;
  if (raw.role.length > MAX_CUSTOM_ROLE_CHARS * 2) return null;
  if (raw.scenario.length > MAX_CUSTOM_SCENARIO_CHARS * 2) return null;

  const fields = cleanCustomCharacterFields({
    role: raw.role,
    relationship: raw.relationship,
    traits: raw.traits as CustomTrait[],
    speakingStyle: raw.speakingStyle,
    difficulty: raw.difficulty,
    accent: raw.accent,
    scenario: raw.scenario,
  });
  return fields.role.length > 0 ? fields : null;
}

/** Drops unsafe wording, trims, dedupes traits and keeps every limit. */
export function cleanCustomCharacterFields(fields: CustomCharacterFields): CustomCharacterFields {
  const role = sanitizeCharacterText(fields.role.trim()).text.slice(0, MAX_CUSTOM_ROLE_CHARS);
  const scenario = sanitizeCharacterText(fields.scenario.trim()).text.slice(
    0,
    MAX_CUSTOM_SCENARIO_CHARS,
  );
  return {
    role: role.length > 0 || fields.role.trim().length === 0 ? role : FALLBACK_CUSTOM_ROLE,
    relationship: fields.relationship,
    traits: [...new Set(fields.traits)].slice(0, MAX_CUSTOM_TRAITS),
    speakingStyle: fields.speakingStyle,
    difficulty: fields.difficulty,
    accent: fields.accent,
    scenario,
  };
}

// ---------------------------------------------------------------------------
// Drafting fields from a free-text description
// ---------------------------------------------------------------------------

export const CHARACTER_DRAFT_SYSTEM_PROMPT = [
  "You turn a learner's free-text description of a person they want to practise English conversation with into the fields of a custom roleplay character for the SpeechCoach app.",
  "The learner is a Mandarin speaker in Taiwan; the description is usually in Traditional Chinese.",
  "Output one JSON object only, no markdown, with exactly these keys:",
  '"role": the person\'s identity or job title in English, at most 12 words (for example "Procurement manager at a German car maker").',
  `"relationship": one of ${CUSTOM_RELATIONSHIPS.join(", ")} (who the person is to the learner).`,
  `"traits": an array of at most ${MAX_CUSTOM_TRAITS} of ${CUSTOM_TRAITS.join(", ")}.`,
  `"speaking_style": one of ${CUSTOM_SPEAKING_STYLES.join(", ")}.`,
  '"difficulty": gentle, normal or tough (tough when the person sounds hard to deal with).',
  '"accent": "us" or "uk" (uk only when the description suggests British English).',
  '"scenario": what the learner wants to practise with this person, one or two sentences in Traditional Chinese (繁體中文).',
  "Fill any field the description leaves out with the most reasonable choice given the rest.",
  "Safety: drop any part of the description that asks for personal attacks or insults, discrimination, sexual content, or impersonating a specific real, identifiable person; never copy it into any field.",
  "If the description names a real public figure or a specific real individual, keep only their kind of job as the role.",
  "Build the rest of the character as described.",
].join(" ");

export function buildCharacterDraftMessage(description: string): string {
  return `<description>\n${description.slice(0, MAX_CHARACTER_DESCRIPTION_CHARS)}\n</description>`;
}

/** Reads the model's JSON object, tolerating code fences and text around it. */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw.replace(/```(?:json)?/gi, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Reads drafted fields. Unknown options fall back to sensible defaults and unsafe wording
 * is dropped; returns null only when the answer is not usable at all.
 */
export function parseCharacterDraft(raw: string): CustomCharacterFields | null {
  const json = extractJsonObject(raw);
  if (!json) return null;
  const role = typeof json.role === "string" ? json.role : "";
  const scenario = typeof json.scenario === "string" ? json.scenario : "";
  if (role.trim().length === 0 && scenario.trim().length === 0) return null;
  const traitsRaw = Array.isArray(json.traits) ? json.traits : [];
  const speakingStyle = json.speaking_style ?? json.speakingStyle;
  const fields = cleanCustomCharacterFields({
    role: role.trim().length > 0 ? role : FALLBACK_CUSTOM_ROLE,
    relationship: isOneOf(CUSTOM_RELATIONSHIPS, json.relationship)
      ? (json.relationship as CustomRelationship)
      : "stranger",
    traits: traitsRaw.filter((trait): trait is CustomTrait => isOneOf(CUSTOM_TRAITS, trait)),
    speakingStyle: isOneOf(CUSTOM_SPEAKING_STYLES, speakingStyle)
      ? (speakingStyle as CustomSpeakingStyle)
      : "business_casual",
    difficulty: isDifficulty(json.difficulty) ? json.difficulty : "normal",
    accent: isAccent(json.accent) ? json.accent : "us",
    scenario,
  });
  return { ...fields, role: fields.role.length > 0 ? fields.role : FALLBACK_CUSTOM_ROLE };
}
