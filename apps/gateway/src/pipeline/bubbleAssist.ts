import type {
  AssistKind,
  GatewayToClientEvent,
  RewriteSuggestion,
} from "@speechcoach/protocol";
import type { ConversationMessage, LlmProvider } from "../providers/types.js";
import {
  EXPRESSION_LINE_SEPARATOR,
  containsChinese,
  parseExpressionLine,
  type ParsedExpressionLine,
} from "./expressionLines.js";
import type { TurnMemory } from "./turnMemory.js";

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

export const TRANSLATION_SYSTEM_PROMPT = [
  "You translate one line spoken by an English conversation partner into Traditional Chinese (繁體中文, Taiwan usage) for a Mandarin-speaking learner.",
  "Output only the translation: natural and plain, no English, no quotes, no notes, no romanisation.",
].join(" ");

export const REWRITE_SYSTEM_PROMPT = [
  "You are SpeechCoach's expression helper for a Mandarin speaker practising spoken English at work.",
  "The message gives one sentence the learner just said, and sometimes the line they were answering.",
  "Write two more natural ways to say the same thing in spoken English, keeping the learner's meaning, each at most 25 words:",
  "one [formal] (polite workplace wording, for a manager or client) and one [casual] (relaxed talk between colleagues).",
  "If the sentence is not in English, express its meaning in English.",
  `Output exactly 2 lines and nothing else, in this format: [formal] English sentence ${EXPRESSION_LINE_SEPARATOR} 繁體中文說明（20 字以內）, then the same for [casual].`,
  "The Chinese note says what tone the sentence has or when to use it.",
  "Never mention mistakes, never criticise or compare with the learner's own sentence, never comment on their English level.",
  "No numbering, no bullets, no quotes, no markdown.",
].join(" ");

/** Spoken turns are short; this only stops a runaway transcript from inflating the bill. */
const MAX_SOURCE_TEXT_CHARS = 800;

export function buildTranslationMessages(assistantText: string): ConversationMessage[] {
  return [{ role: "user", content: assistantText.slice(0, MAX_SOURCE_TEXT_CHARS) }];
}

export function buildRewriteMessages(
  userText: string,
  previousAssistantText: string | null,
): ConversationMessage[] {
  const lines: string[] = [];
  if (previousAssistantText) {
    lines.push(`Partner said: ${previousAssistantText.slice(0, MAX_SOURCE_TEXT_CHARS)}`);
  }
  lines.push(`Learner said: ${userText.slice(0, MAX_SOURCE_TEXT_CHARS)}`);
  return [{ role: "user", content: lines.join("\n") }];
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

export const MAX_TRANSLATION_CHARS = 600;
/** Kept within what `expression.save` accepts, so every rewrite can be saved. */
export const MAX_REWRITE_ENGLISH_CHARS = 300;
export const MAX_REWRITE_NOTE_CHARS = 120;

const TRANSLATION_LABEL = /^(?:中文)?(?:翻譯|譯文)\s*[:：]\s*/;
const WRAPPING_QUOTES: ReadonlyArray<readonly [string, string]> = [
  ["「", "」"],
  ["『", "』"],
  ["“", "”"],
  ['"', '"'],
];

export function parseTranslation(rawLlmOutput: string): string | null {
  let text = rawLlmOutput.trim().replace(TRANSLATION_LABEL, "").trim();
  for (const [open, close] of WRAPPING_QUOTES) {
    if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
      text = text.slice(open.length, text.length - close.length).trim();
      break;
    }
  }
  if (text.length === 0 || text.length > MAX_TRANSLATION_CHARS) return null;
  if (!containsChinese(text)) return null;
  return text;
}

/**
 * Wording that would read as a verdict on what the user said. The product never talks
 * down the user's own sentence, so a note like this is treated as an unusable answer.
 */
export const DISCOURAGING_WORDING =
  /錯誤|有誤|說錯|講錯|不正確|不對|不道地|不自然|中式英[文語]|文法問題/;

/**
 * Reads the model's two rewrite lines. Returns exactly [formal, casual], or null when
 * the answer cannot be shown as a complete, kind pair.
 */
export function parseRewriteSuggestions(rawLlmOutput: string): RewriteSuggestion[] | null {
  let formal: ParsedExpressionLine | undefined;
  let casual: ParsedExpressionLine | undefined;
  const unlabelled: ParsedExpressionLine[] = [];
  for (const rawLine of rawLlmOutput.split(/\r?\n/)) {
    const line = parseExpressionLine(rawLine);
    if (!line) continue;
    if (line.register === "formal") formal ??= line;
    else if (line.register === "casual") casual ??= line;
    else unlabelled.push(line);
  }
  // A forgotten label falls back to the order the prompt asks for: formal, then casual
  formal ??= unlabelled.shift();
  casual ??= unlabelled.shift();
  if (!formal || !casual) return null;

  const suggestions: RewriteSuggestion[] = [
    { register: "formal", english: formal.english, chineseNote: formal.chinese },
    { register: "casual", english: casual.english, chineseNote: casual.chinese },
  ];
  for (const suggestion of suggestions) {
    if (suggestion.english.length > MAX_REWRITE_ENGLISH_CHARS) return null;
    if (suggestion.chineseNote.length > MAX_REWRITE_NOTE_CHARS) return null;
    if (DISCOURAGING_WORDING.test(suggestion.chineseNote)) return null;
  }
  return suggestions;
}

// ---------------------------------------------------------------------------
// Session service
// ---------------------------------------------------------------------------

/** Everything a client may be shown in `assist.failed`. */
export const ASSIST_FAILURE_MESSAGES = {
  turnNotReady: "這句話還沒準備好，等這一輪說完再點一次看看。",
  noReplyToTranslate: "這一輪沒有夥伴的回覆可以翻譯喔。",
  rescueTurn: "這一句已經有英文建議可以參考囉，試著跟著說說看。",
  nothingToRewrite: "這一輪是對方先開口，沒有你說的話可以改寫喔。",
  translationUnavailable: "翻譯暫時出不來，稍後再點一次看看。",
  rewriteUnavailable: "暫時想不到更道地的說法，稍後再點一次看看。",
  sessionBudgetReached: "這場對話的小幫手先休息一下，下一場再繼續喔。",
} as const;

export const DEFAULT_ASSIST_TIMEOUT_MS = 15_000;
/**
 * Model calls one connection may spend on bubble help. Answers are remembered, so a
 * 15-turn conversation needs at most 30; the cap only stops a client that loops.
 */
export const DEFAULT_MAX_ASSIST_LLM_CALLS = 120;

type AssistResult =
  | { kind: "translation"; translation: string }
  | { kind: "rewrite"; suggestions: RewriteSuggestion[] };

export interface AssistRequest {
  requestId: string;
  turnId: string;
  kind: AssistKind;
}

export interface CreateBubbleAssistOptions {
  llm: LlmProvider;
  turns: Pick<TurnMemory, "get">;
  onEvent: (event: GatewayToClientEvent) => void;
  onInternalError?: (context: { turnId: string; kind: AssistKind; error: unknown }) => void;
  timeoutMs?: number;
  maxLlmCalls?: number;
}

export interface BubbleAssist {
  /** Always answers with exactly one event carrying `requestId`, unless closed meanwhile. */
  handleRequest(request: AssistRequest): Promise<void>;
  /** Cancels calls in flight; nothing is sent afterwards. */
  close(): void;
}

/**
 * Translation and dual-register rewrites for tapped bubbles. Runs beside the voice turn
 * pipeline and shares nothing with it but the LLM provider, so helping with an earlier
 * bubble can never disturb the turn in progress.
 */
export function createBubbleAssist(options: CreateBubbleAssistOptions): BubbleAssist {
  const {
    llm,
    turns,
    onEvent,
    onInternalError,
    timeoutMs = DEFAULT_ASSIST_TIMEOUT_MS,
    maxLlmCalls = DEFAULT_MAX_ASSIST_LLM_CALLS,
  } = options;

  const results = new Map<string, AssistResult>();
  /** Resolves to null when the call failed; failures are not remembered. */
  const inFlight = new Map<string, Promise<AssistResult | null>>();
  const activeCalls = new Set<AbortController>();
  let llmCallCount = 0;
  let closed = false;

  const collectText = async (
    systemPrompt: string,
    messages: ConversationMessage[],
  ): Promise<string> => {
    const abortController = new AbortController();
    activeCalls.add(abortController);
    // Raced rather than only signalled: a provider that ignores the signal must not
    // leave the user's tap unanswered.
    const aborted = new Promise<never>((_, reject) => {
      abortController.signal.addEventListener(
        "abort",
        () => reject(abortController.signal.reason),
        { once: true },
      );
    });
    aborted.catch(() => {});
    const timer = setTimeout(
      () => abortController.abort(new Error("Bubble assist timed out")),
      timeoutMs,
    );
    const collect = (async () => {
      let text = "";
      for await (const delta of llm.streamReply({
        systemPrompt,
        messages,
        signal: abortController.signal,
      })) {
        if (abortController.signal.aborted) break;
        text += delta;
      }
      return text;
    })();
    collect.catch(() => {});
    try {
      return await Promise.race([collect, aborted]);
    } finally {
      clearTimeout(timer);
      activeCalls.delete(abortController);
    }
  };

  const compute = async (
    kind: AssistKind,
    turnId: string,
    sourceText: string,
    previousAssistantText: string | null,
  ): Promise<AssistResult | null> => {
    try {
      if (kind === "translation") {
        const translation = parseTranslation(
          await collectText(TRANSLATION_SYSTEM_PROMPT, buildTranslationMessages(sourceText)),
        );
        if (translation === null) {
          throw new Error("Translation could not be parsed from LLM output");
        }
        return { kind, translation };
      }
      const suggestions = parseRewriteSuggestions(
        await collectText(
          REWRITE_SYSTEM_PROMPT,
          buildRewriteMessages(sourceText, previousAssistantText),
        ),
      );
      if (suggestions === null) {
        throw new Error("Rewrite suggestions could not be parsed from LLM output");
      }
      return { kind, suggestions };
    } catch (error) {
      if (!closed) onInternalError?.({ turnId, kind, error });
      return null;
    }
  };

  return {
    async handleRequest({ requestId, turnId, kind }) {
      const fail = (message: string) => {
        if (closed) return;
        onEvent({ type: "assist.failed", requestId, turnId, kind, message });
      };
      const succeed = (result: AssistResult) => {
        if (closed) return;
        onEvent(
          result.kind === "translation"
            ? {
                type: "assist.translation",
                requestId,
                turnId,
                translation: result.translation,
              }
            : {
                type: "assist.rewrite",
                requestId,
                turnId,
                suggestions: result.suggestions,
              },
        );
      };

      const turn = turns.get(turnId);
      if (!turn) {
        fail(ASSIST_FAILURE_MESSAGES.turnNotReady);
        return;
      }
      if (turn.assistantText === null) {
        // Rescue turn: the user already holds English suggestions, and the AI said nothing
        fail(
          kind === "rewrite"
            ? ASSIST_FAILURE_MESSAGES.rescueTurn
            : ASSIST_FAILURE_MESSAGES.noReplyToTranslate,
        );
        return;
      }

      if (kind === "rewrite" && turn.userText.trim().length === 0) {
        // A character's opening line: the user has not said anything yet
        fail(ASSIST_FAILURE_MESSAGES.nothingToRewrite);
        return;
      }

      const key = `${kind}:${turnId}`;
      const remembered = results.get(key);
      if (remembered) {
        succeed(remembered);
        return;
      }

      let pending = inFlight.get(key);
      if (!pending) {
        if (llmCallCount >= maxLlmCalls) {
          fail(ASSIST_FAILURE_MESSAGES.sessionBudgetReached);
          return;
        }
        llmCallCount += 1;
        pending = compute(
          kind,
          turnId,
          kind === "translation" ? turn.assistantText : turn.userText,
          turn.previousAssistantText,
        ).then((result) => {
          inFlight.delete(key);
          if (result) results.set(key, result);
          return result;
        });
        inFlight.set(key, pending);
      }

      const result = await pending;
      if (result) {
        succeed(result);
      } else {
        fail(
          kind === "translation"
            ? ASSIST_FAILURE_MESSAGES.translationUnavailable
            : ASSIST_FAILURE_MESSAGES.rewriteUnavailable,
        );
      }
    },

    close() {
      closed = true;
      for (const abortController of activeCalls) {
        abortController.abort(new Error("Connection closed"));
      }
      activeCalls.clear();
    },
  };
}
