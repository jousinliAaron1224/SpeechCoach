import type { ScenarioBrief } from "@speechcoach/protocol";
import { voiceIdFor } from "../personas/index.js";
import type { GeneratedScenario } from "./briefGeneration.js";
import type { PodcastMaterial } from "./podcastPreparation.js";
import type { PlannedCharacter, ScenarioPlan } from "./scenarioPlan.js";

/** A generated scenario waiting for `scenario.begin`. */
export interface PreparedScenario {
  briefId: string;
  plan: ScenarioPlan;
  brief: ScenarioBrief;
  details: Record<string, string>;
  setting: string;
  learnerRole: string;
  /** Lead first, with the custom character's generated name. */
  cast: PlannedCharacter[];
  learnerGoal: string | null;
  interlocutorGoal: string | null;
  /** Every friction rule of the scenario; the difficulty decides how many are in play. */
  frictionTriggers: string[];
  closingCondition: string | null;
  /** Podcast coach: what the conversation is about. */
  podcast: PodcastMaterial | null;
  voiceId: string;
}

export function finalizePreparedScenario(
  briefId: string,
  plan: ScenarioPlan,
  generated: GeneratedScenario,
  podcast: PodcastMaterial | null = null,
): PreparedScenario {
  const cast = plan.cast.map((character, index) =>
    index === 0 && generated.character
      ? { ...character, name: generated.character.name, gender: generated.character.gender }
      : character,
  );
  const lead = cast[0]!;
  return {
    briefId,
    plan,
    brief: generated.brief,
    details: generated.details,
    setting: generated.setting,
    learnerRole: generated.learnerRole,
    cast,
    learnerGoal: generated.rules?.learnerGoal ?? plan.learnerGoal,
    interlocutorGoal: generated.rules?.interlocutorGoal ?? plan.interlocutorGoal,
    frictionTriggers:
      generated.rules && generated.rules.frictionTriggers.length > 0
        ? generated.rules.frictionTriggers
        : plan.frictionTriggers,
    closingCondition: generated.rules?.closingCondition ?? plan.closingCondition,
    podcast,
    // Group scenes keep one voice for now (multi-voice is Ticket 12): the lead's.
    voiceId: voiceIdFor(plan.accent, lead.gender),
  };
}

/** What `sessions.scenario_brief` stores for one conversation. */
export function scenarioBriefRecord(prepared: PreparedScenario): Record<string, unknown> {
  return {
    brief: prepared.brief,
    characterName: prepared.cast[0]!.name,
    cast: prepared.cast.map((character) => character.name),
    ...(prepared.plan.lifeCharacterId ? { lifeCharacterId: prepared.plan.lifeCharacterId } : {}),
    details: prepared.details,
    setting: prepared.setting,
    learnerRole: prepared.learnerRole,
    seed: prepared.plan.seed,
    voiceId: prepared.voiceId,
    ...(prepared.plan.customScenarioText
      ? { customScenarioText: prepared.plan.customScenarioText }
      : {}),
    ...(prepared.podcast
      ? {
          topicSummary: prepared.podcast.topicSummary,
          cleanedNotes: prepared.podcast.cleanedNotes,
        }
      : {}),
    ...(prepared.plan.jobSetup ? { jobSetup: prepared.plan.jobSetup } : {}),
    ...(prepared.plan.customCharacter ? { customCharacter: prepared.plan.customCharacter } : {}),
  };
}
