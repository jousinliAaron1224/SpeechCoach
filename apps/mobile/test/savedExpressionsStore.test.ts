import { describe, expect, it } from "vitest";
import {
  parseSavedExpressionRow,
  sortNewestFirst,
  type SavedExpression,
  type SavedExpressionsClient,
} from "../src/collection/savedExpressions";
import {
  LOAD_FAILED_MESSAGE,
  PLAYBACK_FAILED_MESSAGE,
  createSavedExpressionsStore,
  type ClipPlayer,
} from "../src/collection/savedExpressionsStore";

const OLDER: SavedExpression = {
  id: "a",
  english: "Could we move the meeting?",
  chineseNote: "對主管客氣",
  register: "formal",
  audioPath: "user-1/saved/a.wav",
  createdAt: "2026-12-07T10:00:00Z",
};
const NEWER: SavedExpression = {
  id: "b",
  english: "Can we push it?",
  chineseNote: "同事間輕鬆",
  register: "casual",
  audioPath: null,
  createdAt: "2026-12-08T10:00:00Z",
};

function fakeClient(overrides: Partial<SavedExpressionsClient> = {}) {
  const urlRequests: string[] = [];
  const client: SavedExpressionsClient = {
    list: async () => [NEWER, OLDER],
    createAudioUrl: async (path) => {
      urlRequests.push(path);
      return { url: `https://cdn/${path}?sig`, expiresAtMs: 3_600_000 };
    },
    remove: async () => {},
    ...overrides,
  };
  return { client, urlRequests };
}

function fakePlayer() {
  const played: string[] = [];
  let finish: (() => void) | null = null;
  let stops = 0;
  const player: ClipPlayer = {
    play(uri, onFinished) {
      played.push(uri);
      finish = onFinished;
    },
    stop() {
      stops += 1;
    },
  };
  return { player, played, finish: () => finish?.(), stops: () => stops };
}

describe("saved expression rows", () => {
  it("reads database rows and skips ones without the expected shape", () => {
    expect(
      parseSavedExpressionRow({
        id: "x",
        english: "Hi",
        chinese_note: "打招呼",
        register: "casual",
        audio_path: "u/saved/x.wav",
        created_at: "2026-12-08T00:00:00Z",
      }),
    ).toEqual({
      id: "x",
      english: "Hi",
      chineseNote: "打招呼",
      register: "casual",
      audioPath: "u/saved/x.wav",
      createdAt: "2026-12-08T00:00:00Z",
    });
    expect(
      parseSavedExpressionRow({
        id: "y",
        english: "Hi",
        chinese_note: null,
        register: "weird",
        audio_path: null,
        created_at: "2026-12-08T00:00:00Z",
      }),
    ).toMatchObject({ chineseNote: "", register: null, audioPath: null });
    expect(parseSavedExpressionRow({ id: 1 })).toBeNull();
    expect(parseSavedExpressionRow(null)).toBeNull();
  });

  it("lists the newest first", () => {
    expect(sortNewestFirst([OLDER, NEWER]).map((e) => e.id)).toEqual(["b", "a"]);
  });
});

describe("saved expressions page state", () => {
  it("loads the list with tone labels and marks rows without audio as not playable", async () => {
    const { client } = fakeClient();
    const store = createSavedExpressionsStore({ client, player: fakePlayer().player });
    const loading = store.load();
    expect(store.getState().status).toBe("loading");
    await loading;
    const state = store.getState();
    expect(state.status).toBe("ready");
    expect(state.rows.map((r) => [r.id, r.registerLabel, r.canPlay])).toEqual([
      ["b", "同事口語", false],
      ["a", "正式職場", true],
    ]);
  });

  it("shows one line when loading fails, and recovers on retry", async () => {
    let fail = true;
    const { client } = fakeClient({
      list: async () => {
        if (fail) throw new Error("offline");
        return [];
      },
    });
    const store = createSavedExpressionsStore({ client, player: fakePlayer().player });
    await store.load();
    expect(store.getState()).toMatchObject({ status: "failed", failureMessage: LOAD_FAILED_MESSAGE });
    fail = false;
    await store.load();
    expect(store.getState()).toMatchObject({ status: "ready", rows: [] });
  });

  it("plays cached audio through a signed link, reusing the link on replay", async () => {
    const { client, urlRequests } = fakeClient();
    const audio = fakePlayer();
    const store = createSavedExpressionsStore({ client, player: audio.player, now: () => 0 });
    await store.load();

    await store.togglePlay("a");
    expect(audio.played).toEqual(["https://cdn/user-1/saved/a.wav?sig"]);
    expect(store.getState().rows.find((r) => r.id === "a")?.playback).toBe("playing");

    audio.finish();
    expect(store.getState().rows.find((r) => r.id === "a")?.playback).toBe("idle");

    await store.togglePlay("a");
    expect(audio.played).toHaveLength(2);
    expect(urlRequests).toEqual(["user-1/saved/a.wav"]);
  });

  it("fetches a new link once the old one is about to expire", async () => {
    const { client, urlRequests } = fakeClient();
    let nowMs = 0;
    const store = createSavedExpressionsStore({
      client,
      player: fakePlayer().player,
      now: () => nowMs,
    });
    await store.load();
    await store.togglePlay("a");
    store.stop();
    nowMs = 3_590_000;
    await store.togglePlay("a");
    expect(urlRequests).toHaveLength(2);
  });

  it("stops when the playing sentence is tapped again", async () => {
    const { client } = fakeClient();
    const audio = fakePlayer();
    const store = createSavedExpressionsStore({ client, player: audio.player });
    await store.load();
    await store.togglePlay("a");
    await store.togglePlay("a");
    expect(audio.stops()).toBe(1);
    expect(store.getState().rows.every((r) => r.playback === "idle")).toBe(true);
  });

  it("does nothing for a sentence whose audio is not cached yet", async () => {
    const { client, urlRequests } = fakeClient();
    const audio = fakePlayer();
    const store = createSavedExpressionsStore({ client, player: audio.player });
    await store.load();
    await store.togglePlay("b");
    expect(urlRequests).toEqual([]);
    expect(audio.played).toEqual([]);
  });

  it("says so on the row when the audio link cannot be made", async () => {
    const { client } = fakeClient({
      createAudioUrl: async () => {
        throw new Error("denied");
      },
    });
    const store = createSavedExpressionsStore({ client, player: fakePlayer().player });
    await store.load();
    await store.togglePlay("a");
    expect(store.getState().rows.find((r) => r.id === "a")).toMatchObject({
      playback: "idle",
      failureMessage: PLAYBACK_FAILED_MESSAGE,
    });
  });
});
