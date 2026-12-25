/**
 * Everything before a conversation: the character list, the setup of the chosen
 * character, the custom character form and the brief card, up to the moment the
 * character starts talking. Shares the conversation's live session through a small
 * channel, and holds no React code so it can be tested in plain Node.
 */
import {
  personaCatalogEntry,
  type Accent,
  type CustomTrait,
  type Difficulty,
  type PersonaClientMessage,
  type PersonaGatewayEvent,
  type PersonaId,
  type SavedCustomCharacter,
  type ScenarioBrief,
  type ScenarioSelection,
  type Seniority,
  type TargetBand,
  type TrainingMode,
} from "@speechcoach/protocol";
import type { ConversationController } from "../session/createConversationController";
import {
  buildCustomSelection,
  buildSelection,
  canFinishJobSetup,
  customDraftFromFields,
  customDraftToFields,
  drawsRandomCharacter,
  emptyCustomDraft,
  initialSetupDraft,
  limitNotes,
  pickJobRole,
  toggleTrait,
  typeJobRole,
  upsertSavedCharacter,
  withShownLifeCharacter,
  type BuiltInPersonaId,
  type CustomCharacterDraft,
  type RememberedSetup,
  type ScenarioChoice,
  type SetupDraft,
} from "./selectionModel";

/** The conversation's live session, as far as picking a character needs it. */
export interface ScenarioChannel {
  /** False when there is no live session right now; the request is then kept for later. */
  send(message: PersonaClientMessage): boolean;
  subscribe(listener: (event: PersonaGatewayEvent) => void): () => void;
  isConnected(): boolean;
  /** Called whenever the connection may have changed; read `isConnected` to see. */
  subscribeConnection(listener: () => void): () => void;
  /** Ends the conversation on screen (stops audio, ignores replies still coming). */
  endConversation(): void;
}

export function scenarioChannelFor(controller: ConversationController): ScenarioChannel {
  return {
    send: (message) => controller.sendPersonaMessage(message),
    subscribe: (listener) => controller.subscribePersonaEvents(listener),
    isConnected: () => controller.getState().connectionStatus === "connected",
    subscribeConnection: (listener) => controller.subscribe(listener),
    endConversation: () => controller.endConversation(),
  };
}

export interface RememberedSetupSource {
  get(): RememberedSetup;
  setAccent(accent: Accent): void;
  setDifficulty(difficulty: Difficulty): void;
}

export type FlowScreen = "characters" | "setup" | "custom" | "brief" | "conversation";

export interface BriefViewState {
  personaId: PersonaId;
  /** `starting`: 開始 was pressed and the character is about to speak. */
  status: "preparing" | "ready" | "failed" | "starting";
  brief: ScenarioBrief | null;
  /** Shown as the title; the character's name once known. */
  title: string;
  /** Friendly message when preparing (status `failed`) or starting (status `ready`) failed. */
  failureMessage: string | null;
  /** Daily life offers 換一個. */
  canDrawAnother: boolean;
  /** Podcast coach: what will be discussed and the tidied notes, shown in place of `brief`. */
  material: { topicSummary: string; cleanedNotes: readonly string[] } | null;
}

export interface CustomCharacterViewState {
  mode: "form" | "describe";
  draft: CustomCharacterDraft;
  description: string;
  savedCharacters: readonly SavedCustomCharacter[];
  /** The saved character the form was filled from (or last saved as). */
  editingCharacterId: string | null;
  /** The form still matches that saved character exactly. */
  matchesSaved: boolean;
  isDrafting: boolean;
  isSaving: boolean;
  /** Friendly message after a failed draft or save. */
  notice: string | null;
}

export interface ConversationInfo {
  personaId: PersonaId;
  /** The character's name, shown in the top bar. */
  title: string;
  sessionId: string;
  voiceId: string;
  trainingMode: TrainingMode;
  /** Podcast coach: the notes to glance at; empty for everyone else. */
  notes: readonly string[];
}

export interface ScenarioFlowState {
  screen: FlowScreen;
  setup: SetupDraft | null;
  custom: CustomCharacterViewState;
  brief: BriefViewState | null;
  conversation: ConversationInfo | null;
}

export interface ScenarioFlowController {
  getState(): ScenarioFlowState;
  subscribe(listener: () => void): () => void;
  openCharacter(personaId: PersonaId): void;
  /** One step back; false on the character list, where there is nothing to go back to. */
  back(): boolean;
  /** Back to the character list from anywhere, ending a conversation in progress. */
  backToCharacters(): void;
  /** Starts over on the character list and forgets the custom characters (another user). */
  reset(): void;

  setDifficulty(difficulty: Difficulty): void;
  setTargetBand(band: TargetBand): void;
  setAccent(accent: Accent): void;
  pickJobRole(role: string): void;
  typeJobRole(text: string): void;
  setSeniority(seniority: Seniority): void;
  setJobDescription(text: string): void;
  finishJobSetup(): void;
  setCustomScenarioText(text: string): void;
  setRawNotes(text: string): void;
  /** Podcast coach: prepares the discussion from the notes. */
  submitNotes(): void;
  /** Prepares a brief for one of the character's scenario types. */
  chooseScenario(scenarioId: string): void;
  /** Prepares a brief for the scenario the user typed. */
  submitOwnScenario(): void;
  /** Daily life: draws a character and prepares its brief. */
  drawLifeCharacter(): void;

  retryPrepare(): void;
  /** Daily life 換一個: another character, never one already shown this time. */
  drawAnother(): void;
  /** 開始: the character takes over and speaks first. */
  begin(): void;

  setCustomMode(mode: "form" | "describe"): void;
  updateCustomDraft(patch: Partial<Omit<CustomCharacterDraft, "traits">>): void;
  toggleCustomTrait(trait: CustomTrait): void;
  setCustomDescription(text: string): void;
  /** Turns the description into the form's fields for the user to check. */
  draftFromDescription(): void;
  saveCustomCharacter(): void;
  pickSavedCharacter(characterId: string): void;
  /** Clears the form for a new custom character. */
  startNewCustomCharacter(): void;
  prepareCustomCharacter(): void;

  dispose(): void;
}

export interface CreateScenarioFlowControllerOptions {
  channel: ScenarioChannel;
  preferences: RememberedSetupSource;
  /** Defaults to `setTimeout`; returns a function that cancels the timer. */
  scheduleTimer?: (callback: () => void, delayMs: number) => () => void;
}

/** Longest wait for any answer before the user is offered to try again. */
export const REQUEST_TIMEOUT_MS = 45_000;
export const UNREACHABLE_MESSAGE = "目前連不上練習夥伴，請再試一次。";

type RequestKind = "prepare" | "begin" | "draft" | "save" | "list";

interface PendingRequest {
  requestId: string;
  message: PersonaClientMessage;
  sent: boolean;
  cancelTimer: () => void;
}

export function createScenarioFlowController(
  options: CreateScenarioFlowControllerOptions,
): ScenarioFlowController {
  const { channel, preferences, scheduleTimer = scheduleWithSetTimeout } = options;

  const blankCustom = (): CustomCharacterViewState => ({
    mode: "form",
    draft: emptyCustomDraft(preferences.get()),
    description: "",
    savedCharacters: [],
    editingCharacterId: null,
    matchesSaved: false,
    isDrafting: false,
    isSaving: false,
    notice: null,
  });

  let state: ScenarioFlowState = {
    screen: "characters",
    setup: null,
    custom: blankCustom(),
    brief: null,
    conversation: null,
  };
  const listeners = new Set<() => void>();

  /** What the brief on screen was prepared from; kept out of the view state. */
  let briefContext: {
    selection: ScenarioSelection;
    briefId: string | null;
    lifeCharacterId: string | null;
    shownLifeCharacterIds: string[];
  } | null = null;

  const pending = new Map<RequestKind, PendingRequest>();
  let requestCounter = 0;
  let wasConnected = channel.isConnected();

  const update = (patch: Partial<ScenarioFlowState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const updateCustom = (patch: Partial<CustomCharacterViewState>) =>
    update({ custom: { ...state.custom, ...patch } });
  const updateBrief = (patch: Partial<BriefViewState>) => {
    if (!state.brief) return;
    update({ brief: { ...state.brief, ...patch } });
  };
  const updateSetup = (change: (draft: SetupDraft) => SetupDraft) => {
    if (!state.setup) return;
    update({ setup: change(state.setup) });
  };

  // -------------------------------------------------------------------------
  // Requests: one of each kind at a time; a newer one replaces an older one.
  // -------------------------------------------------------------------------

  const forget = (kind: RequestKind) => {
    const entry = pending.get(kind);
    if (!entry) return;
    entry.cancelTimer();
    pending.delete(kind);
  };

  /** True (and the request is done) when `requestId` is the one still awaited. */
  const settle = (kind: RequestKind, requestId: string): boolean => {
    const entry = pending.get(kind);
    if (!entry || entry.requestId !== requestId) return false;
    forget(kind);
    return true;
  };

  const request = (
    kind: RequestKind,
    build: (requestId: string) => PersonaClientMessage,
  ) => {
    forget(kind);
    requestCounter += 1;
    const requestId = `${kind}-${requestCounter}`;
    const message = build(requestId);
    const entry: PendingRequest = {
      requestId,
      message,
      sent: false,
      cancelTimer: () => {},
    };
    pending.set(kind, entry);
    entry.cancelTimer = scheduleTimer(() => {
      if (settle(kind, requestId)) fail(kind, UNREACHABLE_MESSAGE);
    }, REQUEST_TIMEOUT_MS);
    entry.sent = channel.send(message);
  };

  const fail = (kind: RequestKind, message: string) => {
    switch (kind) {
      case "prepare":
        updateBrief({ status: "failed", failureMessage: message });
        break;
      case "begin":
        updateBrief({ status: "ready", failureMessage: message });
        break;
      case "draft":
        updateCustom({ isDrafting: false, notice: message });
        break;
      case "save":
        updateCustom({ isSaving: false, notice: message });
        break;
      case "list":
        // The saved characters are simply not shown; they are asked for again later
        break;
    }
  };

  const handleConnectionChange = () => {
    const connected = channel.isConnected();
    if (connected === wasConnected) return;
    wasConnected = connected;
    if (connected) {
      for (const entry of pending.values()) {
        if (!entry.sent) entry.sent = channel.send(entry.message);
      }
      if (state.screen === "custom" && !pending.has("list")) requestCharacterList();
      return;
    }
    // The session that was asked is gone, so its answers will never come
    for (const [kind, entry] of [...pending.entries()]) {
      if (!entry.sent) continue;
      forget(kind);
      fail(kind, UNREACHABLE_MESSAGE);
    }
  };

  const requestCharacterList = () => {
    request("list", (requestId) => ({ type: "character.list", requestId }));
  };

  // -------------------------------------------------------------------------
  // Brief
  // -------------------------------------------------------------------------

  const fallbackTitle = (personaId: PersonaId): string => {
    const entry = personaCatalogEntry(personaId);
    return entry.characterName || entry.label;
  };

  const prepare = (selection: ScenarioSelection, shownLifeCharacterIds: string[]) => {
    briefContext = { selection, briefId: null, lifeCharacterId: null, shownLifeCharacterIds };
    update({
      screen: "brief",
      brief: {
        personaId: selection.personaId,
        status: "preparing",
        brief: null,
        title: fallbackTitle(selection.personaId),
        failureMessage: null,
        canDrawAnother: drawsRandomCharacter(selection.personaId),
        material: null,
      },
    });
    request("prepare", (requestId) => ({ type: "scenario.prepare", requestId, selection }));
  };

  const prepareFromSetup = (choice: ScenarioChoice) => {
    if (!state.setup) return;
    const selection = buildSelection(state.setup, choice);
    if (selection) prepare(selection, []);
  };

  const leaveBrief = () => {
    forget("prepare");
    forget("begin");
    briefContext = null;
    const personaId = state.brief?.personaId;
    update({ screen: personaId === "custom" ? "custom" : "setup", brief: null });
  };

  const leaveConversation = () => {
    forget("prepare");
    forget("begin");
    briefContext = null;
    if (state.screen === "conversation") channel.endConversation();
    update({ screen: "characters", setup: null, brief: null, conversation: null });
  };

  // -------------------------------------------------------------------------
  // Gateway answers
  // -------------------------------------------------------------------------

  const handleEvent = (event: PersonaGatewayEvent) => {
    switch (event.type) {
      case "scenario.brief": {
        if (!settle("prepare", event.requestId) || !briefContext) return;
        briefContext = {
          ...briefContext,
          briefId: event.briefId,
          lifeCharacterId: event.lifeCharacterId ?? null,
        };
        updateBrief({
          status: "ready",
          brief: event.brief,
          title: event.characterName.trim() || state.brief?.title || "",
          material:
            event.topicSummary !== undefined
              ? { topicSummary: event.topicSummary, cleanedNotes: event.cleanedNotes ?? [] }
              : null,
          failureMessage: null,
        });
        return;
      }
      case "scenario.failed": {
        if (settle("prepare", event.requestId)) fail("prepare", event.message);
        else if (settle("begin", event.requestId)) fail("begin", event.message);
        return;
      }
      case "scenario.started": {
        const brief = state.brief;
        if (!settle("begin", event.requestId) || !brief) {
          // Started after the user had already left the brief: nobody is listening
          channel.endConversation();
          return;
        }
        briefContext = null;
        update({
          screen: "conversation",
          brief: null,
          conversation: {
            personaId: brief.personaId,
            title: brief.title,
            sessionId: event.sessionId,
            voiceId: event.voiceId,
            trainingMode: event.trainingMode,
            notes: brief.material?.cleanedNotes ?? [],
          },
        });
        return;
      }
      case "character.drafted": {
        if (!settle("draft", event.requestId)) return;
        updateCustom({
          mode: "form",
          draft: customDraftFromFields(event.fields),
          editingCharacterId: null,
          matchesSaved: false,
          isDrafting: false,
          notice: null,
        });
        return;
      }
      case "character.saved": {
        if (!settle("save", event.requestId)) return;
        updateCustom({
          savedCharacters: upsertSavedCharacter(state.custom.savedCharacters, event.character),
          draft: customDraftFromFields(event.character.fields),
          editingCharacterId: event.character.characterId,
          matchesSaved: true,
          isSaving: false,
          notice: null,
        });
        return;
      }
      case "character.listed": {
        if (!settle("list", event.requestId)) return;
        updateCustom({ savedCharacters: event.characters });
        return;
      }
      case "character.failed": {
        for (const kind of ["draft", "save", "list"] as const) {
          if (settle(kind, event.requestId)) {
            fail(kind, event.message);
            return;
          }
        }
        return;
      }
    }
  };

  const unsubscribeEvents = channel.subscribe(handleEvent);
  const unsubscribeConnection = channel.subscribeConnection(handleConnectionChange);

  const changeCustomDraft = (draft: CustomCharacterDraft) =>
    updateCustom({ draft, matchesSaved: false, notice: null });

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    openCharacter(personaId) {
      if (state.screen !== "characters") return;
      if (personaId === "custom") {
        update({ screen: "custom", custom: { ...state.custom, notice: null } });
        requestCharacterList();
        return;
      }
      update({
        screen: "setup",
        setup: initialSetupDraft(personaId as BuiltInPersonaId, preferences.get()),
      });
    },

    back() {
      switch (state.screen) {
        case "characters":
          return false;
        case "setup": {
          const setup = state.setup;
          if (setup && setup.step === "options" && personaCatalogEntry(setup.personaId).needsJobSetup) {
            update({ setup: { ...setup, step: "job" } });
          } else {
            update({ screen: "characters", setup: null });
          }
          return true;
        }
        case "custom":
          forget("draft");
          forget("save");
          updateCustom({ isDrafting: false, isSaving: false, notice: null });
          update({ screen: "characters" });
          return true;
        case "brief":
          leaveBrief();
          return true;
        case "conversation":
          leaveConversation();
          return true;
      }
    },

    backToCharacters() {
      if (state.screen === "characters") return;
      if (state.screen === "custom") {
        forget("draft");
        forget("save");
        updateCustom({ isDrafting: false, isSaving: false, notice: null });
      }
      leaveConversation();
    },

    reset() {
      for (const kind of [...pending.keys()]) forget(kind);
      briefContext = null;
      if (state.screen === "conversation") channel.endConversation();
      update({
        screen: "characters",
        setup: null,
        custom: blankCustom(),
        brief: null,
        conversation: null,
      });
    },

    setDifficulty(difficulty) {
      preferences.setDifficulty(difficulty);
      updateSetup((draft) => ({ ...draft, difficulty }));
    },

    setTargetBand(targetBand) {
      updateSetup((draft) => ({ ...draft, targetBand }));
    },

    setAccent(accent) {
      preferences.setAccent(accent);
      updateSetup((draft) => ({ ...draft, accent }));
    },

    pickJobRole(role) {
      updateSetup((draft) => ({ ...draft, job: pickJobRole(draft.job, role) }));
    },

    typeJobRole(text) {
      updateSetup((draft) => ({ ...draft, job: typeJobRole(draft.job, text) }));
    },

    setSeniority(seniority) {
      updateSetup((draft) => ({ ...draft, job: { ...draft.job, seniority } }));
    },

    setJobDescription(jobDescription) {
      updateSetup((draft) => ({ ...draft, job: { ...draft.job, jobDescription } }));
    },

    finishJobSetup() {
      updateSetup((draft) =>
        draft.step === "job" && canFinishJobSetup(draft.job) ? { ...draft, step: "options" } : draft,
      );
    },

    setCustomScenarioText(customScenarioText) {
      updateSetup((draft) => ({ ...draft, customScenarioText }));
    },

    setRawNotes(text) {
      updateSetup((draft) => ({ ...draft, rawNotes: limitNotes(text) }));
    },

    submitNotes() {
      if (state.screen !== "setup") return;
      prepareFromSetup({ kind: "notes" });
    },

    chooseScenario(scenarioId) {
      if (state.screen !== "setup") return;
      prepareFromSetup({ kind: "prepared", scenarioId });
    },

    submitOwnScenario() {
      if (state.screen !== "setup") return;
      prepareFromSetup({ kind: "ownText" });
    },

    drawLifeCharacter() {
      if (state.screen !== "setup") return;
      prepareFromSetup({ kind: "random" });
    },

    retryPrepare() {
      if (state.screen !== "brief" || !briefContext || state.brief?.status !== "failed") return;
      prepare(briefContext.selection, briefContext.shownLifeCharacterIds);
    },

    drawAnother() {
      const brief = state.brief;
      if (
        state.screen !== "brief" ||
        !brief ||
        !brief.canDrawAnother ||
        !briefContext ||
        (brief.status !== "ready" && brief.status !== "failed")
      ) {
        return;
      }
      const shown = withShownLifeCharacter(
        briefContext.shownLifeCharacterIds,
        briefContext.lifeCharacterId,
      );
      const selection: ScenarioSelection = { ...briefContext.selection };
      if (shown.length > 0) selection.excludeLifeCharacterIds = shown;
      prepare(selection, shown);
    },

    begin() {
      const brief = state.brief;
      const briefId = briefContext?.briefId;
      if (state.screen !== "brief" || brief?.status !== "ready" || !briefId) return;
      updateBrief({ status: "starting", failureMessage: null });
      request("begin", (requestId) => ({ type: "scenario.begin", requestId, briefId }));
    },

    setCustomMode(mode) {
      if (state.custom.mode === mode) return;
      updateCustom({ mode, notice: null });
    },

    updateCustomDraft(patch) {
      if (patch.accent) preferences.setAccent(patch.accent);
      if (patch.difficulty) preferences.setDifficulty(patch.difficulty);
      changeCustomDraft({ ...state.custom.draft, ...patch });
    },

    toggleCustomTrait(trait) {
      const current = state.custom.draft.traits;
      const traits = toggleTrait(current, trait);
      // A fourth trait is not taken: nothing changes
      if (traits.join() === current.join()) return;
      changeCustomDraft({ ...state.custom.draft, traits });
    },

    setCustomDescription(description) {
      updateCustom({ description });
    },

    draftFromDescription() {
      const description = state.custom.description.trim();
      if (state.screen !== "custom" || description.length === 0 || state.custom.isDrafting) return;
      updateCustom({ isDrafting: true, notice: null });
      request("draft", (requestId) => ({ type: "character.draft", requestId, description }));
    },

    saveCustomCharacter() {
      const fields = customDraftToFields(state.custom.draft);
      if (state.screen !== "custom" || !fields || state.custom.isSaving) return;
      const characterId = state.custom.editingCharacterId;
      updateCustom({ isSaving: true, notice: null });
      request("save", (requestId) => ({
        type: "character.save",
        requestId,
        fields,
        ...(characterId !== null ? { characterId } : {}),
      }));
    },

    pickSavedCharacter(characterId) {
      const saved = state.custom.savedCharacters.find((item) => item.characterId === characterId);
      if (!saved) return;
      updateCustom({
        mode: "form",
        draft: customDraftFromFields(saved.fields),
        editingCharacterId: characterId,
        matchesSaved: true,
        notice: null,
      });
    },

    startNewCustomCharacter() {
      updateCustom({
        mode: "form",
        draft: emptyCustomDraft(preferences.get()),
        description: "",
        editingCharacterId: null,
        matchesSaved: false,
        notice: null,
      });
    },

    prepareCustomCharacter() {
      if (state.screen !== "custom") return;
      const custom = state.custom;
      const selection = buildCustomSelection(
        custom.draft,
        custom.matchesSaved ? custom.editingCharacterId : null,
      );
      if (selection) prepare(selection, []);
    },

    dispose() {
      for (const kind of [...pending.keys()]) forget(kind);
      unsubscribeEvents();
      unsubscribeConnection();
      listeners.clear();
    },
  };
}

function scheduleWithSetTimeout(callback: () => void, delayMs: number): () => void {
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
}
