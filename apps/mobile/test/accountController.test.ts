import { describe, expect, it } from "vitest";
import type { AuthClient, AuthUser } from "../src/auth/authClient";
import { createAccountController } from "../src/auth/createAccountController";
import type { ConversationPreferences } from "../src/session/createConversationController";

function createFakeAuthClient(initial: { storedUser?: AuthUser } = {}) {
  let current: AuthUser | null = initial.storedUser ?? null;
  let anonymousSeq = 0;
  let emailVerifiedOnServer = false;
  let pendingEmail: string | null = null;
  const accounts = new Map<string, { password: string; user: AuthUser }>();
  const profiles = new Map<string, ConversationPreferences>();
  const calls: string[] = [];

  const client: AuthClient = {
    async getCurrentUser() {
      return current;
    },
    async signInAnonymously() {
      anonymousSeq += 1;
      current = { id: `anon-${anonymousSeq}`, email: null, isAnonymous: true };
      calls.push("signInAnonymously");
      return current;
    },
    async getAccessToken() {
      return current ? `token-for-${current.id}` : null;
    },
    async requestEmailLink(email) {
      if (accounts.has(email)) throw new Error("email already registered");
      pendingEmail = email;
      calls.push(`requestEmailLink:${email}`);
    },
    async confirmEmailWithCode(email, code) {
      if (email !== pendingEmail || code !== "123456") throw new Error("bad code");
      emailVerifiedOnServer = true;
    },
    async refreshUser() {
      if (current && emailVerifiedOnServer && pendingEmail) {
        // Converting keeps the same user id
        current = { id: current.id, email: pendingEmail, isAnonymous: false };
      }
      return current;
    },
    async setPassword(password) {
      if (!current?.email) throw new Error("no email");
      accounts.set(current.email, { password, user: current });
      calls.push("setPassword");
    },
    async signInWithPassword(email, password) {
      const account = accounts.get(email);
      if (!account || account.password !== password) throw new Error("invalid login");
      current = account.user;
      return current;
    },
    async signOut() {
      current = null;
      calls.push("signOut");
    },
    async loadPreferences(userId) {
      return profiles.get(userId) ?? null;
    },
    async savePreferences(userId, preferences) {
      profiles.set(userId, preferences);
    },
  };

  return {
    client,
    calls,
    accounts,
    profiles,
    tapLinkInEmail() {
      emailVerifiedOnServer = true;
    },
  };
}

describe("Account flow: anonymous trial, keeping the account, and signing in", () => {
  it("lets a new visitor start practising with no registration at all", async () => {
    const fake = createFakeAuthClient();
    const account = createAccountController({ client: fake.client });
    expect(account.getState()).toMatchObject({ status: "loading", accountLabel: "準備中…" });

    await account.start();

    expect(account.getState()).toMatchObject({
      status: "ready",
      user: { id: "anon-1", isAnonymous: true },
      accountLabel: "免註冊試用中",
    });
    expect(await account.getAccessToken()).toBe("token-for-anon-1");
  });

  it("restores the saved sign-in on the next launch instead of creating a new trial user", async () => {
    const fake = createFakeAuthClient({
      storedUser: { id: "user-7", email: "chris@example.com", isAnonymous: false },
    });
    const account = createAccountController({ client: fake.client });
    await account.start();

    expect(account.getState()).toMatchObject({
      user: { id: "user-7" },
      accountLabel: "chris@example.com",
    });
    expect(fake.calls).not.toContain("signInAnonymously");
  });

  it("upgrades a trial account with email + code + password while keeping the same user (so history is not lost)", async () => {
    const fake = createFakeAuthClient();
    const switched: Array<AuthUser | null> = [];
    const account = createAccountController({
      client: fake.client,
      onUserSwitched: (user) => switched.push(user),
    });
    await account.start();

    await account.requestEmailUpgrade("not-an-email");
    expect(account.getState()).toMatchObject({ upgradeStep: "idle", notice: "請輸入有效的 Email。" });

    await account.requestEmailUpgrade("  chris@example.com ");
    expect(account.getState()).toMatchObject({
      upgradeStep: "awaitingVerification",
      pendingEmail: "chris@example.com",
    });

    await account.confirmEmailUpgrade("000000");
    expect(account.getState()).toMatchObject({
      upgradeStep: "awaitingVerification",
      notice: "驗證碼不正確或已過期，請再試一次。",
    });

    await account.confirmEmailUpgrade("123456");
    expect(account.getState()).toMatchObject({
      upgradeStep: "needsPassword",
      user: { id: "anon-1", email: "chris@example.com", isAnonymous: false },
      accountLabel: "chris@example.com",
    });

    await account.finishUpgradeWithPassword("short");
    expect(account.getState().upgradeStep).toBe("needsPassword");

    await account.finishUpgradeWithPassword("a-good-password");
    expect(account.getState()).toMatchObject({
      upgradeStep: "idle",
      notice: "帳號建立完成，你的練習紀錄都保留著。",
      busy: false,
    });
    // Same user id throughout: the conversation never needs to reconnect as someone else
    expect(switched).toEqual([]);
  });

  it("also accepts verification by tapping the link in the email, and waits patiently until that happened", async () => {
    const fake = createFakeAuthClient();
    const account = createAccountController({ client: fake.client });
    await account.start();
    await account.requestEmailUpgrade("chris@example.com");

    await account.confirmEmailUpgrade();
    expect(account.getState()).toMatchObject({
      upgradeStep: "awaitingVerification",
      notice: "還沒收到驗證結果，請先點擊信中的連結再回來。",
    });

    fake.tapLinkInEmail();
    await account.confirmEmailUpgrade();
    expect(account.getState().upgradeStep).toBe("needsPassword");
  });

  it("signs in to an existing account on another device, and signing out continues as a fresh trial", async () => {
    const fake = createFakeAuthClient();
    fake.accounts.set("chris@example.com", {
      password: "a-good-password",
      user: { id: "user-7", email: "chris@example.com", isAnonymous: false },
    });
    const switched: Array<string | null> = [];
    const account = createAccountController({
      client: fake.client,
      onUserSwitched: (user) => switched.push(user?.id ?? null),
    });
    await account.start();

    await account.signInWithPassword("chris@example.com", "wrong");
    expect(account.getState()).toMatchObject({
      user: { id: "anon-1" },
      notice: "登入失敗，請確認 Email 與密碼。",
    });

    await account.signInWithPassword("chris@example.com", "a-good-password");
    expect(account.getState()).toMatchObject({
      user: { id: "user-7" },
      accountLabel: "chris@example.com",
    });

    await account.signOut();
    expect(account.getState()).toMatchObject({
      user: { id: "anon-2", isAnonymous: true },
      accountLabel: "免註冊試用中",
    });
    expect(switched).toEqual(["user-7", "anon-2"]);
  });

  it("stores and loads speed, voice and rescue preferences per user", async () => {
    const fake = createFakeAuthClient();
    const account = createAccountController({ client: fake.client });
    await account.start();
    expect(await account.loadPreferences()).toBeNull();

    await account.savePreferences({ chineseRescueEnabled: false, ttsSpeed: 0.8, voiceId: "Eleanor" });
    expect(await account.loadPreferences()).toEqual({
      chineseRescueEnabled: false,
      ttsSpeed: 0.8,
      voiceId: "Eleanor",
    });
  });

  it("stays usable in local mock mode when no account service is configured", async () => {
    const account = createAccountController({ client: null });
    await account.start();
    expect(account.getState()).toMatchObject({ status: "unavailable", user: null });
    expect(await account.getAccessToken()).toBeNull();
    expect(await account.loadPreferences()).toBeNull();
  });
});

describe("Account flow: edge cases that must not leak one account into another", () => {
  it("stops using the previous account when sign-out succeeds but a new trial cannot start", async () => {
    const fake = createFakeAuthClient({
      storedUser: { id: "user-7", email: "chris@example.com", isAnonymous: false },
    });
    const switched: Array<string | null> = [];
    const account = createAccountController({
      client: {
        ...fake.client,
        async signInAnonymously() {
          throw new Error("rate limited");
        },
      },
      onUserSwitched: (user) => switched.push(user?.id ?? null),
    });
    await account.start();

    await account.signOut();

    expect(account.getState()).toMatchObject({
      user: null,
      status: "unavailable",
      busy: false,
    });
    expect(account.getState().accountLabel).not.toContain("chris@example.com");
    expect(switched).toEqual([null]);
  });

  it("lets a signed-in user set or replace their password later (e.g. the app was closed before finishing sign-up)", async () => {
    const fake = createFakeAuthClient({
      storedUser: { id: "user-7", email: "chris@example.com", isAnonymous: false },
    });
    const account = createAccountController({ client: fake.client });
    await account.start();

    await account.changePassword("short");
    expect(fake.calls).not.toContain("setPassword");

    await account.changePassword("a-new-password");
    expect(fake.calls).toContain("setPassword");
    expect(account.getState().notice).toBe("密碼已更新。");
    expect(fake.accounts.get("chris@example.com")?.password).toBe("a-new-password");
  });

  it("does not offer password changes to an anonymous trial user", async () => {
    const fake = createFakeAuthClient();
    const account = createAccountController({ client: fake.client });
    await account.start();
    await account.changePassword("a-new-password");
    expect(fake.calls).not.toContain("setPassword");
  });
});
