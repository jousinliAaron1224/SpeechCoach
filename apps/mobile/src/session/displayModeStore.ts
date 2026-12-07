/**
 * How the conversation is shown: the chat transcript, or voice only (a character and
 * no text). A per-device choice, remembered across launches.
 */
export type ConversationDisplayMode = "transcript" | "voiceOnly";

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export interface DisplayModeStore {
  /** Reads the remembered choice; safe to call once at launch. */
  load(): Promise<void>;
  getState(): ConversationDisplayMode;
  subscribe(listener: () => void): () => void;
  toggle(): void;
}

const STORAGE_KEY = "speechcoach.displayMode";
const DEFAULT_MODE: ConversationDisplayMode = "transcript";

export function createDisplayModeStore(options: {
  storage: KeyValueStorage;
}): DisplayModeStore {
  const { storage } = options;
  let mode: ConversationDisplayMode = DEFAULT_MODE;
  let chosenThisLaunch = false;
  const listeners = new Set<() => void>();
  let writing = false;
  let writeAgain = false;

  // One write at a time, so quick switches can never land out of order.
  // Remembering is best effort; the switch itself must never fail.
  const remember = () => {
    if (writing) {
      writeAgain = true;
      return;
    }
    writing = true;
    void storage
      .setItem(STORAGE_KEY, mode)
      .catch(() => {})
      .finally(() => {
        writing = false;
        if (writeAgain) {
          writeAgain = false;
          remember();
        }
      });
  };

  const setMode = (next: ConversationDisplayMode) => {
    if (next === mode) return;
    mode = next;
    for (const listener of listeners) listener();
  };

  return {
    async load() {
      const stored = await storage.getItem(STORAGE_KEY).catch(() => null);
      // A choice made while loading is newer than whatever was stored
      if (chosenThisLaunch) return;
      if (stored === "transcript" || stored === "voiceOnly") setMode(stored);
    },
    getState: () => mode,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    toggle() {
      chosenThisLaunch = true;
      setMode(mode === "transcript" ? "voiceOnly" : "transcript");
      remember();
    },
  };
}
