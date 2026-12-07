import type { ConversationPreferences } from "../session/createConversationController";

export interface AuthUser {
  id: string;
  email: string | null;
  isAnonymous: boolean;
}

/** Thin boundary over the auth and profile backend so flows can be tested with a fake. */
export interface AuthClient {
  /** The user restored from the device, or null when nobody is signed in. */
  getCurrentUser(): Promise<AuthUser | null>;
  signInAnonymously(): Promise<AuthUser>;
  getAccessToken(): Promise<string | null>;
  /** Links an email to the current (anonymous) user and sends a verification email. */
  requestEmailLink(email: string): Promise<void>;
  confirmEmailWithCode(email: string, code: string): Promise<void>;
  /** Re-reads the user from the server, e.g. after they tapped the link in the email. */
  refreshUser(): Promise<AuthUser | null>;
  setPassword(password: string): Promise<void>;
  signInWithPassword(email: string, password: string): Promise<AuthUser>;
  signOut(): Promise<void>;
  loadPreferences(userId: string): Promise<Partial<ConversationPreferences> | null>;
  savePreferences(userId: string, preferences: ConversationPreferences): Promise<void>;
}
