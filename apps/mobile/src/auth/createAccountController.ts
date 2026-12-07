import type { ConversationPreferences } from "../session/createConversationController";
import type { AuthClient, AuthUser } from "./authClient";

export type AccountStatus = "loading" | "ready" | "unavailable";
export type UpgradeStep = "idle" | "awaitingVerification" | "needsPassword";

export interface AccountViewState {
  status: AccountStatus;
  user: AuthUser | null;
  /** e.g. 試用中 or the signed-in email. */
  accountLabel: string;
  upgradeStep: UpgradeStep;
  pendingEmail: string | null;
  busy: boolean;
  notice: string | null;
}

export interface AccountController {
  /** Restores the saved sign-in, or starts an anonymous trial with no registration. */
  start(): Promise<void>;
  getState(): AccountViewState;
  subscribe(listener: () => void): () => void;
  getAccessToken(): Promise<string | null>;
  /** Step 1 of keeping a trial account: link an email and send the verification email. */
  requestEmailUpgrade(email: string): Promise<void>;
  /** Step 2: confirm with the emailed code, or with no code after tapping the emailed link. */
  confirmEmailUpgrade(code?: string): Promise<void>;
  /** Step 3: set the password used to sign in on other devices. */
  finishUpgradeWithPassword(password: string): Promise<void>;
  cancelUpgrade(): void;
  /** Sets or replaces the password of a signed-in (non-anonymous) account. */
  changePassword(password: string): Promise<void>;
  signInWithPassword(email: string, password: string): Promise<void>;
  /** Signs out and immediately continues as a fresh anonymous trial. */
  signOut(): Promise<void>;
  loadPreferences(): Promise<Partial<ConversationPreferences> | null>;
  savePreferences(preferences: ConversationPreferences): Promise<void>;
}

export interface CreateAccountControllerOptions {
  /** null when the app has no auth backend configured (local mock mode). */
  client: AuthClient | null;
  /**
   * Fired when a different user becomes active (or nobody is, after a failed re-entry),
   * so the conversation can stop recording into the previous account and reconnect.
   */
  onUserSwitched?: (user: AuthUser | null) => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

export function createAccountController(
  options: CreateAccountControllerOptions,
): AccountController {
  const { client, onUserSwitched } = options;

  interface Core {
    status: AccountStatus;
    user: AuthUser | null;
    upgradeStep: UpgradeStep;
    pendingEmail: string | null;
    busy: boolean;
    notice: string | null;
  }

  let core: Core = {
    status: client ? "loading" : "unavailable",
    user: null,
    upgradeStep: "idle",
    pendingEmail: null,
    busy: false,
    notice: null,
  };
  let snapshot = derive(core);
  const listeners = new Set<() => void>();

  const update = (patch: Partial<Core>) => {
    core = { ...core, ...patch };
    snapshot = derive(core);
    for (const listener of listeners) listener();
  };

  const switchUser = (user: AuthUser) => {
    const previousId = core.user?.id ?? null;
    update({ user, status: "ready" });
    if (previousId !== null && previousId !== user.id) {
      onUserSwitched?.(user);
    }
  };

  /** Runs one account action with a busy flag and a friendly message on failure. */
  const run = async (failureNotice: string, action: () => Promise<void>) => {
    if (!client || core.busy) return;
    update({ busy: true, notice: null });
    try {
      await action();
    } catch {
      update({ notice: failureNotice });
    } finally {
      update({ busy: false });
    }
  };

  return {
    async start() {
      if (!client) return;
      try {
        const existing = await client.getCurrentUser();
        const user = existing ?? (await client.signInAnonymously());
        update({ user, status: "ready" });
      } catch {
        update({
          status: "unavailable",
          notice: "目前無法連上帳號服務，請確認網路後重新開啟 App。",
        });
      }
    },

    getState() {
      return snapshot;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async getAccessToken() {
      if (!client) return null;
      return client.getAccessToken();
    },

    async requestEmailUpgrade(email) {
      const trimmed = email.trim();
      if (!EMAIL_PATTERN.test(trimmed)) {
        update({ notice: "請輸入有效的 Email。" });
        return;
      }
      await run("驗證信寄送失敗，這個 Email 可能已經註冊過，請改用登入。", async () => {
        await client!.requestEmailLink(trimmed);
        update({
          upgradeStep: "awaitingVerification",
          pendingEmail: trimmed,
          notice: "驗證信已寄出，請到信箱點擊連結或輸入信中的驗證碼。",
        });
      });
    },

    async confirmEmailUpgrade(code) {
      const pendingEmail = core.pendingEmail;
      if (core.upgradeStep !== "awaitingVerification" || !pendingEmail) return;
      await run("驗證碼不正確或已過期，請再試一次。", async () => {
        const trimmedCode = code?.trim() ?? "";
        if (trimmedCode.length > 0) {
          await client!.confirmEmailWithCode(pendingEmail, trimmedCode);
        }
        const user = await client!.refreshUser();
        if (!user || user.isAnonymous) {
          update({ notice: "還沒收到驗證結果，請先點擊信中的連結再回來。" });
          return;
        }
        // Same user id as the trial account, so existing practice history is kept
        switchUser(user);
        update({
          upgradeStep: "needsPassword",
          notice: "Email 驗證完成，請設定一組密碼，之後換裝置也能登入。",
        });
      });
    },

    async finishUpgradeWithPassword(password) {
      if (core.upgradeStep !== "needsPassword") return;
      if (password.length < MIN_PASSWORD_LENGTH) {
        update({ notice: `密碼至少需要 ${MIN_PASSWORD_LENGTH} 個字元。` });
        return;
      }
      await run("密碼設定失敗，請再試一次。", async () => {
        await client!.setPassword(password);
        update({
          upgradeStep: "idle",
          pendingEmail: null,
          notice: "帳號建立完成，你的練習紀錄都保留著。",
        });
      });
    },

    cancelUpgrade() {
      update({ upgradeStep: "idle", pendingEmail: null, notice: null });
    },

    async changePassword(password) {
      if (!core.user || core.user.isAnonymous) return;
      if (password.length < MIN_PASSWORD_LENGTH) {
        update({ notice: `密碼至少需要 ${MIN_PASSWORD_LENGTH} 個字元。` });
        return;
      }
      await run("密碼設定失敗，請再試一次。", async () => {
        await client!.setPassword(password);
        update({ upgradeStep: "idle", pendingEmail: null, notice: "密碼已更新。" });
      });
    },

    async signInWithPassword(email, password) {
      const trimmed = email.trim();
      if (!EMAIL_PATTERN.test(trimmed) || password.length === 0) {
        update({ notice: "請輸入 Email 與密碼。" });
        return;
      }
      await run("登入失敗，請確認 Email 與密碼。", async () => {
        const user = await client!.signInWithPassword(trimmed, password);
        update({ upgradeStep: "idle", pendingEmail: null, notice: "登入成功。" });
        switchUser(user);
      });
    },

    async signOut() {
      await run("登出失敗，請再試一次。", async () => {
        await client!.signOut();
        update({ upgradeStep: "idle", pendingEmail: null });
        let user: AuthUser;
        try {
          user = await client!.signInAnonymously();
        } catch {
          // Signed out, but the trial could not restart: make sure nothing keeps
          // running under the previous account.
          update({
            user: null,
            status: "unavailable",
            notice: "已登出。目前無法開始新的試用，請稍後重新開啟 App。",
          });
          onUserSwitched?.(null);
          return;
        }
        update({ notice: "已登出。" });
        switchUser(user);
      });
    },

    async loadPreferences() {
      if (!client || !core.user) return null;
      try {
        return await client.loadPreferences(core.user.id);
      } catch {
        return null;
      }
    },

    async savePreferences(preferences) {
      if (!client || !core.user) return;
      try {
        await client.savePreferences(core.user.id, preferences);
      } catch {
        // Preferences still apply to this session; they will be saved on the next change
      }
    },
  };

  function derive(state: Core): AccountViewState {
    const accountLabel =
      state.status === "unavailable"
        ? "離線使用中"
        : state.status === "loading" || !state.user
          ? "準備中…"
          : state.user.isAnonymous
            ? "免註冊試用中"
            : (state.user.email ?? "已登入");
    return {
      status: state.status,
      user: state.user,
      accountLabel,
      upgradeStep: state.upgradeStep,
      pendingEmail: state.pendingEmail,
      busy: state.busy,
      notice: state.notice,
    };
  }
}
