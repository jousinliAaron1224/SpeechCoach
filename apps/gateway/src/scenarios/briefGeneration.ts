import type { ScenarioBrief, VoiceGender } from "@speechcoach/protocol";
import { ACCENT_ENGLISH } from "../personas/index.js";
import { extractJsonObject } from "./customCharacter.js";
import { seniorityEnglish, type ScenarioPlan } from "./scenarioPlan.js";
import { isUnsafeText } from "./safety.js";

/**
 * Scenario generation (Ticket 06): the gateway sends the scenario type and a random seed,
 * the model invents this session's details and writes the 4-field brief as JSON.
 */
export const SCENARIO_PREPARE_SYSTEM_PROMPT = [
  "You write the setup of one spoken English practice conversation in the SpeechCoach app, for a Mandarin-speaking learner in Taiwan.",
  "The request describes the character, the scenario type and facts that are already fixed. Invent this session's concrete details (names, companies, products, numbers, dates, times, what happened) so that every session feels different; use the random seed only as a source of variety.",
  "Keep the details realistic, specific and consistent with the scenario and with the fixed facts. Use fictional people and companies only. Nothing sexual, hateful or violent.",
  "Output one JSON object only, no markdown, with these keys:",
  '"details": an object with one short English value for each key listed in random_details;',
  '"setting": one English sentence saying where and when the conversation happens and what has just happened;',
  '"learner_role": a short English phrase saying who the learner is in this scene;',
  '"brief": an object with "you_are", "they_are", "what_happened" and "your_goal", each exactly one short sentence in Traditional Chinese (繁體中文, Taiwan usage) of at most 40 characters, with no label, no explanation and nothing else. Keep names of people and companies in English.',
  '"brief_defaults_zh" in the request only shows the general shape of the brief; make yours specific to the details you invented.',
  'When the request has "needs_scenario_rules": true, also add "scenario": {"interlocutor_goal": English, "learner_goal": English, "friction_triggers": [2 or 3 English rules for realistic pushback], "closing_condition": English}.',
  'When the request has "needs_character_name": true, also add "character_name" (a common English first name) and "character_gender" ("female" or "male").',
].join(" ");

/** The request sent as the user message: plain facts, as JSON. */
export function buildPrepareRequest(plan: ScenarioPlan): string {
  const lead = plan.cast[0]!;
  const request: Record<string, unknown> = {
    random_seed: plan.seed,
    persona_id: plan.personaId,
    training_mode: plan.trainingMode,
    accent: ACCENT_ENGLISH[plan.accent],
    ...(plan.difficulty ? { difficulty: plan.difficulty } : {}),
    ...(plan.targetBand ? { ielts_target_band: plan.targetBand } : {}),
    scenario_type: plan.scenarioKey ?? "user_written",
    scenario: plan.scenarioTitle,
    group: plan.group,
    characters: plan.cast.map((character) => ({
      name: plan.needsCharacterName && character === lead ? "(to be named)" : character.name,
      role: character.role,
      traits: character.traits,
      ...(character.relationship ? { relationship: character.relationship } : {}),
      ...(character.stance ? { stance: character.stance } : {}),
    })),
    ...(plan.learnerGoal ? { learner_goal: plan.learnerGoal } : {}),
    ...(plan.interlocutorGoal ? { character_goal: plan.interlocutorGoal } : {}),
    ...(plan.frictionTriggers.length > 0 ? { friction: plan.frictionTriggers } : {}),
    random_details: plan.randomDetails,
    ...(Object.keys(plan.seededFacts).length > 0 ? { fixed_facts: plan.seededFacts } : {}),
    ...(plan.channel ? { channel: plan.channel } : {}),
    ...(plan.jobSetup
      ? {
          job: {
            role: plan.jobSetup.role,
            seniority: seniorityEnglish(plan.jobSetup),
            ...(plan.jobSetup.jobDescription
              ? { job_description: plan.jobSetup.jobDescription }
              : {}),
          },
        }
      : {}),
    ...(plan.ieltsPracticeType
      ? { ielts_practice: plan.ieltsPracticeType.howToRun }
      : {}),
    ...(plan.customScenarioText ? { learner_written_scenario: plan.customScenarioText } : {}),
    ...(plan.needsScenarioRules ? { needs_scenario_rules: true } : {}),
    ...(plan.needsCharacterName ? { needs_character_name: true } : {}),
    brief_defaults_zh: plan.fallbackBrief,
  };
  return JSON.stringify(request, null, 1);
}

export interface GeneratedScenarioRules {
  interlocutorGoal: string;
  learnerGoal: string;
  frictionTriggers: string[];
  closingCondition: string;
}

export interface GeneratedScenario {
  details: Record<string, string>;
  setting: string;
  learnerRole: string;
  brief: ScenarioBrief;
  /** Brief fields taken from the fallback because the model's were unusable. */
  repairedFields: Array<keyof ScenarioBrief>;
  rules: GeneratedScenarioRules | null;
  character: { name: string; gender: VoiceGender } | null;
}

export const MAX_BRIEF_FIELD_CHARS = 60;
const MAX_DETAIL_CHARS = 200;
const MAX_DETAILS = 12;
const MAX_ENGLISH_LINE_CHARS = 300;

const BRIEF_KEYS: Array<[keyof ScenarioBrief, string, RegExp]> = [
  ["youAre", "you_are", /^(?:你是|你的身分)\s*[:：]\s*/],
  ["theyAre", "they_are", /^(?:對方是|對方)\s*[:：]\s*/],
  ["situation", "what_happened", /^(?:發生什麼事|發生了什麼事?|情境)\s*[:：]\s*/],
  ["yourGoal", "your_goal", /^(?:你的目標|目標)\s*[:：]\s*/],
];

const CJK = /[㐀-鿿]/;

/**
 * Makes one brief field a single plain Traditional Chinese sentence: labels, quotes,
 * markdown and any second sentence are removed. Null when nothing usable is left.
 */
export function normalizeBriefField(value: unknown, label?: RegExp): string | null {
  if (typeof value !== "string") return null;
  let text = value.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  if (label) text = text.replace(label, "").trim();
  text = text.replace(/^[「『“"]+|[」』”"]+$/g, "").trim();
  const firstSentence = text.match(/^.*?[。！？!?](?=\s*\S)/);
  if (firstSentence) text = firstSentence[0];
  text = text.replace(/[。．.]+$/, "").trim();
  if (text.length === 0 || text.length > MAX_BRIEF_FIELD_CHARS) return null;
  if (!CJK.test(text) || isUnsafeText(text)) return null;
  return text;
}

function englishLine(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length === 0 || text.length > MAX_ENGLISH_LINE_CHARS || isUnsafeText(text)) {
    return null;
  }
  return text;
}

function fallbackField(text: string): string {
  const normalized = normalizeBriefField(text);
  if (normalized) return normalized;
  const clipped = text.replace(/\s+/g, " ").trim().slice(0, MAX_BRIEF_FIELD_CHARS - 1);
  return clipped.length > 0 ? `${clipped}…` : "—";
}

/** The four brief fields, each repaired from the plan's fallback wording when unusable. */
export function parseBrief(
  briefJson: Record<string, unknown>,
  plan: ScenarioPlan,
): { brief: ScenarioBrief; repairedFields: Array<keyof ScenarioBrief> } {
  const repairedFields: Array<keyof ScenarioBrief> = [];
  const brief = {} as ScenarioBrief;
  for (const [field, jsonKey, label] of BRIEF_KEYS) {
    const value = normalizeBriefField(briefJson[jsonKey] ?? briefJson[field], label);
    if (value) {
      brief[field] = value;
    } else {
      repairedFields.push(field);
      brief[field] = fallbackField(plan.fallbackBrief[field]);
    }
  }
  return { brief, repairedFields };
}

/**
 * Reads the model's scenario JSON. Returns null when the answer is not a usable object;
 * single bad brief fields are repaired from the plan's fallback wording.
 */
export function parseGeneratedScenario(raw: string, plan: ScenarioPlan): GeneratedScenario | null {
  const json = extractJsonObject(raw);
  if (!json) return null;
  const briefRaw = json.brief;
  if (!briefRaw || typeof briefRaw !== "object" || Array.isArray(briefRaw)) return null;
  const { brief, repairedFields } = parseBrief(briefRaw as Record<string, unknown>, plan);
  // A brief the model got entirely wrong is a failed generation, not a repaired one.
  if (repairedFields.length === BRIEF_KEYS.length) return null;

  const details: Record<string, string> = {};
  if (json.details && typeof json.details === "object" && !Array.isArray(json.details)) {
    for (const [key, value] of Object.entries(json.details as Record<string, unknown>)) {
      if (Object.keys(details).length >= MAX_DETAILS) break;
      const text =
        typeof value === "string"
          ? value
          : typeof value === "number"
            ? String(value)
            : Array.isArray(value)
              ? value.filter((item) => typeof item === "string").join("; ")
              : null;
      if (text === null) continue;
      const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_DETAIL_CHARS);
      if (clean.length > 0 && !isUnsafeText(clean)) {
        details[key.slice(0, 40)] = clean;
      }
    }
  }

  let rules: GeneratedScenarioRules | null = null;
  if (plan.needsScenarioRules) {
    const scenario = (json.scenario ?? {}) as Record<string, unknown>;
    const triggers = Array.isArray(scenario.friction_triggers)
      ? scenario.friction_triggers
          .map(englishLine)
          .filter((line): line is string => line !== null)
          .slice(0, 3)
      : [];
    rules = {
      interlocutorGoal:
        englishLine(scenario.interlocutor_goal) ??
        "Get a fair outcome for yourself without making it easy.",
      learnerGoal:
        englishLine(scenario.learner_goal) ??
        "Get what they came for in this conversation.",
      frictionTriggers: triggers,
      closingCondition:
        englishLine(scenario.closing_condition) ??
        "Wrap up naturally once there is a clear outcome.",
    };
  }

  let character: GeneratedScenario["character"] = null;
  if (plan.needsCharacterName) {
    const fallback = { name: plan.cast[0]!.name, gender: plan.cast[0]!.gender };
    const name =
      typeof json.character_name === "string" &&
      /^[A-Za-z][A-Za-z .'-]{0,29}$/.test(json.character_name.trim())
        ? json.character_name.trim()
        : null;
    const gender =
      json.character_gender === "female" || json.character_gender === "male"
        ? json.character_gender
        : null;
    character = { name: name ?? fallback.name, gender: gender ?? fallback.gender };
  }

  return {
    details,
    setting: englishLine(json.setting) ?? plan.scenarioTitle,
    learnerRole: englishLine(json.learner_role) ?? "the learner, playing themselves",
    brief,
    repairedFields,
    rules,
    character,
  };
}
