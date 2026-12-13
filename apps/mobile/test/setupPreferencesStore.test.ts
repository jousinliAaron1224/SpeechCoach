import { describe, expect, it } from "vitest";
import { createSetupPreferencesStore } from "../src/scenario/setupPreferencesStore";

function createFakeStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    failWrites: false,
    async getItem(key: string) {
      return items.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      if (this.failWrites) throw new Error("disk full");
      items.set(key, value);
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Remembered accent and difficulty", () => {
  it("starts on 美式 and 一般, and remembers the last choice across launches", async () => {
    const storage = createFakeStorage();
    const store = createSetupPreferencesStore({ storage });
    await store.load();
    expect(store.get()).toEqual({ accent: "us", difficulty: "normal" });

    store.setAccent("uk");
    store.setDifficulty("tough");
    expect(store.get()).toEqual({ accent: "uk", difficulty: "tough" });
    await settle();

    const nextLaunch = createSetupPreferencesStore({ storage });
    await nextLaunch.load();
    expect(nextLaunch.get()).toEqual({ accent: "uk", difficulty: "tough" });
  });

  it("keeps the last of several quick changes", async () => {
    const storage = createFakeStorage();
    const store = createSetupPreferencesStore({ storage });
    store.setAccent("uk");
    store.setAccent("us");
    store.setAccent("uk");
    await settle();
    expect(storage.items.get("speechcoach.accent")).toBe("uk");
  });

  it("ignores stored values it does not know, and a choice made while loading wins", async () => {
    const storage = createFakeStorage({
      "speechcoach.accent": "uk",
      "speechcoach.difficulty": "impossible",
    });
    const store = createSetupPreferencesStore({ storage });
    const loading = store.load();
    store.setAccent("us");
    await loading;
    expect(store.get()).toEqual({ accent: "us", difficulty: "normal" });
  });

  it("still changes the choice when it cannot be written", async () => {
    const storage = createFakeStorage();
    storage.failWrites = true;
    const store = createSetupPreferencesStore({ storage });
    store.setAccent("uk");
    await settle();
    expect(store.get().accent).toBe("uk");
  });
});
