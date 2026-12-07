import type { GatewayToClientEvent } from "@speechcoach/protocol";

export interface RememberedTurn {
  userText: string;
  /** null for a rescue turn, where the AI did not reply. */
  assistantText: string | null;
  /** The AI line the user was answering, when there was one. */
  previousAssistantText: string | null;
}

/**
 * Remembers what was said in each finished turn of one connection, so a tapped bubble
 * can be helped with later. It only watches the events already sent to the client and
 * never touches the voice turn state machine.
 */
export interface TurnMemory {
  /** Feed every event sent to the client. */
  observe(event: GatewayToClientEvent): void;
  get(turnId: string): RememberedTurn | undefined;
}

/** Far beyond any real conversation; only bounds memory on a connection left open. */
const DEFAULT_MAX_REMEMBERED_TURNS = 300;

export function createTurnMemory(
  maxTurns: number = DEFAULT_MAX_REMEMBERED_TURNS,
): TurnMemory {
  const turns = new Map<string, RememberedTurn>();
  let latestAssistantText: string | null = null;

  const remember = (turnId: string, turn: RememberedTurn) => {
    turns.delete(turnId);
    turns.set(turnId, turn);
    if (turns.size > maxTurns) {
      const oldest = turns.keys().next();
      if (!oldest.done) turns.delete(oldest.value);
    }
  };

  return {
    observe(event) {
      if (event.type === "turn.completed") {
        remember(event.turnId, {
          userText: event.userText,
          assistantText: event.assistantText,
          previousAssistantText: latestAssistantText,
        });
        latestAssistantText = event.assistantText;
      } else if (event.type === "rescue.suggestions") {
        remember(event.turnId, {
          userText: event.userText,
          assistantText: null,
          previousAssistantText: latestAssistantText,
        });
      }
    },

    get(turnId) {
      return turns.get(turnId);
    },
  };
}
