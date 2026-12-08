/**
 * The user's saved expressions ("我的收藏"): the record shape and the boundary to the
 * backend, kept free of Supabase and React Native so the rules can be tested.
 */
import { isExpressionRegister, type ExpressionRegister } from "@speechcoach/protocol";

export interface SavedExpression {
  id: string;
  english: string;
  chineseNote: string;
  register: ExpressionRegister | null;
  /** Object path of the cached sentence audio; null until the gateway has attached it. */
  audioPath: string | null;
  /** ISO timestamp. */
  createdAt: string;
}

/** Reads and removes the signed-in user's own expressions (row-level security). */
export interface SavedExpressionsClient {
  /** Newest first. */
  list(): Promise<SavedExpression[]>;
  /** A short-lived link to the cached audio; never synthesises anything. */
  createAudioUrl(audioPath: string): Promise<{ url: string; expiresAtMs: number }>;
  /** Deletes the expression and its cached audio. Removing one already gone succeeds. */
  remove(expressionId: string): Promise<void>;
}

/** Columns read from `saved_expressions`. */
export const SAVED_EXPRESSION_COLUMNS =
  "id, english, chinese_note, register, audio_path, created_at";

/** Turns one database row into a record; null for a row that does not have the shape. */
export function parseSavedExpressionRow(row: unknown): SavedExpression | null {
  if (typeof row !== "object" || row === null) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.english !== "string") return null;
  if (typeof r.created_at !== "string") return null;
  return {
    id: r.id,
    english: r.english,
    chineseNote: typeof r.chinese_note === "string" ? r.chinese_note : "",
    register: isExpressionRegister(r.register) ? r.register : null,
    audioPath:
      typeof r.audio_path === "string" && r.audio_path.length > 0 ? r.audio_path : null,
    createdAt: r.created_at,
  };
}

/** Newest first; ties keep a stable order by id. */
export function sortNewestFirst(items: readonly SavedExpression[]): SavedExpression[] {
  return [...items].sort((a, b) => {
    const byTime = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (byTime !== 0 && !Number.isNaN(byTime)) return byTime;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
