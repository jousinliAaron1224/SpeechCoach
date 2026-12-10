/**
 * The accent and difficulty picked last time, remembered on this device so the next
 * character starts with them already chosen.
 */
import { isAccent, isDifficulty, type Accent, type Difficulty } from "@speechcoach/protocol";
import type { KeyValueStorage } from "../session/displayModeStore";
import { DEFAULT_REMEMBERED_SETUP, type RememberedSetup } from "./selectionModel";

export interface SetupPreferencesStore {
  /** Reads the remembered choices; safe to call once at launch. */
  load(): Promise<void>;
  get(): RememberedSetup;
  setAccent(accent: Accent): void;
  setDifficulty(difficulty: Difficulty): void;
}

const ACCENT_KEY = "speechcoach.accent";
const DIFFICULTY_KEY = "speechcoach.difficulty";

export function createSetupPreferencesStore(options: {
  storage: KeyValueStorage;
}): SetupPreferencesStore {
  const { storage } = options;
  let current: RememberedSetup = { ...DEFAULT_REMEMBERED_SETUP };
  const chosenThisLaunch = { accent: false, difficulty: false };
  // Writes go one after another, so quick changes can never land out of order.
  // Remembering is best effort; the choice itself must never fail.
  let writes: Promise<void> = Promise.resolve();
  const remember = (key: string, value: string) => {
    writes = writes.then(() => storage.setItem(key, value)).catch(() => {});
  };

  return {
    async load() {
      const [accent, difficulty] = await Promise.all([
        storage.getItem(ACCENT_KEY).catch(() => null),
        storage.getItem(DIFFICULTY_KEY).catch(() => null),
      ]);
      // A choice made while loading is newer than whatever was stored
      if (!chosenThisLaunch.accent && isAccent(accent)) {
        current = { ...current, accent };
      }
      if (!chosenThisLaunch.difficulty && isDifficulty(difficulty)) {
        current = { ...current, difficulty };
      }
    },
    get: () => current,
    setAccent(accent) {
      chosenThisLaunch.accent = true;
      if (current.accent === accent) return;
      current = { ...current, accent };
      remember(ACCENT_KEY, accent);
    },
    setDifficulty(difficulty) {
      chosenThisLaunch.difficulty = true;
      if (current.difficulty === difficulty) return;
      current = { ...current, difficulty };
      remember(DIFFICULTY_KEY, difficulty);
    },
  };
}
