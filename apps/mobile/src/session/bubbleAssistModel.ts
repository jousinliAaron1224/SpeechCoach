/**
 * Bubble help (Ticket 04): the Traditional Chinese translation of an AI reply, the two
 * "better ways to say it" for a user line, and whether each of those is in the user's
 * collection. Pure state transitions, kept free of React Native so they can be tested;
 * the conversation controller holds the state and sends what these functions ask for.
 */
import {
  EXPRESSION_REGISTER_LABELS,
  type AssistKind,
  type ExpressionRegister,
  type GatewayToClientEvent,
  type RewriteSuggestion,
} from "@speechcoach/protocol";

/** Shown when a save or removal cannot reach the backend at all. */
export const SAVE_UNAVAILABLE_MESSAGE = "收藏暫時沒有成功，稍後再試一次看看。";
export const REMOVE_UNAVAILABLE_MESSAGE = "取消收藏暫時沒有成功，稍後再試一次看看。";

export const ASSIST_TITLES: Record<AssistKind, string> = {
  translation: "中文翻譯",
  rewrite: "更道地的說法",
};

/** Help for one bubble, keyed by message id. A bubble nobody tapped has no entry. */
export type AssistEntry =
  | { status: "loading"; requestId: string }
  | { status: "failed"; message: string }
  | { status: "translation"; translation: string }
  | { status: "rewrite"; suggestions: readonly RewriteSuggestion[] };

/** Where one sentence stands in the user's collection. A sentence never saved has no entry. */
export type SaveEntry =
  | { status: "saving"; requestId: string }
  | { status: "saved"; expressionId: string }
  | { status: "removing"; expressionId: string }
  | { status: "failed"; message: string }
  /** Removal failed: the sentence is still saved. */
  | { status: "removeFailed"; expressionId: string; message: string };

export interface BubbleAssistState {
  entries: Readonly<Record<string, AssistEntry>>;
  /** Keyed by the English sentence: the collection keeps each sentence once. */
  saves: Readonly<Record<string, SaveEntry>>;
  /** Assist requests waiting for an answer: request id to message id. */
  pendingAssist: Readonly<Record<string, string>>;
  /** Save requests waiting for an answer: request id to English sentence. */
  pendingSaves: Readonly<Record<string, string>>;
  /**
   * Turns the gateway can help with on the current connection: it only remembers the
   * turns that finished on that connection.
   */
  assistableTurnIds: readonly string[];
}

export const INITIAL_BUBBLE_ASSIST_STATE: BubbleAssistState = {
  entries: {},
  saves: {},
  pendingAssist: {},
  pendingSaves: {},
  assistableTurnIds: [],
};

/** What a bubble needs to know about itself (a subset of the controller's message). */
export interface AssistableMessage {
  id: string;
  turnId: string;
  role: "user" | "assistant";
  isStreaming: boolean;
  isRescueTurn?: boolean;
}

export function assistKindFor(message: Pick<AssistableMessage, "role">): AssistKind {
  return message.role === "assistant" ? "translation" : "rewrite";
}

/** Normalises a sentence the way the gateway does before saving it. */
export function saveKeyOf(english: string): string {
  return english.trim();
}

/**
 * Whether tapping this bubble offers help. Answers already on the device stay
 * available; anything else needs a finished turn the gateway still remembers. A turn
 * spoken in Chinese already got English suggestions, so it offers nothing more.
 */
export function canAssist(state: BubbleAssistState, message: AssistableMessage): boolean {
  const entry = state.entries[message.id];
  if (entry && entry.status !== "failed") return true;
  if (message.isStreaming || message.isRescueTurn === true) return false;
  return state.assistableTurnIds.includes(message.turnId);
}

/**
 * The user opened a bubble. Returns the request to send, or null when the answer is
 * already here or on its way (a second tap never costs another model call).
 */
export function beginAssistRequest(
  state: BubbleAssistState,
  message: AssistableMessage,
  requestId: string,
): { state: BubbleAssistState; request: { turnId: string; kind: AssistKind } | null } {
  const entry = state.entries[message.id];
  if (entry && entry.status !== "failed") return { state, request: null };
  if (!canAssist(state, message)) return { state, request: null };
  return {
    state: {
      ...state,
      entries: { ...state.entries, [message.id]: { status: "loading", requestId } },
      pendingAssist: { ...state.pendingAssist, [requestId]: message.id },
    },
    request: { turnId: message.turnId, kind: assistKindFor(message) },
  };
}

/**
 * The user tapped the save mark of a suggestion. Returns the save to send, or null when
 * there is nothing to send (already being saved or removed, or already saved: then the
 * caller removes it instead, see `beginRemove`).
 */
export function beginSave(
  state: BubbleAssistState,
  english: string,
  requestId: string,
): { state: BubbleAssistState; send: boolean } {
  const key = saveKeyOf(english);
  const entry = state.saves[key];
  if (entry && entry.status !== "failed") return { state, send: false };
  return {
    state: {
      ...state,
      saves: { ...state.saves, [key]: { status: "saving", requestId } },
      pendingSaves: { ...state.pendingSaves, [requestId]: key },
    },
    send: true,
  };
}

/** A save that could not even be sent (no connection): shown as not saved, with why. */
export function failSave(
  state: BubbleAssistState,
  english: string,
  message: string = SAVE_UNAVAILABLE_MESSAGE,
): BubbleAssistState {
  const key = saveKeyOf(english);
  return { ...state, saves: { ...state.saves, [key]: { status: "failed", message } } };
}

/** Starts removing a saved sentence; returns the row id to delete, or null if not saved. */
export function beginRemove(
  state: BubbleAssistState,
  english: string,
): { state: BubbleAssistState; expressionId: string | null } {
  const key = saveKeyOf(english);
  const entry = state.saves[key];
  if (!entry || (entry.status !== "saved" && entry.status !== "removeFailed")) {
    return { state, expressionId: null };
  }
  return {
    state: {
      ...state,
      saves: {
        ...state.saves,
        [key]: { status: "removing", expressionId: entry.expressionId },
      },
    },
    expressionId: entry.expressionId,
  };
}

export function finishRemove(
  state: BubbleAssistState,
  english: string,
  outcome: { ok: true } | { ok: false; message?: string },
): BubbleAssistState {
  const key = saveKeyOf(english);
  const entry = state.saves[key];
  // A new save may have started meanwhile; only the removal in progress is settled
  if (!entry || entry.status !== "removing") return state;
  const saves = { ...state.saves };
  if (outcome.ok) {
    delete saves[key];
  } else {
    saves[key] = {
      status: "removeFailed",
      expressionId: entry.expressionId,
      message: outcome.message ?? REMOVE_UNAVAILABLE_MESSAGE,
    };
  }
  return { ...state, saves };
}

/**
 * Applies a gateway event. Returns the same object when the event changes nothing, so
 * the caller can skip a re-render.
 */
export function reduceBubbleAssistEvent(
  state: BubbleAssistState,
  event: GatewayToClientEvent,
): BubbleAssistState {
  switch (event.type) {
    case "turn.completed": {
      if (state.assistableTurnIds.includes(event.turnId)) return state;
      return { ...state, assistableTurnIds: [...state.assistableTurnIds, event.turnId] };
    }
    case "assist.translation":
      return settleAssist(state, event.requestId, {
        status: "translation",
        translation: event.translation,
      });
    case "assist.rewrite":
      return settleAssist(state, event.requestId, {
        status: "rewrite",
        suggestions: event.suggestions,
      });
    case "assist.failed":
      return settleAssist(state, event.requestId, {
        status: "failed",
        message: event.message,
      });
    case "expression.saved":
      return settleSave(state, event.requestId, {
        status: "saved",
        expressionId: event.expressionId,
      });
    case "expression.failed":
      return settleSave(state, event.requestId, {
        status: "failed",
        message: event.message,
      });
    default:
      return state;
  }
}

function settleAssist(
  state: BubbleAssistState,
  requestId: string,
  entry: AssistEntry,
): BubbleAssistState {
  const messageId = state.pendingAssist[requestId];
  if (messageId === undefined) return state;
  const pendingAssist = { ...state.pendingAssist };
  delete pendingAssist[requestId];
  const current = state.entries[messageId];
  // Only the request this bubble is waiting for may fill it
  if (current?.status !== "loading" || current.requestId !== requestId) {
    return { ...state, pendingAssist };
  }
  return {
    ...state,
    pendingAssist,
    entries: { ...state.entries, [messageId]: entry },
  };
}

function settleSave(
  state: BubbleAssistState,
  requestId: string,
  entry: SaveEntry,
): BubbleAssistState {
  const key = state.pendingSaves[requestId];
  if (key === undefined) return state;
  const pendingSaves = { ...state.pendingSaves };
  delete pendingSaves[requestId];
  const current = state.saves[key];
  if (current?.status !== "saving" || current.requestId !== requestId) {
    return { ...state, pendingSaves };
  }
  return { ...state, pendingSaves, saves: { ...state.saves, [key]: entry } };
}

/**
 * A new gateway connection remembers none of the earlier turns and will never answer
 * requests sent on the old one. Answers already received are kept; waiting bubbles go
 * back to closed, and waiting saves to unsaved (saving the same sentence again later
 * finds the existing entry, so nothing is duplicated).
 */
export function resetForNewConnection(state: BubbleAssistState): BubbleAssistState {
  const entries: Record<string, AssistEntry> = {};
  for (const [messageId, entry] of Object.entries(state.entries)) {
    if (entry.status === "translation" || entry.status === "rewrite") {
      entries[messageId] = entry;
    }
  }
  const saves: Record<string, SaveEntry> = {};
  for (const [key, entry] of Object.entries(state.saves)) {
    if (entry.status !== "saving") saves[key] = entry;
  }
  return {
    entries,
    saves,
    pendingAssist: {},
    pendingSaves: {},
    assistableTurnIds: [],
  };
}

// ---------------------------------------------------------------------------
// What the expanded bubble shows
// ---------------------------------------------------------------------------

export interface SaveToggleView {
  saved: boolean;
  /** A save or removal is on its way; the toggle ignores taps meanwhile. */
  busy: boolean;
  failureMessage: string | null;
}

export interface RewriteSuggestionView {
  register: ExpressionRegister;
  registerLabel: string;
  english: string;
  chineseNote: string;
  save: SaveToggleView;
}

export type BubbleAssistView =
  | { kind: AssistKind; title: string; status: "loading" }
  | { kind: AssistKind; title: string; status: "failed"; message: string }
  | { kind: "translation"; title: string; status: "ready"; translation: string }
  | {
      kind: "rewrite";
      title: string;
      status: "ready";
      suggestions: readonly RewriteSuggestionView[];
    };

/**
 * What the action area under a bubble shows, or null when the bubble offers no help.
 * A bubble that offers help but was not opened yet reads as loading: opening it is
 * what sends the request.
 */
export function bubbleAssistViewFor(
  state: BubbleAssistState,
  message: AssistableMessage,
): BubbleAssistView | null {
  if (!canAssist(state, message)) return null;
  const kind = assistKindFor(message);
  const title = ASSIST_TITLES[kind];
  const entry = state.entries[message.id];
  if (!entry || entry.status === "loading") return { kind, title, status: "loading" };
  if (entry.status === "failed") {
    return { kind, title, status: "failed", message: entry.message };
  }
  if (entry.status === "translation") {
    return { kind: "translation", title, status: "ready", translation: entry.translation };
  }
  return {
    kind: "rewrite",
    title,
    status: "ready",
    suggestions: entry.suggestions.map((suggestion) => ({
      register: suggestion.register,
      registerLabel: EXPRESSION_REGISTER_LABELS[suggestion.register],
      english: suggestion.english,
      chineseNote: suggestion.chineseNote,
      save: saveToggleViewFor(state, suggestion.english),
    })),
  };
}

export function saveToggleViewFor(
  state: BubbleAssistState,
  english: string,
): SaveToggleView {
  const entry = state.saves[saveKeyOf(english)];
  if (!entry) return { saved: false, busy: false, failureMessage: null };
  switch (entry.status) {
    case "saving":
      return { saved: false, busy: true, failureMessage: null };
    case "saved":
      return { saved: true, busy: false, failureMessage: null };
    case "removing":
      return { saved: true, busy: true, failureMessage: null };
    case "failed":
      return { saved: false, busy: false, failureMessage: entry.message };
    case "removeFailed":
      return { saved: true, busy: false, failureMessage: entry.message };
  }
}
