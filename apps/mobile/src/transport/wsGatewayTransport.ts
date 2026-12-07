import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import type { GatewayTransport } from "../session/createConversationController.js";

const DEFAULT_GATEWAY_WS_URL = "ws://localhost:8787/ws";

export function resolveGatewayWsUrl(): string {
  const configured = process.env.EXPO_PUBLIC_GATEWAY_WS_URL?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_GATEWAY_WS_URL;
}

export function createWebSocketGatewayTransport(
  wsUrl: string = resolveGatewayWsUrl(),
): GatewayTransport {
  return {
    connect(handlers) {
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        handlers.onOpen();
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const parsed = JSON.parse(event.data) as GatewayToClientEvent;
          handlers.onEvent(parsed);
        } catch {
          // Ignore malformed server payload
        }
      };

      ws.onclose = () => {
        handlers.onClose();
      };

      ws.onerror = () => {
        // onclose follows onerror on standard WebSocket implementations
      };

      return {
        send(message: ClientToGatewayMessage) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(message));
          }
        },
        close() {
          if (
            ws.readyState === WebSocket.OPEN ||
            ws.readyState === WebSocket.CONNECTING
          ) {
            ws.close();
          }
        },
      };
    },
  };
}
