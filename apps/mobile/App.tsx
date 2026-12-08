import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { ReduceMotion, ReducedMotionConfig } from "react-native-reanimated";
import {
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import { createAccountController } from "./src/auth/createAccountController";
import { createSupabaseAuthClient } from "./src/auth/supabaseAuthClient";
import { getSupabaseClient } from "./src/auth/supabaseClient";
import { createExpoClipPlayer } from "./src/collection/expoClipPlayer";
import { createSavedExpressionsStore } from "./src/collection/savedExpressionsStore";
import { createSupabaseSavedExpressionsClient } from "./src/collection/supabaseSavedExpressionsClient";
import { createNativeStreamingRecorder } from "./src/audio/pcmAudioRecorder";
import { createStreamingAudioPlayer } from "./src/audio/streamingAudioPlayer";
import { ConversationScreen } from "./src/screens/ConversationScreen";
import { createDisplayModeStore } from "./src/session/displayModeStore";
import {
  type ConversationController,
  createConversationController,
} from "./src/session/createConversationController";
import {
  createWebSocketGatewayTransport,
  resolveGatewayWsUrl,
} from "./src/transport/wsGatewayTransport";
import { playHaptic } from "./src/ui/haptics";
import { colors } from "./src/ui/theme";

/**
 * App root: creates the account and conversation controllers, connects them, and
 * provides gestures, safe-area insets and the system's Reduce Motion preference to
 * the conversation screen.
 */
export default function App() {
  const gatewayUrl = useMemo(() => {
    const manifestDebuggerHost = (
      Constants.manifest2 as
        | { extra?: { expoGo?: { debuggerHost?: string } } }
        | null
        | undefined
    )?.extra?.expoGo?.debuggerHost;
    const hostHint =
      Constants.expoConfig?.hostUri ??
      manifestDebuggerHost ??
      Constants.experienceUrl ??
      Constants.linkingUri ??
      null;
    return resolveGatewayWsUrl(hostHint);
  }, []);

  const controllerRef = useRef<ConversationController | null>(null);

  const displayModeStore = useMemo(
    () => createDisplayModeStore({ storage: AsyncStorage }),
    [],
  );
  // The screen waits for the remembered mode, so it never opens in the wrong one.
  const [displayModeReady, setDisplayModeReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void displayModeStore.load().finally(() => {
      if (!cancelled) setDisplayModeReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [displayModeStore]);

  const account = useMemo(
    () =>
      createAccountController({
        client: createSupabaseAuthClient(),
        onUserSwitched() {
          // A different user signed in or out: start clean so nothing from the previous
          // account stays on screen or keeps being recorded, then reconnect as them.
          void (async () => {
            const stored = await account.loadPreferences();
            const active = controllerRef.current;
            if (!active) return;
            active.applyStoredPreferences({ voiceId: null, ...stored });
            active.startFreshConversation();
          })();
        },
      }),
    [],
  );

  // "我的收藏" is read straight from Supabase under the user's own row-level security
  const savedExpressionsClient = useMemo(() => {
    const supabase = getSupabaseClient();
    return supabase ? createSupabaseSavedExpressionsClient(supabase) : null;
  }, []);
  const savedExpressions = useMemo(
    () =>
      savedExpressionsClient
        ? createSavedExpressionsStore({
            client: savedExpressionsClient,
            player: createExpoClipPlayer(),
          })
        : null,
    [savedExpressionsClient],
  );

  const controller = useMemo(
    () =>
      createConversationController({
        transport: createWebSocketGatewayTransport(gatewayUrl),
        recorder: createNativeStreamingRecorder(),
        player: createStreamingAudioPlayer(),
        getAccessToken: () => account.getAccessToken(),
        onHaptic: playHaptic,
        onPreferencesChanged(preferences) {
          void account.savePreferences(preferences);
        },
        // The gateway only adds to the collection; taking a sentence back is a direct delete
        ...(savedExpressionsClient
          ? { removeSavedExpression: (id: string) => savedExpressionsClient.remove(id) }
          : {}),
        onTurnTtfaMeasured({ turnId, ttfaMs }) {
          console.info(
            JSON.stringify({
              event: "turn.ttfa",
              turnId,
              ttfaMs,
              underOneSecond: ttfaMs < 1_000,
            }),
          );
        },
      }),
    [gatewayUrl, account, savedExpressionsClient],
  );

  useEffect(() => {
    controllerRef.current = controller;
    let cancelled = false;
    void (async () => {
      // Anonymous trial needs no registration: sign-in is restored or created silently
      await account.start();
      const stored = await account.loadPreferences();
      if (cancelled) return;
      if (stored) controller.applyStoredPreferences(stored);
      controller.connect();
    })();
    return () => {
      cancelled = true;
      controllerRef.current = null;
      void controller.dispose();
    };
  }, [controller, account]);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        {/* Movement follows the system's Reduce Motion setting everywhere. */}
        <ReducedMotionConfig mode={ReduceMotion.System} />
        {displayModeReady ? (
          <ConversationScreen
            controller={controller}
            account={account}
            displayModeStore={displayModeStore}
            gatewayUrl={gatewayUrl}
            savedExpressions={savedExpressions}
          />
        ) : null}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
});
