import { describe, expect, it } from "vitest";
import { createDisplayModeStore } from "../src/session/displayModeStore";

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

describe("Conversation display mode", () => {
  it("starts on the transcript and remembers a switch to voice-only across launches", async () => {
    const storage = createFakeStorage();
    const store = createDisplayModeStore({ storage });
    await store.load();
    expect(store.getState()).toBe("transcript");

    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.toggle();
    expect(store.getState()).toBe("voiceOnly");
    expect(notified).toBe(1);

    const nextLaunch = createDisplayModeStore({ storage });
    await nextLaunch.load();
    expect(nextLaunch.getState()).toBe("voiceOnly");

    nextLaunch.toggle();
    const thirdLaunch = createDisplayModeStore({ storage });
    await thirdLaunch.load();
    expect(thirdLaunch.getState()).toBe("transcript");
  });

  it("falls back to the transcript when the stored value is unreadable or storage fails", async () => {
    const garbled = createDisplayModeStore({
      storage: createFakeStorage({ "speechcoach.displayMode": "hologram" }),
    });
    await garbled.load();
    expect(garbled.getState()).toBe("transcript");

    const broken = createFakeStorage();
    broken.getItem = async () => {
      throw new Error("unavailable");
    };
    broken.failWrites = true;
    const store = createDisplayModeStore({ storage: broken });
    await store.load();
    expect(store.getState()).toBe("transcript");
    // The switch still works for this launch even though it cannot be saved
    store.toggle();
    expect(store.getState()).toBe("voiceOnly");
  });

  it("keeps a choice made while the saved one was still loading", async () => {
    const storage = createFakeStorage({ "speechcoach.displayMode": "transcript" });
    const store = createDisplayModeStore({ storage });
    const loading = store.load();
    store.toggle();
    await loading;
    expect(store.getState()).toBe("voiceOnly");
  });

  it("remembers the mode on screen when quick switches reach storage slowly", async () => {
    const items = new Map<string, string>();
    const releases: Array<() => void> = [];
    const storage = {
      async getItem(key: string) {
        return items.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        return new Promise<void>((resolve) => {
          releases.push(() => {
            items.set(key, value);
            resolve();
          });
        });
      },
    };
    const store = createDisplayModeStore({ storage });
    store.toggle();
    store.toggle();
    store.toggle();
    expect(store.getState()).toBe("voiceOnly");
    while (releases.length > 0) {
      releases.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(items.get("speechcoach.displayMode")).toBe("voiceOnly");
  });
});
