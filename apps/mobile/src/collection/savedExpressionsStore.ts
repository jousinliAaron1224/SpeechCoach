/**
 * State behind the "我的收藏" page: loading the list, and playing one saved sentence at
 * a time from its cached audio. Plain TypeScript with injected boundaries, so it can be
 * tested without a device; the page only renders `getState()`.
 */
import { EXPRESSION_REGISTER_LABELS } from "@speechcoach/protocol";
import type { SavedExpression, SavedExpressionsClient } from "./savedExpressions";

export const LOAD_FAILED_MESSAGE = "暫時無法載入，稍後再試一次。";
export const PLAYBACK_FAILED_MESSAGE = "暫時無法播放，稍後再試一次。";

/** Plays one audio clip at a time. */
export interface ClipPlayer {
  /** Starts the clip, replacing any clip still playing; `onFinished` runs once it ends. */
  play(uri: string, onFinished: () => void): void;
  stop(): void;
}

export interface SavedExpressionRow {
  id: string;
  english: string;
  /** "正式職場" / "同事口語", or null when the sentence has no tone label. */
  registerLabel: string | null;
  register: SavedExpression["register"];
  chineseNote: string;
  canPlay: boolean;
  /** "preparing" while its link is being fetched, "playing" while it is heard. */
  playback: "idle" | "preparing" | "playing";
  failureMessage: string | null;
}

export interface SavedExpressionsState {
  status: "idle" | "loading" | "ready" | "failed";
  rows: readonly SavedExpressionRow[];
  /** Shown instead of the list when it could not be loaded. */
  failureMessage: string | null;
}

export interface SavedExpressionsStore {
  getState(): SavedExpressionsState;
  subscribe(listener: () => void): () => void;
  /** Reads the list again (each time the page opens, so saves from the conversation show). */
  load(): Promise<void>;
  /** Plays a sentence, or stops it when it is the one playing. */
  togglePlay(expressionId: string): Promise<void>;
  stop(): void;
}

export interface CreateSavedExpressionsStoreOptions {
  client: SavedExpressionsClient;
  player: ClipPlayer;
  now?: () => number;
}

/** A link this close to expiring is fetched again rather than risked mid-playback. */
const URL_REFRESH_MARGIN_MS = 60_000;

interface Playback {
  expressionId: string;
  status: "preparing" | "playing";
  token: number;
}

export function createSavedExpressionsStore(
  options: CreateSavedExpressionsStoreOptions,
): SavedExpressionsStore {
  const { client, player, now = Date.now } = options;

  let items: readonly SavedExpression[] = [];
  let status: SavedExpressionsState["status"] = "idle";
  let playback: Playback | null = null;
  let playbackFailure: { expressionId: string } | null = null;
  let loadToken = 0;
  let playToken = 0;
  const urlCache = new Map<string, { url: string; expiresAtMs: number }>();

  const listeners = new Set<() => void>();
  let snapshot: SavedExpressionsState = derive();

  function derive(): SavedExpressionsState {
    return {
      status,
      failureMessage: status === "failed" ? LOAD_FAILED_MESSAGE : null,
      rows: items.map((item) => ({
        id: item.id,
        english: item.english,
        register: item.register,
        registerLabel: item.register ? EXPRESSION_REGISTER_LABELS[item.register] : null,
        chineseNote: item.chineseNote,
        canPlay: item.audioPath !== null,
        playback: playback?.expressionId === item.id ? playback.status : "idle",
        failureMessage:
          playbackFailure?.expressionId === item.id ? PLAYBACK_FAILED_MESSAGE : null,
      })),
    };
  }

  const emit = () => {
    snapshot = derive();
    for (const listener of listeners) listener();
  };

  const audioUrlFor = async (audioPath: string): Promise<string> => {
    const cached = urlCache.get(audioPath);
    if (cached && cached.expiresAtMs - URL_REFRESH_MARGIN_MS > now()) return cached.url;
    const fresh = await client.createAudioUrl(audioPath);
    urlCache.set(audioPath, fresh);
    return fresh.url;
  };

  const stop = () => {
    if (!playback) return;
    playback = null;
    player.stop();
    emit();
  };

  return {
    getState: () => snapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async load() {
      loadToken += 1;
      const token = loadToken;
      // A reload keeps the list on screen; only the very first load shows as loading
      if (status !== "ready") {
        status = "loading";
        emit();
      }
      try {
        const loaded = await client.list();
        if (token !== loadToken) return;
        items = loaded;
        status = "ready";
        if (playback && !loaded.some((item) => item.id === playback?.expressionId)) {
          playback = null;
          player.stop();
        }
      } catch {
        if (token !== loadToken) return;
        // Keep a list that was already shown; only a first load fails visibly
        if (status !== "ready") status = "failed";
      }
      emit();
    },

    async togglePlay(expressionId) {
      if (playback?.expressionId === expressionId) {
        stop();
        return;
      }
      const item = items.find((candidate) => candidate.id === expressionId);
      if (!item?.audioPath) return;
      if (playback) player.stop();
      playToken += 1;
      const token = playToken;
      playback = { expressionId, status: "preparing", token };
      playbackFailure = null;
      emit();
      let url: string;
      try {
        url = await audioUrlFor(item.audioPath);
      } catch {
        if (playback?.token !== token) return;
        playback = null;
        playbackFailure = { expressionId };
        emit();
        return;
      }
      if (playback?.token !== token) return;
      playback = { ...playback, status: "playing" };
      emit();
      try {
        player.play(url, () => {
          if (playback?.token !== token) return;
          playback = null;
          emit();
        });
      } catch {
        if (playback?.token !== token) return;
        playback = null;
        playbackFailure = { expressionId };
        emit();
      }
    },

    stop,
  };
}
