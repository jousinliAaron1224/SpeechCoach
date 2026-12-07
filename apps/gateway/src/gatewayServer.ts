import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import type {
  ClientToGatewayMessage,
  GatewayToClientEvent,
} from "@speechcoach/protocol";
import { createVoiceTurnSession } from "./pipeline/voiceTurnSession.js";
import type { VoiceProviders } from "./providers/types.js";

export interface GatewayConnectionConfig {
  region: string;
  providerMode: "live" | "mock";
  providers: VoiceProviders;
  voiceId?: string;
  speakingRate?: number;
  send: (serializedJsonEvent: string) => void;
}

export interface GatewayConnectionHandle {
  handleMessage(payload: string | Uint8Array, isBinary?: boolean): void;
  close(): Promise<void>;
}

export function attachGatewayConnection(
  config: GatewayConnectionConfig,
): GatewayConnectionHandle {
  const { region, providerMode, providers, voiceId, speakingRate, send } = config;
  let sessionId: string = randomUUID();
  let currentTurnId: string | null = null;

  const sendEvent = (event: GatewayToClientEvent) => {
    send(JSON.stringify(event));
  };

  const session = createVoiceTurnSession({
    sessionId,
    providers,
    onEvent: sendEvent,
    voiceId,
    speakingRate,
  });

  let controlQueue = Promise.resolve();

  return {
    handleMessage(payload, isBinary = false) {
      if (isBinary) {
        if (currentTurnId !== null && payload instanceof Uint8Array) {
          const chunk = payload;
          const activeId = currentTurnId;
          controlQueue = controlQueue.then(() => {
            session.pushAudio(activeId, chunk);
          });
        }
        return;
      }

      const rawText =
        typeof payload === "string"
          ? payload
          : Buffer.from(payload).toString("utf8");
      const parsed = parseClientMessage(rawText);
      if (!parsed) {
        sendEvent({
          type: "turn.error",
          code: "INVALID_MESSAGE",
          message: "無法解析客戶端訊息格式。",
          recoverable: true,
        });
        return;
      }

      switch (parsed.type) {
        case "session.start": {
          if (parsed.sessionId && parsed.sessionId.trim().length > 0) {
            sessionId = parsed.sessionId.trim();
          }
          sendEvent({
            type: "session.ready",
            sessionId,
            region,
            providerMode,
          });
          break;
        }
        case "turn.start": {
          currentTurnId = parsed.turnId;
          controlQueue = controlQueue.then(() =>
            session.startTurn({
              turnId: parsed.turnId,
              sampleRateHz: parsed.sampleRateHz,
            }),
          );
          break;
        }
        case "turn.audio": {
          const pcmBytes = new Uint8Array(Buffer.from(parsed.pcmBase64, "base64"));
          controlQueue = controlQueue.then(() => {
            session.pushAudio(parsed.turnId, pcmBytes);
          });
          break;
        }
        case "turn.stop": {
          const stoppingTurnId = parsed.turnId;
          if (currentTurnId === stoppingTurnId) {
            currentTurnId = null;
          }
          controlQueue = controlQueue.then(() =>
            session.stopTurn({ turnId: stoppingTurnId }),
          );
          break;
        }
        case "turn.cancel": {
          if (currentTurnId === parsed.turnId) {
            currentTurnId = null;
          }
          session.cancelTurn(parsed.turnId);
          break;
        }
      }
    },

    async close() {
      currentTurnId = null;
      await session.close();
    },
  };
}

export interface GatewayServerOptions {
  port: number;
  host?: string;
  region?: string;
  providerMode: "live" | "mock";
  providers: VoiceProviders;
  voiceId?: string;
  speakingRate?: number;
}

export interface RunningGatewayServer {
  port: number;
  close(): Promise<void>;
}

export async function createGatewayServer(
  options: GatewayServerOptions,
): Promise<RunningGatewayServer> {
  const {
    port,
    host = "0.0.0.0",
    region = process.env.FLY_REGION ?? process.env.GATEWAY_REGION ?? "ap-northeast-1",
    providerMode,
    providers,
    voiceId,
    speakingRate,
  } = options;

  const httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          status: "ok",
          service: "speechcoach-voice-gateway",
          region,
          providerMode,
        }),
      );
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws",
  });

  wss.on("connection", (socket) => {
    const connection = attachGatewayConnection({
      region,
      providerMode,
      providers,
      voiceId,
      speakingRate,
      send(serialized) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(serialized);
        }
      },
    });

    socket.on("message", (raw, isBinary) => {
      if (isBinary) {
        const bytes = Buffer.isBuffer(raw)
          ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
          : new Uint8Array(raw as ArrayBuffer);
        connection.handleMessage(bytes, true);
        return;
      }
      connection.handleMessage(raw.toString("utf8"), false);
    });

    socket.on("close", () => {
      void connection.close();
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const address = httpServer.address() as AddressInfo;

  return {
    port: address.port,
    async close() {
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve, reject) =>
        httpServer.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

function parseClientMessage(rawText: string): ClientToGatewayMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || !("type" in value)) {
    return null;
  }
  const msg = value as Record<string, unknown>;
  switch (msg.type) {
    case "session.start":
      if (msg.sessionId !== undefined && typeof msg.sessionId !== "string") {
        return null;
      }
      return { type: "session.start", sessionId: msg.sessionId };
    case "turn.start":
      if (
        typeof msg.turnId !== "string" ||
        (msg.mode !== "hold" && msg.mode !== "tap") ||
        typeof msg.sampleRateHz !== "number" ||
        typeof msg.clientStartedAtMs !== "number"
      ) {
        return null;
      }
      return {
        type: "turn.start",
        turnId: msg.turnId,
        mode: msg.mode,
        sampleRateHz: msg.sampleRateHz,
        clientStartedAtMs: msg.clientStartedAtMs,
      };
    case "turn.audio":
      if (typeof msg.turnId !== "string" || typeof msg.pcmBase64 !== "string") {
        return null;
      }
      return {
        type: "turn.audio",
        turnId: msg.turnId,
        pcmBase64: msg.pcmBase64,
      };
    case "turn.stop":
      if (
        typeof msg.turnId !== "string" ||
        typeof msg.clientStoppedAtMs !== "number"
      ) {
        return null;
      }
      return {
        type: "turn.stop",
        turnId: msg.turnId,
        clientStoppedAtMs: msg.clientStoppedAtMs,
      };
    case "turn.cancel":
      if (typeof msg.turnId !== "string") {
        return null;
      }
      return { type: "turn.cancel", turnId: msg.turnId };
    default:
      return null;
  }
}
