import WebSocket from "ws";
import {
  createGeminiFlashLlmProvider,
  createOpenAiStreamingLlmProvider,
} from "./providers/streamingLlm.js";
import { createInworldRealtimeTtsProvider } from "./providers/inworldTts.js";

interface ProbeResult {
  name: string;
  ok: boolean;
  latencyMs?: number;
  detail: string;
}

async function checkDeepgram(apiKey: string | undefined): Promise<ProbeResult> {
  if (!apiKey) {
    return { name: "Deepgram Nova-3 STT", ok: false, detail: "未設定 DEEPGRAM_API_KEY" };
  }
  const startedAt = performance.now();
  const url =
    "wss://api.deepgram.com/v1/listen?model=nova-3&language=multi&encoding=linear16&sample_rate=16000&channels=1";
  try {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url, {
        headers: { Authorization: `Token ${apiKey}` },
      });
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error("連線逾時（5 秒）"));
      }, 5_000);
      ws.once("open", () => {
        clearTimeout(timer);
        ws.close();
        resolve();
      });
      ws.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    return {
      name: "Deepgram Nova-3 STT",
      ok: true,
      latencyMs: Math.round(performance.now() - startedAt),
      detail: "WebSocket 驗證與連線成功",
    };
  } catch (err) {
    return {
      name: "Deepgram Nova-3 STT",
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function checkLlm(): Promise<ProbeResult> {
  const preferred = process.env.LLM_PROVIDER?.toLowerCase();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();

  const useOpenAi = preferred === "openai" || (!geminiKey && Boolean(openaiKey));
  const geminiModel = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  const openaiBaseUrl = process.env.OPENAI_BASE_URL?.trim();
  const openaiModel = process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
  const label = useOpenAi
    ? `OpenAI-Compatible Streaming LLM (${openaiModel})`
    : `Gemini Streaming LLM (${geminiModel})`;

  if (!geminiKey && !openaiKey) {
    return { name: label, ok: false, detail: "未設定 GEMINI_API_KEY 或 OPENAI_API_KEY" };
  }

  const llm = useOpenAi
    ? createOpenAiStreamingLlmProvider({
        apiKey: openaiKey!,
        model: openaiModel,
        baseUrl: openaiBaseUrl || undefined,
      })
    : createGeminiFlashLlmProvider({
        apiKey: geminiKey!,
        model: geminiModel,
      });

  const controller = new AbortController();
  const startedAt = performance.now();
  let firstTokenMs: number | undefined;
  let reply = "";

  try {
    for await (const delta of llm.streamReply({
      systemPrompt: "Reply with exactly two words: Ready now.",
      messages: [{ role: "user", content: "Ping" }],
      signal: controller.signal,
    })) {
      if (firstTokenMs === undefined && delta.trim().length > 0) {
        firstTokenMs = Math.round(performance.now() - startedAt);
      }
      reply += delta;
    }
    return {
      name: label,
      ok: reply.trim().length > 0,
      latencyMs: firstTokenMs ?? Math.round(performance.now() - startedAt),
      detail: `首字延遲 ${firstTokenMs ?? "-"} ms（回應：「${reply.trim().slice(0, 40)}」）`,
    };
  } catch (err) {
    return {
      name: label,
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function checkInworld(apiKey: string | undefined): Promise<ProbeResult> {
  if (!apiKey) {
    return { name: "Inworld Realtime TTS-2", ok: false, detail: "未設定 INWORLD_API_KEY" };
  }
  const tts = createInworldRealtimeTtsProvider({
    apiKey,
    modelId: process.env.INWORLD_TTS_MODEL?.trim() || "inworld-tts-2-flash",
    defaultVoiceId: process.env.INWORLD_VOICE_ID?.trim() || "Ashley",
  });
  const controller = new AbortController();
  const startedAt = performance.now();
  let firstAudioMs: number | undefined;
  let totalBytes = 0;

  try {
    for await (const chunk of tts.synthesizeStream({
      text: "Hello!",
      signal: controller.signal,
    })) {
      if (firstAudioMs === undefined) {
        firstAudioMs = Math.round(performance.now() - startedAt);
      }
      totalBytes += chunk.pcmBytes.byteLength;
    }
    return {
      name: "Inworld Realtime TTS-2",
      ok: totalBytes > 0,
      latencyMs: firstAudioMs,
      detail: `首段音訊 ${firstAudioMs ?? "-"} ms（共收到 ${totalBytes} bytes PCM）`,
    };
  } catch (err) {
    return {
      name: "Inworld Realtime TTS-2",
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  console.log("正在驗證 SpeechCoach 三組 AI 服務金鑰與串流延遲...\n");
  const results = await Promise.all([
    checkDeepgram(process.env.DEEPGRAM_API_KEY?.trim()),
    checkLlm(),
    checkInworld(process.env.INWORLD_API_KEY?.trim()),
  ]);

  let allOk = true;
  for (const r of results) {
    const icon = r.ok ? "✅" : "❌";
    console.log(`${icon} ${r.name}：${r.detail}`);
    if (!r.ok) allOk = false;
  }

  console.log("");
  if (allOk) {
    console.log("🎉 三組金鑰全數驗證通過！現在重啟 `npm run dev:gateway` 即會自動以 live 模式啟動。");
  } else {
    console.log("⚠️ 請先補齊或修正上方標記 ❌ 的金鑰於根目錄 `.env`，再重新執行 `npm run check:keys`。");
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("驗證腳本發生非預期錯誤:", err);
  process.exit(1);
});
