/**
 * Which page is on screen, from the scenario flow's state: the character list, a
 * character's setup, the custom character page, the brief, or the conversation.
 * No navigation library: the flow controller is the single source of the current page.
 */
import React, { useEffect, useState, useSyncExternalStore } from "react";
import { BackHandler, Platform } from "react-native";
import type { AccountController } from "../auth/createAccountController";
import type { ScenarioFlowController } from "../scenario/createScenarioFlowController";
import { talksAboutNotes } from "../scenario/selectionModel";
import type { ConversationController } from "../session/createConversationController";
import type { DisplayModeStore } from "../session/displayModeStore";
import type { SavedExpressionsStore } from "../collection/savedExpressionsStore";
import { CharacterListScreen } from "./CharacterListScreen";
import { CharacterSetupScreen } from "./CharacterSetupScreen";
import { ConversationScreen } from "./ConversationScreen";
import { CustomCharacterScreen } from "./CustomCharacterScreen";
import { ScenarioBriefScreen } from "./ScenarioBriefScreen";
import { SettingsSheet } from "./SettingsSheet";

export interface PracticeNavigatorProps {
  flow: ScenarioFlowController;
  controller: ConversationController;
  account: AccountController;
  displayModeStore: DisplayModeStore;
  gatewayUrl: string;
  /** "我的收藏"; null without an account backend. */
  savedExpressions?: SavedExpressionsStore | null;
}

export function PracticeNavigator({
  flow,
  controller,
  account,
  displayModeStore,
  gatewayUrl,
  savedExpressions = null,
}: PracticeNavigatorProps) {
  const state = useSyncExternalStore(flow.subscribe, flow.getState, flow.getState);
  const [settingsVisible, setSettingsVisible] = useState(false);

  // Android's back gesture steps back through the flow; on the list it leaves the app.
  useEffect(() => {
    // The web has no back button to listen to and warns when asked
    if (Platform.OS === "web") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => flow.back());
    return () => subscription.remove();
  }, [flow]);

  switch (state.screen) {
    case "conversation":
      if (state.conversation) {
        return (
          <ConversationScreen
            controller={controller}
            account={account}
            displayModeStore={displayModeStore}
            gatewayUrl={gatewayUrl}
            title={state.conversation.title}
            onExit={flow.backToCharacters}
            characterVoiceId={state.conversation.voiceId}
            savedExpressions={savedExpressions}
            notes={state.conversation.notes}
            endsWithDebrief={talksAboutNotes(state.conversation.personaId)}
          />
        );
      }
      break;
    case "setup":
      if (state.setup) return <CharacterSetupScreen flow={flow} setup={state.setup} />;
      break;
    case "custom":
      return <CustomCharacterScreen flow={flow} custom={state.custom} />;
    case "brief":
      if (state.brief) return <ScenarioBriefScreen flow={flow} brief={state.brief} />;
      break;
    case "characters":
      break;
  }

  return (
    <>
      <CharacterListScreen
        onOpenCharacter={flow.openCharacter}
        onOpenSettings={() => setSettingsVisible(true)}
      />
      <SettingsSheet
        visible={settingsVisible}
        onClose={() => setSettingsVisible(false)}
        controller={controller}
        account={account}
        savedExpressions={savedExpressions}
      />
    </>
  );
}
