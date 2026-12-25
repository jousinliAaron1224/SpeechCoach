import React, { useCallback } from "react";
import {
  bubbleAssistViewFor,
  type BubbleAssistState,
} from "../../session/bubbleAssistModel";
import type {
  ChatBubbleMessage,
  ConversationController,
} from "../../session/createConversationController";
import { BubbleAssistPanel } from "./BubbleAssistPanel";

/**
 * The `renderBubbleExtras` for the message list: translation under AI replies, better
 * ways to say it (with save) under the user's lines. A bubble with no help to offer
 * gets nothing, so it stays plain text.
 */
export function useBubbleAssistExtras(
  controller: ConversationController,
  bubbleAssist: BubbleAssistState,
  { canSave = true }: { canSave?: boolean } = {},
): (message: ChatBubbleMessage) => React.ReactNode {
  return useCallback(
    (message: ChatBubbleMessage) => {
      const view = bubbleAssistViewFor(bubbleAssist, message);
      if (!view) return null;
      return (
        <BubbleAssistPanel
          key={message.id}
          view={view}
          onRequest={() => controller.requestBubbleAssist(message.id)}
          onToggleSave={canSave ? (index) => {
            if (view.status !== "ready" || view.kind !== "rewrite") return;
            const suggestion = view.suggestions[index];
            if (!suggestion) return;
            controller.toggleSavedExpression(
              {
                register: suggestion.register,
                english: suggestion.english,
                chineseNote: suggestion.chineseNote,
              },
              message.turnId,
            );
          } : undefined}
        />
      );
    },
    [controller, bubbleAssist, canSave],
  );
}
