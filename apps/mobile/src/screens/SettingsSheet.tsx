/**
 * Settings sheet: AI speaking speed, voice, the Chinese rescue switch and the account.
 * Styled with the design tokens: canvas and tonal surfaces instead of bordered boxes.
 *
 * Reads safe-area insets, so it must be rendered under a `SafeAreaProvider`.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  TTS_SPEED_OPTIONS,
  VOICE_OPTIONS,
  type TtsSpeed,
} from "@speechcoach/protocol";
import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type TextInputProps,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AccountController } from "../auth/createAccountController";
import type { SavedExpressionsStore } from "../collection/savedExpressionsStore";
import type { ConversationController } from "../session/createConversationController";
import {
  SAVED_EXPRESSIONS_TITLE,
  SavedExpressionsPage,
} from "../ui/collection/SavedExpressionsPage";
import { formatSpeedLabel } from "../ui/conversation/conversationLogic";
import { playHaptic } from "../ui/haptics";
import {
  colors,
  hitSlopFor,
  iconSizes,
  opacities,
  radii,
  sizes,
  spacing,
  springs,
  typography,
} from "../ui/theme";

type IoniconName = ComponentProps<typeof Ionicons>["name"];

export interface SettingsSheetProps {
  visible: boolean;
  onClose: () => void;
  controller: ConversationController;
  account: AccountController;
  /** The user's saved expressions; null when no account backend is configured. */
  savedExpressions?: SavedExpressionsStore | null;
}

export function SettingsSheet({
  visible,
  onClose,
  controller,
  account,
  savedExpressions = null,
}: SettingsSheetProps) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  const insets = useSafeAreaInsets();

  // Every text field lives in the account section at the very end of the sheet, so
  // scrolling to the end keeps the focused field and its button above the keyboard.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const revealAccountForm = useCallback(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, []);
  useEffect(() => {
    if (!visible) return;
    const subscription = Keyboard.addListener("keyboardDidShow", revealAccountForm);
    return () => subscription.remove();
  }, [visible, revealAccountForm]);

  // "我的收藏" opens over the settings inside the same sheet; it starts closed each time
  const [savedPageOpen, setSavedPageOpen] = useState(false);
  useEffect(() => {
    if (!visible) setSavedPageOpen(false);
  }, [visible]);

  return (
    <SheetFrame visible={visible} onClose={onClose} topInset={insets.top}>
      <View
        style={[
          styles.header,
          {
            paddingLeft: spacing.xl + insets.left,
            paddingRight: spacing.xl + insets.right,
          },
        ]}
      >
        <Text accessibilityRole="header" style={styles.title}>
          設定
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="關閉設定"
          hitSlop={hitSlopFor(sizes.smallControl)}
          onPress={onClose}
          style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={CLOSE_ICON_SIZE} color={colors.inkPrimary} />
        </Pressable>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.content,
          {
            paddingLeft: spacing.xl + insets.left,
            paddingRight: spacing.xl + insets.right,
            paddingBottom: spacing.xxxl + insets.bottom,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
        // iOS moves the content above the keyboard itself, also inside a page sheet.
        automaticallyAdjustKeyboardInsets
      >
        <SectionHeading icon="speedometer-outline" title="AI 說話速度" />
        <SpeedPicker
          value={state.ttsSpeed}
          onChange={(speed) => {
            if (speed !== state.ttsSpeed) playHaptic("selectionChanged");
            controller.setTtsSpeed(speed);
          }}
        />

        <SectionHeading icon="volume-medium-outline" title="AI 聲音與口音" />
        <View accessibilityRole="radiogroup" style={styles.optionList}>
          {VOICE_OPTIONS.map((voice, index) => {
            const active =
              state.voiceId === voice.voiceId ||
              (state.voiceId === null && index === 0);
            return (
              <Pressable
                key={voice.voiceId}
                accessibilityRole="radio"
                accessibilityLabel={voice.label}
                aria-checked={active}
                onPress={() => {
                  if (!active) playHaptic("selectionChanged");
                  controller.setVoiceId(voice.voiceId);
                }}
                style={({ pressed }) => [
                  styles.option,
                  active && styles.optionActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.optionLabel, active && styles.optionLabelActive]}>
                  {voice.label}
                </Text>
                {active ? (
                  <Ionicons
                    name="checkmark"
                    size={CHECK_ICON_SIZE}
                    color={colors.brandPrimary}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        {/* The whole row is the switch, so the touch target is the full row height. */}
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel={state.chineseRescueLabel}
          aria-checked={state.chineseRescueEnabled}
          onPress={() => {
            playHaptic("selectionChanged");
            controller.setChineseRescueEnabled(!state.chineseRescueEnabled);
          }}
          style={({ pressed }) => [styles.card, styles.switchRow, pressed && styles.pressed]}
        >
          <View style={styles.switchCopy}>
            <Text style={styles.rowTitle}>{state.chineseRescueLabel}</Text>
          </View>
          <View
            style={styles.untouchable}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Switch
              value={state.chineseRescueEnabled}
              onValueChange={(enabled) => controller.setChineseRescueEnabled(enabled)}
              trackColor={{ false: colors.inkTertiary, true: colors.brandPrimary }}
              ios_backgroundColor={colors.inkTertiary}
              thumbColor={colors.onBrand}
              {...WEB_SWITCH_PROPS}
            />
          </View>
        </Pressable>

        {savedExpressions ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={SAVED_EXPRESSIONS_TITLE}
            onPress={() => {
              playHaptic("selectionChanged");
              setSavedPageOpen(true);
            }}
            style={({ pressed }) => [styles.card, styles.switchRow, pressed && styles.pressed]}
          >
            <Ionicons
              name="bookmark-outline"
              size={SECTION_ICON_SIZE}
              color={colors.accentWarmGold}
            />
            <Text style={[styles.rowTitle, styles.navRowTitle]}>
              {SAVED_EXPRESSIONS_TITLE}
            </Text>
            <Ionicons
              name="chevron-forward"
              size={SECTION_ICON_SIZE}
              color={colors.inkSecondary}
            />
          </Pressable>
        ) : null}

        <SectionHeading icon="person-circle-outline" title="帳號" />
        <AccountSection account={account} onFieldFocus={revealAccountForm} />
      </ScrollView>

      {savedPageOpen && savedExpressions ? (
        <SavedExpressionsPage
          store={savedExpressions}
          onBack={() => setSavedPageOpen(false)}
          onClose={onClose}
          insets={insets}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </SheetFrame>
  );
}

/**
 * Platform chrome around the sheet. iOS keeps its native page sheet. Android and web get
 * a sheet with rounded top corners under a scrim, since their Modal is a bare full screen.
 */
function SheetFrame({
  visible,
  onClose,
  topInset,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  topInset: number;
  children: ReactNode;
}) {
  if (Platform.OS === "ios") {
    return (
      <Modal
        visible={visible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={onClose}
      >
        <View style={styles.sheet}>{children}</View>
      </Modal>
    );
  }
  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior="padding"
        enabled={Platform.OS === "android"}
        style={[styles.backdrop, { paddingTop: topInset + spacing.md }]}
      >
        {/* Tapping the scrim closes the sheet; screen readers use the close button. */}
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View style={[styles.sheet, styles.sheetFloating]}>{children}</View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SectionHeading({ icon, title }: { icon: IoniconName; title: string }) {
  return (
    <View style={styles.sectionHeading}>
      <Ionicons name={icon} size={SECTION_ICON_SIZE} color={colors.brandPrimary} />
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {title}
      </Text>
    </View>
  );
}

/** react-native-web tints the "on" thumb with its own colour unless told otherwise. */
const WEB_SWITCH_PROPS: object =
  Platform.OS === "web" ? { activeThumbColor: colors.onBrand } : {};

function SpeedPicker({
  value,
  onChange,
}: {
  value: TtsSpeed;
  onChange: (speed: TtsSpeed) => void;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const segmentWidth = Math.max(
    0,
    (trackWidth - SEGMENT_TRACK_PADDING * 2) / TTS_SPEED_OPTIONS.length,
  );
  const selectedIndex = Math.max(0, TTS_SPEED_OPTIONS.indexOf(value));

  // The thumb moves, so it rides a spatial spring (skipped by the system under Reduce Motion).
  const thumbIndex = useSharedValue(selectedIndex);
  useEffect(() => {
    thumbIndex.value = withSpring(selectedIndex, springs.snappy);
  }, [selectedIndex, thumbIndex]);
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: thumbIndex.value * segmentWidth }],
  }));

  return (
    <View
      accessibilityRole="radiogroup"
      style={styles.segmented}
      onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
    >
      <Animated.View
        style={[styles.segmentThumb, { width: segmentWidth }, thumbStyle]}
      />
      {TTS_SPEED_OPTIONS.map((speed) => {
        const active = value === speed;
        return (
          <Pressable
            key={speed}
            accessibilityRole="radio"
            accessibilityLabel={`${speed.toFixed(1)} 倍速`}
            aria-checked={active}
            onPress={() => onChange(speed)}
            style={({ pressed }) => [styles.segment, pressed && styles.pressed]}
          >
            <Text style={[styles.segmentValue, active && styles.segmentValueActive]}>
              {formatSpeedLabel(speed)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function AccountSection({
  account,
  onFieldFocus,
}: {
  account: AccountController;
  /** A text field took focus; the sheet scrolls it clear of the keyboard. */
  onFieldFocus: () => void;
}) {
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
      <View style={[styles.card, styles.offlineCard]}>
        <Ionicons
          name="cloud-offline-outline"
          size={SECTION_ICON_SIZE}
          color={colors.inkSecondary}
        />
        <Text style={[styles.body, styles.offlineText]}>
          {state.notice ?? "目前離線使用"}
        </Text>
      </View>
    );
  }

  const isAnonymous = state.user?.isAnonymous !== false;

  return (
    <View style={[styles.card, styles.accountCard]}>
      <View style={styles.identity}>
        <Ionicons
          name="person-circle"
          size={IDENTITY_ICON_SIZE}
          color={colors.brandPrimary}
        />
        <Text style={styles.identityLabel}>{state.accountLabel}</Text>
      </View>

      {state.notice ? (
        <View style={styles.notice}>
          <Ionicons
            name="information-circle-outline"
            size={NOTICE_ICON_SIZE}
            color={colors.brandPrimary}
          />
          <Text style={styles.noticeText}>{state.notice}</Text>
        </View>
      ) : null}

      {state.upgradeStep === "awaitingVerification" ? (
        <>
          <Text style={styles.body}>驗證信已寄到 {state.pendingEmail}</Text>
          <Field
            accessibilityLabel="驗證碼"
            value={code}
            onChangeText={setCode}
            onFocus={onFieldFocus}
            placeholder="驗證碼"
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
          <Field
            accessibilityLabel="設定密碼"
            value={password}
            onChangeText={setPassword}
            onFocus={onFieldFocus}
            placeholder="設定密碼"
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
          <Field
            accessibilityLabel="Email"
            value={email}
            onChangeText={setEmail}
            onFocus={onFieldFocus}
            placeholder="Email"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {mode === "signIn" ? (
            <Field
              accessibilityLabel="密碼"
              value={password}
              onChangeText={setPassword}
              onFocus={onFieldFocus}
              placeholder="密碼"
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
          <Field
            accessibilityLabel="新密碼"
            value={password}
            onChangeText={setPassword}
            onFocus={onFieldFocus}
            placeholder="新密碼"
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

/**
 * Text field on a tonal surface; the placeholder keeps AA contrast, and focus shows as
 * a deeper tone instead of an outline.
 */
function Field({ onFocus, onBlur, ...props }: TextInputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={colors.inkSecondary}
      selectionColor={colors.brandPrimary}
      {...props}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={[styles.field, focused && styles.fieldFocused]}
    />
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
      accessibilityLabel={label}
      aria-disabled={disabled === true}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primaryButton,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Text style={styles.primaryButtonLabel}>{label}</Text>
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
      accessibilityLabel={label}
      aria-disabled={disabled === true}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.secondaryButton,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Text style={styles.secondaryButtonLabel}>{label}</Text>
    </Pressable>
  );
}

/** Keeps the sheet readable on tablets and in wide web previews. */
const SHEET_MAX_WIDTH = sizes.sheetMaxWidth;
const SEGMENT_TRACK_PADDING = spacing.xs;
/** Comfortable height for rows, fields and main buttons; never under the touch minimum. */
const CONTROL_HEIGHT = Math.max(48, sizes.minTouchTarget);
const CLOSE_ICON_SIZE = iconSizes.lg;
const CHECK_ICON_SIZE = iconSizes.lg;
const SECTION_ICON_SIZE = iconSizes.md;
const IDENTITY_ICON_SIZE = iconSizes.xxl;
const NOTICE_ICON_SIZE = iconSizes.sm;

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
    alignItems: "center",
  },
  sheet: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  sheetFloating: {
    width: "100%",
    maxWidth: SHEET_MAX_WIDTH,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: sizes.minTouchTarget,
    paddingTop: spacing.xl,
    paddingBottom: spacing.sm,
  },
  title: {
    ...typography.title,
    color: colors.inkPrimary,
  },
  closeButton: {
    width: sizes.smallControl,
    height: sizes.smallControl,
    borderRadius: radii.pill,
    backgroundColor: colors.containerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: opacities.pressed,
  },
  disabled: {
    opacity: opacities.disabled,
  },
  untouchable: {
    pointerEvents: "none",
  },
  content: {
    paddingTop: spacing.xs,
  },
  sectionHeading: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginTop: spacing.xxl,
    marginBottom: spacing.md,
  },
  sectionTitle: {
    ...typography.label,
    color: colors.inkPrimary,
  },
  segmented: {
    flexDirection: "row",
    backgroundColor: colors.containerHigh,
    borderRadius: radii.md,
    padding: SEGMENT_TRACK_PADDING,
  },
  segmentThumb: {
    position: "absolute",
    top: SEGMENT_TRACK_PADDING,
    bottom: SEGMENT_TRACK_PADDING,
    left: SEGMENT_TRACK_PADDING,
    borderRadius: radii.sm,
    backgroundColor: colors.containerLowest,
  },
  segment: {
    flex: 1,
    minHeight: CONTROL_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.sm,
  },
  segmentValue: {
    ...typography.label,
    fontVariant: ["tabular-nums"],
    color: colors.inkSecondary,
  },
  segmentValueActive: {
    color: colors.inkPrimary,
  },
  card: {
    backgroundColor: colors.containerLowest,
    borderRadius: radii.md,
  },
  optionList: {
    backgroundColor: colors.containerLowest,
    borderRadius: radii.md,
    padding: spacing.xs,
    gap: spacing.xxs,
  },
  option: {
    minHeight: CONTROL_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  optionActive: {
    backgroundColor: colors.brandSoft,
  },
  optionLabel: {
    ...typography.chineseBody,
    flex: 1,
    color: colors.inkPrimary,
  },
  optionLabelActive: {
    color: colors.brandPrimary,
    fontWeight: "600",
  },
  switchRow: {
    // Stands on its own without a section heading, so it brings its own top spacing.
    marginTop: spacing.xxl,
    minHeight: CONTROL_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  switchCopy: {
    flex: 1,
    gap: spacing.xxs,
  },
  rowTitle: {
    ...typography.chineseBody,
    color: colors.inkPrimary,
  },
  navRowTitle: {
    flex: 1,
  },
  accountCard: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  offlineCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    padding: spacing.lg,
  },
  offlineText: {
    flex: 1,
  },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  identityLabel: {
    ...typography.label,
    flex: 1,
    color: colors.inkPrimary,
  },
  notice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.brandSoft,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  noticeText: {
    ...typography.chineseSmall,
    flex: 1,
    color: colors.brandPrimary,
  },
  body: {
    ...typography.chineseBody,
    color: colors.inkSecondary,
  },
  field: {
    minHeight: CONTROL_HEIGHT,
    borderRadius: radii.md,
    backgroundColor: colors.containerLow,
    paddingHorizontal: spacing.lg,
    fontSize: typography.englishBody.fontSize,
    color: colors.inkPrimary,
  },
  fieldFocused: {
    backgroundColor: colors.containerHigh,
  },
  primaryButton: {
    minHeight: CONTROL_HEIGHT,
    borderRadius: radii.pill,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  primaryButtonLabel: {
    ...typography.label,
    color: colors.onBrand,
  },
  secondaryButton: {
    minHeight: sizes.minTouchTarget,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  secondaryButtonLabel: {
    ...typography.label,
    color: colors.brandPrimary,
  },
});
