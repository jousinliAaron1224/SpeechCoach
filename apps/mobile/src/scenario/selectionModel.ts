/**
 * Pure choices behind picking a character: the setup draft, the custom character form,
 * and turning either into the `ScenarioSelection` the gateway prepares a brief from.
 * Free of React Native imports so it can be unit-tested in plain Node.
 */
import {
  COMMON_JOB_ROLES,
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  MAX_CUSTOM_TRAITS,
  MAX_RAW_NOTES_CHARS,
  TARGET_BANDS,
  personaCatalogEntry,
  type Accent,
  type CustomCharacterFields,
  type CustomRelationship,
  type CustomSpeakingStyle,
  type CustomTrait,
  type Difficulty,
  type JobSetup,
  type PersonaId,
  type SavedCustomCharacter,
  type ScenarioSelection,
  type Seniority,
  type TargetBand,
} from "@speechcoach/protocol";

/** Built-in characters: everyone on the list except the custom character. */
export type BuiltInPersonaId = Exclude<PersonaId, "custom">;

/** Choices that carry over from one practice to the next. */
export interface RememberedSetup {
  accent: Accent;
  difficulty: Difficulty;
}

export const DEFAULT_REMEMBERED_SETUP: RememberedSetup = {
  accent: "us",
  difficulty: "normal",
};

const DEFAULT_TARGET_BAND: TargetBand = "6.5";

// ---------------------------------------------------------------------------
// Built-in character setup
// ---------------------------------------------------------------------------

export interface JobDraft {
  /** One of `COMMON_JOB_ROLES`, or null when none is picked. */
  pickedRole: string | null;
  /** A role the user typed; used instead of the picked one when not blank. */
  typedRole: string;
  seniority: Seniority | null;
  jobDescription: string;
}

export interface SetupDraft {
  personaId: BuiltInPersonaId;
  /** The interviewer asks about the job first; everyone else starts at the options. */
  step: "job" | "options";
  difficulty: Difficulty;
  targetBand: TargetBand;
  accent: Accent;
  job: JobDraft;
  /** The user's own scenario (or IELTS topic), typed in place of a prepared one. */
  customScenarioText: string;
  /** Podcast coach: the pasted notes. */
  rawNotes: string;
}

export function initialSetupDraft(
  personaId: BuiltInPersonaId,
  remembered: RememberedSetup,
): SetupDraft {
  return {
    personaId,
    step: personaCatalogEntry(personaId).needsJobSetup ? "job" : "options",
    difficulty: remembered.difficulty,
    targetBand: DEFAULT_TARGET_BAND,
    accent: remembered.accent,
    job: { pickedRole: null, typedRole: "", seniority: null, jobDescription: "" },
    customScenarioText: "",
    rawNotes: "",
  };
}

/** The role the interview is for: what was typed wins over what was picked. */
export function jobRoleOf(job: JobDraft): string {
  const typed = job.typedRole.trim();
  if (typed.length > 0) return typed;
  return job.pickedRole ?? "";
}

export function canFinishJobSetup(job: JobDraft): boolean {
  return jobRoleOf(job).length > 0 && job.seniority !== null;
}

export function toJobSetup(job: JobDraft): JobSetup | null {
  const role = jobRoleOf(job);
  if (role.length === 0 || job.seniority === null) return null;
  const jobDescription = job.jobDescription.trim();
  return {
    role,
    seniority: job.seniority,
    ...(jobDescription.length > 0 ? { jobDescription } : {}),
  };
}

/** Picking a common role clears whatever was typed, and picking it again unpicks it. */
export function pickJobRole(job: JobDraft, role: string): JobDraft {
  return {
    ...job,
    pickedRole: job.pickedRole === role ? null : role,
    typedRole: "",
  };
}

/** Typing a role replaces the picked one. */
export function typeJobRole(job: JobDraft, text: string): JobDraft {
  return { ...job, typedRole: text, pickedRole: text.trim().length > 0 ? null : job.pickedRole };
}

export const JOB_ROLE_OPTIONS: readonly string[] = COMMON_JOB_ROLES;

/** How hard the character is: three difficulties, or the IELTS coach's target bands. */
export type LevelChoice =
  | { kind: "difficulty"; label: string; options: Array<{ value: Difficulty; label: string }> }
  | { kind: "targetBand"; label: string; options: Array<{ value: TargetBand; label: string }> };

export function levelChoiceFor(personaId: PersonaId): LevelChoice {
  if (personaId === "ielts_coach") {
    return {
      kind: "targetBand",
      label: "目標分數",
      options: TARGET_BANDS.map((band) => ({ value: band, label: band })),
    };
  }
  return {
    kind: "difficulty",
    label: "難度",
    options: DIFFICULTIES.map((difficulty) => ({
      value: difficulty,
      label: DIFFICULTY_LABELS[difficulty],
    })),
  };
}

/** Field name above a character's prepared scenario types. */
export function scenarioFieldLabelFor(personaId: PersonaId): string {
  if (personaId === "ielts_coach") return "練習類型";
  if (personaId === "interviewer") return "面試類型";
  return "情境";
}

/** Placeholder of the "my own scenario" field. */
export function customScenarioPlaceholderFor(personaId: PersonaId): string {
  return personaId === "ielts_coach" ? "自己輸入題目" : "自己輸入";
}

/** Daily life has no scenario types: the random brief is the scenario. */
export function drawsRandomCharacter(personaId: PersonaId): boolean {
  return personaId === "daily_life";
}

/** The podcast coach talks about pasted notes: no scenario types and no difficulty. */
export function talksAboutNotes(personaId: PersonaId): boolean {
  return personaId === "podcast_coach";
}

export function limitNotes(text: string): string {
  return text.slice(0, MAX_RAW_NOTES_CHARS);
}

/** Pasting adds to what is already there, on a line of its own. */
export function withPastedNotes(notes: string, pasted: string): string {
  const text = pasted.trim();
  if (text.length === 0) return notes;
  const kept = notes.trimEnd();
  return limitNotes(kept.length > 0 ? `${kept}\n${text}` : text);
}

export type ScenarioChoice =
  | { kind: "prepared"; scenarioId: string }
  | { kind: "ownText" }
  | { kind: "notes" }
  | { kind: "random" };

/**
 * What the gateway needs to prepare a brief, or null when the draft is not ready for
 * that choice (no job yet, an empty own scenario, a scenario the character does not have).
 */
export function buildSelection(
  draft: SetupDraft,
  choice: ScenarioChoice,
  excludeLifeCharacterIds: readonly string[] = [],
): ScenarioSelection | null {
  if (talksAboutNotes(draft.personaId)) {
    const rawNotes = draft.rawNotes.trim();
    if (choice.kind !== "notes" || rawNotes.length === 0) return null;
    return { personaId: draft.personaId, accent: draft.accent, rawNotes };
  }

  const entry = personaCatalogEntry(draft.personaId);
  const base: ScenarioSelection = {
    personaId: draft.personaId,
    accent: draft.accent,
    ...(draft.personaId === "ielts_coach"
      ? { targetBand: draft.targetBand }
      : { difficulty: draft.difficulty }),
  };

  if (drawsRandomCharacter(draft.personaId)) {
    if (choice.kind !== "random") return null;
    return excludeLifeCharacterIds.length > 0
      ? { ...base, excludeLifeCharacterIds: [...excludeLifeCharacterIds] }
      : base;
  }

  let withJob = base;
  if (entry.needsJobSetup) {
    const jobSetup = toJobSetup(draft.job);
    if (!jobSetup) return null;
    withJob = { ...base, jobSetup };
  }

  switch (choice.kind) {
    case "prepared":
      if (!entry.scenarios.some((scenario) => scenario.id === choice.scenarioId)) {
        return null;
      }
      return { ...withJob, scenarioId: choice.scenarioId };
    case "ownText": {
      const text = draft.customScenarioText.trim();
      if (text.length === 0) return null;
      return { ...withJob, customScenarioText: text };
    }
    case "random":
    case "notes":
      return null;
  }
}

/** Daily life "換一個": every character already shown this time is skipped, the current one too. */
export function withShownLifeCharacter(
  shown: readonly string[],
  lifeCharacterId: string | null,
): string[] {
  if (lifeCharacterId === null || shown.includes(lifeCharacterId)) return [...shown];
  return [...shown, lifeCharacterId];
}

// ---------------------------------------------------------------------------
// Custom character form
// ---------------------------------------------------------------------------

export interface CustomCharacterDraft {
  role: string;
  relationship: CustomRelationship | null;
  traits: CustomTrait[];
  speakingStyle: CustomSpeakingStyle | null;
  difficulty: Difficulty;
  accent: Accent;
  scenario: string;
}

export function emptyCustomDraft(remembered: RememberedSetup): CustomCharacterDraft {
  return {
    role: "",
    relationship: null,
    traits: [],
    speakingStyle: null,
    difficulty: remembered.difficulty,
    accent: remembered.accent,
    scenario: "",
  };
}

/** Adds or removes a trait; a fourth one is not taken. */
export function toggleTrait(traits: readonly CustomTrait[], trait: CustomTrait): CustomTrait[] {
  if (traits.includes(trait)) return traits.filter((item) => item !== trait);
  if (traits.length >= MAX_CUSTOM_TRAITS) return [...traits];
  return [...traits, trait];
}

/** The fields to send, or null while something required is missing. */
export function customDraftToFields(draft: CustomCharacterDraft): CustomCharacterFields | null {
  const role = draft.role.trim();
  if (role.length === 0 || draft.relationship === null || draft.speakingStyle === null) {
    return null;
  }
  return {
    role,
    relationship: draft.relationship,
    traits: draft.traits.slice(0, MAX_CUSTOM_TRAITS),
    speakingStyle: draft.speakingStyle,
    difficulty: draft.difficulty,
    accent: draft.accent,
    scenario: draft.scenario.trim(),
  };
}

export function customDraftFromFields(fields: CustomCharacterFields): CustomCharacterDraft {
  return {
    role: fields.role,
    relationship: fields.relationship,
    traits: fields.traits.slice(0, MAX_CUSTOM_TRAITS),
    speakingStyle: fields.speakingStyle,
    difficulty: fields.difficulty,
    accent: fields.accent,
    scenario: fields.scenario,
  };
}

/**
 * A custom character as a brief request: the saved one by id when the form still
 * matches it, otherwise the fields as they are on screen.
 */
export function buildCustomSelection(
  draft: CustomCharacterDraft,
  savedCharacterId: string | null,
): ScenarioSelection | null {
  const fields = customDraftToFields(draft);
  if (!fields) return null;
  const base: ScenarioSelection = {
    personaId: "custom",
    difficulty: fields.difficulty,
    accent: fields.accent,
  };
  return savedCharacterId !== null
    ? { ...base, customCharacterId: savedCharacterId }
    : { ...base, customCharacter: fields };
}

/** A saved character replaces its older copy, or joins the top of the list. */
export function upsertSavedCharacter(
  list: readonly SavedCustomCharacter[],
  saved: SavedCustomCharacter,
): SavedCustomCharacter[] {
  const index = list.findIndex((item) => item.characterId === saved.characterId);
  if (index === -1) return [saved, ...list];
  const next = [...list];
  next[index] = saved;
  return next;
}
