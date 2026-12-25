import { randomUUID } from "node:crypto";
import type {
  GatewayToClientEvent,
  PersonaClientMessage,
} from "@speechcoach/protocol";
import { DAILY_LIFE_NO_REPEAT_WINDOW, DAILY_LIFE_POOL } from "../personas/index.js";
import type { MemoryScenarioStore } from "../persistence/memoryScenarioStore.js";
import { CustomCharacterNotFoundError, type ScenarioStore } from "../persistence/types.js";
import type { ConversationMessage, LlmProvider } from "../providers/types.js";
import {
  SCENARIO_PREPARE_SYSTEM_PROMPT,
  buildPrepareRequest,
  parseGeneratedScenario,
} from "./briefGeneration.js";
import {
  CHARACTER_DRAFT_SYSTEM_PROMPT,
  MAX_CHARACTER_DESCRIPTION_CHARS,
  buildCharacterDraftMessage,
  parseCharacterDraft,
  parseCustomCharacterFields,
} from "./customCharacter.js";
import {
  PODCAST_PREPARE_SYSTEM_PROMPT,
  buildPodcastPrepareRequest,
  parsePodcastPreparation,
} from "./podcastPreparation.js";
import { finalizePreparedScenario, type PreparedScenario } from "./preparedScenario.js";
import { buildScenarioPlan, checkSelection, type CheckedSelection } from "./scenarioPlan.js";

/** Everything a client may be shown in `scenario.failed` and `character.failed`. */
export const SCENARIO_FAILURE_MESSAGES = {
  signInRequired: "請先登入後再開始練習。",
  invalidSelection: "設定不完整，請重新選擇角色與情境。",
  customCharacterNotFound: "找不到這個自訂角色，請重新選擇。",
  generationFailed: "前情提要暫時產生不出來，請再試一次。",
  briefExpired: "這張前情提要已失效，請重新產生一次。",
  budgetReached: "這次連線準備了很多場練習，先休息一下再繼續吧。",
} as const;

export const CHARACTER_FAILURE_MESSAGES = {
  signInRequired: "請先登入後再建立角色。",
  emptyDescription: "請先輸入一段角色描述。",
  draftFailed: "暫時無法整理這段描述，請再試一次或改用選項建立。",
  invalidFields: "角色設定不完整，請檢查後再儲存。",
  notFound: "找不到這個角色，請重新建立。",
  saveFailed: "角色儲存失敗，請稍後再試。",
  listFailed: "暫時讀不到你的自訂角色，請稍後再試。",
  budgetReached: "這次連線整理了很多角色，先休息一下再繼續吧。",
} as const;

export const DEFAULT_SCENARIO_TIMEOUT_MS = 20_000;
/** Model calls one connection may spend on scenario setup and character drafts. */
export const DEFAULT_MAX_SCENARIO_LLM_CALLS = 60;
const MAX_PREPARED_SCENARIOS = 10;
const PREPARE_MAX_OUTPUT_TOKENS = 1200;
/** Up to 15 notes come back, on top of the brief. */
const PODCAST_PREPARE_MAX_OUTPUT_TOKENS = 2000;
const DRAFT_MAX_OUTPUT_TOKENS = 500;

export interface ScenarioAccount {
  userId: string;
  store: ScenarioStore;
  /** False for the in-memory store used when the gateway has no database. */
  persisted: boolean;
}

export interface CreateScenarioServiceOptions {
  llm: LlmProvider;
  onEvent: (event: GatewayToClientEvent) => void;
  /** Null while the user may not use characters (persistence on and not signed in). */
  getAccount: () => ScenarioAccount | null;
  /** Source of seeds and daily-life draws; tests make it deterministic. */
  random?: () => number;
  timeoutMs?: number;
  maxLlmCalls?: number;
  onInternalError?: (context: { stage: string; error: unknown }) => void;
}

export interface ScenarioService {
  prepare(message: Extract<PersonaClientMessage, { type: "scenario.prepare" }>): Promise<void>;
  /** A prepared scenario of this connection, or undefined when unknown or expired. */
  getPrepared(briefId: string): PreparedScenario | undefined;
  /** Remembers that a prepared scenario was started, for the daily-life no-repeat rule. */
  notePlayed(prepared: PreparedScenario): void;
  draftCharacter(message: Extract<PersonaClientMessage, { type: "character.draft" }>): Promise<void>;
  saveCharacter(message: Extract<PersonaClientMessage, { type: "character.save" }>): Promise<void>;
  listCharacters(message: Extract<PersonaClientMessage, { type: "character.list" }>): Promise<void>;
  /** Cancels model calls in flight; nothing is sent afterwards. */
  close(): void;
}

function isMemoryStore(store: ScenarioStore): store is MemoryScenarioStore {
  return typeof (store as Partial<MemoryScenarioStore>).recordLifeCharacterPlayed === "function";
}

export function createScenarioService(options: CreateScenarioServiceOptions): ScenarioService {
  const {
    llm,
    onEvent,
    getAccount,
    random = Math.random,
    timeoutMs = DEFAULT_SCENARIO_TIMEOUT_MS,
    maxLlmCalls = DEFAULT_MAX_SCENARIO_LLM_CALLS,
    onInternalError,
  } = options;

  const prepared = new Map<string, PreparedScenario>();
  /** Daily-life characters started on this connection, newest first. */
  const playedHere: string[] = [];
  const activeCalls = new Set<AbortController>();
  let llmCallCount = 0;
  let closed = false;

  const emit = (event: GatewayToClientEvent) => {
    if (!closed) onEvent(event);
  };

  const reportError = (stage: string, error: unknown) => {
    if (!closed) onInternalError?.({ stage, error });
  };

  /** One model answer as text; rejects on error, abort or timeout. */
  const collectText = async (input: {
    systemPrompt: string;
    messages: ConversationMessage[];
    maxOutputTokens: number;
    lightReasoning?: boolean;
  }): Promise<string> => {
    const abortController = new AbortController();
    activeCalls.add(abortController);
    const aborted = new Promise<never>((_, reject) => {
      abortController.signal.addEventListener(
        "abort",
        () => reject(abortController.signal.reason),
        { once: true },
      );
    });
    aborted.catch(() => {});
    const timer = setTimeout(
      () => abortController.abort(new Error("Scenario model call timed out")),
      timeoutMs,
    );
    const collect = (async () => {
      let text = "";
      for await (const delta of llm.streamReply({
        systemPrompt: input.systemPrompt,
        messages: input.messages,
        signal: abortController.signal,
        responseFormat: "json",
        maxOutputTokens: input.maxOutputTokens,
        lightReasoning: input.lightReasoning,
      })) {
        if (abortController.signal.aborted) break;
        text += delta;
      }
      return text;
    })();
    collect.catch(() => {});
    try {
      return await Promise.race([collect, aborted]);
    } finally {
      clearTimeout(timer);
      activeCalls.delete(abortController);
    }
  };

  const takeLlmCall = (): boolean => {
    if (llmCallCount >= maxLlmCalls) return false;
    llmCallCount += 1;
    return true;
  };

  const recentLifeCharacters = async (account: ScenarioAccount): Promise<string[]> => {
    let stored: string[] = [];
    try {
      stored = await account.store.listRecentLifeCharacterIds(
        account.userId,
        DAILY_LIFE_NO_REPEAT_WINDOW,
      );
    } catch (error) {
      // A draw that may repeat beats no conversation at all
      reportError("recent daily-life lookup", error);
    }
    return [...new Set([...playedHere, ...stored])].slice(0, DAILY_LIFE_NO_REPEAT_WINDOW);
  };

  const drawLifeCharacter = async (
    account: ScenarioAccount,
    selection: CheckedSelection,
  ): Promise<string> => {
    const explicit = new Set(selection.excludeLifeCharacterIds);
    const recent = new Set(await recentLifeCharacters(account));
    const ids = DAILY_LIFE_POOL.map((character) => character.id);
    let candidates = ids.filter((id) => !explicit.has(id) && !recent.has(id));
    if (candidates.length === 0) candidates = ids.filter((id) => !explicit.has(id));
    if (candidates.length === 0) candidates = ids;
    return candidates[Math.floor(random() * candidates.length) % candidates.length]!;
  };

  const remember = (scenario: PreparedScenario) => {
    prepared.set(scenario.briefId, scenario);
    while (prepared.size > MAX_PREPARED_SCENARIOS) {
      const oldest = prepared.keys().next();
      if (oldest.done) break;
      prepared.delete(oldest.value);
    }
  };

  return {
    async prepare({ requestId, selection: rawSelection }) {
      const fail = (message: string) => emit({ type: "scenario.failed", requestId, message });

      const account = getAccount();
      if (!account) {
        fail(SCENARIO_FAILURE_MESSAGES.signInRequired);
        return;
      }
      const selection = checkSelection(rawSelection);
      if (!selection) {
        fail(SCENARIO_FAILURE_MESSAGES.invalidSelection);
        return;
      }

      let customCharacter = selection.customCharacter ?? undefined;
      if (selection.customCharacterId !== null) {
        try {
          const saved = await account.store.getCustomCharacter(
            account.userId,
            selection.customCharacterId,
          );
          if (!saved) {
            fail(SCENARIO_FAILURE_MESSAGES.customCharacterNotFound);
            return;
          }
          customCharacter = saved.fields;
        } catch (error) {
          reportError("custom character lookup", error);
          fail(SCENARIO_FAILURE_MESSAGES.generationFailed);
          return;
        }
      }

      const lifeCharacterId =
        selection.personaId === "daily_life"
          ? await drawLifeCharacter(account, selection)
          : undefined;
      const seed = Math.floor(random() * 2 ** 31);
      const plan = buildScenarioPlan({ selection, lifeCharacterId, customCharacter, seed });
      const messages: ConversationMessage[] = [
        {
          role: "user",
          content:
            plan.rawNotes !== null
              ? buildPodcastPrepareRequest(plan.rawNotes)
              : buildPrepareRequest(plan),
        },
      ];

      // One retry when the answer cannot be read; errors and timeouts fail right away.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (!takeLlmCall()) {
          fail(SCENARIO_FAILURE_MESSAGES.budgetReached);
          return;
        }
        let raw: string;
        try {
          raw = await collectText({
            systemPrompt:
              plan.rawNotes !== null
                ? PODCAST_PREPARE_SYSTEM_PROMPT
                : SCENARIO_PREPARE_SYSTEM_PROMPT,
            messages,
            maxOutputTokens:
              plan.rawNotes !== null
                ? PODCAST_PREPARE_MAX_OUTPUT_TOKENS
                : PREPARE_MAX_OUTPUT_TOKENS,
            // Long thinking would use up the room the notes and angles need
            lightReasoning: plan.rawNotes !== null,
          });
        } catch (error) {
          reportError("scenario generation", error);
          fail(SCENARIO_FAILURE_MESSAGES.generationFailed);
          return;
        }
        if (closed) return;
        const podcast = plan.rawNotes !== null ? parsePodcastPreparation(raw, plan) : null;
        const generated =
          plan.rawNotes !== null ? podcast?.generated : parseGeneratedScenario(raw, plan);
        if (!generated) {
          reportError(
            "scenario generation",
            new Error("Scenario JSON could not be parsed from LLM output"),
          );
          continue;
        }
        const scenario = finalizePreparedScenario(
          randomUUID(),
          plan,
          generated,
          podcast?.podcast,
        );
        remember(scenario);
        emit({
          type: "scenario.brief",
          requestId,
          briefId: scenario.briefId,
          brief: scenario.brief,
          characterName: scenario.cast[0]!.name,
          ...(plan.lifeCharacterId ? { lifeCharacterId: plan.lifeCharacterId } : {}),
          ...(scenario.podcast
            ? {
                topicSummary: scenario.podcast.topicSummary,
                cleanedNotes: scenario.podcast.cleanedNotes,
              }
            : {}),
        });
        return;
      }
      fail(SCENARIO_FAILURE_MESSAGES.generationFailed);
    },

    getPrepared(briefId) {
      return prepared.get(briefId);
    },

    notePlayed(scenario) {
      const lifeCharacterId = scenario.plan.lifeCharacterId;
      if (!lifeCharacterId) return;
      const existing = playedHere.indexOf(lifeCharacterId);
      if (existing >= 0) playedHere.splice(existing, 1);
      playedHere.unshift(lifeCharacterId);
      playedHere.length = Math.min(playedHere.length, DAILY_LIFE_NO_REPEAT_WINDOW);
      const account = getAccount();
      if (account && !account.persisted && isMemoryStore(account.store)) {
        account.store.recordLifeCharacterPlayed(account.userId, lifeCharacterId);
      }
    },

    async draftCharacter({ requestId, description }) {
      const fail = (message: string) => emit({ type: "character.failed", requestId, message });
      if (!getAccount()) {
        fail(CHARACTER_FAILURE_MESSAGES.signInRequired);
        return;
      }
      const text = description.trim();
      if (text.length === 0) {
        fail(CHARACTER_FAILURE_MESSAGES.emptyDescription);
        return;
      }
      if (!takeLlmCall()) {
        fail(CHARACTER_FAILURE_MESSAGES.budgetReached);
        return;
      }
      let fields;
      try {
        fields = parseCharacterDraft(
          await collectText({
            systemPrompt: CHARACTER_DRAFT_SYSTEM_PROMPT,
            messages: [
              {
                role: "user",
                content: buildCharacterDraftMessage(text.slice(0, MAX_CHARACTER_DESCRIPTION_CHARS)),
              },
            ],
            maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS,
          }),
        );
        if (!fields) throw new Error("Character draft could not be parsed from LLM output");
      } catch (error) {
        reportError("character draft", error);
        fail(CHARACTER_FAILURE_MESSAGES.draftFailed);
        return;
      }
      emit({ type: "character.drafted", requestId, fields });
    },

    async saveCharacter({ requestId, fields: rawFields, characterId }) {
      const fail = (message: string) => emit({ type: "character.failed", requestId, message });
      const account = getAccount();
      if (!account) {
        fail(CHARACTER_FAILURE_MESSAGES.signInRequired);
        return;
      }
      const fields = parseCustomCharacterFields(rawFields);
      if (!fields) {
        fail(CHARACTER_FAILURE_MESSAGES.invalidFields);
        return;
      }
      try {
        const character = await account.store.saveCustomCharacter({
          userId: account.userId,
          fields,
          ...(characterId !== undefined ? { characterId } : {}),
        });
        emit({ type: "character.saved", requestId, character });
      } catch (error) {
        if (error instanceof CustomCharacterNotFoundError) {
          fail(CHARACTER_FAILURE_MESSAGES.notFound);
          return;
        }
        reportError("character save", error);
        fail(CHARACTER_FAILURE_MESSAGES.saveFailed);
      }
    },

    async listCharacters({ requestId }) {
      const account = getAccount();
      if (!account) {
        emit({
          type: "character.failed",
          requestId,
          message: CHARACTER_FAILURE_MESSAGES.signInRequired,
        });
        return;
      }
      try {
        const characters = await account.store.listCustomCharacters(account.userId);
        emit({ type: "character.listed", requestId, characters });
      } catch (error) {
        reportError("character list", error);
        emit({
          type: "character.failed",
          requestId,
          message: CHARACTER_FAILURE_MESSAGES.listFailed,
        });
      }
    },

    close() {
      closed = true;
      for (const abortController of activeCalls) {
        abortController.abort(new Error("Connection closed"));
      }
      activeCalls.clear();
    },
  };
}
