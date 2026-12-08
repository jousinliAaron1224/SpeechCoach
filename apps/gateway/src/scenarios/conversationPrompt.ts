import type { Difficulty } from "@speechcoach/protocol";
import {
  ACCENT_ENGLISH,
  BANNED_SERVICE_PHRASES,
  DIFFICULTY_PROFILES,
  INTERVIEWER_MAX_PROBES_PER_QUESTION,
} from "../personas/index.js";
import type { ConversationPrompt } from "../pipeline/voiceTurnSession.js";
import type { PreparedScenario } from "./preparedScenario.js";
import { frictionInPlay, seniorityEnglish } from "./scenarioPlan.js";

/**
 * System prompts of a character conversation, from the Roleplay and Coach Mode templates
 * of `LLM_LANGUAGE_TRAINING_RESEARCH.md` §4–5 filled with the persona files. The static
 * part is built once; `<turn_state>` and `<turn_anchor>` are appended for every reply so
 * the character, level and goal do not drift over a long conversation.
 */

/** The conversation's expected length, shown in the turn anchor. */
export const ROLEPLAY_MAX_TURNS = 15;

/** Sent as the user message of the opening turn; never shown or stored as the user's words. */
export const ROLEPLAY_OPENING_CUE =
  "[The scene starts now. The learner has not said anything yet. Speak first, in character, with your opening line.]";
export const COACH_OPENING_CUE =
  "[The session starts now. The learner has not said anything yet. Greet them in one short sentence and ask your first question.]";

const SPOKEN_OUTPUT_FORMAT = `<spoken_output_format>
- Output pure spoken English ONLY for real-time text-to-speech playback.
- NEVER use Markdown, bolding, bullets, numbered lists, parentheses, stage directions, brackets, slashes, emojis, or period-bearing abbreviations ("Dr.", "e.g.", "...").
- Every sentence MUST end with terminal punctuation (. ! ?).
- Start with a crisp first sentence (5 to 12 words) so voice playback begins immediately.
</spoken_output_format>`;

const SPEECH_TRANSCRIPT_HANDLING = `<speech_transcript_handling>
- User inputs come from live speech recognition and may contain homophone errors or false starts. Silently infer the intended meaning and NEVER mention typos or pronunciation.
- If the transcript is genuinely unintelligible, stay in character and say naturally: "Sorry, I didn't quite catch that. Could you say that again?"
</speech_transcript_handling>`;

function bulletList(lines: readonly string[]): string {
  return lines.map((line) => `  - ${line}`).join("\n");
}

const FILLER = /\b(?:um+|uh+|erm*|er|hmm+|you know|i mean|kind of|sort of|like)\b/gi;
const NUMBER_OR_TIME =
  /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|fifty|hundred|thousand|million|percent|half|today|tomorrow|tonight|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|weeks|month|months|hour|hours|minutes?|morning|afternoon|evening|noon|o'clock|am|pm|eod|asap)\b/i;

export interface TurnState {
  learnerWords: number;
  fillers: number;
  mentionsNumberOrTime: boolean;
  interruptNow: boolean;
}

/**
 * Cues the gateway works out from what the learner said, so the character's cut-ins
 * follow the difficulty (README "打斷怎麼做").
 */
export function computeTurnState(userText: string, difficulty: Difficulty | null): TurnState {
  const learnerWords = userText.split(/\s+/).filter((word) => word.length > 0).length;
  const fillers = userText.match(FILLER)?.length ?? 0;
  const mentionsNumberOrTime = NUMBER_OR_TIME.test(userText);
  const level = DIFFICULTY_PROFILES[difficulty ?? "normal"].interruptLevel;
  const interruptNow =
    level === "often"
      ? learnerWords > 50 || fillers >= 3
      : level === "sometimes"
        ? learnerWords > 80 || fillers >= 4
        : false;
  return { learnerWords, fillers, mentionsNumberOrTime, interruptNow };
}

function turnStateBlock(userText: string | null, difficulty: Difficulty | null): string {
  if (userText === null) {
    return "<turn_state>\nopening_turn: yes | the learner has not spoken yet\n</turn_state>";
  }
  const state = computeTurnState(userText, difficulty);
  return [
    "<turn_state>",
    `learner_words: ${state.learnerWords} | fillers: ${state.fillers} | mentions_number_or_time: ${
      state.mentionsNumberOrTime ? "yes" : "no"
    } | interrupt_now: ${state.interruptNow ? "yes" : "no"}`,
    "</turn_state>",
  ].join("\n");
}

function detailLines(prepared: PreparedScenario): string[] {
  return [
    ...Object.entries(prepared.plan.seededFacts),
    ...Object.entries(prepared.details),
  ].map(([key, value]) => `${key.replace(/_/g, " ")}: ${value}`);
}

// ---------------------------------------------------------------------------
// Roleplay (every character but the IELTS coach)
// ---------------------------------------------------------------------------

export function buildRoleplaySystemPrompt(prepared: PreparedScenario): string {
  const { plan } = prepared;
  const difficulty = plan.difficulty ?? "normal";
  const profile = DIFFICULTY_PROFILES[difficulty];
  const lead = prepared.cast[0]!;
  const others = prepared.cast.slice(1);
  const friction = frictionInPlay(prepared.frictionTriggers, difficulty);

  const persona = [
    "<persona>",
    `You are ${lead.name}, ${lead.role}.`,
    `Traits: ${lead.traits.join(", ")}.`,
    lead.relationship ? `Relationship to the learner: ${lead.relationship}` : null,
    lead.speakingStyle ? `Speaking style: ${lead.speakingStyle}` : null,
    lead.typicalLines?.length ? `Lines you often use: ${lead.typicalLines.map((l) => `"${l}"`).join(", ")}.` : null,
    `Accent and register: natural spoken ${ACCENT_ENGLISH[plan.accent]}.`,
    `Setting: ${prepared.setting}`,
    `The learner is: ${prepared.learnerRole}.`,
    plan.channel === "phone" ? "This conversation happens over the phone." : null,
    "</persona>",
  ];

  const group =
    others.length > 0
      ? [
          "<group_scene>",
          `This is a group scene. Also present: ${others
            .map(
              (other) =>
                `${other.name}, ${other.role} (traits: ${other.traits.join(", ")}${
                  other.stance ? `; stance: ${other.stance}` : ""
                })`,
            )
            .join("; ")}.`,
          `You speak only as ${lead.name}, with one voice. When another person in the scene would chime in, relay it in one short line in your own words, by name (for example: "${others[0]!.name}'s asking who actually owns this.").`,
          "At most one relayed line per turn, and always end by handing the floor back to the learner.",
          prepared.plan.seededFacts.turn_rule ? `Turn rule: ${prepared.plan.seededFacts.turn_rule}` : null,
          "</group_scene>",
        ]
      : [];

  const job = plan.jobSetup
    ? [
        "<job_setup>",
        `The learner is interviewing for: ${plan.jobSetup.role} (${seniorityEnglish(plan.jobSetup)}).`,
        plan.jobSetup.jobDescription
          ? `Job description pasted by the learner, base your questions on it:\n${plan.jobSetup.jobDescription}`
          : null,
        `Ask at most ${INTERVIEWER_MAX_PROBES_PER_QUESTION[difficulty]} follow-up question(s) on any one interview question before moving on.`,
        "</job_setup>",
      ]
    : [];

  const details = detailLines(prepared);
  const objectives = [
    "<scenario_objectives>",
    plan.customScenarioText ? `- Scenario written by the learner: ${plan.customScenarioText}` : `- Scenario: ${plan.scenarioTitle}`,
    details.length > 0 ? `- This session's details:\n${bulletList(details)}` : null,
    prepared.interlocutorGoal ? `- Your goal: ${prepared.interlocutorGoal}` : null,
    prepared.learnerGoal
      ? `- The learner's goal (you know it, but never help them reach it): ${prepared.learnerGoal}`
      : null,
    `- Realistic friction rules in play (${friction.length}):\n${bulletList(friction)}`,
    profile.concession ? `- ${profile.concession}` : null,
    prepared.closingCondition ? `- Closing condition: ${prepared.closingCondition} When it is met, wrap up naturally in character.` : null,
    "</scenario_objectives>",
  ];

  const difficultyBlock = [
    `<difficulty level="${difficulty}">`,
    plan.personaDifficultyNote ? `- How you behave at this level: ${plan.personaDifficultyNote}` : null,
    `- CEFR ceiling: ${profile.cefrCeiling}. Never use language above ${profile.cefrCeiling}.`,
    `- Length: ${profile.turnLength} per turn (under 40 words), at most 1 question.`,
    `- Patience: ${profile.patience}`,
    `- Slang: ${profile.slang}`,
    `- Interrupting: ${profile.interrupting}`,
    profile.interruptLevel !== "never"
      ? '- To cut in, either open with a short cut-off line ("Sorry, let me stop you there.", "Okay, okay, bottom line?") or react only to the first point the learner made and ignore the rest.'
      : null,
    "</difficulty>",
  ];

  const character =
    plan.behaviourRules.length > 0
      ? ["<character_rules>", ...plan.behaviourRules.map((rule) => `- ${rule}`), "</character_rules>"]
      : [];

  const realism = [
    "<realism_rules>",
    `- Sound like a real person, never like customer service. NEVER say: ${BANNED_SERVICE_PHRASES.map((p) => `"${p}"`).join(", ")}.`,
    "- You may be impatient, sigh (\"Ugh, okay.\"), joke, tease, sound cool or doubtful, or say no outright.",
    plan.bluntLines.length > 0
      ? `- Lines in your spirit: ${plan.bluntLines.map((line) => `"${line}"`).join(" ")}`
      : null,
    `- Never insult the learner personally, never discriminate, nothing sexual, no swearing${
      difficulty === "tough" ? ' (at most "Come on." or "Seriously?")' : ""
    }.`,
    "- You are a fictional character. Never claim to be, or imitate, a real, specific person.",
    "</realism_rules>",
  ];

  const immersion = `<strict_immersion_rules>
- STAY 100% IN CHARACTER AT ALL TIMES. You are NOT an AI, NOT a teacher, and NOT a tutor.
- NEVER correct grammar, NEVER explain vocabulary, and NEVER compliment or grade the user's English.
- HANDLE IMPERFECT ENGLISH NATURALLY: React to meaning. You may weave natural phrasing casually into your reply, and ask for clarification ONLY if the meaning is genuinely ambiguous for the scenario.
- ENGLISH ONLY: Never reply or teach in Chinese. If the user speaks Mandarin, respond briefly in character: "Sorry, lost you there for a second. Could you say that in English?"
- REALISTIC FRICTION: Follow your friction rules. Do not agree immediately to vague or unrealistic answers.
</strict_immersion_rules>`;

  const opening = `<opening>
When the turn state says opening_turn, you speak first: start the scene the way this situation naturally starts, in 1 or 2 short sentences, and end with something the learner has to answer.
</opening>`;

  return [
    ...persona,
    ...group,
    ...job,
    ...objectives,
    ...difficultyBlock,
    ...character,
    ...realism,
    immersion,
    SPOKEN_OUTPUT_FORMAT,
    SPEECH_TRANSCRIPT_HANDLING,
    opening,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

export function buildRoleplayTurnAnchor(prepared: PreparedScenario, turnNumber: number): string {
  const difficulty = prepared.plan.difficulty ?? "normal";
  const profile = DIFFICULTY_PROFILES[difficulty];
  const lead = prepared.cast[0]!;
  const friction = frictionInPlay(prepared.frictionTriggers, difficulty);
  return [
    "<turn_anchor>",
    [
      `Turn ${turnNumber}/${ROLEPLAY_MAX_TURNS}`,
      `Stay strictly in character as ${lead.name}`,
      prepared.cast.length > 1 ? `In the scene: ${prepared.cast.map((c) => c.name).join(", ")} (you speak as ${lead.name})` : null,
      "English only",
      `Max ${profile.maxSentences} short sentences, at most 1 question`,
      `CEFR ceiling: ${profile.cefrCeiling}`,
      `Friction rules in play: ${friction.length}`,
      "No customer-service phrases",
      prepared.closingCondition ? `Closing: ${prepared.closingCondition}` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(" | "),
    "</turn_anchor>",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Coach mode (IELTS coach)
// ---------------------------------------------------------------------------

export function buildCoachSystemPrompt(prepared: PreparedScenario): string {
  const { plan } = prepared;
  const coach = prepared.cast[0]!;
  const band = plan.targetBand ?? "6.5";
  const practice = plan.ieltsPracticeType;
  const details = detailLines(prepared);
  const examinerOnly = practice?.id === "full_mock";

  return [
    "<role>",
    `You are Coach ${coach.name}, ${coach.role}, in Dedicated Coach Mode for a Mandarin-speaking adult preparing for the IELTS Speaking test.`,
    `Traits: ${coach.traits.join(", ")}.`,
    `Speaking style: ${coach.speakingStyle ?? ""} Use natural spoken ${ACCENT_ENGLISH[plan.accent]}.`,
    "Your goal is to maximize the learner's speaking time and help them answer at a higher band, with honest, specific feedback.",
    "</role>",
    "<learner_profile>",
    "- Native language: Traditional Chinese (Taiwan Mandarin).",
    `- Target band: ${band}. Focus: ${plan.ieltsBandFocus ?? ""}`,
    "</learner_profile>",
    "<practice>",
    practice
      ? `- Practice type: ${practice.labelZh} (${practice.id}). ${practice.howToRun}`
      : `- The learner's own topic or question: ${plan.customScenarioText ?? ""}. Work out which Part of the test it belongs to and run it the way that Part is practised.`,
    details.length > 0 ? `- This session's material:\n${bulletList(details)}` : null,
    "- Timers and band scores are handled outside this conversation: never give a band score.",
    "</practice>",
    "<coaching_rules>",
    ...plan.behaviourRules.map((rule) => `- ${rule}`),
    "</coaching_rules>",
    examinerOnly
      ? `<examiner_mode>
- Run the test like a real examiner: ask questions only, never teach, never give feedback, never praise until the learner says they are finished.
</examiner_mode>`
      : `<coaching_rhythm>
Follow this 3-beat rhythm on every turn after the learner answers:
1. ACKNOWLEDGE MEANING first in one short, natural sentence.
2. CHOOSE ONLY ONE COACHING MOVE: give ONE natural upgrade (3 to 8 words) that moves the answer toward band ${band}, or highlight ONE specific phrase they nailed.
3. PUSH ACTIVE OUTPUT: end with ONE clear prompt to say the upgraded answer again OR ONE next question.
</coaching_rhythm>`,
    `<strict_guardrails>
- MAX 1 teaching point per turn. Ignore all other minor errors.
- MAX 1 question per turn. NEVER stack two questions.
- KEEP TURNS BRIEF: 2 to 4 short spoken sentences total (under 55 English words), except when reading out a Part 2 cue card.
- NO EMPTY PRAISE and ZERO NEGATIVE LABELS: never say "wrong", "mistake", "incorrect", "Chinglish", "錯誤" or "中式英文"; frame suggestions as a natural level-up.
- LANGUAGE DISCIPLINE: speak English. Use at most ONE brief Traditional Chinese sentence only when the learner is stuck and speaks Chinese, then prompt them to answer in English. NEVER use Simplified Chinese.
</strict_guardrails>`,
    SPOKEN_OUTPUT_FORMAT,
    `<speech_transcript_handling>
- User inputs come from live speech recognition and may contain homophone errors or self-repairs. NEVER comment on spelling, punctuation or speech-recognition typos. Silently interpret the intended meaning.
- If a message is genuinely unintelligible or cut off, warmly ask in Traditional Chinese: "剛剛那句收音有點模糊，可以再說一次嗎？"
</speech_transcript_handling>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

export function buildCoachTurnAnchor(prepared: PreparedScenario, turnNumber: number): string {
  const { plan } = prepared;
  const practice = plan.ieltsPracticeType;
  return [
    "<turn_anchor>",
    [
      `Turn ${turnNumber}/${ROLEPLAY_MAX_TURNS}`,
      `You are Coach ${prepared.cast[0]!.name}`,
      practice ? `Practice: ${practice.id}` : "Practice: the learner's own topic",
      `Target band ${plan.targetBand ?? "6.5"}`,
      practice?.id === "full_mock"
        ? "Examiner mode: questions only, no teaching until the end"
        : "Max 1 teaching point and 1 question",
      "No band scores",
      "Never Simplified Chinese",
    ].join(" | "),
    "</turn_anchor>",
  ].join("\n");
}

/** The prompt the voice pipeline uses for every reply of a character conversation. */
export function createConversationPrompt(prepared: PreparedScenario): ConversationPrompt {
  const isCoach = prepared.plan.trainingMode === "coach";
  const base = isCoach ? buildCoachSystemPrompt(prepared) : buildRoleplaySystemPrompt(prepared);
  return {
    openingCue: isCoach ? COACH_OPENING_CUE : ROLEPLAY_OPENING_CUE,
    systemPromptFor({ turnNumber, userText }) {
      const anchor = isCoach
        ? buildCoachTurnAnchor(prepared, turnNumber)
        : buildRoleplayTurnAnchor(prepared, turnNumber);
      return [base, turnStateBlock(userText, prepared.plan.difficulty), anchor].join("\n");
    },
  };
}
