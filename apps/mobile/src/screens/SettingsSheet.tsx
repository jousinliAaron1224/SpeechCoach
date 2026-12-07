import {
  TTS_SPEED_OPTIONS,
  VOICE_OPTIONS,
  type TtsSpeed,
} from "@speechcoach/protocol";
import React, { useState, useSyncExternalStore } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { AccountController } from "../auth/createAccountController";
import type { ConversationController } from "../session/createConversationController";

export function formatSpeed(speed: TtsSpeed): string {
  return `${speed.toFixed(1)}x`;
}

export function SettingsSheet({
  visible,
  onClose,
  controller,
  account,
}: {
  visible: boolean;
  onClose: () => void;
  controller: ConversationController;
  account: AccountController;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.sheet}>
        <View style={styles.sheetHeader}>
          <Text style={styles.sheetTitle}>設定</Text>
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={styles.closeButton}
          >
            <Text style={styles.closeButtonText}>完成</Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.sheetContent}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.sectionTitle}>AI 說話速度</Text>
          <View style={styles.segmented}>
            {TTS_SPEED_OPTIONS.map((speed) => {
              const active = state.ttsSpeed === speed;
              return (
                <Pressable
                  key={speed}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => controller.setTtsSpeed(speed)}
                  style={[styles.segment, active && styles.segmentActive]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      active && styles.segmentTextActive,
                    ]}
                  >
                    {formatSpeed(speed)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.sectionTitle}>AI 聲音與口音</Text>
          <View style={styles.card}>
            {VOICE_OPTIONS.map((voice, index) => {
              const active =
                state.voiceId === voice.voiceId ||
                (state.voiceId === null && index === 0);
              return (
                <Pressable
                  key={voice.voiceId}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => controller.setVoiceId(voice.voiceId)}
                  style={[styles.row, index > 0 && styles.rowDivider]}
                >
                  <Text style={styles.rowTitle}>{voice.label}</Text>
                  <Text style={styles.rowCheck}>{active ? "✓" : ""}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.sectionTitle}>對話輔助</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <View style={styles.rowCopy}>
                <Text style={styles.rowTitle}>{state.chineseRescueLabel}</Text>
                <Text style={styles.rowCaption}>
                  開啟後，想不到怎麼說時直接講中文就好
                </Text>
              </View>
              <Switch
                accessibilityLabel={state.chineseRescueLabel}
                value={state.chineseRescueEnabled}
                onValueChange={(enabled) =>
                  controller.setChineseRescueEnabled(enabled)
                }
                trackColor={{ false: "#D8D4C9", true: "#1E4D42" }}
                thumbColor="#FFFFFF"
              />
            </View>
          </View>

          <Text style={styles.sectionTitle}>帳號</Text>
          <AccountSection account={account} />
        </ScrollView>
      </View>
    </Modal>
  );
}

function AccountSection({ account }: { account: AccountController }) {
  const state = useSyncExternalStore(
    account.subscribe,
    account.getState,
    account.getState,
  );
  const [mode, setMode] = useState<"keep" | "signIn">("keep");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");

  if (state.status === "unavailable") {
    return (
      <View style={styles.card}>
        <Text style={styles.accountBody}>
          {state.notice ?? "目前離線使用，對話紀錄不會被保存。"}
        </Text>
      </View>
    );
  }

  const isAnonymous = state.user?.isAnonymous !== false;

  return (
    <View style={styles.card}>
      <Text style={styles.accountLabel}>{state.accountLabel}</Text>

      {state.notice ? (
        <Text style={styles.accountNotice}>{state.notice}</Text>
      ) : null}

      {state.upgradeStep === "awaitingVerification" ? (
        <>
          <Text style={styles.accountBody}>
            驗證信已寄到 {state.pendingEmail}。點擊信中的連結後按下方按鈕，或輸入信中的驗證碼。
          </Text>
          <TextInput
            style={styles.input}
            value={code}
            onChangeText={setCode}
            placeholder="驗證碼（選填）"
            placeholderTextColor="#56635F"
            keyboardType="number-pad"
            autoCapitalize="none"
          />
          <PrimaryButton
            label="我已完成驗證"
            disabled={state.busy}
            onPress={() => void account.confirmEmailUpgrade(code)}
          />
          <SecondaryButton
            label="改用其他 Email"
            onPress={() => account.cancelUpgrade()}
          />
        </>
      ) : state.upgradeStep === "needsPassword" ? (
        <>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="設定密碼（至少 8 個字元）"
            placeholderTextColor="#56635F"
            secureTextEntry
            autoCapitalize="none"
          />
          <PrimaryButton
            label="完成"
            disabled={state.busy}
            onPress={() => void account.finishUpgradeWithPassword(password)}
          />
        </>
      ) : isAnonymous ? (
        <>
          <Text style={styles.accountBody}>
            {mode === "keep"
              ? "用 Email 建立帳號，目前的練習紀錄會完整保留，換裝置也能繼續。"
              : "登入既有帳號，繼續之前的練習。"}
          </Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="Email"
            placeholderTextColor="#56635F"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {mode === "signIn" ? (
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="密碼"
              placeholderTextColor="#56635F"
              secureTextEntry
              autoCapitalize="none"
            />
          ) : null}
          <PrimaryButton
            label={mode === "keep" ? "寄送驗證信" : "登入"}
            disabled={state.busy}
            onPress={() =>
              void (mode === "keep"
                ? account.requestEmailUpgrade(email)
                : account.signInWithPassword(email, password))
            }
          />
          <SecondaryButton
            label={mode === "keep" ? "我已經有帳號" : "建立新帳號"}
            onPress={() => setMode(mode === "keep" ? "signIn" : "keep")}
          />
        </>
      ) : (
        <>
          <Text style={styles.accountBody}>
            設定或更換密碼後，換裝置也能用這個 Email 登入。
          </Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="新密碼（至少 8 個字元）"
            placeholderTextColor="#56635F"
            secureTextEntry
            autoCapitalize="none"
          />
          <PrimaryButton
            label="更新密碼"
            disabled={state.busy}
            onPress={() => void account.changePassword(password)}
          />
          <SecondaryButton
            label="登出"
            disabled={state.busy}
            onPress={() => void account.signOut()}
          />
        </>
      )}
    </View>
  );
}

function PrimaryButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[styles.primaryButton, disabled && styles.buttonDisabled]}
    >
      <Text style={styles.primaryButtonText}>{label}</Text>
    </Pressable>
  );
}

function SecondaryButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={styles.secondaryButton}
    >
      <Text style={styles.secondaryButtonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    backgroundColor: "#F8F6F1",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 8,
  },
  sheetTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#1A2421",
  },
  closeButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  closeButtonText: {
    fontSize: 15,
    lineHeight: 23,
    fontWeight: "600",
    color: "#1E4D42",
  },
  sheetContent: {
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  sectionTitle: {
    fontSize: 13,
    lineHeight: 20,
    fontWeight: "600",
    color: "#56635F",
    marginTop: 20,
    marginBottom: 8,
  },
  segmented: {
    flexDirection: "row",
    backgroundColor: "#F2EFE8",
    borderRadius: 14,
    padding: 4,
  },
  segment: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentActive: {
    backgroundColor: "#FFFFFF",
  },
  segmentText: {
    fontSize: 15,
    fontWeight: "500",
    color: "#56635F",
    fontVariant: ["tabular-nums"],
  },
  segmentTextActive: {
    color: "#1A2421",
    fontWeight: "700",
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  row: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
    gap: 12,
  },
  rowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#E6E3DA",
  },
  rowCopy: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    lineHeight: 23,
    color: "#1A2421",
  },
  rowCaption: {
    fontSize: 13,
    lineHeight: 20,
    color: "#56635F",
  },
  rowCheck: {
    fontSize: 17,
    fontWeight: "700",
    color: "#1E4D42",
    minWidth: 20,
    textAlign: "right",
  },
  accountLabel: {
    fontSize: 15,
    lineHeight: 23,
    fontWeight: "600",
    color: "#1A2421",
    marginTop: 8,
  },
  accountNotice: {
    fontSize: 13,
    lineHeight: 20,
    color: "#1E4D42",
    backgroundColor: "#E4F0EB",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 8,
  },
  accountBody: {
    fontSize: 13,
    lineHeight: 20,
    color: "#56635F",
    marginVertical: 8,
  },
  input: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: "#F2EFE8",
    paddingHorizontal: 14,
    fontSize: 17,
    color: "#1A2421",
    marginBottom: 8,
  },
  primaryButton: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: "#1E4D42",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  secondaryButton: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#1E4D42",
  },
});
