import { randomUUID } from "node:crypto";
import type { SavedCustomCharacter } from "@speechcoach/protocol";
import { CustomCharacterNotFoundError, type ScenarioStore } from "./types.js";

/** Bounds memory on a long-running local gateway; far beyond a real user's needs. */
export const MAX_LOCAL_CUSTOM_CHARACTERS_PER_USER = 50;
const MAX_REMEMBERED_LIFE_DRAWS = 20;

export interface MemoryScenarioStore extends ScenarioStore {
  /** Without a database, the gateway notes each daily-life character played here. */
  recordLifeCharacterPlayed(userId: string, lifeCharacterId: string): void;
}

/**
 * Stand-in for the `scenarios` table and the session history when persistence is off
 * (local mock or dev mode). Lives as long as the gateway process.
 */
export function createMemoryScenarioStore(): MemoryScenarioStore {
  const characters = new Map<string, SavedCustomCharacter[]>();
  const lifeDraws = new Map<string, string[]>();

  const copy = (character: SavedCustomCharacter): SavedCustomCharacter => ({
    characterId: character.characterId,
    fields: { ...character.fields, traits: [...character.fields.traits] },
  });

  return {
    async listRecentLifeCharacterIds(userId, limit) {
      return (lifeDraws.get(userId) ?? []).slice(0, limit);
    },

    recordLifeCharacterPlayed(userId, lifeCharacterId) {
      const draws = [lifeCharacterId, ...(lifeDraws.get(userId) ?? [])];
      lifeDraws.set(userId, draws.slice(0, MAX_REMEMBERED_LIFE_DRAWS));
    },

    async listCustomCharacters(userId) {
      return (characters.get(userId) ?? []).map(copy);
    },

    async getCustomCharacter(userId, characterId) {
      const found = (characters.get(userId) ?? []).find((c) => c.characterId === characterId);
      return found ? copy(found) : null;
    },

    async saveCustomCharacter({ userId, fields, characterId }) {
      const own = characters.get(userId) ?? [];
      if (characterId !== undefined) {
        const index = own.findIndex((c) => c.characterId === characterId);
        if (index < 0) throw new CustomCharacterNotFoundError();
        const updated = { characterId, fields };
        own.splice(index, 1);
        characters.set(userId, [updated, ...own]);
        return copy(updated);
      }
      const created = { characterId: randomUUID(), fields };
      characters.set(userId, [created, ...own].slice(0, MAX_LOCAL_CUSTOM_CHARACTERS_PER_USER));
      return copy(created);
    },
  };
}
