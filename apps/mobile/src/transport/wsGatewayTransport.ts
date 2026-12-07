import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import type { GatewayTransport } from "../session/createConversationController";

const DEFAULT_GATEWAY_PORT = 8787;

export function resolveGatewayWsUrl(bundleScriptUrl?: string | null): string {
  const configured = process.env.EXPO_PUBLIC_GATEWAY_WS_URL?.trim();
  if (configured && configured.length > 0) {
    return configured;
  }

  if (bundleScriptUrl) {
    try {
      const host = new URL(bundleScriptUrl).hostname;
      if (host && host.length > 0) {
        return `ws://${host}:${DEFAULT_GATEWAY_PORT}/ws`;
      }
    } catch {
      // Fall back to localhost when script URL is not a standard URL
    }
  }

  return `ws://localhost:${DEFAULT_GATEWAY_PORT}/ws`;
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
