import { createGatewayServer } from "./gatewayServer.js";
import { createDefaultGuardrails } from "./guardrails.js";
import { createPersistenceFromEnv } from "./persistence/supabasePersistence.js";
import { createProvidersFromEnv } from "./providers/createProvidersFromEnv.js";

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "0.0.0.0";
const region =
  process.env.FLY_REGION ?? process.env.GATEWAY_REGION ?? "ap-northeast-1";

async function main() {
  const { providerMode, providers, voiceId, sttProvider } = createProvidersFromEnv(
    process.env,
  );
  const persistence = createPersistenceFromEnv(process.env);
  if (
    providerMode === "live" &&
    !persistence &&
    process.env.ALLOW_UNAUTHENTICATED_SESSIONS !== "true"
  ) {
    // Without Supabase the gateway cannot check who is talking, and would hand out paid
    // AI provider usage to anyone who can reach it.
    throw new Error(
      "Live provider mode requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. " +
        "Set ALLOW_UNAUTHENTICATED_SESSIONS=true only for local experiments.",
    );
  }
  const server = await createGatewayServer({
    port,
    host,
    region,
    providerMode,
    providers,
    voice: { voiceId },
    persistence: persistence ?? undefined,
    guardrails: createDefaultGuardrails(process.env),
  });

  console.log(
    JSON.stringify({
      event: "gateway.started",
      url: `http://${host === "0.0.0.0" ? "localhost" : host}:${server.port}`,
      wsUrl: `ws://${host === "0.0.0.0" ? "localhost" : host}:${server.port}/ws`,
      region,
      providerMode,
      sttProvider,
      persistence: persistence ? "supabase" : "off",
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
