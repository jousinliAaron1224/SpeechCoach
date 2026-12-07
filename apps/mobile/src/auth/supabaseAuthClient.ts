import AsyncStorage from "@react-native-async-storage/async-storage";
import { isTtsSpeed, isVoiceId } from "@speechcoach/protocol";
import { createClient, type User } from "@supabase/supabase-js";
import type { AuthClient, AuthUser } from "./authClient";

function toAuthUser(user: User): AuthUser {
  return {
    id: user.id,
    email: user.email ?? null,
    isAnonymous: user.is_anonymous === true,
  };
}

/** Returns null when the public Supabase settings are not configured (local mock mode). */
export function createSupabaseAuthClient(
  url: string | undefined = process.env.EXPO_PUBLIC_SUPABASE_URL,
  publishableKey: string | undefined = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
): AuthClient | null {
  if (!url?.trim() || !publishableKey?.trim()) return null;

  const supabase = createClient(url.trim(), publishableKey.trim(), {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });

  const requireUser = (user: User | null | undefined, error: unknown): AuthUser => {
    if (error || !user) throw error ?? new Error("No user returned");
    return toAuthUser(user);
  };

  return {
    async getCurrentUser() {
      const { data } = await supabase.auth.getSession();
      return data.session?.user ? toAuthUser(data.session.user) : null;
    },

    async signInAnonymously() {
      const { data, error } = await supabase.auth.signInAnonymously();
      return requireUser(data.user, error);
    },

    async getAccessToken() {
      // getSession refreshes an expired token before returning it
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },

    async requestEmailLink(email) {
      const { error } = await supabase.auth.updateUser({ email });
      if (error) throw error;
    },

    async confirmEmailWithCode(email, code) {
      const { error } = await supabase.auth.verifyOtp({
        email,
        token: code,
        type: "email_change",
      });
      if (error) throw error;
    },

    async refreshUser() {
      const { data, error } = await supabase.auth.refreshSession();
      if (error) throw error;
      return data.user ? toAuthUser(data.user) : null;
    },

    async setPassword(password) {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
    },

    async signInWithPassword(email, password) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      return requireUser(data.user, error);
    },

    async signOut() {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    },

    async loadPreferences(userId) {
      const { data, error } = await supabase
        .from("profiles")
        .select("chinese_rescue_default, tts_speed, voice_preference")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const speed = Number(data.tts_speed);
      return {
        chineseRescueEnabled: data.chinese_rescue_default === true,
        ...(isTtsSpeed(speed) ? { ttsSpeed: speed } : {}),
        voiceId: isVoiceId(data.voice_preference) ? data.voice_preference : null,
      };
    },

    async savePreferences(userId, preferences) {
      const { error } = await supabase
        .from("profiles")
        .update({
          chinese_rescue_default: preferences.chineseRescueEnabled,
          tts_speed: preferences.ttsSpeed,
          voice_preference: preferences.voiceId,
        })
        .eq("id", userId);
      if (error) throw error;
    },
  };
}
