/**
 * Contract for picking a character before a conversation (Ticket 06).
 * Character specs live in `docs/personas/`; ids here match the `persona` JSON in those files.
 */

export const PERSONA_IDS = [
  "colleague",
  "ielts_coach",
  "podcast_coach",
  "manager",
  "overseas_client",
  "interviewer",
  "daily_life",
  "custom",
] as const;
export type PersonaId = (typeof PERSONA_IDS)[number];

export function isPersonaId(value: unknown): value is PersonaId {
  return PERSONA_IDS.some((id) => id === value);
}

/** Decided by the character: the coaches coach, everyone else stays in role. */
export type TrainingMode = "coach" | "roleplay";

export function trainingModeOf(personaId: PersonaId): TrainingMode {
  return personaId === "ielts_coach" || personaId === "podcast_coach" ? "coach" : "roleplay";
}

export const DIFFICULTIES = ["gentle", "normal", "tough"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  gentle: "溫和",
  normal: "一般",
  tough: "難搞",
};
export function isDifficulty(value: unknown): value is Difficulty {
  return DIFFICULTIES.some((item) => item === value);
}

/** The IELTS coach uses a target band in place of a difficulty. */
export const TARGET_BANDS = ["5.5", "6.5", "7+"] as const;
export type TargetBand = (typeof TARGET_BANDS)[number];
export function isTargetBand(value: unknown): value is TargetBand {
  return TARGET_BANDS.some((item) => item === value);
}

export const ACCENTS = ["us", "uk"] as const;
export type Accent = (typeof ACCENTS)[number];
export const ACCENT_LABELS: Record<Accent, string> = { us: "美式", uk: "英式" };
export function isAccent(value: unknown): value is Accent {
  return ACCENTS.some((item) => item === value);
}

/** Interviewer only: the job the user is interviewing for. */
export const SENIORITIES = ["new_grad", "1_3_years", "3_7_years", "7_plus_years"] as const;
export type Seniority = (typeof SENIORITIES)[number];
export const SENIORITY_LABELS: Record<Seniority, string> = {
  new_grad: "新鮮人",
  "1_3_years": "1–3 年",
  "3_7_years": "3–7 年",
  "7_plus_years": "7 年以上",
};
export function isSeniority(value: unknown): value is Seniority {
  return SENIORITIES.some((item) => item === value);
}

export interface JobSetup {
  /** Job title, picked from common roles or typed. */
  role: string;
  seniority: Seniority;
  /** Optional pasted job description. */
  jobDescription?: string;
}

export const CUSTOM_RELATIONSHIPS = [
  "boss",
  "peer",
  "report",
  "client",
  "vendor",
  "interviewer",
  "friend",
  "stranger",
] as const;
export type CustomRelationship = (typeof CUSTOM_RELATIONSHIPS)[number];
export const CUSTOM_RELATIONSHIP_LABELS: Record<CustomRelationship, string> = {
  boss: "上司",
  peer: "同事",
  report: "下屬",
  client: "客戶",
  vendor: "廠商",
  interviewer: "面試官",
  friend: "朋友",
  stranger: "陌生人",
};

export const CUSTOM_TRAITS = [
  "direct",
  "impatient",
  "jokey",
  "picky",
  "cold",
  "warm",
  "suspicious",
  "complaining",
  "chatty",
  "quiet",
] as const;
export type CustomTrait = (typeof CUSTOM_TRAITS)[number];
export const CUSTOM_TRAIT_LABELS: Record<CustomTrait, string> = {
  direct: "直接",
  impatient: "急性子",
  jokey: "愛開玩笑",
  picky: "挑剔",
  cold: "冷淡",
  warm: "熱情",
  suspicious: "多疑",
  complaining: "愛抱怨",
  chatty: "健談",
  quiet: "話少",
};
export const MAX_CUSTOM_TRAITS = 3;

export const CUSTOM_SPEAKING_STYLES = [
  "formal",
  "business_casual",
  "very_casual",
  "terse",
  "rambling",
  "slangy",
] as const;
export type CustomSpeakingStyle = (typeof CUSTOM_SPEAKING_STYLES)[number];
export const CUSTOM_SPEAKING_STYLE_LABELS: Record<CustomSpeakingStyle, string> = {
  formal: "正式",
  business_casual: "商務口語",
  very_casual: "很隨性",
  terse: "簡短",
  rambling: "囉嗦",
  slangy: "愛用俚語",
};

/** The fields of a custom character, whether filled in by hand or drafted from a description. */
export interface CustomCharacterFields {
  /** Identity or job title, free text. */
  role: string;
  relationship: CustomRelationship;
  /** At most `MAX_CUSTOM_TRAITS`. */
  traits: CustomTrait[];
  speakingStyle: CustomSpeakingStyle;
  difficulty: Difficulty;
  accent: Accent;
  /** What the user wants to practise with this character, free text. */
  scenario: string;
}

/** A custom character stored in `scenarios` (`is_custom = true`) so it can be practised again. */
export interface SavedCustomCharacter {
  characterId: string;
  fields: CustomCharacterFields;
}

/** Longest notes the podcast coach takes. */
export const MAX_RAW_NOTES_CHARS = 4000;

/** Everything the user picked before a conversation starts. */
export interface ScenarioSelection {
  personaId: PersonaId;
  /** Roleplay characters. */
  difficulty?: Difficulty;
  /** IELTS coach. */
  targetBand?: TargetBand;
  accent: Accent;
  /** One of the character's prepared scenario types (see `PERSONA_CATALOG`). */
  scenarioId?: string;
  /** The user's own scenario or IELTS topic, in place of `scenarioId`. */
  customScenarioText?: string;
  /** Interviewer only. */
  jobSetup?: JobSetup;
  /** Podcast coach only, and required there: the pasted notes, at most `MAX_RAW_NOTES_CHARS`. */
  rawNotes?: string;
  /** Daily life: ids the draw must skip (the one just shown, when the user asks for another). */
  excludeLifeCharacterIds?: string[];
  /** Custom character: either a saved one or fields not saved yet. */
  customCharacterId?: string;
  customCharacter?: CustomCharacterFields;
}

/** The card shown before a conversation. Traditional Chinese, one sentence per field. */
export interface ScenarioBrief {
  youAre: string;
  theyAre: string;
  situation: string;
  yourGoal: string;
}

export type PersonaClientMessage =
  | {
      /** Asks the gateway to generate this session's details and brief. Nothing starts yet. */
      type: "scenario.prepare";
      requestId: string;
      selection: ScenarioSelection;
    }
  | {
      /**
       * Starts the conversation of a prepared brief: history is cleared, the character
       * takes over and speaks first.
       */
      type: "scenario.begin";
      requestId: string;
      briefId: string;
    }
  | {
      /** Turns a free-text description into custom character fields for the user to confirm. */
      type: "character.draft";
      requestId: string;
      description: string;
    }
  | {
      /** Saves a custom character; pass `characterId` to update one. */
      type: "character.save";
      requestId: string;
      fields: CustomCharacterFields;
      characterId?: string;
    }
  | {
      type: "character.list";
      requestId: string;
    };

export type PersonaGatewayEvent =
  | {
      type: "scenario.brief";
      requestId: string;
      briefId: string;
      brief: ScenarioBrief;
      /** Name of the character the user is about to talk to. */
      characterName: string;
      /** Daily life: which character of the pool was drawn. */
      lifeCharacterId?: string;
      /** Podcast coach: one or two Traditional Chinese sentences on what will be discussed. */
      topicSummary?: string;
      /** Podcast coach: the notes, deduplicated and lightly tidied. */
      cleanedNotes?: string[];
    }
  | {
      type: "scenario.failed";
      requestId: string;
      /** Friendly Traditional Chinese message, safe to show as is. */
      message: string;
    }
  | {
      /**
       * The conversation has started. The character's opening line follows as a normal
       * assistant stream (`assistant.text.delta`, `assistant.audio.chunk`, `turn.completed`
       * with an empty `userText`) under `openingTurnId`.
       */
      type: "scenario.started";
      requestId: string;
      briefId: string;
      sessionId: string;
      openingTurnId: string;
      trainingMode: TrainingMode;
      /** Voice the character speaks with (from accent and character). */
      voiceId: string;
    }
  | {
      type: "character.drafted";
      requestId: string;
      fields: CustomCharacterFields;
    }
  | {
      type: "character.saved";
      requestId: string;
      character: SavedCustomCharacter;
    }
  | {
      type: "character.listed";
      requestId: string;
      characters: SavedCustomCharacter[];
    }
  | {
      type: "character.failed";
      requestId: string;
      /** Friendly Traditional Chinese message, safe to show as is. */
      message: string;
    };

export interface ScenarioTypeOption {
  /** Matches the scenario `id` in the character's persona JSON. */
  id: string;
  /** Traditional Chinese label shown on the picker. */
  label: string;
  /** Two or three AI characters take part. */
  group: boolean;
}

export interface PersonaCatalogEntry {
  personaId: PersonaId;
  /** Traditional Chinese role name shown on the character list. */
  label: string;
  /** Character name, empty when it changes each time (daily life, custom). */
  characterName: string;
  trainingMode: TrainingMode;
  /**
   * Prepared scenario types; empty for daily life (the random brief is the scenario),
   * the podcast coach (the notes are) and custom.
   */
  scenarios: ScenarioTypeOption[];
  /** Interviewer: a job setup step comes before the scenario. */
  needsJobSetup: boolean;
}

/** Built-in characters in list order, plus the custom character last. Source: `docs/personas/`. */
export const PERSONA_CATALOG: readonly PersonaCatalogEntry[] = [
  {
    personaId: "colleague",
    label: "同事",
    characterName: "Jamie",
    trainingMode: "roleplay",
    needsJobSetup: false,
    scenarios: [
      { id: "monday_small_talk", label: "週一茶水間閒聊", group: false },
      { id: "ask_for_help", label: "請 Jamie 幫你接手一件事", group: false },
      { id: "policy_rant", label: "聊公司新政策", group: false },
      { id: "task_split_huddle", label: "專案分工 huddle", group: true },
    ],
  },
  {
    personaId: "ielts_coach",
    label: "雅思口說教練",
    characterName: "Olivia",
    trainingMode: "coach",
    needsJobSetup: false,
    scenarios: [
      { id: "part1_drill", label: "Part 1 快問快答", group: false },
      { id: "part2_long_turn", label: "Part 2 獨白", group: false },
      { id: "part3_discussion", label: "Part 3 深度討論", group: false },
      { id: "full_mock", label: "完整模擬考", group: false },
    ],
  },
  {
    personaId: "podcast_coach",
    label: "Podcast 討論教練",
    characterName: "Alex",
    trainingMode: "coach",
    needsJobSetup: false,
    scenarios: [],
  },
  {
    personaId: "manager",
    label: "主管",
    characterName: "Daniel",
    trainingMode: "roleplay",
    needsJobSetup: false,
    scenarios: [
      { id: "status_update", label: "1-on-1 進度匯報", group: false },
      { id: "explain_delay", label: "解釋延誤或出包", group: false },
      { id: "make_a_request", label: "爭取資源或加薪", group: false },
      { id: "weekly_sync_pressure", label: "週會：Daniel 與 Sarah", group: true },
    ],
  },
  {
    personaId: "overseas_client",
    label: "海外客戶",
    characterName: "Rachel",
    trainingMode: "roleplay",
    needsJobSetup: false,
    scenarios: [
      { id: "price_negotiation", label: "價格談判", group: false },
      { id: "complaint_handling", label: "處理客訴", group: false },
      { id: "first_pitch_call", label: "第一次視訊介紹產品", group: false },
      { id: "pre_contract_qa", label: "簽約前 Q&A：Rachel 與 Tom", group: true },
    ],
  },
  {
    personaId: "interviewer",
    label: "面試官",
    characterName: "Karen",
    trainingMode: "roleplay",
    needsJobSetup: true,
    scenarios: [
      { id: "hr_screen", label: "HR 初篩", group: false },
      { id: "behavioral_deep_dive", label: "用人主管行為面試", group: false },
      { id: "situational_and_pressure", label: "情境與壓力題", group: false },
      { id: "panel", label: "Panel 面試", group: true },
    ],
  },
  {
    personaId: "daily_life",
    label: "生活角色",
    characterName: "",
    trainingMode: "roleplay",
    needsJobSetup: false,
    scenarios: [],
  },
  {
    personaId: "custom",
    label: "自訂角色",
    characterName: "",
    trainingMode: "roleplay",
    needsJobSetup: false,
    scenarios: [],
  },
];

export function personaCatalogEntry(personaId: PersonaId): PersonaCatalogEntry {
  return PERSONA_CATALOG.find((entry) => entry.personaId === personaId)!;
}

/** Common roles offered in the interviewer job setup; the user can also type one. */
export const COMMON_JOB_ROLES = [
  "Software Engineer",
  "Product Manager",
  "Data Analyst",
  "UX Designer",
  "Marketing Manager",
  "Sales Manager",
  "Project Manager",
  "Business Analyst",
] as const;
