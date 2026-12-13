import { describe, expect, it } from "vitest";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
  RewriteSuggestion,
} from "@speechcoach/protocol";
import { createConversationController } from "../src/session/createConversationController";
import { bubbleAssistViewFor } from "../src/session/bubbleAssistModel";

const METRICS = {
  sttFinalizeMs: 0,
  llmFirstTokenMs: 0,
  llmFirstSentenceMs: 0,
  ttsFirstAudioMs: 0,
  gatewayTtfaMs: 0,
};

const REWRITES: RewriteSuggestion[] = [
  { register: "formal", english: "Could you walk me through it?", chineseNote: "對主管客氣" },
  { register: "casual", english: "Can you run me through it?", chineseNote: "同事間輕鬆" },
];

function setup(options: { removeSavedExpression?: (id: string) => Promise<void> } = {}) {
  const sent: ClientToGatewayMessage[] = [];
  let emit: ((event: GatewayToClientEvent) => void) | null = null;
  let open: (() => void) | null = null;
  let close: (() => void) | null = null;
  const controller = createConversationController({
    transport: {
      connect(handlers) {
        emit = handlers.onEvent;
        open = handlers.onOpen;
        close = handlers.onClose;
        return { send: (message) => sent.push(message), close() {} };
      },
    },
    recorder: { sampleRateHz: 16_000, async start() {}, async stop() {} },
    player: { enqueueChunk() {}, stopAll() {} },
    scheduleTimer: () => () => {},
    ...options,
  });
  const server = (event: GatewayToClientEvent) => emit?.(event);
  const accept = () => {
    open?.();
    server({ type: "session.ready", sessionId: "s", region: "r", providerMode: "mock" });
  };
  const finishTurn = (turnId: string) => {
    server({ type: "transcript.final", turnId, text: "Explain it to me", sttFinalizeMs: 1 });
    server({
      type: "turn.completed",
      turnId,
      userText: "Explain it to me",
      assistantText: "Sure, here it is.",
      metrics: METRICS,
    });
  };
  const sentOfType = <T extends ClientToGatewayMessage["type"]>(type: T) =>
    sent.filter((m): m is Extract<ClientToGatewayMessage, { type: T }> => m.type === type);
  const viewOf = (messageId: string) => {
    const state = controller.getState();
    const message = state.messages.find((m) => m.id === messageId);
    if (!message) throw new Error(`No message ${messageId}`);
    return bubbleAssistViewFor(state.bubbleAssist, message);
  };
  return {
    controller,
    server,
    accept,
    finishTurn,
    sentOfType,
    viewOf,
    dropConnection: () => close?.(),
  };
}

describe("bubble help in the conversation", () => {
  it("translates a tapped AI reply once and keeps the answer for the next tap", () => {
    const h = setup();
    h.controller.connect();
    h.accept();
    h.finishTurn("turn-1");

    h.controller.requestBubbleAssist("turn-1:assistant");
    const [request] = h.sentOfType("assist.request");
    expect(request).toMatchObject({ turnId: "turn-1", kind: "translation" });
    expect(h.viewOf("turn-1:assistant")).toMatchObject({ status: "loading" });

    h.server({
      type: "assist.translation",
      requestId: request!.requestId,
      turnId: "turn-1",
      translation: "當然，在這裡。",
    });
    expect(h.viewOf("turn-1:assistant")).toMatchObject({
      status: "ready",
      translation: "當然，在這裡。",
    });

    h.controller.requestBubbleAssist("turn-1:assistant");
    expect(h.sentOfType("assist.request")).toHaveLength(1);
  });

  it("sends nothing on its own: no request until a bubble is opened", () => {
    const h = setup();
    h.controller.connect();
    h.accept();
    h.finishTurn("turn-1");
    expect(h.sentOfType("assist.request")).toHaveLength(0);
  });

  it("asks for better ways to say a user line and saves one of them", () => {
    const h = setup();
    h.controller.connect();
    h.accept();
    h.finishTurn("turn-1");

    h.controller.requestBubbleAssist("turn-1:user");
    const [request] = h.sentOfType("assist.request");
    expect(request).toMatchObject({ kind: "rewrite" });
    h.server({
      type: "assist.rewrite",
      requestId: request!.requestId,
      turnId: "turn-1",
      suggestions: REWRITES,
    });

    h.controller.toggleSavedExpression(REWRITES[1]!, "turn-1");
    const [save] = h.sentOfType("expression.save");
    expect(save).toEqual({
      type: "expression.save",
      requestId: save!.requestId,
      english: "Can you run me through it?",
      chineseNote: "同事間輕鬆",
      register: "casual",
      sourceTurnId: "turn-1",
    });
    // A second tap while saving sends nothing more
    h.controller.toggleSavedExpression(REWRITES[1]!, "turn-1");
    expect(h.sentOfType("expression.save")).toHaveLength(1);

    h.server({ type: "expression.saved", requestId: save!.requestId, expressionId: "expr-1" });
    const view = h.viewOf("turn-1:user");
    if (view?.status !== "ready" || view.kind !== "rewrite") throw new Error("not ready");
    expect(view.suggestions[1]?.save).toEqual({ saved: true, busy: false, failureMessage: null });
    expect(view.suggestions[0]?.save.saved).toBe(false);
  });

  it("takes a saved sentence back through the collection, not the gateway", async () => {
    const removed: string[] = [];
    const h = setup({
      removeSavedExpression: async (id) => {
        removed.push(id);
      },
    });
    h.controller.connect();
    h.accept();
    h.finishTurn("turn-1");
    h.controller.toggleSavedExpression(REWRITES[0]!, "turn-1");
    const [save] = h.sentOfType("expression.save");
    h.server({ type: "expression.saved", requestId: save!.requestId, expressionId: "expr-7" });

    h.controller.toggleSavedExpression(REWRITES[0]!, "turn-1");
    expect(h.controller.getState().bubbleAssist.saves[REWRITES[0]!.english]?.status).toBe(
      "removing",
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(removed).toEqual(["expr-7"]);
    expect(h.controller.getState().bubbleAssist.saves[REWRITES[0]!.english]).toBeUndefined();
    expect(h.sentOfType("expression.save")).toHaveLength(1);
  });

  it("keeps the sentence saved and says so when taking it back fails", async () => {
    const h = setup({ removeSavedExpression: () => Promise.reject(new Error("offline")) });
    h.controller.connect();
    h.accept();
    h.controller.toggleSavedExpression(REWRITES[0]!, "turn-1");
    const [save] = h.sentOfType("expression.save");
    h.server({ type: "expression.saved", requestId: save!.requestId, expressionId: "expr-7" });
    h.controller.toggleSavedExpression(REWRITES[0]!, "turn-1");
    await Promise.resolve();
    await Promise.resolve();
    expect(h.controller.getState().bubbleAssist.saves[REWRITES[0]!.english]).toMatchObject({
      status: "removeFailed",
      expressionId: "expr-7",
    });
  });

  it("shows a save as not done when there is no connection", () => {
    const h = setup();
    h.controller.toggleSavedExpression(REWRITES[0]!, "turn-1");
    expect(h.sentOfType("expression.save")).toHaveLength(0);
    expect(h.controller.getState().bubbleAssist.saves[REWRITES[0]!.english]).toMatchObject({
      status: "failed",
    });
  });

  it("stops offering help for turns of a lost connection but keeps answers already shown", () => {
    const h = setup();
    h.controller.connect();
    h.accept();
    h.finishTurn("turn-1");
    h.finishTurn("turn-2");
    h.controller.requestBubbleAssist("turn-1:assistant");
    const [request] = h.sentOfType("assist.request");
    h.server({
      type: "assist.translation",
      requestId: request!.requestId,
      turnId: "turn-1",
      translation: "譯文",
    });

    h.dropConnection();
    expect(h.viewOf("turn-1:assistant")).toMatchObject({ status: "ready" });
    expect(h.viewOf("turn-2:assistant")).toBeNull();
    h.controller.requestBubbleAssist("turn-2:assistant");
    expect(h.sentOfType("assist.request")).toHaveLength(1);
  });

  it("clears bubble help with the conversation when starting fresh", () => {
    const h = setup();
    h.controller.connect();
    h.accept();
    h.finishTurn("turn-1");
    h.controller.requestBubbleAssist("turn-1:assistant");
    h.controller.startFreshConversation();
    expect(h.controller.getState().bubbleAssist.entries).toEqual({});
    expect(h.controller.getState().bubbleAssist.assistableTurnIds).toEqual([]);
  });
});
