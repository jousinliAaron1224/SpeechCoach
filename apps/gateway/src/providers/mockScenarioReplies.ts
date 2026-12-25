import type { ScenarioBrief } from "@speechcoach/protocol";
import { DEBRIEF_SYSTEM_PROMPT } from "../pipeline/sessionDebrief.js";
import { SCENARIO_PREPARE_SYSTEM_PROMPT } from "../scenarios/briefGeneration.js";
import { CHARACTER_DRAFT_SYSTEM_PROMPT } from "../scenarios/customCharacter.js";
import { PODCAST_PREPARE_SYSTEM_PROMPT, tidyNotes } from "../scenarios/podcastPreparation.js";
import { seededRandom } from "../scenarios/scenarioPlan.js";
import type { LlmStreamInput } from "./types.js";

/**
 * Canned answers for character conversations in mock mode (Ticket 06), so the whole
 * flow (brief, custom character draft, opening line, replies) works offline.
 */

const SAMPLE_DETAIL_VALUES: Record<string, string[]> = {
  weekend_activity: ["went hiking in Yangmingshan", "binge-watched a new series", "tried a new hot pot place"],
  gossip_topic: ["the team reorg rumour", "who is getting the corner office", "the new VP's first all-hands"],
  task: ["the Q3 metrics dashboard", "the onboarding checklist update", "the vendor contract review"],
  deadline: ["this Friday", "next Wednesday", "end of the month"],
  project: ["Project Atlas", "the checkout redesign", "the mobile login revamp"],
  product: ["smart thermostats", "cloud backup service", "industrial sensors"],
  company: ["Northwind Labs", "Brightline Software", "Harbor Analytics"],
  policy: ["three office days a week", "a new expense approval flow", "no meetings on Fridays"],
  progress_percent: ["60%", "75%", "40%"],
  quote: ["USD 48,000", "USD 120,000", "USD 9,500"],
};

const TIME_PREFIXES = ["週一早上，", "週二下午，", "週三中午，", "週四傍晚，", "週五早上，"];

function mockDetail(key: string, random: () => number): string {
  const values = SAMPLE_DETAIL_VALUES[key];
  if (values) return values[Math.floor(random() * values.length)]!;
  return `sample ${key.replace(/_/g, " ")} ${1 + Math.floor(random() * 90)}`;
}

function mockPrepareAnswer(requestText: string): string {
  let request: Record<string, unknown> = {};
  try {
    request = JSON.parse(requestText) as Record<string, unknown>;
  } catch {
    // Unreadable request: answer with the generic shape
  }
  const seed = typeof request.random_seed === "number" ? request.random_seed : 1;
  const random = seededRandom(seed);
  const details: Record<string, string> = {};
  const keys = Array.isArray(request.random_details) ? request.random_details : [];
  for (const key of keys) {
    if (typeof key === "string") details[key] = mockDetail(key, random);
  }
  const defaults = (request.brief_defaults_zh ?? {}) as Partial<ScenarioBrief>;
  const answer: Record<string, unknown> = {
    details,
    setting: `A practice scene, take ${seed % 1000}, about ${String(request.scenario ?? "a conversation")}.`,
    learner_role: "a professional based in Taipei",
    brief: {
      you_are: defaults.youAre ?? "一位在台北工作的上班族",
      they_are: defaults.theyAre ?? "要和你談事情的人",
      what_happened: `${TIME_PREFIXES[seed % TIME_PREFIXES.length]}${defaults.situation ?? "你們約好要談一件事"}`,
      your_goal: defaults.yourGoal ?? "把這件事談出你要的結果",
    },
  };
  if (request.needs_scenario_rules === true) {
    answer.scenario = {
      interlocutor_goal: "Protect your own time and budget.",
      learner_goal: "Get a clear yes with concrete next steps.",
      friction_triggers: [
        "Push back once on the first request.",
        "Ask for a specific date if the learner is vague.",
      ],
      closing_condition: "Agree on a next step, then wrap up.",
    };
  }
  if (request.needs_character_name === true) {
    const female = random() < 0.5;
    answer.character_name = female ? "Laura" : "Mark";
    answer.character_gender = female ? "female" : "male";
  }
  return JSON.stringify(answer);
}

function mockCharacterDraft(description: string): string {
  const has = (pattern: RegExp) => pattern.test(description);
  const relationship = has(/客戶|client|customer/i)
    ? "client"
    : has(/主管|老闆|上司|boss|manager/i)
      ? "boss"
      : has(/面試|interview/i)
        ? "interviewer"
        : has(/同事|colleague/i)
          ? "peer"
          : has(/朋友|friend/i)
            ? "friend"
            : "stranger";
  const traits: string[] = [];
  if (has(/直|direct/i)) traits.push("direct");
  if (has(/細節|挑剔|picky/i)) traits.push("picky");
  if (has(/不爽|生氣|急|impatient/i)) traits.push("impatient");
  if (has(/冷|cold/i)) traits.push("cold");
  const german = has(/德國|german/i);
  return JSON.stringify({
    role: german ? "Procurement manager at a German company" : "Business contact",
    relationship,
    traits: traits.slice(0, 3),
    speaking_style: has(/直|terse|簡短/i) ? "terse" : "business_casual",
    difficulty: has(/兇|難搞|不爽|tough/i) ? "tough" : "normal",
    accent: has(/英國|british|uk/i) ? "uk" : "us",
    // The real model drops unsafe requests itself; the mock leaves that to the gateway filter
    scenario: description.replace(/\s+/g, " ").trim().slice(0, 200),
  });
}

/** The slips the mock knows how to tidy, the way the real model is asked to. */
const NOTE_FIXES: ReadonlyArray<[RegExp, string]> = [
  [/\bunbeknownst\b(?!\s+to\b)/gi, "unbeknownst to [someone]"],
  [/\bfinding bug\b/gi, "finding bugs"],
];

function mockPodcastPreparation(requestText: string): string {
  const lines = requestText
    .replace(/<\/?notes>/g, "")
    .split(/[\n,，、;；]+/)
    .map((line) => NOTE_FIXES.reduce((text, [slip, fix]) => text.replace(slip, fix), line));
  const notes = tidyNotes(lines);
  const topic = (notes[0] ?? "this episode").slice(0, 40);
  return JSON.stringify({
    topic: `The learner's notes on "${topic}".`,
    topic_summary: `聊聊「${topic}」的重點，以及你自己的看法。`,
    cleaned_notes: notes,
    brief: {
      you_are: "剛聽完一集 Podcast 的聽眾",
      they_are: "陪你把想法講清楚的口說教練 Alex",
      what_happened: "你帶著筆記來和 Alex 討論這集內容",
      your_goal: "用自己的話把重點和看法講清楚",
    },
    lenses: [
      { label: "the people side", hint: "Who knew, and who stayed quiet?", in_notes: true },
      { label: "the money side", hint: "Who pays when it goes wrong?", in_notes: false },
      { label: "the trust question", hint: "Can we trust what we cannot check?", in_notes: false },
      { label: "the legal side", hint: "Who should be held responsible?", in_notes: false },
      { label: "the history side", hint: "Has this happened before?", in_notes: false },
    ],
    opening_question: "What stood out to you most in this episode?",
  });
}

function mockDebrief(requestText: string): string {
  const learnerLines = (text: string) =>
    [...text.matchAll(/^Learner: (.+)$/gm)].map((match) => match[1]!);
  const said = learnerLines(requestText.split("<brainstorm>")[0]!);
  const upgrades = said
    .filter((line) => !/\p{Script=Han}/u.test(line))
    .slice(-2)
    .map((line, index) => ({
      original: line.split(/\s+/).slice(0, 30).join(" "),
      upgraded:
        index === 0
          ? "What I took from it is that small problems grow when nobody speaks up."
          : "The main point, for me, is that people matter more than the tools.",
      chinese_note: index === 0 ? "先講結論，聽的人馬上抓到重點" : "用一個對比把主張講清楚",
      register: "casual",
    }));
  // The learner's own lines, so the outline is grounded here too
  const lines = learnerLines(requestText)
    .filter((line) => !/\p{Script=Han}/u.test(line) && line.split(/\s+/).length >= 6)
    .map((line) => ({ text: line, said: line }));
  const example = lines.slice(1).find((line) => /for example|for instance/i.test(line.text));
  return JSON.stringify({
    strength: "你先說出自己的看法，再補上理由，聽的人很容易跟上。",
    upgrades,
    outline: lines.slice(0, 4).map((line, index) => ({
      part: index === 0 ? "main_point" : line === example ? "example" : "reason",
      ...line,
    })),
  });
}

const PODCAST_REPLIES = [
  "So the real issue is that nobody noticed until it was too late. Can you think of a company where that could happen?",
  "Right, so it's more about people than tools. What would a skeptic say to that?",
  "That makes sense, small habits add up. What would you change first on your own team?",
];

const PARTNER_OPENING =
  "Let's find you something to say. We could look at the people side, so who stayed quiet, the money side, so who ends up paying, or the trust question, so can we rely on what we cannot check. Which one do you want to start with, or do you have your own?";
const PARTNER_REPLIES = [
  "Okay, let's stay there for a minute. What do you see when you look at it that way?",
  "Somebody always notices first. Who do you think noticed here?",
  "That one keeps coming back. What makes it matter to you?",
];

const ROLEPLAY_REPLIES = [
  "Okay, but what does that mean for the timeline?",
  "Hmm, I'm not sure that works for me. What else can you offer?",
  "Right. Give me the short version, then.",
];

const COACH_REPLIES = [
  "That's a clear start. Try adding one reason with 'because', and say it again.",
  "Nice, 'to be honest' sounded natural there. What else do you enjoy about it?",
  "Good detail. Can you give me an example from last year?",
];

/** A canned answer for a character conversation prompt, or null when it is not one. */
export function mockScenarioReply(input: LlmStreamInput): string | null {
  const lastMessage = input.messages.at(-1)?.content ?? "";
  if (input.systemPrompt === SCENARIO_PREPARE_SYSTEM_PROMPT) {
    return mockPrepareAnswer(lastMessage);
  }
  if (input.systemPrompt === CHARACTER_DRAFT_SYSTEM_PROMPT) {
    return mockCharacterDraft(lastMessage.replace(/<\/?description>/g, ""));
  }
  if (input.systemPrompt === PODCAST_PREPARE_SYSTEM_PROMPT) {
    return mockPodcastPreparation(lastMessage);
  }
  if (input.systemPrompt === DEBRIEF_SYSTEM_PROMPT) {
    return mockDebrief(lastMessage);
  }
  if (!input.systemPrompt.includes("<turn_anchor>")) return null;

  if (input.systemPrompt.includes("<brainstorm_partner>")) {
    if (input.systemPrompt.includes("opening_turn: yes")) return PARTNER_OPENING;
    const spoken = input.messages.filter((message) => message.role === "user").length;
    return PARTNER_REPLIES[spoken % PARTNER_REPLIES.length]!;
  }

  if (input.systemPrompt.includes("<podcast_coach>")) {
    return input.systemPrompt.includes("opening_turn: yes")
      ? "Hi, good to see you. What stood out to you most in this episode?"
      : PODCAST_REPLIES[
          Math.max(0, Math.floor((input.messages.length - 3) / 2)) % PODCAST_REPLIES.length
        ]!;
  }

  const isCoach = input.systemPrompt.includes("Dedicated Coach Mode");
  const name =
    input.systemPrompt.match(/You are (?:Coach )?([A-Z][A-Za-z. ]*?),/)?.[1] ?? "Sam";
  if (input.systemPrompt.includes("opening_turn: yes")) {
    return isCoach
      ? `Hi, I'm ${name}, your speaking coach. Let's warm up: where do you live right now?`
      : `Hey, it's ${name}. So, what did you want to talk about?`;
  }
  const replies = isCoach ? COACH_REPLIES : ROLEPLAY_REPLIES;
  const replyIdx = Math.max(0, Math.floor((input.messages.length - 3) / 2)) % replies.length;
  return replies[replyIdx]!;
}
