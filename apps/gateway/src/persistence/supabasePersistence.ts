import { encodePcm16MonoWav } from "@speechcoach/protocol";
import type {
  AuthVerifier,
  GatewayPersistence,
  SessionStore,
  SessionTelemetry,
} from "./types.js";

export const TTS_AUDIO_BUCKET = "tts-audio";

export interface SupabasePersistenceConfig {
  url: string;
  /** Secret (service_role) key. Backend only. */
  serviceKey: string;
  fetchImpl?: typeof fetch;
}

export function createSupabasePersistence(
  config: SupabasePersistenceConfig,
): GatewayPersistence {
  const baseUrl = config.url.replace(/\/+$/, "");
  const fetchImpl = config.fetchImpl ?? fetch;
  const serviceHeaders = {
    apikey: config.serviceKey,
    Authorization: `Bearer ${config.serviceKey}`,
  };

  const expectOk = async (response: Response, action: string) => {
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Supabase ${action} failed (${response.status}): ${body.slice(0, 200)}`);
    }
    return response;
  };

  const telemetryColumns = (telemetry: SessionTelemetry) => ({
    duration_seconds: telemetry.durationSeconds,
    turn_count: telemetry.turnCount,
    estimated_tts_chars: telemetry.estimatedTtsChars,
  });

  const patchSession = async (
    sessionId: string,
    columns: Record<string, unknown>,
    action: string,
  ) => {
    await expectOk(
      await fetchImpl(
        `${baseUrl}/rest/v1/sessions?id=eq.${encodeURIComponent(sessionId)}`,
        {
          method: "PATCH",
          headers: {
            ...serviceHeaders,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify(columns),
        },
      ),
      action,
    );
  };

  const auth: AuthVerifier = {
    async verifyAccessToken(accessToken) {
      const response = await fetchImpl(`${baseUrl}/auth/v1/user`, {
        headers: {
          apikey: config.serviceKey,
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (response.status === 401 || response.status === 403) return null;
      await expectOk(response, "token verification");
      const user = (await response.json()) as {
        id?: unknown;
        is_anonymous?: unknown;
      };
      if (typeof user.id !== "string" || user.id.length === 0) return null;
      return { userId: user.id, isAnonymous: user.is_anonymous === true };
    },
  };

  const store: SessionStore = {
    async startSession({ userId, chineseRescueEnabled }) {
      const response = await expectOk(
        await fetchImpl(`${baseUrl}/rest/v1/rpc/start_practice_session`, {
          method: "POST",
          headers: { ...serviceHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({
            p_user_id: userId,
            p_chinese_rescue_enabled: chineseRescueEnabled,
          }),
        }),
        "session start",
      );
      const sessionId = (await response.json()) as unknown;
      if (typeof sessionId !== "string") {
        throw new Error("Supabase session start returned no session id");
      }
      return sessionId;
    },

    async recordTurn(turn) {
      let audioPath: string | null = null;
      if (turn.assistantAudio) {
        audioPath = [turn.userId, turn.sessionId, `${turn.turnId}.wav`]
          .map(encodeURIComponent)
          .join("/");
        const wavBytes = encodePcm16MonoWav(
          turn.assistantAudio.pcmBytes,
          turn.assistantAudio.sampleRateHz,
        );
        await expectOk(
          await fetchImpl(
            `${baseUrl}/storage/v1/object/${TTS_AUDIO_BUCKET}/${audioPath}`,
            {
              method: "POST",
              headers: {
                ...serviceHeaders,
                "Content-Type": "audio/wav",
                "x-upsert": "true",
              },
              body: Buffer.from(wavBytes),
            },
          ),
          "audio cache upload",
        );
      }

      const baseRow = {
        session_id: turn.sessionId,
        user_id: turn.userId,
        turn_id: turn.turnId,
        is_rescue_turn: turn.isRescueTurn,
      };
      const rows: Array<Record<string, unknown>> = [
        {
          ...baseRow,
          role: "user",
          content: turn.userText,
          audio_path: null,
          audio_sample_rate_hz: null,
        },
      ];
      if (turn.assistantText !== null) {
        rows.push({
          ...baseRow,
          role: "assistant",
          content: turn.assistantText,
          audio_path: audioPath,
          audio_sample_rate_hz: turn.assistantAudio?.sampleRateHz ?? null,
        });
      }
      await expectOk(
        await fetchImpl(`${baseUrl}/rest/v1/messages`, {
          method: "POST",
          headers: {
            ...serviceHeaders,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify(rows),
        }),
        "message insert",
      );

      await patchSession(
        turn.sessionId,
        telemetryColumns(turn.telemetry),
        "session telemetry update",
      );
    },

    async completeSession({ sessionId, telemetry }) {
      await patchSession(
        sessionId,
        {
          ...telemetryColumns(telemetry),
          status: "completed",
          ended_at: new Date().toISOString(),
        },
        "session completion",
      );
    },
  };

  return { auth, store };
}

export function createPersistenceFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): GatewayPersistence | null {
  const url = env.SUPABASE_URL?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return null;
  return createSupabasePersistence({ url, serviceKey });
}
