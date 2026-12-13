import { describe, expect, it } from "vitest";
import type { RewriteSuggestion } from "@speechcoach/protocol";
import {
  INITIAL_BUBBLE_ASSIST_STATE,
  SAVE_UNAVAILABLE_MESSAGE,
  REMOVE_UNAVAILABLE_MESSAGE,
  beginAssistRequest,
  beginRemove,
  beginSave,
  bubbleAssistViewFor,
  canAssist,
  failSave,
  finishRemove,
  reduceBubbleAssistEvent,
  resetForNewConnection,
  type AssistableMessage,
  type BubbleAssistState,
} from "../src/session/bubbleAssistModel";

const aiBubble: AssistableMessage = {
  id: "turn-1:assistant",
  turnId: "turn-1",
  role: "assistant",
  isStreaming: false,
};
const userBubble: AssistableMessage = {
  id: "turn-1:user",
  turnId: "turn-1",
  role: "user",
  isStreaming: false,
};
const suggestions: RewriteSuggestion[] = [
  { register: "formal", english: "Could we move the meeting?", chineseNote: "對主管客氣" },
  { register: "casual", english: "Can we push the meeting?", chineseNote: "同事間輕鬆" },
];

function completed(state: BubbleAssistState, turnId = "turn-1"): BubbleAssistState {
  return reduceBubbleAssistEvent(state, {
    type: "turn.completed",
    turnId,
    userText: "u",
    assistantText: "a",
    metrics: {
      sttFinalizeMs: 0,
      llmFirstTokenMs: 0,
      llmFirstSentenceMs: 0,
      ttsFirstAudioMs: 0,
      gatewayTtfaMs: 0,
    },
  });
}

describe("bubble assist availability", () => {
  it("offers help only for finished turns the gateway remembers", () => {
    expect(canAssist(INITIAL_BUBBLE_ASSIST_STATE, aiBubble)).toBe(false);
    const state = completed(INITIAL_BUBBLE_ASSIST_STATE);
    expect(canAssist(state, aiBubble)).toBe(true);
    expect(canAssist(state, userBubble)).toBe(true);
    expect(canAssist(state, { ...aiBubble, isStreaming: true })).toBe(false);
  });

  it("offers nothing more for a turn spoken in Chinese", () => {
    const state = completed(INITIAL_BUBBLE_ASSIST_STATE);
    expect(canAssist(state, { ...userBubble, isRescueTurn: true })).toBe(false);
    expect(bubbleAssistViewFor(state, { ...userBubble, isRescueTurn: true })).toBeNull();
  });

  it("asks for a translation of AI replies and a rewrite of user lines", () => {
    const state = completed(INITIAL_BUBBLE_ASSIST_STATE);
    expect(beginAssistRequest(state, aiBubble, "r1").request).toEqual({
      turnId: "turn-1",
      kind: "translation",
    });
    expect(beginAssistRequest(state, userBubble, "r2").request).toEqual({
      turnId: "turn-1",
      kind: "rewrite",
    });
  });
});

describe("bubble assist requests", () => {
  it("never sends twice for a bubble that is loading or answered", () => {
    let state = completed(INITIAL_BUBBLE_ASSIST_STATE);
    const first = beginAssistRequest(state, aiBubble, "r1");
    state = first.state;
    expect(bubbleAssistViewFor(state, aiBubble)).toMatchObject({ status: "loading" });
    expect(beginAssistRequest(state, aiBubble, "r2").request).toBeNull();

    state = reduceBubbleAssistEvent(state, {
      type: "assist.translation",
      requestId: "r1",
      turnId: "turn-1",
      translation: "我們可以改時間嗎？",
    });
    expect(bubbleAssistViewFor(state, aiBubble)).toEqual({
      kind: "translation",
      title: "中文翻譯",
      status: "ready",
      translation: "我們可以改時間嗎？",
    });
    expect(beginAssistRequest(state, aiBubble, "r3").request).toBeNull();
  });

  it("shows the gateway's friendly failure and allows trying again", () => {
    let state = beginAssistRequest(completed(INITIAL_BUBBLE_ASSIST_STATE), userBubble, "r1").state;
    state = reduceBubbleAssistEvent(state, {
      type: "assist.failed",
      requestId: "r1",
      turnId: "turn-1",
      kind: "rewrite",
      message: "暫時想不到更道地的說法，稍後再點一次看看。",
    });
    expect(bubbleAssistViewFor(state, userBubble)).toEqual({
      kind: "rewrite",
      title: "更道地的說法",
      status: "failed",
      message: "暫時想不到更道地的說法，稍後再點一次看看。",
    });
    const retry = beginAssistRequest(state, userBubble, "r2");
    expect(retry.request).toEqual({ turnId: "turn-1", kind: "rewrite" });
  });

  it("ignores answers to requests it did not send or no longer waits for", () => {
    const state = completed(INITIAL_BUBBLE_ASSIST_STATE);
    expect(
      reduceBubbleAssistEvent(state, {
        type: "assist.translation",
        requestId: "unknown",
        turnId: "turn-1",
        translation: "x",
      }),
    ).toBe(state);
  });

  it("lists both tones with their labels and save marks", () => {
    let state = beginAssistRequest(completed(INITIAL_BUBBLE_ASSIST_STATE), userBubble, "r1").state;
    state = reduceBubbleAssistEvent(state, {
      type: "assist.rewrite",
      requestId: "r1",
      turnId: "turn-1",
      suggestions,
    });
    const view = bubbleAssistViewFor(state, userBubble);
    expect(view).toMatchObject({ kind: "rewrite", status: "ready" });
    if (view?.status !== "ready" || view.kind !== "rewrite") throw new Error("not ready");
    expect(view.suggestions.map((s) => s.registerLabel)).toEqual(["正式職場", "同事口語"]);
    expect(view.suggestions[0]?.save).toEqual({
      saved: false,
      busy: false,
      failureMessage: null,
    });
  });

  it("keeps answers across a reconnection but forgets turns and waiting requests", () => {
    let state = completed(INITIAL_BUBBLE_ASSIST_STATE);
    state = completed(state, "turn-2");
    state = beginAssistRequest(state, aiBubble, "r1").state;
    state = reduceBubbleAssistEvent(state, {
      type: "assist.translation",
      requestId: "r1",
      turnId: "turn-1",
      translation: "譯文",
    });
    const turn2: AssistableMessage = { ...aiBubble, id: "turn-2:assistant", turnId: "turn-2" };
    state = beginAssistRequest(state, turn2, "r2").state;

    state = resetForNewConnection(state);
    expect(bubbleAssistViewFor(state, aiBubble)).toMatchObject({ status: "ready" });
    expect(bubbleAssistViewFor(state, turn2)).toBeNull();
    expect(state.pendingAssist).toEqual({});
  });
});

describe("saving suggestions", () => {
  it("saves once, confirms with the row id and then removes by that id", () => {
    const english = suggestions[0]!.english;
    const save = beginSave(INITIAL_BUBBLE_ASSIST_STATE, english, "s1");
    expect(save.send).toBe(true);
    let state = save.state;
    expect(beginSave(state, english, "s2").send).toBe(false);

    state = reduceBubbleAssistEvent(state, {
      type: "expression.saved",
      requestId: "s1",
      expressionId: "expr-1",
    });
    expect(state.saves[english]).toEqual({ status: "saved", expressionId: "expr-1" });

    const removal = beginRemove(state, english);
    expect(removal.expressionId).toBe("expr-1");
    state = removal.state;
    expect(state.saves[english]?.status).toBe("removing");
    state = finishRemove(state, english, { ok: true });
    expect(state.saves[english]).toBeUndefined();
  });

  it("shows the gateway's message when a save fails, and allows saving again", () => {
    let state = beginSave(INITIAL_BUBBLE_ASSIST_STATE, "Hi there", "s1").state;
    state = reduceBubbleAssistEvent(state, {
      type: "expression.failed",
      requestId: "s1",
      message: "現在還不能收藏，登入後再試一次看看。",
    });
    expect(state.saves["Hi there"]).toEqual({
      status: "failed",
      message: "現在還不能收藏，登入後再試一次看看。",
    });
    expect(beginSave(state, "Hi there", "s2").send).toBe(true);
  });

  it("keeps a sentence saved when removing it fails", () => {
    let state = reduceBubbleAssistEvent(beginSave(INITIAL_BUBBLE_ASSIST_STATE, "Hi", "s1").state, {
      type: "expression.saved",
      requestId: "s1",
      expressionId: "expr-9",
    });
    state = beginRemove(state, "Hi").state;
    state = finishRemove(state, "Hi", { ok: false });
    expect(state.saves.Hi).toEqual({
      status: "removeFailed",
      expressionId: "expr-9",
      message: REMOVE_UNAVAILABLE_MESSAGE,
    });
    // Tapping again retries the removal
    expect(beginRemove(state, "Hi").expressionId).toBe("expr-9");
  });

  it("treats the same sentence as one entry, as the collection does", () => {
    const state = beginSave(INITIAL_BUBBLE_ASSIST_STATE, "  Sounds good.  ", "s1").state;
    expect(beginSave(state, "Sounds good.", "s2").send).toBe(false);
  });

  it("drops saves still waiting when the connection is replaced", () => {
    let state = beginSave(INITIAL_BUBBLE_ASSIST_STATE, "Hi", "s1").state;
    state = resetForNewConnection(state);
    expect(state.saves.Hi).toBeUndefined();
    expect(failSave(state, "Hi").saves.Hi).toEqual({
      status: "failed",
      message: SAVE_UNAVAILABLE_MESSAGE,
    });
  });
});
