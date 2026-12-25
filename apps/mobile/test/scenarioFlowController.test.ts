import { describe, expect, it } from "vitest";
import type {
  PersonaClientMessage,
  PersonaGatewayEvent,
  ScenarioBrief,
} from "@speechcoach/protocol";
import {
  REQUEST_TIMEOUT_MS,
  UNREACHABLE_MESSAGE,
  createScenarioFlowController,
} from "../src/scenario/createScenarioFlowController";
import { DEFAULT_REMEMBERED_SETUP, type RememberedSetup } from "../src/scenario/selectionModel";

const BRIEF: ScenarioBrief = {
  youAre: "你是剛加入團隊的工程師",
  theyAre: "對方是同事 Jamie",
  situation: "週一早上在茶水間遇到",
  yourGoal: "自然地聊上幾句",
};

function createHarness(options: { connected?: boolean } = {}) {
  const sent: PersonaClientMessage[] = [];
  let connected = options.connected ?? true;
  let eventListener: ((event: PersonaGatewayEvent) => void) | null = null;
  let connectionListener: (() => void) | null = null;
  const timers: Array<{ delayMs: number; callback: () => void; active: boolean }> = [];
  const counters = { conversationsEnded: 0 };
  let remembered: RememberedSetup = { ...DEFAULT_REMEMBERED_SETUP };

  const flow = createScenarioFlowController({
    channel: {
      send(message) {
        if (!connected) return false;
        sent.push(message);
        return true;
      },
      subscribe(listener) {
        eventListener = listener;
        return () => {
          eventListener = null;
        };
      },
      isConnected: () => connected,
      subscribeConnection(listener) {
        connectionListener = listener;
        return () => {
          connectionListener = null;
        };
      },
      endConversation() {
        counters.conversationsEnded += 1;
      },
    },
    preferences: {
      get: () => remembered,
      setAccent(accent) {
        remembered = { ...remembered, accent };
      },
      setDifficulty(difficulty) {
        remembered = { ...remembered, difficulty };
      },
    },
    scheduleTimer(callback, delayMs) {
      const timer = { delayMs, callback, active: true };
      timers.push(timer);
      return () => {
        timer.active = false;
      };
    },
  });

  return {
    flow,
    sent,
    counters,
    remembered: () => remembered,
    emit(event: PersonaGatewayEvent) {
      eventListener?.(event);
    },
    setConnected(value: boolean) {
      connected = value;
      connectionListener?.();
    },
    fireTimers(delayMs: number) {
      for (const timer of timers) {
        if (timer.active && timer.delayMs === delayMs) {
          timer.active = false;
          timer.callback();
        }
      }
    },
    last<T extends PersonaClientMessage["type"]>(type: T) {
      const found = sent.filter((m) => m.type === type);
      const message = found[found.length - 1];
      if (!message) throw new Error(`Expected a ${type} message`);
      return message as Extract<PersonaClientMessage, { type: T }>;
    },
  };
}

describe("Character selection flow", () => {
  it("opens on the character list; nothing is sent until a scenario is picked", () => {
    const h = createHarness();
    expect(h.flow.getState().screen).toBe("characters");
    h.flow.openCharacter("colleague");
    expect(h.flow.getState().screen).toBe("setup");
    h.flow.setDifficulty("gentle");
    h.flow.setAccent("uk");
    expect(h.sent).toEqual([]);
  });

  it("goes from scenario to brief to conversation, with the character's name as the title", () => {
    const h = createHarness();
    h.flow.openCharacter("colleague");
    h.flow.setAccent("uk");
    h.flow.chooseScenario("ask_for_help");

    const prepare = h.last("scenario.prepare");
    expect(prepare.selection).toEqual({
      personaId: "colleague",
      accent: "uk",
      difficulty: "normal",
      scenarioId: "ask_for_help",
    });
    expect(h.flow.getState().screen).toBe("brief");
    expect(h.flow.getState().brief?.status).toBe("preparing");
    expect(h.flow.getState().brief?.canDrawAnother).toBe(false);

    h.emit({
      type: "scenario.brief",
      requestId: prepare.requestId,
      briefId: "brief-1",
      brief: BRIEF,
      characterName: "Jamie",
    });
    expect(h.flow.getState().brief).toMatchObject({ status: "ready", brief: BRIEF, title: "Jamie" });

    h.flow.begin();
    const begin = h.last("scenario.begin");
    expect(begin.briefId).toBe("brief-1");
    expect(h.flow.getState().brief?.status).toBe("starting");

    h.emit({
      type: "scenario.started",
      requestId: begin.requestId,
      briefId: "brief-1",
      sessionId: "sess-9",
      openingTurnId: "opening-1",
      trainingMode: "roleplay",
      voiceId: "Eleanor",
    });
    expect(h.flow.getState().screen).toBe("conversation");
    expect(h.flow.getState().conversation).toEqual({
      personaId: "colleague",
      title: "Jamie",
      sessionId: "sess-9",
      voiceId: "Eleanor",
      trainingMode: "roleplay",
      notes: [],
    });
  });

  it("remembers the accent and difficulty for the next character", () => {
    const h = createHarness();
    h.flow.openCharacter("manager");
    h.flow.setAccent("uk");
    h.flow.setDifficulty("tough");
    h.flow.back();
    h.flow.openCharacter("overseas_client");
    expect(h.flow.getState().setup).toMatchObject({ accent: "uk", difficulty: "tough" });
  });

  it("sends the user's own scenario text and the IELTS target band", () => {
    const h = createHarness();
    h.flow.openCharacter("ielts_coach");
    h.flow.setTargetBand("5.5");
    h.flow.submitOwnScenario();
    expect(h.sent).toEqual([]);
    h.flow.setCustomScenarioText("Describe a place you love");
    h.flow.submitOwnScenario();
    expect(h.last("scenario.prepare").selection).toEqual({
      personaId: "ielts_coach",
      accent: "us",
      targetBand: "5.5",
      customScenarioText: "Describe a place you love",
    });
  });

  it("asks the interviewer's job first, then steps back through it", () => {
    const h = createHarness();
    h.flow.openCharacter("interviewer");
    expect(h.flow.getState().setup?.step).toBe("job");
    h.flow.finishJobSetup();
    expect(h.flow.getState().setup?.step).toBe("job");

    h.flow.pickJobRole("Data Analyst");
    h.flow.setSeniority("new_grad");
    h.flow.setJobDescription("SQL and dashboards");
    h.flow.finishJobSetup();
    expect(h.flow.getState().setup?.step).toBe("options");

    h.flow.chooseScenario("behavioral_deep_dive");
    expect(h.last("scenario.prepare").selection.jobSetup).toEqual({
      role: "Data Analyst",
      seniority: "new_grad",
      jobDescription: "SQL and dashboards",
    });

    expect(h.flow.back()).toBe(true);
    expect(h.flow.getState().screen).toBe("setup");
    expect(h.flow.getState().setup?.step).toBe("options");
    h.flow.back();
    expect(h.flow.getState().setup?.step).toBe("job");
    h.flow.back();
    expect(h.flow.getState().screen).toBe("characters");
    expect(h.flow.back()).toBe(false);
  });

  it("daily life prepares a brief straight away and 換一個 skips every character already shown", () => {
    const h = createHarness();
    h.flow.openCharacter("daily_life");
    h.flow.chooseScenario("anything");
    expect(h.sent).toEqual([]);
    h.flow.drawLifeCharacter();
    const first = h.last("scenario.prepare");
    expect(first.selection.excludeLifeCharacterIds).toBeUndefined();
    expect(h.flow.getState().brief?.canDrawAnother).toBe(true);
    expect(h.flow.getState().brief?.title).toBe("生活角色");

    h.emit({
      type: "scenario.brief",
      requestId: first.requestId,
      briefId: "b1",
      brief: BRIEF,
      characterName: "Leo",
      lifeCharacterId: "barista",
    });
    h.flow.drawAnother();
    const second = h.last("scenario.prepare");
    expect(second.selection.excludeLifeCharacterIds).toEqual(["barista"]);
    expect(h.flow.getState().brief?.status).toBe("preparing");

    h.emit({
      type: "scenario.brief",
      requestId: second.requestId,
      briefId: "b2",
      brief: BRIEF,
      characterName: "Sophie",
      lifeCharacterId: "hotel_front_desk",
    });
    expect(h.flow.getState().brief?.title).toBe("Sophie");
    h.flow.drawAnother();
    expect(h.last("scenario.prepare").selection.excludeLifeCharacterIds).toEqual([
      "barista",
      "hotel_front_desk",
    ]);
  });

  it("shows a friendly failure with a retry, and ignores answers to requests it gave up on", () => {
    const h = createHarness();
    h.flow.openCharacter("manager");
    h.flow.chooseScenario("status_update");
    const first = h.last("scenario.prepare");
    h.emit({ type: "scenario.failed", requestId: first.requestId, message: "前情提要暫時準備不好" });
    expect(h.flow.getState().brief).toMatchObject({
      status: "failed",
      failureMessage: "前情提要暫時準備不好",
    });

    h.flow.retryPrepare();
    const retry = h.last("scenario.prepare");
    expect(retry.requestId).not.toBe(first.requestId);
    expect(retry.selection).toEqual(first.selection);
    expect(h.flow.getState().brief?.status).toBe("preparing");

    // A late answer to the first request changes nothing
    h.emit({
      type: "scenario.brief",
      requestId: first.requestId,
      briefId: "stale",
      brief: BRIEF,
      characterName: "Daniel",
    });
    expect(h.flow.getState().brief?.status).toBe("preparing");
  });

  it("gives up on a brief that never comes", () => {
    const h = createHarness();
    h.flow.openCharacter("manager");
    h.flow.chooseScenario("status_update");
    h.fireTimers(REQUEST_TIMEOUT_MS);
    expect(h.flow.getState().brief).toMatchObject({
      status: "failed",
      failureMessage: UNREACHABLE_MESSAGE,
    });
  });

  it("keeps the brief when starting fails, so 開始 can be pressed again", () => {
    const h = createHarness();
    h.flow.openCharacter("colleague");
    h.flow.chooseScenario("policy_rant");
    h.emit({
      type: "scenario.brief",
      requestId: h.last("scenario.prepare").requestId,
      briefId: "b1",
      brief: BRIEF,
      characterName: "Jamie",
    });
    h.flow.begin();
    h.emit({ type: "scenario.failed", requestId: h.last("scenario.begin").requestId, message: "請再試一次" });
    expect(h.flow.getState().brief).toMatchObject({
      status: "ready",
      brief: BRIEF,
      failureMessage: "請再試一次",
    });
    h.flow.begin();
    expect(h.sent.filter((m) => m.type === "scenario.begin")).toHaveLength(2);
  });

  it("waits for the connection before asking, and fails what the lost session was asked", () => {
    const h = createHarness({ connected: false });
    h.flow.openCharacter("colleague");
    h.flow.chooseScenario("monday_small_talk");
    expect(h.sent).toEqual([]);
    expect(h.flow.getState().brief?.status).toBe("preparing");

    h.setConnected(true);
    expect(h.sent.map((m) => m.type)).toEqual(["scenario.prepare"]);

    h.setConnected(false);
    expect(h.flow.getState().brief).toMatchObject({
      status: "failed",
      failureMessage: UNREACHABLE_MESSAGE,
    });
  });

  it("ends a conversation that starts after the user left the brief", () => {
    const h = createHarness();
    h.flow.openCharacter("colleague");
    h.flow.chooseScenario("monday_small_talk");
    h.emit({
      type: "scenario.brief",
      requestId: h.last("scenario.prepare").requestId,
      briefId: "b1",
      brief: BRIEF,
      characterName: "Jamie",
    });
    h.flow.begin();
    const begin = h.last("scenario.begin");
    h.flow.back();
    expect(h.flow.getState().screen).toBe("setup");
    h.emit({
      type: "scenario.started",
      requestId: begin.requestId,
      briefId: "b1",
      sessionId: "s",
      openingTurnId: "o",
      trainingMode: "roleplay",
      voiceId: "Ashley",
    });
    expect(h.flow.getState().screen).toBe("setup");
    expect(h.counters.conversationsEnded).toBe(1);
  });

  it("leaving a conversation ends it and returns to the character list", () => {
    const h = createHarness();
    h.flow.openCharacter("colleague");
    h.flow.chooseScenario("monday_small_talk");
    h.emit({
      type: "scenario.brief",
      requestId: h.last("scenario.prepare").requestId,
      briefId: "b1",
      brief: BRIEF,
      characterName: "Jamie",
    });
    h.flow.begin();
    h.emit({
      type: "scenario.started",
      requestId: h.last("scenario.begin").requestId,
      briefId: "b1",
      sessionId: "s",
      openingTurnId: "o",
      trainingMode: "roleplay",
      voiceId: "Ashley",
    });
    h.flow.backToCharacters();
    expect(h.counters.conversationsEnded).toBe(1);
    expect(h.flow.getState()).toMatchObject({
      screen: "characters",
      setup: null,
      brief: null,
      conversation: null,
    });
  });
});

describe("Custom character flow", () => {
  const fields = {
    role: "Procurement manager at a German car maker",
    relationship: "client",
    traits: ["direct", "picky"],
    speakingStyle: "business_casual",
    difficulty: "tough",
    accent: "uk",
    scenario: "Explain another one-week delay",
  } as const;

  it("lists saved characters on entry and starts a saved one by id", () => {
    const h = createHarness();
    h.flow.openCharacter("custom");
    const list = h.last("character.list");
    h.emit({
      type: "character.listed",
      requestId: list.requestId,
      characters: [{ characterId: "c1", fields: { ...fields, traits: [...fields.traits] } }],
    });
    expect(h.flow.getState().custom.savedCharacters).toHaveLength(1);

    h.flow.pickSavedCharacter("c1");
    expect(h.flow.getState().custom).toMatchObject({ editingCharacterId: "c1", matchesSaved: true });
    h.flow.prepareCustomCharacter();
    expect(h.last("scenario.prepare").selection).toEqual({
      personaId: "custom",
      difficulty: "tough",
      accent: "uk",
      customCharacterId: "c1",
    });
    expect(h.flow.getState().brief?.title).toBe("自訂角色");

    // Back from the brief lands on the custom character screen
    h.flow.back();
    expect(h.flow.getState().screen).toBe("custom");

    // An edit no longer matches the saved one: the fields are sent instead
    h.flow.updateCustomDraft({ scenario: "Ask for a discount" });
    h.flow.prepareCustomCharacter();
    expect(h.last("scenario.prepare").selection.customCharacter).toMatchObject({
      role: fields.role,
      scenario: "Ask for a discount",
    });
    expect(h.last("scenario.prepare").selection.customCharacterId).toBeUndefined();
  });

  it("fills the form from a description for the user to confirm", () => {
    const h = createHarness();
    h.flow.openCharacter("custom");
    h.flow.setCustomMode("describe");
    h.flow.draftFromDescription();
    expect(h.sent.some((m) => m.type === "character.draft")).toBe(false);

    h.flow.setCustomDescription("明天要跟一個很在意細節的德國客戶開會");
    h.flow.draftFromDescription();
    const draft = h.last("character.draft");
    expect(draft.description).toBe("明天要跟一個很在意細節的德國客戶開會");
    expect(h.flow.getState().custom.isDrafting).toBe(true);

    h.emit({ type: "character.drafted", requestId: draft.requestId, fields: { ...fields, traits: [...fields.traits] } });
    expect(h.flow.getState().custom).toMatchObject({
      mode: "form",
      isDrafting: false,
      matchesSaved: false,
      draft: { role: fields.role, relationship: "client", traits: ["direct", "picky"] },
    });
  });

  it("shows the gateway's message when drafting fails", () => {
    const h = createHarness();
    h.flow.openCharacter("custom");
    h.flow.setCustomDescription("someone");
    h.flow.draftFromDescription();
    h.emit({ type: "character.failed", requestId: h.last("character.draft").requestId, message: "再描述多一點" });
    expect(h.flow.getState().custom).toMatchObject({ isDrafting: false, notice: "再描述多一點" });
  });

  it("saves a character, then updates the same one on the next save", () => {
    const h = createHarness();
    h.flow.openCharacter("custom");
    h.flow.saveCustomCharacter();
    expect(h.sent.some((m) => m.type === "character.save")).toBe(false);

    h.flow.updateCustomDraft({ role: "Landlord", relationship: "stranger", speakingStyle: "formal" });
    h.flow.toggleCustomTrait("cold");
    h.flow.saveCustomCharacter();
    const save = h.last("character.save");
    expect(save.characterId).toBeUndefined();
    expect(save.fields).toMatchObject({ role: "Landlord", traits: ["cold"] });
    h.emit({
      type: "character.saved",
      requestId: save.requestId,
      character: { characterId: "c9", fields: save.fields },
    });
    expect(h.flow.getState().custom).toMatchObject({
      editingCharacterId: "c9",
      matchesSaved: true,
      isSaving: false,
    });
    expect(h.flow.getState().custom.savedCharacters.map((c) => c.characterId)).toEqual(["c9"]);

    h.flow.updateCustomDraft({ role: "Strict landlord" });
    h.flow.saveCustomCharacter();
    expect(h.last("character.save").characterId).toBe("c9");

    h.flow.startNewCustomCharacter();
    expect(h.flow.getState().custom).toMatchObject({ editingCharacterId: null, draft: { role: "" } });
  });

  it("takes at most three traits and remembers the custom accent", () => {
    const h = createHarness();
    h.flow.openCharacter("custom");
    for (const trait of ["direct", "cold", "warm", "chatty"] as const) {
      h.flow.toggleCustomTrait(trait);
    }
    expect(h.flow.getState().custom.draft.traits).toEqual(["direct", "cold", "warm"]);
    h.flow.updateCustomDraft({ accent: "uk" });
    expect(h.remembered().accent).toBe("uk");
  });

  it("prepares the podcast discussion from pasted notes and carries the tidied notes into it", () => {
    const h = createHarness();
    h.flow.openCharacter("podcast_coach");
    h.flow.submitNotes();
    expect(h.sent).toEqual([]);

    h.flow.setRawNotes("  AI agents, finding bug  ");
    h.flow.submitNotes();
    const prepare = h.sent.at(-1)!;
    expect(prepare).toMatchObject({
      type: "scenario.prepare",
      selection: { personaId: "podcast_coach", accent: "us", rawNotes: "AI agents, finding bug" },
    });
    h.emit({
      type: "scenario.brief",
      requestId: prepare.requestId,
      briefId: "b1",
      brief: BRIEF,
      characterName: "Alex",
      topicSummary: "聊聊 AI 代理",
      cleanedNotes: ["AI agents", "finding bugs"],
    });
    expect(h.flow.getState().brief).toMatchObject({
      status: "ready",
      material: { topicSummary: "聊聊 AI 代理", cleanedNotes: ["AI agents", "finding bugs"] },
    });

    h.flow.begin();
    h.emit({
      type: "scenario.started",
      requestId: h.sent.at(-1)!.requestId,
      briefId: "b1",
      sessionId: "s1",
      openingTurnId: "o1",
      trainingMode: "coach",
      voiceId: "Oliver",
    });
    expect(h.flow.getState().conversation?.notes).toEqual(["AI agents", "finding bugs"]);
  });
});
