import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let shared: { url: string; key: string; client: SupabaseClient } | null = null;

/**
 * The app's one Supabase client, shared by sign-in and by everything read under the
 * signed-in user's row-level security (profile, saved expressions). Returns null when
 * the public Supabase settings are not configured (local mock mode).
 */
export function getSupabaseClient(
  url: string | undefined = process.env.EXPO_PUBLIC_SUPABASE_URL,
  publishableKey: string | undefined = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
): SupabaseClient | null {
  const trimmedUrl = url?.trim();
  const trimmedKey = publishableKey?.trim();
  if (!trimmedUrl || !trimmedKey) return null;
  if (shared && shared.url === trimmedUrl && shared.key === trimmedKey) {
    return shared.client;
  }
  const client = createClient(trimmedUrl, trimmedKey, {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
  shared = { url: trimmedUrl, key: trimmedKey, client };
  return client;
}
