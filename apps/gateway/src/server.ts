import { createGatewayServer } from "./gatewayServer.js";
import { createProvidersFromEnv } from "./providers/createProvidersFromEnv.js";

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "0.0.0.0";
const region =
  process.env.FLY_REGION ?? process.env.GATEWAY_REGION ?? "ap-northeast-1";

async function main() {
  const { providerMode, providers, voiceId } = createProvidersFromEnv(process.env);
  const server = await createGatewayServer({
    port,
    host,
    region,
    providerMode,
    providers,
    voice: { voiceId },
  });

  console.log(
    JSON.stringify({
      event: "gateway.started",
      url: `http://${host === "0.0.0.0" ? "localhost" : host}:${server.port}`,
      wsUrl: `ws://${host === "0.0.0.0" ? "localhost" : host}:${server.port}/ws`,
      region,
      providerMode,
    }),
  );

  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

main().catch((error) => {
  console.error("[speechcoach-gateway] fatal startup error:", error);
  process.exit(1);
});
