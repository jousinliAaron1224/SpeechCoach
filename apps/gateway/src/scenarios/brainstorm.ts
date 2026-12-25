import type { SessionPhase } from "@speechcoach/protocol";

/**
 * The opening stretch of a podcast discussion (Ticket 16, section 7): keeps what the
 * learner has put forward so far and decides when they have a view worth developing.
 * Works on the words alone, so it costs no model call and adds no delay.
 */

/** From here on one idea is enough to move on. */
export const BRAINSTORM_TARGET_MS = 3 * 60_000;
/** From here on the discussion starts anyway, at the next turn. */
export const BRAINSTORM_MAX_MS = 5 * 60_000;

export interface LearnerIdeas {
  /** Where the learner stands now; a later stance replaces an earlier one. */
  stance: string | null;
  reasons: readonly string[];
  examples: readonly string[];
}

export interface BrainstormState {
  phase: SessionPhase;
  /** The coach's next reply is the one that leads into the discussion. */
  movingOn: boolean;
  elapsedMs: number;
  ideas: LearnerIdeas;
}

export interface Brainstorm {
  phase(): SessionPhase;
  /** Where things stand if `userText` (null for the opening line) is answered now. */
  consider(userText: string | null): BrainstormState;
  /** The considered turn was answered: its outcome counts from now on. */
  accept(): void;
}

const STANCE =
  /\b(?:i (?:really |just |also |still )*(?:think|believe|feel like|agree|disagree|don'?t agree|would say|am (?:for|against))|in my (?:opinion|view)|my (?:point|view|opinion|takeaway) is|the (?:main|real|biggest) (?:problem|issue|reason|point)|(?:should|shouldn'?t|must|have to|need to))\b|我(?:覺得|觉得|認為|认为|同意|不同意|反對|反对)|應該|应该/iu;
/** Says how something felt, or that there is no view yet. */
const NOT_A_STANCE =
  /\b(?:interesting|surpris\w*|shock\w*|not sure|no idea|(?:do not|don'?t|didn'?t) (?:really )?know|(?:think|believe) so)\b|不知道|不確定|不确定|有趣|驚訝|惊讶/iu;
const REASON = /\b(?:because|due to|the reason (?:is|why)|that'?s why|since (?:they|he|she|it|we|you|people|the|nobody|everyone))\b|因為|因为|所以/iu;
const EXAMPLE =
  /\b(?:for example|for instance|such as|like when|one time|last (?:week|month|year)|(?:in|at) my (?:company|office|team|job|school|country|class)|my (?:boss|manager|colleague|coworker|co-worker|friend|teacher)|when i (?:was|worked|had))\b|比如|例如|舉例|举例/iu;

const MIN_STANCE_WORDS = 5;
const MIN_IDEA_WORDS = 12;
const MAX_IDEAS = 3;
const MAX_IDEA_CHARS = 140;

/** English words, or Chinese characters at about two to a word. */
export function spokenLength(text: string): number {
  const chinese = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  return (text.match(/[a-z0-9']+/gi)?.length ?? 0) + Math.floor(chinese / 2);
}

function clip(text: string): string {
  return text.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_IDEA_CHARS);
}

function withNewest(list: readonly string[], item: string): readonly string[] {
  return list.includes(item) ? list : [...list, item].slice(-MAX_IDEAS);
}

/** Adds what one learner turn put forward. */
export function collectIdeas(ideas: LearnerIdeas, userText: string): LearnerIdeas {
  let { stance, reasons, examples } = ideas;
  for (const sentence of userText.split(/(?<=[.!?。！？])\s*/u)) {
    const reasonAt = sentence.search(REASON);
    if (reasonAt >= 0 && spokenLength(sentence.slice(reasonAt)) >= 3) {
      reasons = withNewest(reasons, clip(sentence.slice(reasonAt)));
    }
    if (EXAMPLE.test(sentence)) examples = withNewest(examples, clip(sentence));
    if (
      STANCE.test(sentence) &&
      !NOT_A_STANCE.test(sentence) &&
      spokenLength(sentence) >= MIN_STANCE_WORDS
    ) {
      stance = clip(sentence);
    }
  }
  return { stance, reasons, examples };
}

export function createBrainstorm(now: () => number): Brainstorm {
  const startedAt = now();
  let phase: SessionPhase = "brainstorm";
  let ideas: LearnerIdeas = { stance: null, reasons: [], examples: [] };
  let spokeAtLength = false;
  let considered: { phase: SessionPhase; ideas: LearnerIdeas; spokeAtLength: boolean } | null =
    null;

  return {
    phase: () => phase,

    consider(userText) {
      const elapsedMs = now() - startedAt;
      if (userText === null) {
        considered = null;
        return { phase, movingOn: false, elapsedMs, ideas };
      }
      const nextIdeas = collectIdeas(ideas, userText);
      const nextSpoke = spokeAtLength || spokenLength(userText) >= MIN_IDEA_WORDS;
      const hasIdea =
        nextSpoke ||
        nextIdeas.stance !== null ||
        nextIdeas.reasons.length + nextIdeas.examples.length > 0;
      const ready =
        (nextIdeas.stance !== null && nextIdeas.reasons.length > 0) ||
        (elapsedMs >= BRAINSTORM_TARGET_MS && hasIdea) ||
        elapsedMs >= BRAINSTORM_MAX_MS;
      const nextPhase = phase === "discussion" || ready ? "discussion" : "brainstorm";
      considered = { phase: nextPhase, ideas: nextIdeas, spokeAtLength: nextSpoke };
      return {
        phase: nextPhase,
        movingOn: phase === "brainstorm" && nextPhase === "discussion",
        elapsedMs,
        ideas: nextIdeas,
      };
    },

    accept() {
      if (!considered) return;
      ({ phase, ideas, spokeAtLength } = considered);
      considered = null;
    },
  };
}
