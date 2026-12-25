import type { PersonaId } from "@speechcoach/protocol";
import { COLLEAGUE } from "./colleague.js";
import { INTERVIEWER } from "./interviewer.js";
import { MANAGER } from "./manager.js";
import { OVERSEAS_CLIENT } from "./overseasClient.js";
import type { CharacterProfile, RoleplayPersonaDefinition } from "./types.js";

export { COLLEAGUE } from "./colleague.js";
export { MANAGER } from "./manager.js";
export { OVERSEAS_CLIENT } from "./overseasClient.js";
export {
  INTERVIEWER,
  INTERVIEWER_MAX_PROBES_PER_QUESTION,
  INTERVIEWER_PROBING_RULES,
  SENIORITY_ENGLISH,
} from "./interviewer.js";
export {
  DAILY_LIFE_DIFFICULTY,
  DAILY_LIFE_NO_REPEAT_WINDOW,
  DAILY_LIFE_POOL,
  LIFE_CHARACTER_ROLES,
  lifeCharacterById,
} from "./dailyLife.js";
export { IELTS_COACH } from "./ieltsCoach.js";
export { PODCAST_COACH, PODCAST_SCENARIO_KEY } from "./podcastCoach.js";
export * from "./common.js";
export type * from "./types.js";

/** Built-in roleplay characters with prepared scenarios, by persona id. */
export const ROLEPLAY_PERSONAS: Readonly<
  Record<RoleplayPersonaDefinition["personaId"], RoleplayPersonaDefinition>
> = {
  colleague: COLLEAGUE,
  manager: MANAGER,
  overseas_client: OVERSEAS_CLIENT,
  interviewer: INTERVIEWER,
};

export function roleplayPersonaOf(personaId: PersonaId): RoleplayPersonaDefinition | null {
  return personaId in ROLEPLAY_PERSONAS
    ? ROLEPLAY_PERSONAS[personaId as RoleplayPersonaDefinition["personaId"]]
    : null;
}

export function characterOf(
  persona: RoleplayPersonaDefinition,
  name: string,
): CharacterProfile {
  return persona.characters.find((character) => character.name === name) ?? persona.characters[0]!;
}
