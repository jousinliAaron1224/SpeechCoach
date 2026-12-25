/**
 * `npm run demo`: the whole app in a browser on this computer, with the real microphone.
 * Uses the speech recognition and language model from `.env`, the Mac's own voices instead
 * of paid speech, and no database, so nothing is stored and no account is needed.
 */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { stripWavHeaderIfPresent, voiceGenderOf } from "@speechcoach/protocol";
import { createGatewayServer } from "./gatewayServer.js";
import { createProvidersFromEnv } from "./providers/createProvidersFromEnv.js";
import type { TtsProvider } from "./providers/types.js";

const HOST = "127.0.0.1";
const GATEWAY_PORT = 8787;
const WEB_PORT = 8099;
const SAMPLE_RATE_HZ = 24_000;
const WORDS_PER_MINUTE = 175;
const runFile = promisify(execFile);

const macVoice: TtsProvider = {
  async *synthesizeStream({ text, voice, signal }) {
    const file = path.join(tmpdir(), `speechcoach-demo-${randomUUID()}.wav`);
    try {
      await runFile(
        "say",
        [
          "-v",
          voiceGenderOf(voice?.voiceId ?? null) === "male" ? "Daniel" : "Samantha",
          "-r",
          String(Math.round(WORDS_PER_MINUTE * (voice?.speakingRate ?? 1))),
          "-o",
          file,
          `--data-format=LEI16@${SAMPLE_RATE_HZ}`,
          "--",
          text,
        ],
        { signal },
      );
      yield { pcmBytes: stripWavHeaderIfPresent(await readFile(file)), sampleRateHz: SAMPLE_RATE_HZ };
    } finally {
      await rm(file, { force: true });
    }
  },
};

const { providers, providerMode, sttProvider } = createProvidersFromEnv(process.env);
if (providerMode === "mock") {
  console.log("No live keys in .env: what you say and the replies are canned samples.");
}

async function main() {
  const gateway = await createGatewayServer({
    port: GATEWAY_PORT,
    host: HOST,
    region: "local",
    providerMode,
    providers: { ...providers, tts: macVoice },
    voice: {},
  });

  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  // Only what the page needs: none of the keys in `.env` reach the web build
  const { PATH, HOME, TMPDIR, LANG } = process.env;
  const web = spawn(
    process.execPath,
    [path.join(repoRoot, "node_modules/.bin/expo"), "start", "--web", "--port", String(WEB_PORT)],
    {
      cwd: path.join(repoRoot, "apps/mobile"),
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        PATH,
        HOME,
        TMPDIR,
        LANG,
        EXPO_NO_DOTENV: "1",
        EXPO_PUBLIC_GATEWAY_WS_URL: `ws://localhost:${GATEWAY_PORT}/ws`,
      },
    },
  );
  console.log(`Demo: http://localhost:${WEB_PORT} (speech recognition: ${sttProvider})`);

  const stop = async (code: number) => {
    web.kill();
    await gateway.close();
    process.exit(code);
  };
  web.once("exit", (code) => void stop(code ?? 0));
  process.once("SIGINT", () => void stop(0));
  process.once("SIGTERM", () => void stop(0));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
