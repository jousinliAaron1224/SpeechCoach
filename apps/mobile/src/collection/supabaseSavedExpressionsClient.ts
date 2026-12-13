import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SAVED_EXPRESSION_COLUMNS,
  parseSavedExpressionRow,
  sortNewestFirst,
  type SavedExpression,
  type SavedExpressionsClient,
} from "./savedExpressions";

/** Private bucket the gateway caches sentence audio in (see the saved_expressions migration). */
const TTS_AUDIO_BUCKET = "tts-audio";
/** Long enough for a listening session, short enough that a leaked link soon stops working. */
const AUDIO_URL_TTL_SECONDS = 60 * 60;

/**
 * Saved expressions read directly under row-level security: the user can read and
 * delete their own rows, and read and delete their own audio under `<user_id>/saved/`.
 * Saving goes through the gateway, which also caches the audio.
 */
export function createSupabaseSavedExpressionsClient(
  supabase: SupabaseClient,
  now: () => number = Date.now,
): SavedExpressionsClient {
  return {
    async list() {
      const { data, error } = await supabase
        .from("saved_expressions")
        .select(SAVED_EXPRESSION_COLUMNS)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const items: SavedExpression[] = [];
      for (const row of data ?? []) {
        const parsed = parseSavedExpressionRow(row);
        if (parsed) items.push(parsed);
      }
      return sortNewestFirst(items);
    },

    async createAudioUrl(audioPath) {
      const requestedAtMs = now();
      const { data, error } = await supabase.storage
        .from(TTS_AUDIO_BUCKET)
        .createSignedUrl(audioPath, AUDIO_URL_TTL_SECONDS);
      if (error || !data?.signedUrl) throw error ?? new Error("No signed URL returned");
      return {
        url: data.signedUrl,
        expiresAtMs: requestedAtMs + AUDIO_URL_TTL_SECONDS * 1_000,
      };
    },

    async remove(expressionId) {
      const { data, error } = await supabase
        .from("saved_expressions")
        .delete()
        .eq("id", expressionId)
        .select("audio_path");
      if (error) throw error;
      const audioPaths = (data ?? [])
        .map((row) => (row as { audio_path?: unknown }).audio_path)
        .filter((path): path is string => typeof path === "string" && path.length > 0);
      if (audioPaths.length > 0) {
        // The expression is gone either way; leftover audio is only unused storage
        await supabase.storage
          .from(TTS_AUDIO_BUCKET)
          .remove(audioPaths)
          .catch(() => {});
      }
    },
  };
}
