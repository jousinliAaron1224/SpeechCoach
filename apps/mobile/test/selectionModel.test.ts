import { describe, expect, it } from "vitest";
import { MAX_CUSTOM_TRAITS, PERSONA_CATALOG } from "@speechcoach/protocol";
import {
  DEFAULT_REMEMBERED_SETUP,
  buildCustomSelection,
  buildSelection,
  canFinishJobSetup,
  customDraftFromFields,
  customDraftToFields,
  emptyCustomDraft,
  initialSetupDraft,
  levelChoiceFor,
  pickJobRole,
  toggleTrait,
  typeJobRole,
  upsertSavedCharacter,
  withPastedNotes,
  withShownLifeCharacter,
} from "../src/scenario/selectionModel";

const remembered = { accent: "uk", difficulty: "tough" } as const;

describe("Character selection model", () => {
  it("starts a built-in character with the remembered accent and difficulty; only the interviewer asks about the job first", () => {
    for (const entry of PERSONA_CATALOG) {
      if (entry.personaId === "custom") continue;
      const draft = initialSetupDraft(entry.personaId, remembered);
      expect(draft.accent).toBe("uk");
      expect(draft.difficulty).toBe("tough");
      expect(draft.step).toBe(entry.personaId === "interviewer" ? "job" : "options");
    }
  });

  it("offers target bands to the IELTS coach and difficulties to everyone else", () => {
    const coach = levelChoiceFor("ielts_coach");
    expect(coach.kind).toBe("targetBand");
    expect(coach.options.map((o) => o.label)).toEqual(["5.5", "6.5", "7+"]);
    const colleague = levelChoiceFor("colleague");
    expect(colleague.kind).toBe("difficulty");
    expect(colleague.options.map((o) => o.label)).toEqual(["溫和", "一般", "難搞"]);
  });

  it("builds a selection for a prepared scenario, or for the user's own text", () => {
    const draft = initialSetupDraft("colleague", DEFAULT_REMEMBERED_SETUP);
    expect(buildSelection(draft, { kind: "prepared", scenarioId: "monday_small_talk" })).toEqual({
      personaId: "colleague",
      accent: "us",
      difficulty: "normal",
      scenarioId: "monday_small_talk",
    });
    expect(buildSelection(draft, { kind: "prepared", scenarioId: "not_a_scenario" })).toBeNull();
    expect(buildSelection(draft, { kind: "ownText" })).toBeNull();
    expect(
      buildSelection({ ...draft, customScenarioText: "  Ask for a day off  " }, { kind: "ownText" }),
    ).toEqual({
      personaId: "colleague",
      accent: "us",
      difficulty: "normal",
      customScenarioText: "Ask for a day off",
    });
  });

  it("sends a target band, not a difficulty, for the IELTS coach", () => {
    const draft = { ...initialSetupDraft("ielts_coach", remembered), targetBand: "7+" as const };
    expect(buildSelection(draft, { kind: "prepared", scenarioId: "full_mock" })).toEqual({
      personaId: "ielts_coach",
      accent: "uk",
      targetBand: "7+",
      scenarioId: "full_mock",
    });
  });

  it("needs a role and seniority for the interviewer; a typed role wins and the JD is optional", () => {
    let draft = initialSetupDraft("interviewer", DEFAULT_REMEMBERED_SETUP);
    expect(canFinishJobSetup(draft.job)).toBe(false);
    expect(buildSelection(draft, { kind: "prepared", scenarioId: "hr_screen" })).toBeNull();

    draft = { ...draft, job: pickJobRole(draft.job, "Product Manager") };
    expect(canFinishJobSetup(draft.job)).toBe(false);
    draft = { ...draft, job: { ...draft.job, seniority: "3_7_years" } };
    expect(canFinishJobSetup(draft.job)).toBe(true);
    expect(buildSelection(draft, { kind: "prepared", scenarioId: "hr_screen" })?.jobSetup).toEqual({
      role: "Product Manager",
      seniority: "3_7_years",
    });

    // Typing replaces the picked role; picking again clears the typing
    draft = { ...draft, job: typeJobRole(draft.job, "Game Designer") };
    expect(draft.job.pickedRole).toBeNull();
    draft = { ...draft, job: { ...draft.job, jobDescription: "  Ship live ops events  " } };
    expect(buildSelection(draft, { kind: "prepared", scenarioId: "panel" })?.jobSetup).toEqual({
      role: "Game Designer",
      seniority: "3_7_years",
      jobDescription: "Ship live ops events",
    });
    draft = { ...draft, job: pickJobRole(draft.job, "UX Designer") };
    expect(draft.job.typedRole).toBe("");
    expect(draft.job.pickedRole).toBe("UX Designer");
    // Picking the same role again unpicks it
    expect(pickJobRole(draft.job, "UX Designer").pickedRole).toBeNull();
  });

  it("draws daily life at random only, skipping the characters already shown", () => {
    const draft = initialSetupDraft("daily_life", DEFAULT_REMEMBERED_SETUP);
    expect(buildSelection(draft, { kind: "prepared", scenarioId: "x" })).toBeNull();
    expect(buildSelection(draft, { kind: "random" })).toEqual({
      personaId: "daily_life",
      accent: "us",
      difficulty: "normal",
    });
    expect(buildSelection(draft, { kind: "random" }, ["barista"])?.excludeLifeCharacterIds).toEqual([
      "barista",
    ]);
    expect(withShownLifeCharacter([], "barista")).toEqual(["barista"]);
    expect(withShownLifeCharacter(["barista"], "landlord")).toEqual(["barista", "landlord"]);
    expect(withShownLifeCharacter(["barista"], "barista")).toEqual(["barista"]);
    expect(withShownLifeCharacter(["barista"], null)).toEqual(["barista"]);
  });

  it("caps custom traits at three", () => {
    let traits = toggleTrait([], "direct");
    traits = toggleTrait(traits, "picky");
    traits = toggleTrait(traits, "cold");
    expect(traits).toHaveLength(MAX_CUSTOM_TRAITS);
    expect(toggleTrait(traits, "warm")).toEqual(traits);
    expect(toggleTrait(traits, "picky")).toEqual(["direct", "cold"]);
  });

  it("turns the custom form into fields once role, relationship and speaking style are set", () => {
    const draft = emptyCustomDraft(remembered);
    expect(draft.accent).toBe("uk");
    expect(customDraftToFields(draft)).toBeNull();
    const filled = {
      ...draft,
      role: " Procurement manager ",
      relationship: "client" as const,
      speakingStyle: "terse" as const,
      traits: ["direct" as const],
      scenario: " Delay the delivery ",
    };
    const fields = customDraftToFields(filled);
    expect(fields).toEqual({
      role: "Procurement manager",
      relationship: "client",
      traits: ["direct"],
      speakingStyle: "terse",
      difficulty: "tough",
      accent: "uk",
      scenario: "Delay the delivery",
    });
    expect(customDraftToFields(customDraftFromFields(fields!))).toEqual(fields);

    expect(buildCustomSelection(filled, null)).toEqual({
      personaId: "custom",
      difficulty: "tough",
      accent: "uk",
      customCharacter: fields,
    });
    expect(buildCustomSelection(filled, "char-1")).toEqual({
      personaId: "custom",
      difficulty: "tough",
      accent: "uk",
      customCharacterId: "char-1",
    });
    expect(buildCustomSelection(draft, "char-1")).toBeNull();
  });

  it("puts a newly saved character first and updates one saved before in place", () => {
    const fields = customDraftToFields({
      ...emptyCustomDraft(remembered),
      role: "Landlord",
      relationship: "stranger",
      speakingStyle: "formal",
    })!;
    const a = { characterId: "a", fields };
    const b = { characterId: "b", fields };
    expect(upsertSavedCharacter([a], b).map((c) => c.characterId)).toEqual(["b", "a"]);
    const renamed = { characterId: "a", fields: { ...fields, role: "Neighbour" } };
    const list = upsertSavedCharacter([b, a], renamed);
    expect(list.map((c) => c.characterId)).toEqual(["b", "a"]);
    expect(list[1]!.fields.role).toBe("Neighbour");
  });
});

describe("podcast notes", () => {
  it("adds pasted text on its own line, ignores an empty clipboard and stays within the limit", () => {
    expect(withPastedNotes("", " a \n")).toBe("a");
    expect(withPastedNotes("a\n", "b")).toBe("a\nb");
    expect(withPastedNotes("a", "  ")).toBe("a");
    expect(withPastedNotes("a", "x".repeat(5000))).toHaveLength(4000);
  });
});
