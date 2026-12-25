import { mentionsAngle } from "./noteCoverage.js";
import { OPENING_LENSES, type PodcastLens } from "./podcastPreparation.js";

/**
 * What the brainstorm side chat of a podcast discussion keeps track of (Ticket 16,
 * section 7): the angles offered and chosen, what the learner has put forward, and when to
 * suggest going back. Works on the words alone, so it costs no model call and no delay.
 */

/** A visit this long is enough, as soon as there is an idea to take back. */
export const BRAINSTORM_VISIT_TARGET_MS = 5 * 60_000;
/** Angles hinted at when the learner comes back to the side chat. */
const REOPENING_LENSES = 2;

export interface LearnerIdeas {
  /** Where the learner stands now; a later stance replaces an earlier one. */
  stance: string | null;
  reasons: readonly string[];
  examples: readonly string[];
}

export const NO_IDEAS: LearnerIdeas = { stance: null, reasons: [], examples: [] };

export interface BrainstormState {
  ideas: LearnerIdeas;
  /** The partner's next reply hints at these. */
  toHint: readonly PodcastLens[];
  /** Hinted at or brought up before this reply, on any visit. */
  offered: readonly PodcastLens[];
  notOffered: readonly PodcastLens[];
  /** What the learner went for, newest last: an angle's label, or their own words. */
  chosen: readonly string[];
  /** This is the learner's answer to the angles just offered. */
  choosing: boolean;
  /** The partner's next reply may suggest going back to the discussion. */
  suggestReturn: boolean;
}

/** What the learner takes back to the main discussion. */
export interface BrainstormSummary {
  chosen: readonly string[];
  ideas: LearnerIdeas;
  /** Newest things said that are none of the above. */
  remarks: readonly string[];
}

export interface Brainstorm {
  /** The learner opened the side chat; `mainSaid` is the main conversation so far. */
  beginVisit(mainSaid: readonly string[]): void;
  /**
   * Where things stand if `userText` (null for the first line of a visit) is answered now.
   * `said` is everything both sides said in the side chat before it.
   */
  consider(userText: string | null, said?: readonly string[]): BrainstormState;
  /** The considered turn was answered: its outcome counts from now on. */
  accept(): void;
  summary(): BrainstormSummary;
}

const STANCE =
  /\b(?:i (?:really |just |also |still )*(?:think|believe|feel like|agree|disagree|don'?t agree|would say|am (?:for|against))|in my (?:opinion|view)|my (?:point|view|opinion|takeaway) is|the (?:main|real|biggest) (?:problem|issue|reason|point)|(?:should|shouldn'?t|must|have to|need to))\b|我(?:覺得|觉得|認為|认为|同意|不同意|反對|反对)|應該|应该/iu;
/** Says how something felt, or that there is no view yet. */
const NOT_A_STANCE =
  /\b(?:interesting|surpris\w*|shock\w*|not sure|no idea|(?:do not|don'?t|didn'?t) (?:really )?know|(?:think|believe) so)\b|不知道|不確定|不确定|有趣|驚訝|惊讶/iu;
const REASON = /\b(?:because|due to|the reason (?:is|why)|that'?s why|since (?:they|he|she|it|we|you|people|the|nobody|everyone))\b|因為|因为|所以/iu;
const EXAMPLE =
  /\b(?:for example|for instance|such as|like when|one time|last (?:week|month|year)|(?:in|at) my (?:company|office|team|job|school|country|class)|my (?:boss|manager|colleague|coworker|co-worker|friend|teacher)|when i (?:was|worked|had))\b|比如|例如|舉例|举例/iu;

/** Has nothing to go on, or asks for ideas. */
const WANTS_IDEAS =
  /\b(?:(?:do not|don'?t|didn'?t) (?:really )?know|no idea|not sure|can'?t think|(?:any|some|more|other|another) (?:ideas?|angles?|suggestions?)|(?:you|your) (?:choose|pick|decide|choice)|give me (?:a|an|some|one|another)|what else|i'?m stuck)\b|不知道|不確定|不确定|沒有?(?:想法|意見)|没有?(?:想法|意见)|想不到|想不出|你(?:選|选|決定|决定)|還有(?:什麼|別的)|还有(?:什么|别的)/iu;

/** At most this many learner words count as a very short answer. */
export const SHORT_ANSWER_WORDS = 12;
/** "Yes, maybe." or "It is bad.": nothing to follow up on. */
const THIN_ANSWER_WORDS = 3;
/** Longer than this, "I don't know" is part of an answer. */
const MAX_REQUEST_WORDS = 20;
const MAX_CHOSEN = 2;
const MIN_STANCE_WORDS = 5;
const MIN_IDEA_WORDS = 12;
const MIN_REMARK_WORDS = 6;
const MAX_REMARKS = 2;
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

export function createBrainstorm(
  now: () => number,
  lenses: readonly PodcastLens[] = [],
): Brainstorm {
  let ideas = NO_IDEAS;
  let remarks: readonly string[] = [];
  let spokeAtLength = false;
  let hinted: readonly PodcastLens[] = [];
  let chosen: readonly string[] = [];
  let visits = 0;
  let visitStartedAt = now();
  let ideasAtVisitStart = ideas;
  let coveredInMain: readonly string[] = [];
  let answeredThisVisit = false;
  let lastWasThin = false;
  let suggestedReturn = false;
  /** What `accept` takes over from the last `consider`. */
  let considered: (() => void) | null = null;

  /** The next angles for the start of a visit, one of them new to notes and discussion. */
  const forOpening = (notOffered: readonly PodcastLens[]): readonly PodcastLens[] => {
    const count = visits <= 1 ? OPENING_LENSES : REOPENING_LENSES;
    const isNew = (lens: PodcastLens) =>
      !lens.inNotes && !coveredInMain.some((line) => mentionsAngle(lens.label, line));
    const picked = notOffered.slice(0, count);
    const fresh = notOffered.find(isNew);
    if (!fresh || picked.some(isNew)) return picked;
    return [...picked.slice(0, count - 1), fresh];
  };

  return {
    beginVisit(mainSaid) {
      visits += 1;
      visitStartedAt = now();
      ideasAtVisitStart = ideas;
      coveredInMain = mainSaid;
      answeredThisVisit = false;
      lastWasThin = false;
      suggestedReturn = false;
      considered = null;
    },

    consider(userText, said = []) {
      const offered = lenses.filter(
        (lens) => hinted.includes(lens) || said.some((line) => mentionsAngle(lens.label, line)),
      );
      const notOffered = lenses.filter((lens) => !offered.includes(lens));
      const base = { offered, notOffered };
      if (userText === null) {
        const toHint = forOpening(notOffered);
        considered = () => {
          hinted = [...hinted, ...toHint];
        };
        return { ...base, ideas, toHint, chosen, choosing: false, suggestReturn: false };
      }

      const nextIdeas = collectIdeas(ideas, userText);
      const nextSpoke = spokeAtLength || spokenLength(userText) >= MIN_IDEA_WORDS;
      const addsIdea =
        nextIdeas.stance !== ideas.stance ||
        nextIdeas.reasons !== ideas.reasons ||
        nextIdeas.examples !== ideas.examples;
      const choosing = !answeredThisVisit;
      const wantsIdeas =
        WANTS_IDEAS.test(userText) &&
        spokenLength(userText) <= MAX_REQUEST_WORDS &&
        nextIdeas.stance === ideas.stance;
      const named = lenses
        .filter((lens) => mentionsAngle(lens.label, userText))
        .map((lens) => lens.label);
      const picks =
        named.length === 0 && choosing && !wantsIdeas ? [`"${clip(userText)}"`] : named;
      const nextChosen = [...chosen.filter((pick) => !picks.includes(pick)), ...picks].slice(
        -MAX_CHOSEN,
      );
      // Names no angle and adds no idea; twice in a row means they ran dry
      const thin =
        !choosing &&
        named.length === 0 &&
        !addsIdea &&
        spokenLength(userText) <= THIN_ANSWER_WORDS;
      const toHint = wantsIdeas || (thin && lastWasThin) ? notOffered.slice(0, 1) : [];

      const isClear =
        nextIdeas.stance !== null &&
        nextIdeas.reasons.length > 0 &&
        (nextIdeas.stance !== ideasAtVisitStart.stance ||
          nextIdeas.reasons !== ideasAtVisitStart.reasons);
      const hasIdea =
        nextSpoke ||
        nextIdeas.stance !== null ||
        nextIdeas.reasons.length + nextIdeas.examples.length > 0;
      const suggestReturn =
        !suggestedReturn &&
        toHint.length === 0 &&
        (isClear || (now() - visitStartedAt >= BRAINSTORM_VISIT_TARGET_MS && hasIdea));

      const isRemark =
        !addsIdea && !wantsIdeas && !choosing && spokenLength(userText) >= MIN_REMARK_WORDS;

      considered = () => {
        ideas = nextIdeas;
        if (isRemark) remarks = withNewest(remarks, clip(userText)).slice(-MAX_REMARKS);
        spokeAtLength = nextSpoke;
        chosen = nextChosen;
        hinted = [...hinted, ...toHint];
        answeredThisVisit = true;
        lastWasThin = thin && toHint.length === 0;
        suggestedReturn = suggestedReturn || suggestReturn;
      };
      return { ...base, ideas: nextIdeas, toHint, chosen: nextChosen, choosing, suggestReturn };
    },

    accept() {
      considered?.();
      considered = null;
    },

    summary: () => ({ chosen, ideas, remarks }),
  };
}
