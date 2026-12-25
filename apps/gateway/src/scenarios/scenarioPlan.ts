import {
  CUSTOM_RELATIONSHIP_LABELS,
  MAX_RAW_NOTES_CHARS,
  isAccent,
  isDifficulty,
  isPersonaId,
  isSeniority,
  isTargetBand,
  trainingModeOf,
  type Accent,
  type CustomCharacterFields,
  type Difficulty,
  type JobSetup,
  type PersonaId,
  type ScenarioBrief,
  type ScenarioSelection,
  type TargetBand,
  type TrainingMode,
  type VoiceGender,
} from "@speechcoach/protocol";
import {
  CUSTOM_RELATIONSHIP_ENGLISH,
  CUSTOM_RELATIONSHIP_YOU_ARE_ZH,
  CUSTOM_SPEAKING_STYLE_ENGLISH,
  CUSTOM_TRAIT_ENGLISH,
  DAILY_LIFE_DIFFICULTY,
  DEFAULT_FRICTION_TRIGGERS,
  IELTS_COACH,
  LIFE_CHARACTER_ROLES,
  PODCAST_COACH,
  PODCAST_SCENARIO_KEY,
  SENIORITY_ENGLISH,
  characterOf,
  lifeCharacterById,
  roleplayPersonaOf,
  type IeltsPracticeTypeDefinition,
} from "../personas/index.js";
import { parseCustomCharacterFields } from "./customCharacter.js";
import { sanitizeCharacterText, sanitizeNotes } from "./safety.js";

export const MAX_CUSTOM_SCENARIO_TEXT_CHARS = 500;
export const MAX_JOB_ROLE_CHARS = 100;
export const MAX_JOB_DESCRIPTION_CHARS = 4000;
export const MAX_EXCLUDED_LIFE_CHARACTERS = 30;

/** A selection whose shape has been checked; the custom character may still need loading. */
export interface CheckedSelection {
  personaId: PersonaId;
  trainingMode: TrainingMode;
  difficulty: Difficulty | null;
  targetBand: TargetBand | null;
  accent: Accent;
  scenarioId: string | null;
  customScenarioText: string | null;
  jobSetup: JobSetup | null;
  /** Podcast coach: always there. */
  rawNotes: string | null;
  excludeLifeCharacterIds: string[];
  customCharacterId: string | null;
  customCharacter: CustomCharacterFields | null;
}

/**
 * Checks a client's selection against the catalog. Returns null when it cannot start a
 * conversation (an unknown character, scenario or option, or a required step missing).
 * A missing difficulty or target band falls back to the middle option.
 */
export function checkSelection(value: unknown): CheckedSelection | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<Record<keyof ScenarioSelection, unknown>>;
  if (!isPersonaId(raw.personaId) || !isAccent(raw.accent)) return null;
  const personaId = raw.personaId;
  const trainingMode = trainingModeOf(personaId);

  if (raw.difficulty !== undefined && !isDifficulty(raw.difficulty)) return null;
  if (raw.targetBand !== undefined && !isTargetBand(raw.targetBand)) return null;

  let customScenarioText: string | null = null;
  if (raw.customScenarioText !== undefined) {
    if (typeof raw.customScenarioText !== "string") return null;
    const trimmed = raw.customScenarioText.trim();
    if (trimmed.length > MAX_CUSTOM_SCENARIO_TEXT_CHARS) return null;
    const safe = sanitizeCharacterText(trimmed).text;
    customScenarioText = safe.length > 0 ? safe : null;
  }

  let scenarioId: string | null = null;
  if (raw.scenarioId !== undefined) {
    if (typeof raw.scenarioId !== "string") return null;
    scenarioId = raw.scenarioId;
  }

  const roleplay = roleplayPersonaOf(personaId);
  if (roleplay) {
    if (scenarioId !== null && !roleplay.scenarios.some((s) => s.id === scenarioId)) {
      return null;
    }
    if (scenarioId === null && customScenarioText === null) return null;
  } else if (personaId === "ielts_coach") {
    if (scenarioId !== null && !IELTS_COACH.practiceTypes.some((p) => p.id === scenarioId)) {
      return null;
    }
    if (scenarioId === null && customScenarioText === null) return null;
  } else {
    // Daily life draws its own scene; a custom character and the podcast notes bring theirs.
    scenarioId = null;
  }

  let jobSetup: JobSetup | null = null;
  if (personaId === "interviewer") {
    const job = raw.jobSetup as Partial<Record<keyof JobSetup, unknown>> | undefined;
    if (!job || typeof job !== "object") return null;
    if (typeof job.role !== "string" || !isSeniority(job.seniority)) return null;
    const role = sanitizeCharacterText(job.role.trim()).text.slice(0, MAX_JOB_ROLE_CHARS);
    if (role.length === 0) return null;
    if (job.jobDescription !== undefined && typeof job.jobDescription !== "string") return null;
    const jobDescription = job.jobDescription?.trim().slice(0, MAX_JOB_DESCRIPTION_CHARS);
    jobSetup = {
      role,
      seniority: job.seniority,
      ...(jobDescription ? { jobDescription } : {}),
    };
  }

  let rawNotes: string | null = null;
  if (personaId === "podcast_coach") {
    if (typeof raw.rawNotes !== "string") return null;
    const trimmed = raw.rawNotes.trim();
    if (trimmed.length > MAX_RAW_NOTES_CHARS) return null;
    rawNotes = sanitizeNotes(trimmed);
    if (rawNotes.length === 0) return null;
  }

  let excludeLifeCharacterIds: string[] = [];
  if (raw.excludeLifeCharacterIds !== undefined) {
    if (!Array.isArray(raw.excludeLifeCharacterIds)) return null;
    excludeLifeCharacterIds = raw.excludeLifeCharacterIds
      .filter((id): id is string => typeof id === "string")
      .slice(0, MAX_EXCLUDED_LIFE_CHARACTERS);
  }

  let customCharacterId: string | null = null;
  let customCharacter: CustomCharacterFields | null = null;
  if (personaId === "custom") {
    if (typeof raw.customCharacterId === "string" && raw.customCharacterId.length > 0) {
      if (raw.customCharacterId.length > 128) return null;
      customCharacterId = raw.customCharacterId;
    } else if (raw.customCharacter !== undefined) {
      customCharacter = parseCustomCharacterFields(raw.customCharacter);
      if (!customCharacter) return null;
    } else {
      return null;
    }
  }

  // A custom character keeps its own difficulty unless the user picked one for this session
  const difficulty =
    personaId === "custom"
      ? ((raw.difficulty as Difficulty | undefined) ?? customCharacter?.difficulty ?? null)
      : trainingMode === "roleplay"
        ? ((raw.difficulty as Difficulty | undefined) ?? "normal")
        : null;
  const targetBand =
    personaId === "ielts_coach" ? ((raw.targetBand as TargetBand | undefined) ?? "6.5") : null;

  return {
    personaId,
    trainingMode,
    difficulty,
    targetBand,
    accent: raw.accent,
    scenarioId,
    customScenarioText,
    jobSetup,
    rawNotes,
    excludeLifeCharacterIds,
    customCharacterId,
    customCharacter,
  };
}

// ---------------------------------------------------------------------------
// Plan: everything the brief generation and the conversation prompt need
// ---------------------------------------------------------------------------

export interface PlannedCharacter {
  name: string;
  role: string;
  gender: VoiceGender;
  traits: string[];
  relationship?: string;
  speakingStyle?: string;
  stance?: string;
  typicalLines?: string[];
}

export interface ScenarioPlan {
  personaId: PersonaId;
  trainingMode: TrainingMode;
  difficulty: Difficulty | null;
  targetBand: TargetBand | null;
  accent: Accent;
  /** Prepared scenario id, IELTS practice type or daily-life character id; null when user-written. */
  scenarioKey: string | null;
  /** Short English name of the scene for the prompts. */
  scenarioTitle: string;
  customScenarioText: string | null;
  group: boolean;
  /** Lead first. A custom character's lead is named by the model. */
  cast: PlannedCharacter[];
  needsCharacterName: boolean;
  /** The model writes goals, friction and closing for a user-written scenario. */
  needsScenarioRules: boolean;
  learnerGoal: string | null;
  interlocutorGoal: string | null;
  frictionTriggers: string[];
  closingCondition: string | null;
  randomDetails: string[];
  personaDifficultyNote: string | null;
  behaviourRules: string[];
  bluntLines: string[];
  /** Picked by the gateway from the seed, so the variety does not rest on the model alone. */
  seededFacts: Record<string, string>;
  jobSetup: JobSetup | null;
  /** Podcast coach: the pasted notes, one per line. */
  rawNotes: string | null;
  ieltsPracticeType: IeltsPracticeTypeDefinition | null;
  ieltsBandFocus: string | null;
  lifeCharacterId: string | null;
  channel: "phone" | null;
  customCharacterId: string | null;
  customCharacter: CustomCharacterFields | null;
  /** Used field by field when the model's brief is missing or unusable. */
  fallbackBrief: ScenarioBrief;
  seed: number;
}

/** Small seeded generator (mulberry32), so picks are reproducible from the seed. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length) % items.length]!;
}

function pickSome<T>(items: readonly T[], count: number, random: () => number): T[] {
  const pool = [...items];
  const picked: T[] = [];
  while (pool.length > 0 && picked.length < count) {
    picked.push(pool.splice(Math.floor(random() * pool.length) % pool.length, 1)[0]!);
  }
  return picked;
}

const FEMALE_NAMES = ["Laura", "Hannah", "Claire", "Natalie", "Rebecca", "Julia"];
const MALE_NAMES = ["Mark", "Thomas", "Peter", "Lukas", "Adam", "Simon"];

export function fallbackCharacterName(seed: number): { name: string; gender: VoiceGender } {
  const random = seededRandom(seed ^ 0x5bd1e995);
  const gender: VoiceGender = random() < 0.5 ? "female" : "male";
  return { name: pick(gender === "female" ? FEMALE_NAMES : MALE_NAMES, random), gender };
}

export interface PlanInput {
  selection: CheckedSelection;
  /** Daily life: the character drawn for this session. */
  lifeCharacterId?: string;
  /** Custom: the fields of the saved or inline character. */
  customCharacter?: CustomCharacterFields;
  seed: number;
}

export function buildScenarioPlan(input: PlanInput): ScenarioPlan {
  const { selection, seed } = input;
  const random = seededRandom(seed);
  const base = {
    personaId: selection.personaId,
    trainingMode: selection.trainingMode,
    difficulty: selection.difficulty,
    targetBand: selection.targetBand,
    accent: selection.accent,
    customScenarioText: selection.customScenarioText,
    jobSetup: selection.jobSetup,
    rawNotes: selection.rawNotes,
    ieltsPracticeType: null,
    ieltsBandFocus: null,
    lifeCharacterId: null,
    channel: null,
    customCharacterId: selection.customCharacterId,
    customCharacter: null,
    needsCharacterName: false,
    seed,
  } satisfies Partial<ScenarioPlan>;

  const roleplay = roleplayPersonaOf(selection.personaId);
  if (roleplay) {
    const scenario = selection.scenarioId
      ? roleplay.scenarios.find((s) => s.id === selection.scenarioId)!
      : null;
    const castNames = scenario?.cast ?? [roleplay.characters[0]!.name];
    const cast = castNames.map((name) => {
      const profile = characterOf(roleplay, name);
      return {
        name: profile.name,
        role: profile.role,
        gender: profile.gender,
        traits: profile.personalityTraits,
        relationship: profile.relationshipAndPowerDistance,
        speakingStyle: profile.speakingStyle,
        stance: profile.stance,
        typicalLines: profile.typicalLines,
      };
    });
    const seededFacts: Record<string, string> = {};
    if (scenario?.requestTypes) {
      seededFacts.request_type = pick(scenario.requestTypes, random);
    }
    if (scenario?.pressurePool) {
      seededFacts.pressure_questions = pickSome(scenario.pressurePool, 2, random).join(", ");
    }
    if (scenario?.flow) seededFacts.interview_flow = scenario.flow.join(" -> ");
    if (scenario?.turnRule) seededFacts.turn_rule = scenario.turnRule;
    const behaviourRules = [...roleplay.behaviourRules];
    const lead = cast[0]!;
    return {
      ...base,
      scenarioKey: scenario?.id ?? null,
      scenarioTitle: scenario ? scenario.id.replace(/_/g, " ") : "the learner's own scenario",
      group: scenario?.group ?? false,
      cast,
      needsScenarioRules: scenario === null,
      learnerGoal: scenario?.learnerGoal ?? null,
      interlocutorGoal: scenario?.interlocutorGoal ?? null,
      frictionTriggers: scenario?.frictionTriggers ?? [],
      closingCondition: scenario?.closingCondition ?? null,
      randomDetails: scenario?.randomDetails ?? ["names", "numbers", "dates"],
      personaDifficultyNote: roleplay.difficulty[selection.difficulty ?? "normal"],
      behaviourRules,
      bluntLines: roleplay.bluntLines,
      seededFacts,
      fallbackBrief: {
        youAre:
          selection.jobSetup !== null
            ? `應徵 ${selection.jobSetup.role} 職位的求職者`
            : roleplay.youAreZh,
        theyAre: roleplay.theyAreZh(lead.name),
        situation: scenario?.situationZh ?? selection.customScenarioText ?? "",
        yourGoal: scenario?.learnerGoalZh ?? "把這件事談出你要的結果",
      },
    };
  }

  if (selection.personaId === "ielts_coach") {
    const practiceType = selection.scenarioId
      ? IELTS_COACH.practiceTypes.find((p) => p.id === selection.scenarioId)!
      : null;
    const coach = IELTS_COACH.character;
    const band = selection.targetBand ?? "6.5";
    return {
      ...base,
      scenarioKey: practiceType?.id ?? null,
      scenarioTitle: practiceType ? practiceType.id.replace(/_/g, " ") : "the learner's own topic",
      group: false,
      cast: [
        {
          name: coach.name,
          role: coach.role,
          gender: coach.gender,
          traits: coach.personalityTraits,
          speakingStyle: coach.speakingStyle,
        },
      ],
      needsScenarioRules: false,
      learnerGoal: null,
      interlocutorGoal: null,
      frictionTriggers: [],
      closingCondition: null,
      randomDetails: practiceType?.randomDetails ?? ["topic_part", "topic_questions"],
      personaDifficultyNote: null,
      behaviourRules: IELTS_COACH.coachingRules,
      bluntLines: [],
      seededFacts: {},
      ieltsPracticeType: practiceType,
      ieltsBandFocus: IELTS_COACH.targetBands[band],
      fallbackBrief: {
        youAre: `目標雅思口說 ${band} 分的考生`,
        theyAre: `前雅思口說考官、現在是口說教練的 ${coach.name}`,
        situation: practiceType?.situationZh ?? `${coach.name} 陪你練你準備的題目`,
        yourGoal: `用 ${band} 分的標準把每題答完整、講自然`,
      },
    };
  }

  if (selection.personaId === "podcast_coach") {
    const coach = PODCAST_COACH;
    return {
      ...base,
      // The notes are the scenario; a stray text from the client has no place here
      customScenarioText: null,
      scenarioKey: PODCAST_SCENARIO_KEY,
      scenarioTitle: "discuss a podcast episode from the learner's notes",
      group: false,
      cast: [
        {
          name: coach.name,
          role: coach.role,
          gender: coach.gender,
          traits: coach.personalityTraits,
          speakingStyle: coach.speakingStyle,
        },
      ],
      needsScenarioRules: false,
      learnerGoal: null,
      interlocutorGoal: null,
      frictionTriggers: [],
      closingCondition: null,
      randomDetails: [],
      personaDifficultyNote: null,
      behaviourRules: [],
      bluntLines: [],
      seededFacts: {},
      fallbackBrief: {
        youAre: "剛聽完一集 Podcast 的聽眾",
        theyAre: `陪你把想法講清楚的口說教練 ${coach.name}`,
        situation: `你帶著筆記來和 ${coach.name} 討論這集內容`,
        yourGoal: "用自己的話把重點和看法講清楚",
      },
    };
  }

  if (selection.personaId === "daily_life") {
    const life = lifeCharacterById(input.lifeCharacterId ?? "");
    if (!life) throw new Error(`Unknown daily-life character: ${input.lifeCharacterId}`);
    const role = LIFE_CHARACTER_ROLES[life.id] ?? life.id.replace(/_/g, " ");
    const cast: PlannedCharacter[] = life.participants
      ? life.participants.map((p) => ({ name: p.name, role, gender: p.gender, traits: p.traits }))
      : [{ name: life.name, role, gender: life.gender, traits: life.traits }];
    return {
      ...base,
      scenarioKey: life.id,
      scenarioTitle: life.situationSeed,
      group: life.group ?? false,
      cast,
      needsScenarioRules: false,
      learnerGoal: life.learnerGoal,
      interlocutorGoal: null,
      frictionTriggers: life.friction,
      closingCondition:
        "The learner reaches their goal or clearly cannot; wrap up the way this person naturally would.",
      randomDetails: ["place", "names", "numbers_and_times", "what_went_wrong"],
      personaDifficultyNote: DAILY_LIFE_DIFFICULTY[selection.difficulty ?? "normal"],
      behaviourRules:
        life.channel === "phone"
          ? ["This is a phone call: you cannot see each other, so everything has to be said out loud."]
          : [],
      bluntLines: [],
      seededFacts: {},
      lifeCharacterId: life.id,
      channel: life.channel ?? null,
      fallbackBrief: {
        youAre: "住在英語系國家的上班族",
        theyAre: life.roleZh,
        situation: life.situationZh,
        yourGoal: life.learnerGoalZh,
      },
    };
  }

  // Custom character
  const fields = input.customCharacter ?? selection.customCharacter;
  if (!fields) throw new Error("Custom character fields are required");
  const fallbackName = fallbackCharacterName(seed);
  const scenarioText = selection.customScenarioText ?? (fields.scenario || null);
  return {
    ...base,
    difficulty: selection.difficulty ?? fields.difficulty,
    customScenarioText: scenarioText,
    scenarioKey: null,
    scenarioTitle: "the learner's own scenario",
    group: false,
    cast: [
      {
        name: fallbackName.name,
        role: fields.role,
        gender: fallbackName.gender,
        traits: fields.traits.map((trait) => CUSTOM_TRAIT_ENGLISH[trait]),
        relationship: CUSTOM_RELATIONSHIP_ENGLISH[fields.relationship],
        speakingStyle: CUSTOM_SPEAKING_STYLE_ENGLISH[fields.speakingStyle],
      },
    ],
    needsCharacterName: true,
    needsScenarioRules: true,
    learnerGoal: null,
    interlocutorGoal: null,
    frictionTriggers: [],
    closingCondition: null,
    randomDetails: ["names", "company_or_place", "numbers_and_dates"],
    personaDifficultyNote: null,
    behaviourRules: [],
    bluntLines: [],
    seededFacts: {},
    customCharacter: fields,
    fallbackBrief: {
      youAre: CUSTOM_RELATIONSHIP_YOU_ARE_ZH[fields.relationship],
      theyAre: `你的${CUSTOM_RELATIONSHIP_LABELS[fields.relationship]}（${fields.role}）`,
      situation: scenarioText ?? "你們約好要談一件事",
      yourGoal: scenarioText ? `把「${scenarioText.slice(0, 20)}」這件事談出結果` : "把要談的事談出結果",
    },
  };
}

/** Friction rules in play at a difficulty: 1, 2, or all of them (README difficulty table). */
export function frictionInPlay(triggers: readonly string[], difficulty: Difficulty | null): string[] {
  const list = triggers.length > 0 ? triggers : DEFAULT_FRICTION_TRIGGERS;
  if (difficulty === "gentle") return list.slice(0, 1);
  if (difficulty === "normal") return list.slice(0, 2);
  return [...list];
}

export function seniorityEnglish(job: JobSetup): string {
  return SENIORITY_ENGLISH[job.seniority] ?? job.seniority;
}
