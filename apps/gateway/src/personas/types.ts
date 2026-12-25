import type { Difficulty, PersonaId, TargetBand, VoiceGender } from "@speechcoach/protocol";

/**
 * Character definitions transcribed from the `persona` JSON at the end of each file in
 * `docs/personas/`. English fields feed the prompts; the Traditional Chinese fields are
 * the fallback wording of the brief when the model leaves a field out.
 */

export interface CharacterProfile {
  name: string;
  role: string;
  /** Picks the voice: a female or male voice of the chosen accent. */
  gender: VoiceGender;
  personalityTraits: string[];
  relationshipAndPowerDistance?: string;
  speakingStyle?: string;
  /** Group scenes: what this character wants in the scene. */
  stance?: string;
  /** Catchphrases or lines the character typically uses. */
  typicalLines?: string[];
}

export interface RoleplayScenarioDefinition {
  /** Matches `PERSONA_CATALOG` and the scenario `id` in the persona JSON. */
  id: string;
  labelZh: string;
  group: boolean;
  /** Names of the characters in the scene, lead first. */
  cast: string[];
  learnerGoal: string;
  interlocutorGoal: string;
  frictionTriggers: string[];
  /** Details the model invents for each session. */
  randomDetails: string[];
  closingCondition: string;
  /** Brief fallbacks, from the scenario tables of the persona docs. */
  situationZh: string;
  learnerGoalZh: string;
  /** Manager `make_a_request`: one is drawn per session. */
  requestTypes?: string[];
  /** Interviewer: the order of the interview. */
  flow?: string[];
  /** Interviewer `situational_and_pressure`: two are drawn per session. */
  pressurePool?: string[];
  /** Interviewer panel: how the two interviewers share the floor. */
  turnRule?: string;
}

export interface RoleplayPersonaDefinition {
  personaId: Exclude<PersonaId, "ielts_coach" | "podcast_coach" | "daily_life" | "custom">;
  labelZh: string;
  /** Every character of this persona file; the lead of each scenario is listed in its cast. */
  characters: CharacterProfile[];
  difficulty: Record<Difficulty, string>;
  /** Persona-specific behaviour, e.g. the interviewer's probing rules. */
  behaviourRules: string[];
  /** Lines showing how this character is not overly polite. */
  bluntLines: string[];
  scenarios: RoleplayScenarioDefinition[];
  /** Brief fallbacks. */
  youAreZh: string;
  theyAreZh: (characterName: string) => string;
}

export interface LifeCharacterDefinition {
  id: string;
  category: "food" | "travel" | "home" | "shopping" | "health_public" | "social";
  /** Lead character; a group character also has `participants`. */
  name: string;
  gender: VoiceGender;
  traits: string[];
  channel?: "phone";
  situationSeed: string;
  learnerGoal: string;
  friction: string[];
  group?: boolean;
  participants?: Array<{ name: string; gender: VoiceGender; traits: string[] }>;
  /** From the pool table in `docs/personas/06-daily-life.md`. */
  roleZh: string;
  situationZh: string;
  learnerGoalZh: string;
}

export interface IeltsPracticeTypeDefinition {
  id: "part1_drill" | "part2_long_turn" | "part3_discussion" | "full_mock";
  labelZh: string;
  minutes: number | string;
  feedback: string;
  prepSeconds?: number;
  talkSeconds?: number;
  givesBandEstimate?: boolean;
  /** How the coach runs this practice type, for the prompt. */
  howToRun: string;
  randomDetails: string[];
  situationZh: string;
}

export interface IeltsCoachDefinition {
  personaId: "ielts_coach";
  character: CharacterProfile;
  targetBands: Record<TargetBand, string>;
  coachingRules: string[];
  practiceTypes: IeltsPracticeTypeDefinition[];
}
