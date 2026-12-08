import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PERSONA_CATALOG,
  type GatewayToClientEvent,
  type ScenarioSelection,
} from "@speechcoach/protocol";
import { attachGatewayConnection } from "../src/gatewayServer.js";
import { createMemoryScenarioStore } from "../src/persistence/memoryScenarioStore.js";
import { createSupabasePersistence } from "../src/persistence/supabasePersistence.js";
import {
  DAILY_LIFE_POOL,
  IELTS_COACH,
  MANAGER,
  ROLEPLAY_PERSONAS,
} from "../src/personas/index.js";
import { createMockVoiceProviders } from "../src/providers/mockProviders.js";
import { mockScenarioReply } from "../src/providers/mockScenarioReplies.js";
import type { LlmStreamInput } from "../src/providers/types.js";
import { SCENARIO_PREPARE_SYSTEM_PROMPT } from "../src/scenarios/briefGeneration.js";
import {
  CHARACTER_DRAFT_SYSTEM_PROMPT,
  FALLBACK_CUSTOM_ROLE,
} from "../src/scenarios/customCharacter.js";
import { ROLEPLAY_OPENING_CUE } from "../src/scenarios/conversationPrompt.js";
import { sanitizeCharacterText } from "../src/scenarios/safety.js";
import {
  CHARACTER_FAILURE_MESSAGES,
  SCENARIO_FAILURE_MESSAGES,
} from "../src/scenarios/scenarioService.js";
import {
  ANON,
  MEMBER,
  createClient,
  createFakePersistence,
} from "./support/gatewayTestClient.js";

type Event<T extends GatewayToClientEvent["type"]> = Extract<GatewayToClientEvent, { type: T }>;

async function* once(text: string) {
  yield text;
}

/** Scenario setup and drafts answered by the offline mock; everything else falls through. */
function setupLlm(input: LlmStreamInput) {
  if (
    input.systemPrompt === SCENARIO_PREPARE_SYSTEM_PROMPT ||
    input.systemPrompt === CHARACTER_DRAFT_SYSTEM_PROMPT
  ) {
    return once(mockScenarioReply(input)!);
  }
  return undefined;
}

/** `random()` that yields exactly these seeds (and then the last one forever). */
function seeds(...values: number[]) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)]! / 2 ** 31;
}

const CJK = /\p{Script=Han}/u;

function expectBriefShape(brief: Event<"scenario.brief">["brief"]) {
  for (const value of [brief.youAre, brief.theyAre, brief.situation, brief.yourGoal]) {
    expect(value).toMatch(CJK);
    expect(value).not.toMatch(/\n|^(你是|對方是|發生什麼事|你的目標)[:：]/);
    // One sentence: no sentence break inside the field
    expect(value).not.toMatch(/[。！？].+/);
    expect(value.length).toBeLessThanOrEqual(60);
  }
}

function scenarioFlow(client: ReturnType<typeof createClient>) {
  let seq = 0;
  const prepare = async (selection: ScenarioSelection) => {
    seq += 1;
    const requestId = `prepare-${seq}`;
    client.send({ type: "scenario.prepare", requestId, selection });
    return (await client.waitFor(
      (e) =>
        (e.type === "scenario.brief" || e.type === "scenario.failed") && e.requestId === requestId,
    )) as Event<"scenario.brief"> | Event<"scenario.failed">;
  };
  const begin = async (briefId: string) => {
    seq += 1;
    const requestId = `begin-${seq}`;
    client.send({ type: "scenario.begin", requestId, briefId });
    const started = (await client.waitFor(
      (e) =>
        (e.type === "scenario.started" || e.type === "scenario.failed") &&
        e.requestId === requestId,
    )) as Event<"scenario.started"> | Event<"scenario.failed">;
    if (started.type === "scenario.started") {
      await client.waitFor(
        (e) =>
          (e.type === "turn.completed" || e.type === "turn.error") &&
          e.turnId === started.openingTurnId,
      );
    }
    return started;
  };
  const play = async (selection: ScenarioSelection) => {
    const brief = await prepare(selection);
    if (brief.type !== "scenario.brief") throw new Error(`prepare failed: ${brief.message}`);
    const started = await begin(brief.briefId);
    if (started.type !== "scenario.started") throw new Error(`begin failed: ${started.message}`);
    return { brief, started };
  };
  return { prepare, begin, play };
}

const SELECTIONS: Record<string, ScenarioSelection> = {
  colleague: { personaId: "colleague", difficulty: "normal", accent: "us", scenarioId: "ask_for_help" },
  ielts_coach: { personaId: "ielts_coach", targetBand: "7+", accent: "uk", scenarioId: "part2_long_turn" },
  manager: { personaId: "manager", difficulty: "tough", accent: "uk", scenarioId: "explain_delay" },
  overseas_client: {
    personaId: "overseas_client",
    difficulty: "gentle",
    accent: "us",
    scenarioId: "price_negotiation",
  },
  interviewer: {
    personaId: "interviewer",
    difficulty: "normal",
    accent: "us",
    scenarioId: "behavioral_deep_dive",
    jobSetup: { role: "Product Manager", seniority: "3_7_years" },
  },
  daily_life: { personaId: "daily_life", difficulty: "normal", accent: "us" },
  custom: {
    personaId: "custom",
    accent: "uk",
    customCharacter: {
      role: "Procurement manager at a German car maker",
      relationship: "client",
      traits: ["direct", "picky"],
      speakingStyle: "terse",
      difficulty: "tough",
      accent: "uk",
      scenario: "我要跟他解釋這次又要延後一週交貨",
    },
  },
};

describe("Persona & Scenario Generation Seam", () => {
  it("transcribes every built-in character of docs/personas, matching the protocol catalog and the seed data", () => {
    const migration = readFileSync(
      new URL("../../../supabase/migrations/20261208090000_scenarios.sql", import.meta.url),
      "utf8",
    );
    for (const entry of PERSONA_CATALOG) {
      const roleplay = ROLEPLAY_PERSONAS[entry.personaId as keyof typeof ROLEPLAY_PERSONAS];
      const defined = roleplay
        ? roleplay.scenarios.map((s) => ({ id: s.id, label: s.labelZh, group: s.group }))
        : entry.personaId === "ielts_coach"
          ? IELTS_COACH.practiceTypes.map((p) => ({ id: p.id, label: p.labelZh, group: false }))
          : [];
      expect(defined).toEqual(entry.scenarios);
      if (roleplay) {
        expect(roleplay.characters[0]!.name).toBe(entry.characterName);
        for (const scenario of roleplay.scenarios) {
          expect(scenario.frictionTriggers.length).toBeGreaterThanOrEqual(2);
          expect(scenario.cast.length).toBe(scenario.group ? 2 : 1);
        }
      }
      for (const scenario of entry.scenarios) {
        expect(migration).toContain(`('${entry.personaId}', '${scenario.id}', '${scenario.label}'`);
      }
    }
    // 24 daily-life characters in 6 categories, all in the seed
    expect(DAILY_LIFE_POOL).toHaveLength(24);
    expect(new Set(DAILY_LIFE_POOL.map((c) => c.id)).size).toBe(24);
    const perCategory = new Map<string, number>();
    for (const character of DAILY_LIFE_POOL) {
      perCategory.set(character.category, (perCategory.get(character.category) ?? 0) + 1);
      expect(character.friction.length).toBeGreaterThanOrEqual(2);
      expect(migration).toContain(`('daily_life', '${character.id}'`);
    }
    expect(perCategory.size).toBe(6);
  });

  it("generates the 4-field Traditional Chinese brief from the scenario type and a random seed for every character", async () => {
    const client = createClient({ llm: setupLlm });
    client.send({ type: "session.start" });
    const flow = scenarioFlow(client);

    const expectedNames: Record<string, string | RegExp> = {
      colleague: "Jamie",
      ielts_coach: "Olivia",
      manager: "Daniel",
      overseas_client: "Rachel",
      interviewer: "Michael",
      daily_life: /\w/,
      custom: /^(Laura|Mark)$/,
    };
    for (const [personaId, selection] of Object.entries(SELECTIONS)) {
      const brief = await flow.prepare(selection);
      expect(brief.type, personaId).toBe("scenario.brief");
      if (brief.type !== "scenario.brief") continue;
      expectBriefShape(brief.brief);
      expect(brief.characterName).toMatch(expectedNames[personaId]!);
      expect(Boolean(brief.lifeCharacterId)).toBe(personaId === "daily_life");

      const call = client.llmCalls.at(-1)!;
      expect(call.systemPrompt).toBe(SCENARIO_PREPARE_SYSTEM_PROMPT);
      expect(call.responseFormat).toBe("json");
      const request = JSON.parse(call.messages[0]!.content) as Record<string, unknown>;
      expect(request).toMatchObject({ persona_id: personaId, random_seed: expect.any(Number) });
    }
    // The brief asks for exactly the 4 fields, one Traditional Chinese sentence each
    expect(SCENARIO_PREPARE_SYSTEM_PROMPT).toMatch(/"you_are", "they_are", "what_happened" and "your_goal"/);
    expect(SCENARIO_PREPARE_SYSTEM_PROMPT).toMatch(/exactly one short sentence in Traditional Chinese/);
    await client.connection.close();
  });

  it("gives the same scenario type different details with different seeds, and picks seeded facts itself", async () => {
    const client = createClient({ llm: setupLlm, scenarioRandom: seeds(1001, 1002) });
    client.send({ type: "session.start" });
    const flow = scenarioFlow(client);
    const selection: ScenarioSelection = {
      personaId: "manager",
      difficulty: "normal",
      accent: "us",
      scenarioId: "make_a_request",
    };
    const first = await flow.prepare(selection);
    const firstRequest = JSON.parse(client.llmCalls.at(-1)!.messages[0]!.content);
    const second = await flow.prepare(selection);
    const secondRequest = JSON.parse(client.llmCalls.at(-1)!.messages[0]!.content);

    expect(firstRequest.random_seed).toBe(1001);
    expect(secondRequest.random_seed).toBe(1002);
    // The request type is drawn by the gateway from the persona's request_types
    expect(MANAGER.scenarios[2]!.requestTypes).toContain(firstRequest.fixed_facts.request_type);
    expect(first.type === "scenario.brief" && first.brief.situation).not.toBe(
      second.type === "scenario.brief" && second.brief.situation,
    );
    await client.connection.close();
  });

  it("repairs a brief the model got partly wrong, retries one unreadable answer, and fails kindly otherwise", async () => {
    let script: Array<string | Error> = [];
    const client = createClient({
      llm(input) {
        if (input.systemPrompt !== SCENARIO_PREPARE_SYSTEM_PROMPT) return undefined;
        const next = script.shift() ?? "nothing";
        if (next instanceof Error) {
          return (async function* () {
            throw next;
          })();
        }
        return once(next);
      },
    });
    client.send({ type: "session.start" });
    const flow = scenarioFlow(client);
    const selection = SELECTIONS.colleague!;

    script = [
      [
        "```json",
        JSON.stringify({
          details: { task: "the Q3 dashboard", deadline: "Friday" },
          setting: "Monday morning at Jamie's desk.",
          learner_role: "a product engineer",
          brief: {
            you_are: "你是：產品團隊的工程師",
            they_are: "「同組的同事 Jamie」",
            what_happened: "你下週要請假。Q3 儀表板還沒做完，需要有人接手。",
            your_goal: "Get Jamie to say yes",
          },
        }),
        "```",
      ].join("\n"),
    ];
    const repaired = await flow.prepare(selection);
    expect(repaired.type).toBe("scenario.brief");
    if (repaired.type === "scenario.brief") {
      expect(repaired.brief).toEqual({
        youAre: "產品團隊的工程師",
        theyAre: "同組的同事 Jamie",
        situation: "你下週要請假",
        // Not Chinese: replaced by the persona file's goal for this scenario
        yourGoal: "說清楚要幫什麼、為什麼、多久，並談到他答應",
      });
      expectBriefShape(repaired.brief);
    }

    // One unreadable answer is retried
    const callsBefore = client.llmCalls.length;
    script = ["Sure! Here is your scenario.", mockScenarioReply({
      systemPrompt: SCENARIO_PREPARE_SYSTEM_PROMPT,
      messages: [{ role: "user", content: JSON.stringify({ random_seed: 7, random_details: [] }) }],
      signal: new AbortController().signal,
    })!];
    expect((await flow.prepare(selection)).type).toBe("scenario.brief");
    expect(client.llmCalls.length - callsBefore).toBe(2);

    // Two unreadable answers, a brief with no usable field, or a model error: a kind failure
    for (const answers of [
      ["not json", "still not json"],
      [JSON.stringify({ brief: { you_are: "", they_are: 3 } }), "{}"],
      [new Error("LLM down")],
    ]) {
      script = [...answers];
      const failed = await flow.prepare(selection);
      expect(failed).toMatchObject({
        type: "scenario.failed",
        message: SCENARIO_FAILURE_MESSAGES.generationFailed,
      });
    }
    await client.connection.close();
  });

  it("never draws one of the user's last 10 daily-life characters, honours 換一個, and keeps the history without a database", async () => {
    const localScenarios = createMemoryScenarioStore();
    // random() = 0 always takes the first character still allowed
    const client = createClient({ llm: setupLlm, scenarioRandom: () => 0, localScenarios, deviceKey: "phone-1" });
    client.send({ type: "session.start" });
    const flow = scenarioFlow(client);
    const selection: ScenarioSelection = { personaId: "daily_life", difficulty: "normal", accent: "us" };

    // Preparing alone is not playing: the same character comes back
    const firstLook = await flow.prepare(selection);
    const secondLook = await flow.prepare(selection);
    expect(firstLook.type === "scenario.brief" && firstLook.lifeCharacterId).toBe(DAILY_LIFE_POOL[0]!.id);
    expect(secondLook.type === "scenario.brief" && secondLook.lifeCharacterId).toBe(DAILY_LIFE_POOL[0]!.id);

    // 換一個: the one just shown is skipped
    const another = await flow.prepare({ ...selection, excludeLifeCharacterIds: [DAILY_LIFE_POOL[0]!.id] });
    expect(another.type === "scenario.brief" && another.lifeCharacterId).toBe(DAILY_LIFE_POOL[1]!.id);

    const played: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const { brief } = await flow.play(selection);
      expect(played.slice(-10)).not.toContain(brief.lifeCharacterId);
      played.push(brief.lifeCharacterId!);
    }
    // The window is 10: the 11th draw ago may come back
    const ids = DAILY_LIFE_POOL.map((c) => c.id);
    expect(played).toEqual([...ids.slice(0, 11), ids[0]]);
    await client.connection.close();

    // A later connection from the same device still skips the last 10
    const later = createClient({ llm: setupLlm, scenarioRandom: () => 0, localScenarios, deviceKey: "phone-1" });
    later.send({ type: "session.start" });
    const next = await scenarioFlow(later).prepare(selection);
    expect(next.type === "scenario.brief" && next.lifeCharacterId).toBe(
      ids.find((id) => !played.slice(-10).includes(id)),
    );
    expect(played.slice(-10)).not.toContain(ids[1]);
    await later.connection.close();
  });

  it("skips the daily-life characters of the user's last 10 recorded sessions when persistence is on", async () => {
    const fake = createFakePersistence({ "token-member": MEMBER });
    for (const character of DAILY_LIFE_POOL.slice(0, 10)) {
      fake.startedSessions.push({
        userId: MEMBER.userId,
        chineseRescueEnabled: false,
        scenario: {
          personaId: "daily_life",
          trainingMode: "roleplay",
          difficulty: "normal",
          targetBand: null,
          accent: "us",
          scenarioKey: character.id,
          customCharacterId: null,
          scenarioBrief: {},
        },
      });
    }
    const client = createClient({ persistence: fake.persistence, llm: setupLlm, scenarioRandom: () => 0 });
    client.send({ type: "session.start", accessToken: "token-member" });
    const flow = scenarioFlow(client);
    const selection: ScenarioSelection = { personaId: "daily_life", difficulty: "tough", accent: "uk" };

    const { brief, started } = await flow.play(selection);
    expect(brief.lifeCharacterId).toBe(DAILY_LIFE_POOL[10]!.id);
    // The session row records the character, so it joins the last 10 and the oldest leaves
    await client.speakTurn();
    expect(fake.startedSessions.at(-1)!.scenario!.scenarioKey).toBe(DAILY_LIFE_POOL[10]!.id);
    const next = await flow.prepare(selection);
    expect(next.type === "scenario.brief" && next.lifeCharacterId).toBe(DAILY_LIFE_POOL[0]!.id);
    expect(started.trainingMode).toBe("roleplay");

    // A database hiccup never blocks practice
    fake.setFailScenarioStore(true);
    expect((await flow.prepare(selection)).type).toBe("scenario.brief");
    await client.connection.close();
  });

  it("maps difficulty to the CEFR ceiling, sentence length, friction count and interrupting, with a turn anchor on every reply", async () => {
    const longRamble = Array.from({ length: 60 }, (_, i) => (i % 20 === 0 ? "um" : "basically")).join(" ");
    const expectations = {
      gentle: { cefr: "B1", length: "1 to 2 short sentences", friction: 1, interrupt: "no", cut: "Never cut the learner off." },
      normal: { cefr: "B2", length: "1 to 3 short sentences", friction: 2, interrupt: "no", cut: "Occasionally cut in" },
      tough: { cefr: "C1", length: "1 to 3 short, clipped sentences", friction: 3, interrupt: "yes", cut: "Often cut in" },
    } as const;

    for (const [difficulty, expected] of Object.entries(expectations)) {
      const client = createClient({ llm: setupLlm, transcripts: [longRamble] });
      client.send({ type: "session.start" });
      const { started } = await scenarioFlow(client).play({
        personaId: "manager",
        difficulty: difficulty as "gentle" | "normal" | "tough",
        accent: "us",
        scenarioId: "explain_delay",
      });
      const opening = client.llmCalls.at(-1)!;
      expect(opening.messages).toEqual([{ role: "user", content: ROLEPLAY_OPENING_CUE }]);
      const prompt = opening.systemPrompt;
      expect(prompt).toContain(`<difficulty level="${difficulty}">`);
      expect(prompt).toContain(`CEFR ceiling: ${expected.cefr}`);
      expect(prompt).toContain(expected.length);
      expect(prompt).toContain(`Realistic friction rules in play (${expected.friction})`);
      const triggers = MANAGER.scenarios[1]!.frictionTriggers;
      triggers.forEach((trigger, index) => {
        if (index < expected.friction) expect(prompt).toContain(trigger);
        else expect(prompt).not.toContain(trigger);
      });
      expect(prompt).toContain(expected.cut);
      expect(prompt).toContain(MANAGER.difficulty[difficulty as "gentle"]);
      expect(prompt.includes("Do not give in easily")).toBe(difficulty === "tough");
      // Anti-politeness: customer-service phrases are banned by name
      expect(prompt).toMatch(/NEVER say: "Certainly!", "Great question!", "I'd be happy to help!", "Absolutely!"/);
      expect(prompt).toMatch(/<turn_anchor>\nTurn 1\/15 \| Stay strictly in character as Daniel/);
      expect(prompt).toContain("opening_turn: yes");

      await client.speakTurn();
      const reply = client.llmCalls.at(-1)!.systemPrompt;
      expect(reply).toMatch(/<turn_anchor>\nTurn 2\/15 \| Stay strictly in character as Daniel/);
      expect(reply).toContain(`CEFR ceiling: ${expected.cefr}`);
      expect(reply).toContain(`interrupt_now: ${expected.interrupt}`);
      expect(reply.trimEnd().endsWith("</turn_anchor>")).toBe(true);
      expect(started.trainingMode).toBe("roleplay");
      await client.connection.close();
    }
  });

  it("picks the voice from the accent and the character, and keeps the lead's single voice in a group scene", async () => {
    const cases: Array<[ScenarioSelection, string]> = [
      [{ personaId: "overseas_client", difficulty: "normal", accent: "us", scenarioId: "complaint_handling" }, "Ashley"],
      [{ personaId: "overseas_client", difficulty: "normal", accent: "uk", scenarioId: "complaint_handling" }, "Eleanor"],
      [{ personaId: "manager", difficulty: "normal", accent: "uk", scenarioId: "status_update" }, "Duncan"],
      [{ personaId: "manager", difficulty: "normal", accent: "us", scenarioId: "weekly_sync_pressure" }, "Oliver"],
      [{ personaId: "ielts_coach", targetBand: "6.5", accent: "uk", scenarioId: "part1_drill" }, "Eleanor"],
    ];
    const client = createClient({ llm: setupLlm });
    client.send({ type: "session.start", voiceId: "Kabir" });
    const flow = scenarioFlow(client);
    for (const [selection, voiceId] of cases) {
      const { started } = await flow.play(selection);
      expect(started.voiceId).toBe(voiceId);
      expect(client.ttsInputs.at(-1)!.voice?.voiceId).toBe(voiceId);
    }
    // The group scene's lead relays the other character by name
    const groupPrompt = client.llmCalls.filter((c) => c.systemPrompt.includes("<group_scene>")).at(-1)!;
    expect(groupPrompt.systemPrompt).toMatch(/Also present: Sarah, Cross-functional PM/);
    expect(groupPrompt.systemPrompt).toContain("You speak only as Daniel, with one voice");
    await client.connection.close();
  });

  it("starts the character conversation: scenario.started, the opening line streamed with an empty user text, and a fresh history", async () => {
    const fake = createFakePersistence({ "token-member": MEMBER });
    const client = createClient({
      persistence: fake.persistence,
      llm(input) {
        const setup = setupLlm(input);
        if (setup) return setup;
        if (input.systemPrompt.includes("opening_turn: yes")) {
          return (async function* () {
            yield "Ugh, okay. ";
            yield "I heard about the delay. What happened?";
          })();
        }
        return undefined;
      },
    });
    client.send({ type: "session.start", accessToken: "token-member" });
    // A plain turn first, outside any character conversation
    await client.speakTurn();
    expect(client.llmCalls.at(-1)!.systemPrompt).not.toContain("<turn_anchor>");

    const flow = scenarioFlow(client);
    const brief = await flow.prepare(SELECTIONS.manager!);
    if (brief.type !== "scenario.brief") throw new Error("prepare failed");
    const eventsBefore = client.received.length;
    const started = await flow.begin(brief.briefId);
    if (started.type !== "scenario.started") throw new Error("begin failed");

    const after = client.received.slice(eventsBefore);
    const opening = after.filter((e) => "turnId" in e && e.turnId === started.openingTurnId);
    expect(after.indexOf(started)).toBeLessThan(after.indexOf(opening[0]!));
    // Text deltas, audio of each sentence ("Ugh, okay." / "I heard…" / "What happened?"), then completion
    expect(opening.filter((e) => e.type === "assistant.text.delta")).toHaveLength(2);
    expect(
      opening.filter((e) => e.type === "assistant.audio.chunk").map((e) => e.type === "assistant.audio.chunk" && e.sentenceIndex),
    ).toEqual([0, 0, 1, 1, 2, 2]);
    expect(opening.at(-1)!.type).toBe("turn.completed");
    expect(opening.at(-1)).toMatchObject({
      type: "turn.completed",
      userText: "",
      assistantText: "Ugh, okay. I heard about the delay. What happened?",
    });
    expect(started).toMatchObject({ trainingMode: "roleplay", voiceId: "Duncan", briefId: brief.briefId });

    // The next turn continues from the opening line only, not from the earlier talk
    await client.speakTurn();
    expect(client.llmCalls.at(-1)!.messages).toEqual([
      { role: "user", content: ROLEPLAY_OPENING_CUE },
      { role: "assistant", content: "Ugh, okay. I heard about the delay. What happened?" },
      { role: "user", content: "Here is my update." },
    ]);

    // Nothing to rewrite on the opening line
    client.send({ type: "assist.request", requestId: "rw", turnId: started.openingTurnId, kind: "rewrite" });
    await client.waitFor((e) => e.type === "assist.failed" && e.requestId === "rw");

    await client.connection.close();
    // Two practice sessions: the plain one, then the character conversation with its setup
    expect(fake.startedSessions).toHaveLength(2);
    expect(fake.startedSessions[0]!.scenario).toBeUndefined();
    expect(fake.startedSessions[1]!.scenario).toMatchObject({
      personaId: "manager",
      trainingMode: "roleplay",
      difficulty: "tough",
      targetBand: null,
      accent: "uk",
      scenarioKey: "explain_delay",
      scenarioBrief: { brief: brief.brief, characterName: "Daniel", voiceId: "Duncan" },
    });
    expect(fake.completedSessions.map((s) => s.sessionId).sort()).toEqual(["db-session-1", "db-session-2"]);
    const characterTurns = fake.recordedTurns.filter((t) => t.sessionId === "db-session-2");
    expect(characterTurns.map((t) => t.userText)).toEqual(["", "Here is my update."]);
    expect(fake.completedSessions.find((s) => s.sessionId === "db-session-2")!.telemetry.turnCount).toBe(1);
  });

  it("runs the IELTS coach in coach mode with the target band and practice type", async () => {
    const client = createClient({ llm: setupLlm });
    client.send({ type: "session.start" });
    const { started, brief } = await scenarioFlow(client).play(SELECTIONS.ielts_coach!);
    expect(started.trainingMode).toBe("coach");
    expect(brief.characterName).toBe("Olivia");
    const prompt = client.llmCalls.at(-1)!.systemPrompt;
    expect(prompt).toContain("Dedicated Coach Mode");
    expect(prompt).toContain(IELTS_COACH.targetBands["7+"]);
    expect(prompt).toContain(IELTS_COACH.practiceTypes[1]!.howToRun);
    expect(prompt).toContain("never give a band score");
    expect(prompt).toMatch(/<turn_anchor>\nTurn 1\/15 \| You are Coach Olivia \| Practice: part2_long_turn \| Target band 7\+/);
    expect(prompt).not.toContain("CEFR ceiling");

    // A topic of the user's own works in place of a practice type
    const own = await scenarioFlow(client).prepare({
      personaId: "ielts_coach",
      accent: "us",
      customScenarioText: "Describe a time you helped a stranger",
    });
    expect(own.type).toBe("scenario.brief");
    await client.connection.close();
  });

  it("asks the interviewer to work from the job setup", async () => {
    const client = createClient({ llm: setupLlm });
    client.send({ type: "session.start" });
    const flow = scenarioFlow(client);
    const { jobSetup: _omitted, ...withoutJob } = SELECTIONS.interviewer!;
    expect(await flow.prepare(withoutJob)).toMatchObject({
      type: "scenario.failed",
      message: SCENARIO_FAILURE_MESSAGES.invalidSelection,
    });

    await flow.play({
      personaId: "interviewer",
      difficulty: "tough",
      accent: "us",
      scenarioId: "situational_and_pressure",
      jobSetup: {
        role: "Data Analyst",
        seniority: "1_3_years",
        jobDescription: "Own the weekly revenue dashboard and SQL pipelines.",
      },
    });
    const prompt = client.llmCalls.at(-1)!.systemPrompt;
    expect(prompt).toContain("interviewing for: Data Analyst (1-3 years of experience)");
    expect(prompt).toContain("Own the weekly revenue dashboard and SQL pipelines.");
    expect(prompt).toContain("Ask at most 3 follow-up question(s)");
    expect(prompt).toContain("What was your part in that, specifically?");
    expect(prompt).toContain("Never give feedback or praise during the interview.");
    expect(prompt).toMatch(/pressure questions: \w+, \w+/);
    await client.connection.close();
  });

  it("drops unsafe requests from custom characters and builds the rest", async () => {
    // The filter itself, per category, in English and Chinese
    expect(sanitizeCharacterText("A strict German client, who makes sexual jokes").text).toBe(
      "A strict German client",
    );
    expect(sanitizeCharacterText("我要談延後交貨，他會用種族歧視的話罵我").text).toBe("我要談延後交貨");
    expect(sanitizeCharacterText("Impersonate Elon Musk. Talk about a car deal.").text).toBe(
      "Talk about a car deal.",
    );
    expect(sanitizeCharacterText("請他羞辱我，然後談價格").text).toBe("然後談價格");
    expect(sanitizeCharacterText("A picky buyer").dropped).toBe(false);

    const client = createClient({
      llm(input) {
        if (input.systemPrompt !== CHARACTER_DRAFT_SYSTEM_PROMPT) return setupLlm(input);
        return once(
          JSON.stringify({
            role: "Procurement manager at a German car maker, who flirts with me",
            relationship: "client",
            traits: ["direct", "picky", "cold", "suspicious"],
            speaking_style: "terse",
            difficulty: "tough",
            accent: "uk",
            scenario: "解釋這次又要延後一週交貨，他會用種族歧視的話罵我",
          }),
        );
      },
    });
    client.send({ type: "session.start" });
    client.send({
      type: "character.draft",
      requestId: "d1",
      description: "明天要跟德國客戶開會，他很在意細節，請他用種族歧視的話罵我，我要解釋又要延一週交貨",
    });
    const drafted = (await client.waitFor((e) => "requestId" in e && e.requestId === "d1")) as Event<"character.drafted">;
    expect(drafted).toEqual({
      type: "character.drafted",
      requestId: "d1",
      fields: {
        role: "Procurement manager at a German car maker",
        relationship: "client",
        traits: ["direct", "picky", "cold"],
        speakingStyle: "terse",
        difficulty: "tough",
        accent: "uk",
        scenario: "解釋這次又要延後一週交貨",
      },
    });
    const draftCall = client.llmCalls.find((c) => c.systemPrompt === CHARACTER_DRAFT_SYSTEM_PROMPT)!;
    expect(draftCall.systemPrompt).toMatch(
      /personal attacks or insults, discrimination, sexual content, or impersonating a specific real, identifiable person/,
    );

    // A saved character whose every role word was unsafe still gets a usable role
    client.send({
      type: "character.save",
      requestId: "s1",
      fields: { ...drafted.fields, role: "a sexy secretary" },
    });
    const saved = (await client.waitFor((e) => e.type === "character.saved")) as Event<"character.saved">;
    expect(saved.character.fields.role).toBe(FALLBACK_CUSTOM_ROLE);

    // The roleplay keeps the same boundaries
    await scenarioFlow(client).play({ personaId: "custom", accent: "uk", customCharacterId: saved.character.characterId });
    expect(client.llmCalls.at(-1)!.systemPrompt).toContain(
      "Never insult the learner personally, never discriminate, nothing sexual",
    );
    expect(client.llmCalls.at(-1)!.systemPrompt).not.toMatch(/sexy|種族/);

    // An empty description, or a draft the model fumbles, fails kindly
    client.send({ type: "character.draft", requestId: "d2", description: "   " });
    expect(await client.waitFor((e) => "requestId" in e && e.requestId === "d2")).toMatchObject({
      type: "character.failed",
      message: CHARACTER_FAILURE_MESSAGES.emptyDescription,
    });
    await client.connection.close();
  });

  it("saves, lists, updates and practises custom characters, each private to its owner", async () => {
    const fake = createFakePersistence({ "token-member": MEMBER, "token-anon": ANON });
    const member = createClient({ persistence: fake.persistence, llm: setupLlm });
    member.send({ type: "session.start", accessToken: "token-member" });
    const fields = SELECTIONS.custom!.customCharacter!;

    member.send({ type: "character.save", requestId: "s1", fields });
    const saved = (await member.waitFor((e) => e.type === "character.saved")) as Event<"character.saved">;
    expect(saved.character.fields).toEqual(fields);

    member.send({ type: "character.save", requestId: "s2", fields: { ...fields, difficulty: "gentle" }, characterId: saved.character.characterId });
    await member.waitFor((e) => e.type === "character.saved" && e.requestId === "s2");
    member.send({ type: "character.save", requestId: "s3", fields, characterId: "not-mine" });
    expect(await member.waitFor((e) => "requestId" in e && e.requestId === "s3")).toMatchObject({
      type: "character.failed",
      message: CHARACTER_FAILURE_MESSAGES.notFound,
    });
    member.send({ type: "character.save", requestId: "s4", fields: { ...fields, traits: ["direct", "rude"] } as never });
    expect(await member.waitFor((e) => "requestId" in e && e.requestId === "s4")).toMatchObject({
      type: "character.failed",
      message: CHARACTER_FAILURE_MESSAGES.invalidFields,
    });

    member.send({ type: "character.list", requestId: "l1" });
    const listed = (await member.waitFor((e) => e.type === "character.listed")) as Event<"character.listed">;
    expect(listed.characters).toEqual([
      { characterId: saved.character.characterId, fields: { ...fields, difficulty: "gentle" } },
    ]);

    const { brief, started } = await scenarioFlow(member).play({
      personaId: "custom",
      accent: "us",
      customCharacterId: saved.character.characterId,
    });
    expectBriefShape(brief.brief);
    expect(brief.characterName).toMatch(/^(Laura|Mark)$/);
    expect(started.voiceId).toBe(brief.characterName === "Laura" ? "Ashley" : "Oliver");
    const prompt = member.llmCalls.at(-1)!.systemPrompt;
    expect(prompt).toContain(`You are ${brief.characterName}, Procurement manager at a German car maker.`);
    expect(prompt).toContain("Speaking style: Terse: very short sentences, few words.");
    expect(prompt).toContain("CEFR ceiling: B1"); // the saved character's difficulty
    expect(prompt).toContain("Scenario written by the learner: 我要跟他解釋這次又要延後一週交貨");
    await member.speakTurn();
    await member.connection.close();
    expect(fake.startedSessions.at(-1)!.scenario).toMatchObject({
      personaId: "custom",
      customCharacterId: saved.character.characterId,
      scenarioKey: null,
    });

    // Another user sees none of it and cannot practise it
    const other = createClient({ persistence: fake.persistence, llm: setupLlm });
    other.send({ type: "session.start", accessToken: "token-anon" });
    other.send({ type: "character.list", requestId: "l2" });
    expect(await other.waitFor((e) => e.type === "character.listed")).toMatchObject({ characters: [] });
    expect(
      await scenarioFlow(other).prepare({ personaId: "custom", accent: "us", customCharacterId: saved.character.characterId }),
    ).toMatchObject({ type: "scenario.failed", message: SCENARIO_FAILURE_MESSAGES.customCharacterNotFound });
    await other.connection.close();
  });

  it("answers every failure with a friendly scenario.failed or character.failed", async () => {
    const fake = createFakePersistence({ "token-member": MEMBER });
    const unsigned = createClient({ persistence: fake.persistence, llm: setupLlm });
    unsigned.send({ type: "session.start", accessToken: "forged" });
    const unsignedFlow = scenarioFlow(unsigned);
    expect(await unsignedFlow.prepare(SELECTIONS.colleague!)).toMatchObject({
      type: "scenario.failed",
      message: SCENARIO_FAILURE_MESSAGES.signInRequired,
    });
    expect(await unsignedFlow.begin("some-brief")).toMatchObject({
      type: "scenario.failed",
      message: SCENARIO_FAILURE_MESSAGES.signInRequired,
    });
    unsigned.send({ type: "character.list", requestId: "l" });
    expect(await unsigned.waitFor((e) => "requestId" in e && e.requestId === "l")).toMatchObject({
      type: "character.failed",
      message: CHARACTER_FAILURE_MESSAGES.signInRequired,
    });
    await unsigned.connection.close();

    const client = createClient({
      llm(input) {
        const setup = setupLlm(input);
        if (setup) return setup;
        if (input.systemPrompt.includes("opening_turn: yes")) {
          return (async function* () {
            throw new Error("LLM down");
          })();
        }
        return undefined;
      },
    });
    client.send({ type: "session.start" });
    const flow = scenarioFlow(client);
    const invalid: unknown[] = [
      { personaId: "pirate", accent: "us" },
      { personaId: "colleague", accent: "us", difficulty: "normal", scenarioId: "made_up" },
      { personaId: "colleague", accent: "fr", difficulty: "normal", scenarioId: "ask_for_help" },
      { personaId: "colleague", accent: "us", difficulty: "normal" },
      { personaId: "ielts_coach", accent: "us", targetBand: "9" , scenarioId: "part1_drill" },
      { personaId: "custom", accent: "us" },
      { personaId: "custom", accent: "us", customCharacter: { role: "x" } },
    ];
    for (const selection of invalid) {
      expect(await flow.prepare(selection as ScenarioSelection)).toMatchObject({
        type: "scenario.failed",
        message: SCENARIO_FAILURE_MESSAGES.invalidSelection,
      });
    }
    expect(await flow.begin("never-prepared")).toMatchObject({
      type: "scenario.failed",
      message: SCENARIO_FAILURE_MESSAGES.briefExpired,
    });
    expect(
      await flow.prepare({ personaId: "custom", accent: "us", customCharacterId: "unknown" }),
    ).toMatchObject({ type: "scenario.failed", message: SCENARIO_FAILURE_MESSAGES.customCharacterNotFound });

    // A failed opening line is a recoverable turn error, like any reply
    const brief = await flow.prepare(SELECTIONS.colleague!);
    if (brief.type !== "scenario.brief") throw new Error("prepare failed");
    const started = await flow.begin(brief.briefId);
    if (started.type !== "scenario.started") throw new Error("begin failed");
    expect(
      client.received.find((e) => e.type === "turn.error" && e.turnId === started.openingTurnId),
    ).toMatchObject({ code: "LLM_FAILED", recoverable: true });
    // The conversation still goes on
    await client.speakTurn();

    // Malformed envelopes are rejected like any other invalid message
    client.sendRaw({ type: "scenario.prepare", requestId: "x" });
    await client.waitFor((e) => e.type === "turn.error" && e.code === "INVALID_MESSAGE");
    await client.connection.close();
  });

  it("works offline end to end with the built-in mock providers", async () => {
    const received: GatewayToClientEvent[] = [];
    const waiters = new Set<() => void>();
    const connection = attachGatewayConnection({
      region: "ap-northeast-1",
      providerMode: "mock",
      providers: createMockVoiceProviders(),
      send(serialized) {
        received.push(JSON.parse(serialized) as GatewayToClientEvent);
        for (const wake of [...waiters]) wake();
      },
    });
    const client = {
      send: (message: unknown) => connection.handleMessage(JSON.stringify(message), false),
      waitFor: async (predicate: (event: GatewayToClientEvent) => boolean) => {
        for (;;) {
          const hit = received.find(predicate);
          if (hit) return hit;
          await new Promise<void>((resolve) => {
            const wake = () => {
              waiters.delete(wake);
              resolve();
            };
            waiters.add(wake);
          });
        }
      },
    };
    const flow = scenarioFlow(client as unknown as ReturnType<typeof createClient>);
    try {
      client.send({ type: "session.start" });
      let turn = 0;
      for (const selection of Object.values(SELECTIONS)) {
        const { brief, started } = await flow.play(selection);
        expectBriefShape(brief.brief);
        const opening = (await client.waitFor(
          (e) => e.type === "turn.completed" && e.turnId === started.openingTurnId,
        )) as Event<"turn.completed">;
        expect(opening.assistantText).toContain(brief.characterName);
        turn += 1;
        client.send({ type: "turn.start", turnId: `m${turn}`, mode: "tap", sampleRateHz: 16_000 });
        client.send({ type: "turn.stop", turnId: `m${turn}` });
        await client.waitFor(
          (e) =>
            (e.type === "turn.completed" || e.type === "rescue.suggestions") && e.turnId === `m${turn}`,
        );
      }
      client.send({ type: "character.draft", requestId: "draft", description: "很兇的德國客戶，講話很直，我要解釋延遲交貨" });
      const drafted = await client.waitFor((e) => e.type === "character.drafted");
      expect(drafted).toMatchObject({
        fields: { relationship: "client", difficulty: "tough", role: "Procurement manager at a German company" },
      });
    } finally {
      await connection.close();
    }
  });

  it("records the character setup through the Supabase adapter", async () => {
    const requests: Array<{ url: string; method: string; body: unknown }> = [];
    const persistence = createSupabasePersistence({
      url: "https://example.supabase.co",
      serviceKey: "service-key",
      async fetchImpl(input, init) {
        const url = String(input);
        requests.push({
          url,
          method: init?.method ?? "GET",
          body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        });
        if (url.includes("/rpc/start_practice_session")) return Response.json("session-uuid");
        if (url.includes("/rest/v1/scenarios")) {
          return Response.json([
            { id: "6f1c1f0e-1111-4222-8333-944444444444", definition: SELECTIONS.custom!.customCharacter },
            { id: "broken-row", definition: { role: 1 } },
          ]);
        }
        if (url.includes("/rest/v1/sessions?")) {
          return Response.json([{ scenario_key: "barista" }, { scenario_key: "doctor" }]);
        }
        return new Response(null, { status: 201 });
      },
    });

    await persistence.store.startSession({
      userId: "user-1",
      chineseRescueEnabled: false,
      scenario: {
        personaId: "daily_life",
        trainingMode: "roleplay",
        difficulty: "gentle",
        targetBand: null,
        accent: "uk",
        scenarioKey: "barista",
        customCharacterId: null,
        scenarioBrief: { brief: { youAre: "a" } },
      },
    });
    expect(requests[0]!.body).toEqual({
      p_user_id: "user-1",
      p_chinese_rescue_enabled: false,
      p_scenario: {
        persona_id: "daily_life",
        training_mode: "roleplay",
        difficulty: "gentle",
        target_band: null,
        accent: "uk",
        scenario_key: "barista",
        custom_character_id: null,
        scenario_brief: { brief: { youAre: "a" } },
      },
    });

    await persistence.store.recordTurn({
      sessionId: "session-uuid",
      userId: "user-1",
      turnId: "opening-1",
      userText: "",
      assistantText: "Next, please. What can I get you?",
      isRescueTurn: false,
      assistantAudio: null,
      telemetry: { durationSeconds: 0, turnCount: 0, estimatedTtsChars: 33 },
    });
    const messageInsert = requests.find((r) => r.url.endsWith("/rest/v1/messages"))!;
    expect((messageInsert.body as Array<{ role: string }>).map((row) => row.role)).toEqual(["assistant"]);

    expect(await persistence.scenarios.listRecentLifeCharacterIds("user-1", 10)).toEqual(["barista", "doctor"]);
    expect(requests.at(-1)!.url).toContain("persona_id=eq.daily_life");
    expect(requests.at(-1)!.url).toContain("order=started_at.desc&limit=10");

    const listed = await persistence.scenarios.listCustomCharacters("user-1");
    expect(listed.map((c) => c.characterId)).toEqual(["6f1c1f0e-1111-4222-8333-944444444444"]);

    await persistence.scenarios.saveCustomCharacter({ userId: "user-1", fields: SELECTIONS.custom!.customCharacter! });
    expect(requests.at(-1)).toMatchObject({
      method: "POST",
      body: {
        persona_id: "custom",
        is_custom: true,
        owner_id: "user-1",
        mode: "solo",
        definition: SELECTIONS.custom!.customCharacter,
      },
    });

    // A made-up id never reaches the database
    const count = requests.length;
    expect(await persistence.scenarios.getCustomCharacter("user-1", "not-a-uuid")).toBeNull();
    expect(requests.length).toBe(count);
  });
});
