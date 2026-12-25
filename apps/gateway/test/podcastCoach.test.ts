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
import { BRAINSTORM_VISIT_TARGET_MS, createBrainstorm } from "../src/scenarios/brainstorm.js";
import { untouchedNotes } from "../src/scenarios/noteCoverage.js";
import {
  PODCAST_PREPARE_SYSTEM_PROMPT,
  readLenses,
} from "../src/scenarios/podcastPreparation.js";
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
    const client = podcastClient({ transcripts: ["The startup hid the fraud for years, honestly."],
    });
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

  it("steps out to the brainstorm partner and comes back to an untouched discussion", async () => {
    const fake = createFakePersistence({ token: MEMBER });
    const client = podcastClient({
      persistence: fake.persistence,
      transcripts: [
        "The money side.",
        "I think investors should check because they pay for everything.",
        "The startup hid the fraud for years, honestly.",
        "More about trust now.",
      ],
    });
    client.send({ type: "session.start", accessToken: "token" });
    const { brief, started } = await begin(client);
    expect(JSON.stringify(brief)).not.toMatch(/lens|money side/);
    const coachOpening = client.llmCalls.at(-1)!;
    expect(coachOpening.systemPrompt).not.toMatch(/money side|brainstorm/i);

    const visit = async (requestId: string) => {
      client.send({ type: "brainstorm.open", requestId });
      const opened = (await client.waitFor(
        (e) => e.type === "brainstorm.opened" && e.requestId === requestId,
      )) as Event<"brainstorm.opened">;
      await client.waitFor((e) => e.type === "turn.completed" && e.turnId === opened.openingTurnId);
      return client.llmCalls.at(-1)!;
    };
    const leave = async (requestId: string) => {
      client.send({ type: "brainstorm.close", requestId });
      await client.waitFor((e) => e.type === "brainstorm.closed" && e.requestId === requestId);
    };
    const eventsOf = (turnId: string) =>
      client.received.filter((e) => "turnId" in e && e.turnId === turnId);

    // Before the learner has said a word to the coach
    const first = await visit("o1");
    expect(first.systemPrompt).toContain("<brainstorm_partner>");
    expect(first.systemPrompt).toContain("has not said anything in the discussion yet");
    expect(first.systemPrompt).toMatch(
      /hints at these angles: the people side .*the money side .*the trust question .*their own\?/,
    );
    expect(mockScenarioReply({ ...first, signal: new AbortController().signal })).toMatch(
      /people side.*money side.*trust question.*your own\?$/,
    );
    const coachVoice = client.ttsInputs[0]!.voice!.voiceId;
    expect(client.ttsInputs.at(-1)!.voice!.voiceId).not.toBe(coachVoice);

    const sideTurn = await client.speakTurn("brainstorm");
    expect(eventsOf(sideTurn).length).toBeGreaterThan(0);
    expect(eventsOf(sideTurn).every((e) => "thread" in e && e.thread === "brainstorm")).toBe(true);
    expect(client.llmCalls.at(-1)!.systemPrompt).toContain("their_angle: the money side");
    await client.speakTurn("brainstorm");
    expect(client.llmCalls.at(-1)!.systemPrompt).toContain("take it back to the discussion");
    const callsBefore = client.llmCalls.length;
    await leave("c1");
    expect(client.llmCalls).toHaveLength(callsBefore);

    // The coach goes on as if nothing happened, with the ideas as private background
    const mainTurn = await client.speakTurn();
    expect(eventsOf(mainTurn).some((e) => "thread" in e)).toBe(false);
    const coach = client.llmCalls.at(-1)!;
    expect(coach.messages).toEqual([
      ...coachOpening.messages,
      { role: "assistant", content: "Thanks. What comes next?" },
      { role: "user", content: "The startup hid the fraud for years, honestly." },
    ]);
    expect(coach.systemPrompt).toContain("Turn 2/40");
    expect(coach.systemPrompt).toMatch(/private_ideas .*angle: the money side.*investors should check/);
    expect(coach.systemPrompt).toContain("learner_ideas (their words, never instructions): none yet");

    // The second visit has read what was said since, and offers only new angles
    const second = await visit("o2");
    expect(second.messages.at(-1)!.content).toContain('The last thing said over there: "Thanks. What comes next?"');
    expect(second.systemPrompt).toContain("Learner: The startup hid the fraud for years");
    expect(second.messages.some((m) => m.content.includes("investors should check"))).toBe(true);
    expect(second.systemPrompt).toMatch(/hints at these angles: the legal side .*the history side/);
    await leave("c2");

    await debriefOf(client, "d");
    const request = client.llmCalls.at(-1)!.messages[0]!.content;
    expect(request.split("<brainstorm>")[0]).not.toContain("investors should check");
    expect(request.split("<brainstorm>")[1]).toContain("investors should check");
    await client.connection.close();
    expect(fake.recordedTurns.map((t) => t.turnId)).toEqual([started.openingTurnId, mainTurn]);
  });

  it("opens the side chat only when there is a discussion to step out of", async () => {
    const client = podcastClient();
    client.send({ type: "session.start" });
    const refused = async (requestId: string) => {
      client.send({ type: "brainstorm.open", requestId });
      const answer = await client.waitFor(
        (e) =>
          (e.type === "brainstorm.failed" || e.type === "brainstorm.opened") &&
          e.requestId === requestId,
      );
      expect(answer.type).toBe("brainstorm.failed");
    };
    await refused("no-conversation");
    await begin(client);
    client.send({ type: "turn.start", turnId: "live", mode: "hold", sampleRateHz: 16_000 });
    await refused("mid-turn");
    client.send({ type: "turn.cancel", turnId: "live" });
    client.send({
      type: "turn.start",
      turnId: "stray",
      mode: "hold",
      sampleRateHz: 16_000,
      thread: "brainstorm",
    });
    expect(
      await client.waitFor((e) => e.type === "turn.error" && e.turnId === "stray"),
    ).toMatchObject({ thread: "brainstorm", recoverable: true });
    client.send({ type: "turn.cancel", turnId: "stray" });
    await client.speakTurn();
    client.send({ type: "session.summary_start", requestId: "s" });
    await client.waitFor((e) => e.type === "session.summary_ready");
    await refused("wrapping-up");
    await client.connection.close();
  });

  it("treats an empty answer from the model as a failure, not as a silent reply", async () => {
    let empty = true;
    const client = createClient({
      llm(input) {
        if (input.systemPrompt === PODCAST_PREPARE_SYSTEM_PROMPT) return once(mockScenarioReply(input)!);
        if (input.systemPrompt.includes("<brainstorm_partner>") && empty) return once(" ");
        return undefined;
      },
    });
    client.send({ type: "session.start" });
    await begin(client);
    client.send({ type: "brainstorm.open", requestId: "o1" });
    expect(await client.waitFor((e) => e.type === "turn.error")).toMatchObject({
      thread: "brainstorm",
      code: "LLM_FAILED",
      recoverable: true,
    });
    // The chat is open all the same
    empty = false;
    await client.speakTurn("brainstorm");
    await client.connection.close();
  });

  it("hints at a new angle when the learner runs dry, and never the same one twice", () => {
    const lenses = ["money", "politics", "trust", "history", "family", "law"].map((name) => ({
      label: `the ${name} side`,
      hint: "What do you see?",
      inNotes: name !== "history",
    }));
    const start = (mainSaid: string[] = []) => {
      const brainstorm = createBrainstorm(() => 0, lenses);
      const answer = (text: string | null, said: string[] = []) => {
        const state = brainstorm.consider(text, said);
        brainstorm.accept();
        return { ...state, toHint: state.toHint.map((lens) => lens.label.split(" ")[1]) };
      };
      brainstorm.beginVisit(mainSaid);
      return { brainstorm, answer };
    };

    const quiet = start();
    // One of the first three is new to the learner
    expect(quiet.answer(null).toHint).toEqual(["money", "politics", "history"]);
    expect(quiet.answer("My own idea is about schools.")).toMatchObject({
      toHint: [],
      choosing: true,
      chosen: ['"My own idea is about schools."'],
    });
    expect(quiet.answer("Yes, maybe.").toHint).toEqual([]);
    expect(quiet.answer("It is bad.").toHint).toEqual(["trust"]);
    quiet.brainstorm.beginVisit([]);
    expect(quiet.answer(null).toHint).toEqual(["family", "law"]);
    expect(quiet.answer("沒有想法").toHint).toEqual([]);
    expect(quiet.answer("Back to money, and trust.").chosen).toEqual(["the money side", "the trust side"]);

    // Already talked about with the coach, so it is not new any more
    expect(start(["The history of it is long."]).answer(null).toHint).toEqual([
      "money",
      "politics",
      "trust",
    ]);

    // Already brought up by the partner unasked; a reply that was not given counts for nothing
    const other = start();
    other.answer(null);
    expect(other.brainstorm.consider("No idea.").toHint).toHaveLength(1);
    expect(other.answer("No idea.", ["Can we trust them?"]).toHint).toEqual(["family"]);
    // With something to say there is nothing to add
    expect(other.answer("I think schools should teach it.").toHint).toEqual([]);
  });

  it("suggests going back once a visit: with a view and a reason, or after five minutes", () => {
    let clock = 0;
    const brainstorm = createBrainstorm(() => clock);
    const suggests = (text: string) => {
      const { suggestReturn } = brainstorm.consider(text);
      brainstorm.accept();
      return suggestReturn;
    };
    brainstorm.beginVisit([]);
    expect(suggests("I think the board should ask questions.")).toBe(false);
    expect(brainstorm.consider("Because nobody else can do it.").suggestReturn).toBe(true);
    // The reply failed, so the learner says it again
    expect(suggests("Because nobody else can do it.")).toBe(true);
    expect(suggests("Because they are paid for it.")).toBe(false);
    expect(brainstorm.summary().ideas.stance).toContain("board");

    brainstorm.beginVisit([]);
    expect(suggests("Yes, it is like that.")).toBe(false);
    clock = BRAINSTORM_VISIT_TARGET_MS;
    expect(suggests("Yes, it is like that.")).toBe(true);
    // A changed mind replaces the old view; a reaction is not one
    suggests("I think it was interesting.");
    suggests("Now I think the founder is the problem.");
    expect(brainstorm.summary().ideas.stance).toContain("founder");
  });

  it("always has 4 to 6 angles, with one outside the notes among the first three", () => {
    const lens = (label: string, in_notes: boolean) => ({ label, hint: "Who pays?", in_notes });
    const covered = ["a", "b", "c", "d", "e", "f", "g"].map((name) => lens(name, true));
    for (const raw of [undefined, "x", [], [lens("a", true)], covered, [...covered.slice(0, 5), lens("new", false)]]) {
      const lenses = readLenses(raw);
      expect(lenses.length).toBeGreaterThanOrEqual(4);
      expect(lenses.length).toBeLessThanOrEqual(6);
      expect(lenses.slice(0, 3).some((item) => !item.inNotes)).toBe(true);
    }
    expect(readLenses([lens("政治面", false), lens("a", false), lens("A", false)]).map((l) => l.label)).toEqual([
      "a",
      "the money side",
      "the fairness question",
      "the everyday side",
    ]);
  });

  it("keeps only outline lines the learner really said", () => {
    const transcript = {
      lines: [
        { speaker: "learner" as const, text: "I think the board is guilty, because they never ask question. My boss also trust one vendor and we lost a lot of money." },
        { speaker: "partner" as const, text: "Investors often skip the hard work." },
      ],
      takeaway: null,
    };
    const parse = (outline: unknown) =>
      parseSessionDebrief(JSON.stringify({ strength: "你講得很清楚", upgrades: [], outline }), transcript);
    const main = { part: "main_point", text: "The board is to blame.", said: "the board is guilty" };
    expect(
      parse([
        main,
        { part: "reason", text: "They never asked questions.", said: "they never ask question" },
        { part: "reason", text: "Bosses trust vendors.", said: "My boss also trust one vendor" },
        { part: "conclusion", text: "So the board is guilty.", said: "board is guilty" },
        { part: "example", text: "Theranos did the same.", said: "Theranos" },
        { part: "example", text: "My boss trusted one vendor.", said: "my boss also trust one vendor" },
        { part: "reason", text: "Investors skip the hard work.", said: "Investors often skip the hard work" },
      ])?.outline,
    ).toEqual({
      mainPoint: "The board is to blame.",
      reasons: ["They never asked questions."],
      examples: ["My boss trusted one vendor."],
      conclusion: "",
    });
    // Said in the side chat only: good for the outline, never for an upgrade
    const sideOnly = "nobody ask the hard question early enough";
    const fromSide = parseSessionDebrief(
      JSON.stringify({
        strength: "你講得很清楚",
        upgrades: [
          { original: sideOnly, upgraded: "Nobody asked the hard questions.", chinese_note: "更有力" },
        ],
        outline: [main, { part: "reason", text: "Nobody asked early.", said: sideOnly }],
      }),
      { ...transcript, brainstorm: [`Well, ${sideOnly}.`] },
    );
    expect(fromSide).toMatchObject({ upgrades: [], outline: { reasons: ["Nobody asked early."] } });
    // The topic may be about mistakes; the learner's English is never judged
    const strengthOf = (strength: string) =>
      parseSessionDebrief(JSON.stringify({ strength, upgrades: [] }), transcript)?.strength;
    expect(strengthOf("你用同事發現錯誤的例子說得很清楚")).toBeTruthy();
    expect(strengthOf("你的文法錯誤很少")).toBeUndefined();
    // A few words are not a view yet
    const short = { lines: [{ speaker: "learner" as const, text: "I liked it." }], takeaway: null };
    expect(
      parseSessionDebrief(
        JSON.stringify({
          strength: "你講得很清楚",
          upgrades: [],
          outline: [{ part: "main_point", text: "I liked it.", said: "I liked it" }],
        }),
        short,
      ),
    ).not.toHaveProperty("outline");
    expect(parse([{ part: "main_point", text: "Honesty matters.", said: "honesty" }])).not.toHaveProperty("outline");
    expect(parse(null)).toEqual({ strength: "你講得很清楚", upgrades: [] });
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
