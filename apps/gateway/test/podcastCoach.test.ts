import { describe, expect, it } from "vitest";
import type { GatewayToClientEvent, ScenarioSelection } from "@speechcoach/protocol";
import { DEBRIEF_SYSTEM_PROMPT, parseSessionDebrief } from "../src/pipeline/sessionDebrief.js";
import { createVoiceTurnSession } from "../src/pipeline/voiceTurnSession.js";
import { createMockVoiceProviders } from "../src/providers/mockProviders.js";
import { mockScenarioReply } from "../src/providers/mockScenarioReplies.js";
import {
  PODCAST_SOFT_LIMIT,
  PODCAST_SUMMARY_INVITATION,
} from "../src/scenarios/conversationPrompt.js";
import { untouchedNotes } from "../src/scenarios/noteCoverage.js";
import { PODCAST_PREPARE_SYSTEM_PROMPT } from "../src/scenarios/podcastPreparation.js";
import { SCENARIO_FAILURE_MESSAGES } from "../src/scenarios/scenarioService.js";
import { MEMBER, createClient, createFakePersistence } from "./support/gatewayTestClient.js";

type Event<T extends GatewayToClientEvent["type"]> = Extract<GatewayToClientEvent, { type: T }>;

const NOTES = "Fraud at a startup\nunbeknownst\nfinding bug\nFinding bug\nracism in hiring";
const SELECTION: ScenarioSelection = { personaId: "podcast_coach", accent: "us", rawNotes: NOTES };

const once = async function* (text: string) {
  yield text;
};

const DEBRIEF = {
  strength: "你用新創公司的例子說明問題，聽的人很快就懂。",
  upgrades: [
    {
      original: "the boss do a very bad thing",
      upgraded: "The boss crossed a line.",
      chinese_note: "一句話點出嚴重性",
      register: "casual",
    },
    // Never said by the learner: dropped
    { original: "I am agree", upgraded: "I agree.", chinese_note: "更簡潔", register: "casual" },
  ],
};

function podcastClient(options: {
  debriefs?: string[];
  transcripts?: string[];
  persistence?: ReturnType<typeof createFakePersistence>["persistence"];
} = {}) {
  const debriefs = [...(options.debriefs ?? [])];
  return createClient({
    persistence: options.persistence,
    transcripts: options.transcripts ?? [
      "I think the boss do a very bad thing, and nobody knew.",
      "My takeaway is trust matters 真的.",
    ],
    llm(input) {
      if (input.systemPrompt === PODCAST_PREPARE_SYSTEM_PROMPT) {
        return once(mockScenarioReply(input)!);
      }
      if (input.systemPrompt === DEBRIEF_SYSTEM_PROMPT) {
        return once(debriefs.shift() ?? JSON.stringify(DEBRIEF));
      }
      return undefined;
    },
  });
}

async function begin(client: ReturnType<typeof createClient>, selection = SELECTION) {
  client.send({ type: "scenario.prepare", requestId: "p", selection });
  const brief = (await client.waitFor((e) => e.type === "scenario.brief")) as Event<"scenario.brief">;
  client.send({ type: "scenario.begin", requestId: "b", briefId: brief.briefId });
  const started = (await client.waitFor(
    (e) => e.type === "scenario.started",
  )) as Event<"scenario.started">;
  await client.waitFor((e) => e.type === "turn.completed" && e.turnId === started.openingTurnId);
  return { brief, started };
}

async function debriefOf(client: ReturnType<typeof createClient>, requestId: string) {
  client.send({ type: "session.debrief.request", requestId });
  return (await client.waitFor(
    (e) =>
      (e.type === "session.debrief.ready" || e.type === "session.debrief.failed") &&
      e.requestId === requestId,
  )) as Event<"session.debrief.ready"> | Event<"session.debrief.failed">;
}

describe("Podcast coach", () => {
  it("tidies the pasted notes into a topic, a clean list and a brief", async () => {
    const client = podcastClient();
    client.send({ type: "session.start" });
    const { brief, started } = await begin(client);
    expect(brief.characterName).toBe("Alex");
    expect(brief.topicSummary).toMatch(/\p{Script=Han}/u);
    // Repeats go, slips are fixed, and a sensitive topic is still a topic
    expect(brief.cleanedNotes).toEqual([
      "Fraud at a startup",
      "unbeknownst to [someone]",
      "finding bugs",
      "racism in hiring",
    ]);
    expect(started).toMatchObject({ trainingMode: "coach", voiceId: "Oliver" });
    await client.connection.close();
  });

  it("refuses empty, missing or oversized notes", async () => {
    const client = podcastClient();
    client.send({ type: "session.start" });
    for (const [index, rawNotes] of ["  ", undefined, "x".repeat(4001)].entries()) {
      const requestId = `bad-${index}`;
      client.send({
        type: "scenario.prepare",
        requestId,
        selection: { personaId: "podcast_coach", accent: "us", ...(rawNotes ? { rawNotes } : {}) },
      });
      expect(
        await client.waitFor((e) => e.type === "scenario.failed" && e.requestId === requestId),
      ).toMatchObject({ message: SCENARIO_FAILURE_MESSAGES.invalidSelection });
    }
    await client.connection.close();
  });

  it("offers the coach only the notes that have not come up yet", async () => {
    const client = podcastClient({ transcripts: ["The startup hid the fraud for years, honestly."] });
    client.send({ type: "session.start" });
    await begin(client);
    await client.speakTurn();
    const { systemPrompt } = client.llmCalls.at(-1)!;
    const turnState = systemPrompt.match(/<turn_state>[\s\S]*?<\/turn_state>/g)!.at(-1)!;
    expect(turnState).toContain("short_answer: yes");
    expect(turnState).toContain("finding bugs");
    expect(turnState).not.toContain("Fraud at a startup");
    // A very short answer gets two options to choose from
    expect(systemPrompt.slice(systemPrompt.lastIndexOf("<turn_anchor>"))).toContain("either-or");
    await client.connection.close();

    expect(untouchedNotes(["trust issues", "中文筆記"], ["I do not trust that issue"])).toEqual([]);
  });

  it("listens to the takeaway without replying, then debriefs once and keeps the answer", async () => {
    const fake = createFakePersistence({ token: MEMBER });
    const client = podcastClient({ persistence: fake.persistence });
    client.send({ type: "session.start", accessToken: "token", chineseRescueEnabled: true });
    await begin(client);
    await client.speakTurn();

    client.send({ type: "session.summary_start", requestId: "s" });
    const ready = (await client.waitFor(
      (e) => e.type === "session.summary_ready",
    )) as Event<"session.summary_ready">;
    expect(
      await client.waitFor((e) => e.type === "turn.completed" && e.turnId === ready.promptTurnId),
    ).toMatchObject({ userText: "", assistantText: PODCAST_SUMMARY_INVITATION });

    const callsBefore = client.llmCalls.length;
    const takeawayTurn = await client.speakTurn();
    // Not even the Chinese rescue cuts in
    expect(client.llmCalls).toHaveLength(callsBefore);
    expect(
      client.received.find((e) => e.type === "turn.completed" && e.turnId === takeawayTurn),
    ).toMatchObject({ assistantText: "" });

    const first = await debriefOf(client, "d1");
    expect(first).toMatchObject({
      type: "session.debrief.ready",
      debrief: { strength: DEBRIEF.strength, upgrades: [{ upgraded: "The boss crossed a line." }] },
    });
    expect(client.llmCalls.at(-1)!.messages[0]!.content).toContain("<takeaway>\nMy takeaway");
    expect((await debriefOf(client, "d2")).type).toBe("session.debrief.ready");
    expect(client.llmCalls).toHaveLength(callsBefore + 1);

    for (const requestId of ["a1", "a2"]) {
      client.send({ type: "debrief.audition", requestId, upgradeIndex: 0 });
      await client.waitFor((e) => e.type === "rescue.audio.completed" && e.requestId === requestId);
      expect(
        client.received.filter((e) => e.type === "rescue.audio.chunk" && e.requestId === requestId),
      ).toHaveLength(1);
    }
    expect(client.ttsInputs.filter((i) => i.text === "The boss crossed a line.")).toHaveLength(1);

    await client.connection.close();
    expect(fake.savedDebriefs).toHaveLength(1);
    expect(fake.recordedTurns.find((t) => t.turnId === takeawayTurn)).toMatchObject({
      assistantText: null,
      isRescueTurn: false,
    });
    expect(fake.startedSessions.at(-1)!.scenario).toMatchObject({
      personaId: "podcast_coach",
      scenarioKey: "material_discussion",
      scenarioBrief: { cleanedNotes: expect.any(Array) },
    });
  });

  it("fails kindly and tries again when asked again; other characters have no debrief", async () => {
    const client = podcastClient({ debriefs: ["nonsense", "{}"] });
    client.send({ type: "session.start" });
    expect((await debriefOf(client, "early")).type).toBe("session.debrief.failed");
    client.send({ type: "session.summary_start", requestId: "s" });
    await client.waitFor((e) => e.type === "turn.error" && e.recoverable);

    await begin(client);
    expect((await debriefOf(client, "silent")).type).toBe("session.debrief.failed");
    await client.speakTurn();
    expect((await debriefOf(client, "broken")).type).toBe("session.debrief.failed");
    expect((await debriefOf(client, "again")).type).toBe("session.debrief.ready");
    await client.connection.close();
  });

  it("drops upgrades that cannot be shown as they are", () => {
    const transcript = {
      lines: [{ speaker: "learner" as const, text: "It's a really, big problem for us." }],
      takeaway: null,
    };
    const upgrade = { original: "its a really big problem", upgraded: "It's a serious problem.", chinese_note: "更有力" };
    const parse = (upgrades: unknown[]) =>
      parseSessionDebrief(JSON.stringify({ strength: "你講得很清楚", upgrades }), transcript)?.upgrades;
    expect(parse([upgrade])).toEqual([
      { original: upgrade.original, upgraded: upgrade.upgraded, chineseNote: "更有力", register: "casual" },
    ]);
    expect(parse([{ ...upgrade, chinese_note: "原句不自然" }])).toEqual([]);
    expect(parse([{ ...upgrade, upgraded: "問題很大" }])).toEqual([]);
    expect(parse([{ ...upgrade, original: "ally big" }])).toEqual([]);
    expect(parseSessionDebrief(JSON.stringify({ strength: "Good job", upgrades: [] }), transcript)).toBeNull();
  });

  it("suggests wrapping up after 40 turns or 30 minutes instead of 15 or 12", async () => {
    expect(PODCAST_SOFT_LIMIT).toEqual({ maxTurns: 40, maxDurationMs: 1_800_000 });
    const events: GatewayToClientEvent[] = [];
    let clock = 0;
    const session = createVoiceTurnSession({
      providers: createMockVoiceProviders(),
      onEvent: (event) => events.push(event),
      now: () => clock,
    });
    session.resetConversation({
      openingCue: "[start]",
      softLimit: PODCAST_SOFT_LIMIT,
      systemPromptFor: () => "Talk.",
    });
    const nudged = () => events.some((e) => e.type === "session.soft_limit");
    const turn = async (turnId: string) => {
      await session.startTurn({ turnId, sampleRateHz: 16_000 });
      await session.stopTurn({ turnId });
    };
    await turn("t1");
    clock = 29 * 60_000;
    await turn("t2");
    expect(nudged()).toBe(false);
    clock = 30 * 60_000;
    await turn("t3");
    expect(nudged()).toBe(true);
    await session.close();
  });
});
