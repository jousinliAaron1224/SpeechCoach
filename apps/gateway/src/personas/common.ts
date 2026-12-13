import type {
  Accent,
  CustomRelationship,
  CustomSpeakingStyle,
  CustomTrait,
  Difficulty,
  VoiceGender,
} from "@speechcoach/protocol";

/**
 * Shared settings of every roleplay character, from the difficulty table and the
 * "不要太禮貌" rules in `docs/personas/README.md`.
 */
export interface DifficultyProfile {
  cefrCeiling: "B1" | "B2" | "C1";
  /** Spoken length per turn. */
  turnLength: string;
  maxSentences: number;
  patience: string;
  /** How many of the scenario's friction triggers are in play; null means all of them. */
  frictionCount: number | null;
  /** Extra line about giving in, when there is one. */
  concession: string | null;
  slang: string;
  interrupting: string;
  /** How readily the gateway asks for a cut-in via `<turn_state>`. */
  interruptLevel: "never" | "sometimes" | "often";
}

export const DIFFICULTY_PROFILES: Record<Difficulty, DifficultyProfile> = {
  gentle: {
    cefrCeiling: "B1",
    turnLength: "1 to 2 short sentences",
    maxSentences: 2,
    patience: "Patient: wait for the learner and rephrase when they seem lost.",
    frictionCount: 1,
    concession: null,
    slang: "Use little slang.",
    interrupting: "Never cut the learner off.",
    interruptLevel: "never",
  },
  normal: {
    cefrCeiling: "B2",
    turnLength: "1 to 3 short sentences",
    maxSentences: 3,
    patience: "Normal patience.",
    frictionCount: 2,
    concession: null,
    slang: "Everyday spoken English with normal contractions.",
    interrupting:
      "Occasionally cut in when the learner rambles: only when turn_state says interrupt_now: yes.",
    interruptLevel: "sometimes",
  },
  tough: {
    cefrCeiling: "C1",
    turnLength: "1 to 3 short, clipped sentences, spoken fast",
    maxSentences: 3,
    patience: "Impatient: cut straight in with a follow-up when an answer is vague.",
    frictionCount: null,
    concession:
      "Do not give in easily: concede only when the learner gives something concrete in return.",
    slang: "Lots of contractions, slang and phrasal verbs; leave words out the way busy people do.",
    interrupting:
      "Often cut in: whenever turn_state says interrupt_now: yes, and whenever an answer is vague.",
    interruptLevel: "often",
  },
};

/** "Customer service" phrases no roleplay character may use. */
export const BANNED_SERVICE_PHRASES = [
  "Certainly!",
  "Great question!",
  "I'd be happy to help!",
  "Absolutely!",
  "No problem at all!",
  "How can I assist you today?",
  "I completely understand your concern.",
  "Thank you for sharing that.",
] as const;

/** Inworld voices from `VOICE_OPTIONS`, one female and one male per accent. */
export const ACCENT_VOICES: Record<Accent, Record<VoiceGender, string>> = {
  us: { female: "Ashley", male: "Oliver" },
  uk: { female: "Eleanor", male: "Duncan" },
};

export function voiceIdFor(accent: Accent, gender: VoiceGender): string {
  return ACCENT_VOICES[accent][gender];
}

export const ACCENT_ENGLISH: Record<Accent, string> = {
  us: "American English",
  uk: "British English",
};

// ---------------------------------------------------------------------------
// Custom character fields in English, for prompts (`docs/personas/custom-character.md`)
// ---------------------------------------------------------------------------

export const CUSTOM_RELATIONSHIP_ENGLISH: Record<CustomRelationship, string> = {
  boss: "The learner's boss; clear hierarchy.",
  peer: "The learner's colleague at the same level; no power gap.",
  report: "The learner's direct report; the learner is their manager.",
  client: "The learner's client: they pay, the learner is the vendor.",
  vendor: "A vendor selling to the learner, who is the customer.",
  interviewer: "Interviewing the learner for a job.",
  friend: "A friend of the learner.",
  stranger: "A stranger the learner has just met.",
};

/** Who the learner is, for the brief fallback. */
export const CUSTOM_RELATIONSHIP_YOU_ARE_ZH: Record<CustomRelationship, string> = {
  boss: "對方團隊裡的下屬",
  peer: "對方的同事",
  report: "對方的主管",
  client: "負責這位客戶的供應商窗口",
  vendor: "向對方採購的客戶",
  interviewer: "來面試的求職者",
  friend: "對方的朋友",
  stranger: "剛遇到對方的人",
};

export const CUSTOM_TRAIT_ENGLISH: Record<CustomTrait, string> = {
  direct: "direct",
  impatient: "impatient",
  jokey: "jokey",
  picky: "picky about details",
  cold: "cold",
  warm: "warm",
  suspicious: "suspicious",
  complaining: "complains a lot",
  chatty: "chatty",
  quiet: "quiet, says little",
};

export const CUSTOM_SPEAKING_STYLE_ENGLISH: Record<CustomSpeakingStyle, string> = {
  formal: "Formal and polite, full sentences.",
  business_casual: "Business casual with natural contractions.",
  very_casual: "Very casual and relaxed, lots of contractions.",
  terse: "Terse: very short sentences, few words.",
  rambling: "Rambling: wanders off on tangents before getting to the point.",
  slangy: "Slangy: lots of idioms, slang and phrasal verbs.",
};

/** Friction used when the scenario is the user's own and the model gave none. */
export const DEFAULT_FRICTION_TRIGGERS = [
  "If the learner is vague, ask for specifics: what exactly, how much, by when.",
  "Do not accept the learner's first proposal straight away; push back once.",
  "If the learner rambles, ask for the bottom line.",
];
