import { encodePcm16MonoWav, type SavedCustomCharacter } from "@speechcoach/protocol";
import { parseCustomCharacterFields } from "../scenarios/customCharacter.js";
import {
  CustomCharacterNotFoundError,
  type AuthVerifier,
  type GatewayPersistence,
  type SavedExpressionRef,
  type SavedExpressionStore,
  type ScenarioStore,
  type SessionStore,
  type SessionTelemetry,
} from "./types.js";

export const TTS_AUDIO_BUCKET = "tts-audio";
/** Folder inside each user's part of the bucket that holds saved expression audio. */
export const SAVED_EXPRESSION_AUDIO_FOLDER = "saved";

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

  /** Stores PCM as a WAV object in the private audio bucket; returns the object path. */
  const uploadWav = async (
    pathSegments: string[],
    audio: { pcmBytes: Uint8Array; sampleRateHz: number },
    action: string,
  ): Promise<string> => {
    const audioPath = pathSegments.map(encodeURIComponent).join("/");
    const wavBytes = encodePcm16MonoWav(audio.pcmBytes, audio.sampleRateHz);
    await expectOk(
      await fetchImpl(`${baseUrl}/storage/v1/object/${TTS_AUDIO_BUCKET}/${audioPath}`, {
        method: "POST",
        headers: {
          ...serviceHeaders,
          "Content-Type": "audio/wav",
          "x-upsert": "true",
        },
        body: Buffer.from(wavBytes),
      }),
      action,
    );
    return audioPath;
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
    async startSession({ userId, chineseRescueEnabled, scenario }) {
      const response = await expectOk(
        await fetchImpl(`${baseUrl}/rest/v1/rpc/start_practice_session`, {
          method: "POST",
          headers: { ...serviceHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({
            p_user_id: userId,
            p_chinese_rescue_enabled: chineseRescueEnabled,
            p_scenario: scenario
              ? {
                  persona_id: scenario.personaId,
                  training_mode: scenario.trainingMode,
                  difficulty: scenario.difficulty,
                  target_band: scenario.targetBand,
                  accent: scenario.accent,
                  scenario_key: scenario.scenarioKey,
                  custom_character_id: scenario.customCharacterId,
                  scenario_brief: scenario.scenarioBrief,
                }
              : null,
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
        audioPath = await uploadWav(
          [turn.userId, turn.sessionId, `${turn.turnId}.wav`],
          turn.assistantAudio,
          "audio cache upload",
        );
      }

      const baseRow = {
        session_id: turn.sessionId,
        user_id: turn.userId,
        turn_id: turn.turnId,
        is_rescue_turn: turn.isRescueTurn,
      };
      const rows: Array<Record<string, unknown>> = [];
      // The character's opening line has no user message to store
      if (turn.userText.length > 0 || turn.isRescueTurn) {
        rows.push({
          ...baseRow,
          role: "user",
          content: turn.userText,
          audio_path: null,
          audio_sample_rate_hz: null,
        });
      }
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

    async saveDebrief({ sessionId, debrief }) {
      await patchSession(sessionId, { debrief_json: debrief }, "debrief update");
    },

    async mergeAssistCache({ sessionId, turnId, role, patch }) {
      // A database function, because a plain PATCH would replace the whole jsonb value
      await expectOk(
        await fetchImpl(`${baseUrl}/rest/v1/rpc/merge_message_assist_cache`, {
          method: "POST",
          headers: { ...serviceHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({
            p_session_id: sessionId,
            p_turn_id: turnId,
            p_role: role,
            p_patch: patch,
          }),
        }),
        "assist cache merge",
      );
    },
  };

  const savedExpressionRef = (row: unknown): SavedExpressionRef | null => {
    const { id, audio_path: audioPath } = (row ?? {}) as {
      id?: unknown;
      audio_path?: unknown;
    };
    if (typeof id !== "string" || id.length === 0) return null;
    return { id, hasAudio: typeof audioPath === "string" && audioPath.length > 0 };
  };

  const findSavedExpression = async (
    userId: string,
    english: string,
  ): Promise<SavedExpressionRef | null> => {
    const response = await expectOk(
      await fetchImpl(
        `${baseUrl}/rest/v1/saved_expressions` +
          `?user_id=eq.${encodeURIComponent(userId)}` +
          `&english=eq.${encodeURIComponent(english)}` +
          "&select=id,audio_path&limit=1",
        { headers: serviceHeaders },
      ),
      "saved expression lookup",
    );
    const rows = (await response.json()) as unknown;
    return Array.isArray(rows) ? savedExpressionRef(rows[0]) : null;
  };

  const expressions: SavedExpressionStore = {
    async findOrCreateSavedExpression(input) {
      const existing = await findSavedExpression(input.userId, input.english);
      if (existing) return existing;

      const response = await fetchImpl(
        `${baseUrl}/rest/v1/saved_expressions?select=id,audio_path`,
        {
          method: "POST",
          headers: {
            ...serviceHeaders,
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          body: JSON.stringify({
            user_id: input.userId,
            english: input.english,
            chinese_note: input.chineseNote,
            register: input.register,
            source_session_id: input.sourceSessionId,
            source_turn_id: input.sourceTurnId,
          }),
        },
      );
      if (response.status === 409) {
        // unique (user_id, english): another save of the same sentence got in first
        const winner = await findSavedExpression(input.userId, input.english);
        if (winner) return winner;
      }
      await expectOk(response, "saved expression insert");
      const rows = (await response.json()) as unknown;
      const created = Array.isArray(rows) ? savedExpressionRef(rows[0]) : null;
      if (!created) {
        throw new Error("Supabase saved expression insert returned no row");
      }
      return created;
    },

    async attachSavedExpressionAudio({ userId, expressionId, audio }) {
      const audioPath = await uploadWav(
        [userId, SAVED_EXPRESSION_AUDIO_FOLDER, `${expressionId}.wav`],
        audio,
        "saved expression audio upload",
      );
      await expectOk(
        await fetchImpl(
          `${baseUrl}/rest/v1/saved_expressions` +
            `?id=eq.${encodeURIComponent(expressionId)}` +
            `&user_id=eq.${encodeURIComponent(userId)}`,
          {
            method: "PATCH",
            headers: {
              ...serviceHeaders,
              "Content-Type": "application/json",
              Prefer: "return=minimal",
            },
            body: JSON.stringify({
              audio_path: audioPath,
              audio_sample_rate_hz: audio.sampleRateHz,
            }),
          },
        ),
        "saved expression audio link",
      );
    },
  };

  const customCharacterOf = (row: unknown): SavedCustomCharacter | null => {
    const { id, definition } = (row ?? {}) as { id?: unknown; definition?: unknown };
    if (typeof id !== "string" || id.length === 0) return null;
    const fields = parseCustomCharacterFields(definition);
    return fields ? { characterId: id, fields } : null;
  };

  const customCharacterRows = (rows: unknown): SavedCustomCharacter[] =>
    Array.isArray(rows)
      ? rows.map(customCharacterOf).filter((c): c is SavedCustomCharacter => c !== null)
      : [];

  /** Columns of a custom character row in `scenarios`. */
  const customCharacterColumns = (fields: SavedCustomCharacter["fields"]) => ({
    persona_id: "custom",
    is_custom: true,
    title: fields.role,
    mode: "solo",
    participants: [
      {
        role: fields.role,
        relationship: fields.relationship,
        traits: fields.traits,
        speaking_style: fields.speakingStyle,
      },
    ],
    learner_goal: fields.scenario.length > 0 ? fields.scenario : null,
    difficulty: fields.difficulty,
    accent: fields.accent,
    definition: fields,
  });

  const scenarios: ScenarioStore = {
    async listRecentLifeCharacterIds(userId, limit) {
      const response = await expectOk(
        await fetchImpl(
          `${baseUrl}/rest/v1/sessions` +
            `?user_id=eq.${encodeURIComponent(userId)}` +
            "&persona_id=eq.daily_life&scenario_key=not.is.null" +
            `&select=scenario_key&order=started_at.desc&limit=${limit}`,
          { headers: serviceHeaders },
        ),
        "recent daily-life lookup",
      );
      const rows = (await response.json()) as unknown;
      return Array.isArray(rows)
        ? rows
            .map((row) => (row as { scenario_key?: unknown }).scenario_key)
            .filter((key): key is string => typeof key === "string")
        : [];
    },

    async listCustomCharacters(userId) {
      const response = await expectOk(
        await fetchImpl(
          `${baseUrl}/rest/v1/scenarios` +
            `?owner_id=eq.${encodeURIComponent(userId)}&is_custom=is.true` +
            "&select=id,definition&order=updated_at.desc",
          { headers: serviceHeaders },
        ),
        "custom character list",
      );
      return customCharacterRows(await response.json());
    },

    async getCustomCharacter(userId, characterId) {
      if (!UUID.test(characterId)) return null;
      const response = await expectOk(
        await fetchImpl(
          `${baseUrl}/rest/v1/scenarios` +
            `?id=eq.${encodeURIComponent(characterId)}` +
            `&owner_id=eq.${encodeURIComponent(userId)}&is_custom=is.true` +
            "&select=id,definition&limit=1",
          { headers: serviceHeaders },
        ),
        "custom character lookup",
      );
      return customCharacterRows(await response.json())[0] ?? null;
    },

    async saveCustomCharacter({ userId, fields, characterId }) {
      const headers = {
        ...serviceHeaders,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      };
      let response: Response;
      if (characterId !== undefined) {
        if (!UUID.test(characterId)) throw new CustomCharacterNotFoundError();
        response = await fetchImpl(
          `${baseUrl}/rest/v1/scenarios` +
            `?id=eq.${encodeURIComponent(characterId)}` +
            `&owner_id=eq.${encodeURIComponent(userId)}&is_custom=is.true` +
            "&select=id,definition",
          { method: "PATCH", headers, body: JSON.stringify(customCharacterColumns(fields)) },
        );
      } else {
        response = await fetchImpl(`${baseUrl}/rest/v1/scenarios?select=id,definition`, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...customCharacterColumns(fields), owner_id: userId }),
        });
      }
      await expectOk(response, "custom character save");
      const saved = customCharacterRows(await response.json())[0];
      if (!saved) {
        if (characterId !== undefined) throw new CustomCharacterNotFoundError();
        throw new Error("Supabase custom character save returned no row");
      }
      return saved;
    },
  };

  return { auth, store, expressions, scenarios };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPersistenceFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): GatewayPersistence | null {
  const url = env.SUPABASE_URL?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return null;
  return createSupabasePersistence({ url, serviceKey });
}
