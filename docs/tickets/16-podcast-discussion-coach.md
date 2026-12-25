# 16: Podcast & Material Discussion Coach (Notes-Driven Guided Speaking)

**Status:** done in code, pending rollout and a device check (typecheck, unit tests, a browser walkthrough with a scripted microphone, and live-LLM prompt spot-checks pass; the migration is not applied to the live Supabase project, the gateway is not deployed, and live STT / TTS and the iPhone app have not been tried)  
**Blocked by:** `04-bubble-assist-saved-expressions.md`, `06-scenarios-custom-roleplay.md`  
**Target Modules:** `packages/protocol`, `apps/gateway`, `apps/mobile`, `supabase/migrations`  
**Addendum:** Section 7 adds the opening Brainstorm phase and the structured Speaking Outline. It extends Sections 2–6 and overrides none of them.  
**Section 7 revision (2026-12-25):** the Brainstorm is redesigned around lens guidance (Sections 7.1–7.4, 7.6–7.8). The code still implements the earlier reaction-style opener, so the lens criteria in Section 7.8 are open.

---

## 1. Problem Statement & Product Goal

Learners who practice English speaking by listening to a podcast, taking rough notes, and discussing the episode with real-time voice AIs (such as Gemini Live) run into two major failure modes:

1. **Aggressive turn-taking interruptions:** Voice Activity Detection (VAD) cuts the speaker off whenever they pause 1–2 seconds to think, breaking concentration and flow.
2. **Unnatural coaching behavior:** Generic prompts either lecture with overly stiff, textbook-like phrasing or interrupt every single turn with micro-corrections instead of guiding a real conversation.

**SpeechCoach already solves turn-taking natively** through its turn-based gesture architecture (hold-to-talk and tap-to-start/stop). This feature brings the complete **Podcast → Raw Notes → Guided Discussion → Optional 2-Minute Takeaway → Coach Debrief** workflow directly into SpeechCoach as a first-class practice mode.

---

## 2. Locked Product Decisions

| Dimension | Decision |
| :--- | :--- |
| **Product Placement** | Integrate into the existing character/scenario selector (`PERSONA_CATALOG` / `CharacterListScreen`) as a new built-in mode: **Podcast / Material Discussion (`podcast_coach`)**, reusing the existing turn-based voice pipeline, Chinese Rescue, bubble rewrite/translation, and Saved Expressions (`我的收藏`). |
| **Material Input UX** | **Single-box raw notes paste** (supports pasting messy notes, episode title, topic, and vocab fragments together). `scenario.prepare` uses the gateway LLM to infer the topic, lightly normalize minor grammar/collocation slips (e.g., `unbeknownst` → `unbeknownst to [someone]`, `finding bug` → `finding bugs`), and return a clean 3-second preview brief before starting. |
| **Coach Persona** | **Single fixed human speaking coach** (`trainingMode: "coach"`). Uses calm, plain, clear, natural professional English—never stiff corporate jargon, never robotic textbook phrasing, and no extra mode toggle at entry. |
| **Role of Notes** | **Context fuel for intelligent guidance, NOT a vocabulary checklist.** Notes are tucked in a quiet collapsible drawer at the top of the conversation screen. The coach uses them to ask sharp, relevant follow-up questions—never quizzing or grading whether the user checked off every word. |
| **Feedback Loop** | **Fluency-first during conversation (zero mid-turn correction):** coach focuses on smart questioning + subtle **recasting** inside natural replies; on-demand bubble assist (`assist.request`) remains available. **Delayed debrief on session end:** generates a compact **Coach Debrief Card** with **1 clarity/expression strength** + **up to 2 highest-ROI phrasing upgrades** (original → cleaner natural version + brief Traditional Chinese note, with audio audition and one-tap save to `我的收藏`). |
| **Session Scope & Limits** | Relax soft limit to **30 minutes** (non-blocking) for deep discussion. Before finishing, offer an optional **2-minute unscripted takeaway** turn (coach listens silently without interrupting), then transition into the Coach Debrief Card. |

### Explicit Non-Goals
- **No forced vocabulary scoring / check-off gamification** during the live discussion.
- **No external URL scraping / podcast RSS / YouTube transcript fetching** in v1 (paste-only keeps input fast and maintenance-free).
- **No built-in Shadowing audio player** (users continue using Apple Podcasts' built-in transcripts for shadowing).
- **No multi-register persona selector** inside this mode (single natural coach voice/tone keeps entry friction minimal).

---

## 3. End-to-End User Flow

1. **Entry (`CharacterListScreen`):** User selects the **Podcast／素材討論** card from the character/scenario list.
2. **Input (`CharacterSetupScreen`):**
   - Single multiline text box with a one-tap **"貼上剪貼簿"** (Paste) action and accent picker (`us` / `uk`).
   - User pastes raw notes (e.g., episode title, topic, loose words/phrases, thoughts) and taps **Next**.
3. **Prepare & 3-Second Preview (`ScenarioBriefScreen` via `scenario.prepare`):**
   - Gateway cleans and structures the raw notes into:
     - `topicSummary`: 1–2 sentence summary of what will be discussed.
     - `cleanedNotes`: deduplicated, lightly normalized reference list (e.g., fixing missing prepositions/plurals without altering user intent).
     - `brief`: standard 4-field `ScenarioBrief` (Traditional Chinese) for UI consistency.
   - User glances at the preview and taps **Start** (`scenario.begin`).
4. **Guided Discussion (`ConversationScreen`):**
   - Coach opens with one simple, open-ended question anchored in the user's notes.
   - A compact collapsible **"今日筆記"** (Today's Notes) bar sits at the top for silent reference.
   - Existing hold/tap turn-based speech, Chinese Rescue toggle, and tap-bubble translation/rewrite work identically.
5. **Wrap-Up Choice (Top-Right "結束" Button):**
   - Tapping End presents two clear actions:
     1. **先做 2 分鐘脫稿總結** (Recommended): Enters a single uninterrupted summary turn where the coach prompts *"Go ahead—give me your 2-minute takeaway on today's episode,"* stays silent until the user finishes, and includes the summary in the debrief.
     2. **直接看教練覆盤**: Skips the summary and generates the debrief immediately.
6. **Coach Debrief Card (Post-Session Sheet/Screen):**
   - Shows:
     - **1 Strength:** One concrete thing the user expressed clearly.
     - **Up to 2 Upgrades:** Exact user phrasing → more natural, crisp phrasing + 1-line Traditional Chinese note.
     - Each upgrade has **試聽** (audition via TTS) and **收藏** (saves via existing `expression.save` flow).

---

## 4. Coaching Pedagogy & Prompt Specification

The gateway prompt for `podcast_coach` (in `apps/gateway/src/scenarios/conversationPrompt.ts`) must enforce real executive/ESL speaking-coach behavior rather than generic chatbot banter:

### 4.1 Voice & Register
- Speak in **plain, clear, natural human English**—like an attentive, articulate 1-on-1 speaking coach.
- Avoid overly sophisticated vocabulary, academic lecturing, robotic templates (e.g., *"First, state your headline then two reasons"*), and empty flattery (*"That's a fascinating insight!"*).
- Keep every reply to **2–3 concise sentences** so the learner holds **~70% of the talking time**.

### 4.2 Three-Beat Turn Rhythm
1. **Acknowledge:** Briefly pick up the core thread of what the user just said (1 short sentence).
2. **Stealth Recast (only when helpful):** If the user made a minor grammar/collocation slip, naturally echo the cleaner phrasing inside your acknowledgement without calling attention to the error.
3. **One High-Leverage Question:** Ask **exactly one** follow-up question that pushes clarity or depth. Never stack multiple questions in one turn.

### 4.3 Four Intelligent Guidance Levers
The coach dynamically selects the most useful next move based on the user's previous turn and `<turn_state>`:
1. **Ask for a concrete example** when the user's point stays abstract (*"Can you picture a real company where that would actually play out?"*).
2. **Introduce a gentle counterargument** when the user explores only one side (*"What would a skeptic say to that?"*).
3. **Pivot naturally using untouched note cues** once a thread wraps up—weaving an unexplored concept from `cleanedNotes` into a fresh question (never *"Now try using the word X in a sentence"*).
4. **Offer a light two-option scaffold** if the user gives a very short or hesitant turn (*"Do you think that's mostly a tech problem, or a human incentives problem?"*).

### 4.4 Delayed Debrief Generation Rules
- Run once at session end on a non-critical-path LLM call using the full conversation transcript (plus the 2-minute summary if completed).
- Output strict JSON:
  - `strength`: 1 specific, grounded observation in Traditional Chinese (referencing what the user actually explained well).
  - `upgrades`: 0–2 items (never pad with trivial nitpicks if the session was short). Focus strictly on **high-ROI slips**: overly casual/vague phrasing, broken collocations, or unclear structure—especially from the 2-minute takeaway if present.
  - Each upgrade must sound like **how a clear native speaker actually talks**, not a stiff written essay.

---

## 5. Architecture & Module Changes

### 5.1 `packages/protocol`
- **`src/personas.ts`**:
  - Add `"podcast_coach"` to `PERSONA_IDS`.
  - Update `trainingModeOf(personaId)` to return `"coach"` for both `"ielts_coach"` and `"podcast_coach"`.
  - Add `podcast_coach` entry to `PERSONA_CATALOG` (label: `"Podcast 討論教練"`, characterName: `""` or fixed coach name, `trainingMode: "coach"`, `scenarios: []`, `needsJobSetup: false`).
  - Extend `ScenarioSelection` with optional `rawNotes?: string` (required when `personaId === "podcast_coach"`, validated max length e.g. 4,000 chars).
  - Extend `scenario.brief` event payload with optional `topicSummary?: string` and `cleanedNotes?: string[]`.
- **`src/index.ts`**:
  - Add client messages:
    - `{ type: "session.summary_start"; requestId: string }` — signals that the next user turn is the 2-minute unscripted takeaway.
    - `{ type: "session.debrief.request"; requestId: string }` — requests the end-of-session Coach Debrief Card.
    - `{ type: "debrief.audition"; requestId: string; upgradeIndex: number }` — streams TTS audio for a debrief upgrade sentence (or reuse existing audio audition pattern).
  - Add gateway events:
    - `{ type: "session.summary_ready"; requestId: string; promptTurnId: string }` — followed by the coach's 1-sentence summary invitation via standard `assistant.*` stream.
    - `{ type: "session.debrief.ready"; requestId: string; debrief: SessionDebrief }`
    - `{ type: "session.debrief.failed"; requestId: string; message: string }`
  - Define `SessionDebrief` & `DebriefUpgrade` types:
    ```ts
    export interface DebriefUpgrade {
      original: string;
      upgraded: string;
      chineseNote: string;
      register: ExpressionRegister;
    }

    export interface SessionDebrief {
      strength: string;
      upgrades: DebriefUpgrade[];
    }
    ```

### 5.2 `apps/gateway`
- **`src/scenarios/briefGeneration.ts` & `src/scenarios/scenarioService.ts`**:
  - Support `personaId === "podcast_coach"` in `scenario.prepare`:
    - Sanitize `rawNotes` through `src/scenarios/safety.ts`.
    - Prompt LLM to return strict JSON containing `topicSummary`, `cleanedNotes` (up to 15 concise normalized items), `brief` (4 Traditional Chinese fields), and `openingQuestion`.
    - Provide deterministic `mock` mode fixtures so local/offline development works without live API keys.
- **`src/scenarios/conversationPrompt.ts`**:
  - Add `podcast_coach` system prompt builder implementing Section 4 (3-beat rhythm, stealth recasting, 4 guidance levers, natural plain English).
  - Maintain lightweight `<turn_state>` tracking of which `cleanedNotes` themes have already been touched in conversation so the coach naturally pivots to fresh angles without repeating itself.
- **`src/gatewayServer.ts`**:
  - Relax `session.soft_limit` for `podcast_coach` sessions to **30 minutes / 40 turns** (gentle, non-blocking).
  - Handle `session.summary_start`: switch session state into `summary` phase so the next user turn is treated as an uninterrupted takeaway (skip normal follow-up questioning after `turn.stop` and immediately signal readiness for debrief or auto-trigger debrief).
  - Handle `session.debrief.request`: run non-critical-path LLM debrief generator, cache result in-memory for the session (preventing duplicate LLM spend on retries), and optionally persist to Supabase if configured.
  - Handle `debrief.audition`: synthesize upgrade sentence with the active session voice and stream audio chunks cleanly.
  - Ensure saving a debrief upgrade reuses existing `expression.save` and `tts-audio/<user_id>/saved/<expression_id>.wav` caching without modification.

### 5.3 `apps/mobile`
- **`src/screens/CharacterListScreen.tsx`**: Render the new `podcast_coach` entry from `PERSONA_CATALOG`.
- **`src/screens/CharacterSetupScreen.tsx`**: When `personaId === "podcast_coach"`, render the streamlined single-box raw notes input (multiline TextInput, one-tap clipboard paste button, character counter, `us`/`uk` accent selector).
- **`src/screens/ScenarioBriefScreen.tsx`**: Display `topicSummary`, the normalized `cleanedNotes` chip/list preview, and a prominent Start CTA.
- **`src/screens/ConversationScreen.tsx`**:
  - Add a minimal collapsible **"今日筆記"** drawer at the top when `cleanedNotes.length > 0`.
  - When in the optional 2-minute summary phase, display a subtle non-intrusive elapsed timer (`00:00 / 02:00`, no hard cutoff) so the user can pace their takeaway comfortably.
  - Update the End button flow to offer **"先做 2 分鐘總結"** vs. **"直接看覆盤"** (for `podcast_coach` sessions with ≥ 1 user turn).
- **New Component (`src/ui/CoachDebriefSheet.tsx` or `src/screens/CoachDebriefScreen.tsx`)**:
  - Clean, scannable debrief card displaying `strength` + up to 2 `upgrades`, each with **試聽** (audition) and **收藏** (`expression.save`) buttons, plus a Done CTA returning to the character list.

### 5.4 `supabase/migrations`
- Add a migration if `scenarios` seed rows validate `persona_id` via check constraint or seed list, and add an optional nullable `debrief_json jsonb` column on `sessions` (with explicit `grant` to `service_role`) so debrief cards persist across history views. Preserve full graceful degradation when Supabase env vars are unset.

---

## 6. Acceptance Criteria & Verification Checklist

- [x] `packages/protocol`: `podcast_coach` added to `PERSONA_IDS` and `PERSONA_CATALOG`; `ScenarioSelection`, `scenario.brief`, `session.summary_start`, `session.debrief.*`, and `debrief.audition` types exported cleanly.
- [x] `apps/gateway`: `scenario.prepare` cleans messy raw notes (fixing minor collocation/plural slips like `unbeknownst` → `unbeknownst to [someone]` and `finding bug` → `finding bugs`) and outputs `topicSummary` + `cleanedNotes` + `brief` in both `live` and `mock` modes.
- [x] `apps/gateway`: `podcast_coach` system prompt enforces 2–3 sentence turns, plain natural English, stealth recasting, single follow-up questions, and natural angle pivoting from `cleanedNotes` without vocabulary quizzing.
- [x] `apps/gateway`: Soft limit relaxed to 30 minutes / 40 turns for `podcast_coach` sessions without breaking existing 15-turn / 12-minute defaults for other personas.
- [x] `apps/gateway`: Optional 2-minute summary mode accepts an uninterrupted long user turn and feeds it into `session.debrief.request`; debrief returns 1 grounded strength + 0–2 natural high-ROI upgrades and caches per session.
- [ ] (mock mode verified in a browser with a stand-in microphone; live mode on a device not yet tried) `apps/mobile`: Full happy path works end-to-end in `mock` and `live` modes: Select Podcast Coach → Paste raw notes → 3s preview → Discuss with collapsible notes drawer → Optional 2-min summary → Debrief Card with audio audition and save to `我的收藏`.
- [x] Verification commands pass with zero errors:
  - `npm run typecheck`
  - `npm test`
  - Prompt eval / manual spot-check verifying zero robotic jargon, zero mid-turn lecturing, and accurate debrief JSON schema compliance.

---

## 7. Addendum: Opening Brainstorm & Structured Speaking Outline

This section is additive. Every locked decision, non-goal, prompt rule, and acceptance criterion in Sections 2–6 stays in force. Where this section is silent, the earlier sections apply.

### 7.1 Goal

Learners often arrive with scattered notes and no formed opinion, so the discussion produces loose fragments rather than a point of view. Two additions close that gap:

1. **Opening Brainstorm (3–5 minutes):** the first stretch of the conversation is spent helping the user choose a **lens** on the topic (for example political, economic, or philosophical) and find what they actually think through it, before the deeper discussion starts. The coach's main job here is to surface angles the user would not have thought of on their own.
2. **Speaking Outline at session end:** the user leaves with their own ideas organized as **main point → reasons → examples → conclusion**, instead of scattered words.

The structure belongs to the **output**, not to the conversation. The coach never walks the user through the four parts in order and never names them aloud.

### 7.2 Additional Product Decisions

| Dimension | Decision |
| :--- | :--- |
| **Placement in the session** | The Brainstorm is the opening phase of the existing Guided Discussion (Section 3, step 4). It is not a separate screen and adds no toggle at entry. The coach's opening question from Section 3 becomes the first brainstorm question. |
| **Length** | Target **3–5 minutes**, soft. It counts toward the 30-minute soft limit. No hard cutoff and no interruption of a user turn. |
| **Coach behavior** | **Lens-led idea generation.** The coach hints at a few distinct perspectives on the topic, including at least one the user is unlikely to have considered, lets the user pick or bring their own, and then helps them reach a point of view through it. No fixed order, no template, no checklist of parts to fill. |
| **Lenses** | Topic-specific, not a fixed list. Example for *AI cyber attacks*: political (who is responsible, how states respond), economic (who pays, who profits), philosophical (can we trust systems we cannot inspect). The coach offers perspectives to look through, never a position to hold. |
| **Session-end output** | The Coach Debrief Card gains a **Speaking Outline** block above the existing strength and upgrades. The existing strength and upgrades are unchanged. |
| **Ownership of ideas** | The outline contains only what the user actually said. The coach organizes and lightly cleans the wording; it never adds arguments, reasons, or examples of its own. |
| **Outline language** | English, in plain natural phrasing the user could say out loud, consistent with Section 4.1. |

### 7.3 User Flow Additions

These slot into the Section 3 flow without replacing any step.

- **Step 4, opening (Brainstorm):** the coach's first turn names the topic from the notes, hints at two or three lenses in a single sentence, and asks which one the user wants to look through (or whether they have their own). It asks for a choice of angle, not a position. Over the next few turns the coach helps the user develop a point of view through that lens. Hold/tap speech, Chinese Rescue, and bubble assist work as usual.
- **Step 4, during the Brainstorm:** if the user runs dry, stays generic, or asks for ideas, the coach hints at a fresh lens. The user can switch lenses or combine two at any time.
- **Step 4, transition:** once the user has a stance worth developing, the coach moves into the deeper discussion in one natural sentence inside its normal reply. There is no announcement screen and no modal.
- **Step 4, discussion:** unchanged. The four guidance levers in Section 4.3 now also serve the outline: asking for a concrete example and raising a counterargument are how missing reasons and examples get filled in naturally.
- **Step 5 (wrap-up choice):** unchanged. The optional 2-minute takeaway remains unscripted. The outline is not shown before or during it.
- **Step 6 (Coach Debrief Card):** shows the Speaking Outline first, then the strength, then the upgrades.

### 7.4 Brainstorm Coaching Rules (extends Section 4)

All of Section 4 applies during the Brainstorm: 2–3 sentence replies, exactly one question per turn, stealth recasting only, zero mid-turn correction, no empty flattery, plain natural English.

Additional rules for the brainstorm phase:

**Lens guidance (the core of the Brainstorm)**

- **Open with lenses.** The first coach turn hints at two or three lenses and asks the user to choose. Each lens is a short phrase plus the question it raises, all inside one sentence, so the turn still fits the 2–3 sentence limit and ends in exactly one question.
- **Make the lenses specific to the topic.** Derive them from `topicSummary` and `cleanedNotes`. Draw on families such as political, economic, philosophical or ethical, technological, social or cultural, historical, legal, psychological, personal or everyday, and stakeholder views (company, government, ordinary user, attacker and defender). Pick the few that open the most interesting questions for this topic rather than cycling a fixed list.
- **Include one the user would not think of.** At least one hinted lens should be clearly outside what the notes already cover.
- **Spread them out.** The lenses in one turn should differ in kind. Do not offer three variations of the same angle.
- **Hint, do not lecture.** A lens is a doorway question, not an explanation of the field. The coach never gives a mini-lecture on the politics or economics of the topic.
- **The user's own lens wins.** If the user brings an angle of their own, the coach goes with it and does not steer back to its suggestions.
- **Offer a new lens when it helps.** When the user stalls, gives very short answers, stays generic, or asks for ideas, hint at one or two lenses not used yet. Track which have been offered so none is repeated.
- **Allow switching and combining.** The user may drop a lens or connect two. Connecting two lenses often produces the strongest main point, so the coach may ask how they relate.

**General brainstorm rules**

- **Angle first, position second.** Start from which lens interests the user, then ask what they see through it.
- **Accept fragments.** Half-formed ideas, single words, and Chinese Rescue turns are valid brainstorm input. The coach reflects the idea back in one clean sentence and builds on it.
- **Diverge, then narrow.** Early turns open up angles. Later turns help the user settle on the one idea they care about most.
- **Do not supply the opinion.** The coach supplies perspectives and questions. The stance must come from the user.
- **Do not impose structure aloud.** No "first give me your main point, then two reasons". This restates the Section 4.1 ban on robotic templates.
- **Do not evaluate ideas.** No ranking the user's ideas or chosen lens as good or weak during the Brainstorm.
- **Keep the register plain.** Lens names are said in everyday words, consistent with Section 4.1 (for example "the money side of it" is as acceptable as "the economic angle").

**Transition conditions.** The gateway moves the session from `brainstorm` to `discussion` at a turn boundary when any of these is true:

1. The user has stated a clear stance plus at least one reason for it.
2. About 3 minutes have elapsed and the user has at least one idea to develop.
3. 5 minutes have elapsed.

If the user opens the session with an already formed stance, condition 1 is met early and the Brainstorm can be as short as one or two turns.

### 7.5 Speaking Outline Specification (extends Section 4.4)

Generated in the same session-end debrief call defined in Section 4.4, from the full transcript (including the Brainstorm and the 2-minute takeaway if completed). It adds no extra LLM call on the critical path.

- `mainPoint`: one sentence stating the user's overall position.
- `reasons`: 1–3 items, each one sentence.
- `examples`: 0–3 items, each tied to something concrete the user mentioned.
- `conclusion`: one sentence. It may be empty if the user never landed one.

Rules:

- **Grounded only.** Every line must trace back to something the user said. If the user gave no example, `examples` is an empty array. Never pad and never invent.
- **Latest view wins.** If the user changed their mind during the session, the outline reflects where they ended up.
- **Speakable wording.** Each line is cleaned to how a clear speaker would say it, keeping the user's own idea and key words. It is not rewritten into essay prose.
- **Omit when there is too little.** If the session is too short to yield a main point, the `outline` field is omitted and the card shows only the strength and upgrades as before.
- The existing `strength` and `upgrades` rules are unchanged, and upgrades are still chosen from the user's original phrasing, not from the cleaned outline.

### 7.6 Architecture Additions (extends Section 5)

**`packages/protocol`**

- Add the outline type and an optional field on `SessionDebrief`. Existing fields are untouched, so existing clients and stored debriefs remain valid.
  ```ts
  export interface SpeakingOutline {
    mainPoint: string;
    reasons: string[];
    examples: string[];
    conclusion: string;
  }

  export interface SessionDebrief {
    strength: string;
    upgrades: DebriefUpgrade[];
    outline?: SpeakingOutline;
  }
  ```
- Add one gateway event so the client knows the current phase: `{ type: "session.phase"; phase: "brainstorm" | "discussion" }`. It is emitted when a `podcast_coach` session begins and again on the transition. No new client message is needed.

**`apps/gateway`**

- `src/scenarios/conversationPrompt.ts`: the `podcast_coach` prompt builder takes the current phase and appends the Section 7.4 rules while the phase is `brainstorm`.
- `<turn_state>` additionally tracks the phase, the brainstorm start time, the lenses already offered, the lens or lenses the user chose, and a short running list of the user's ideas so far (stance, reasons, examples). The same state drives the transition conditions and lets the discussion phase target what is still missing.
- `src/gatewayServer.ts`: `podcast_coach` sessions start in the `brainstorm` phase, evaluate the Section 7.4 transition conditions after each completed user turn, and emit `session.phase`. The existing `summary` phase and soft limits are unchanged.
- Debrief generator: extend the strict JSON output with the optional `outline` object under the Section 7.5 rules. The per-session cache and the `mock` fixtures include it.
- `scenario.prepare`: the strict JSON for `podcast_coach` additionally returns `lenses`, 4–6 topic-specific items, each with a short plain-English `label` and one `hint` question, with at least one lens outside what the notes cover. The list stays gateway-internal as prompt context and is not added to the `scenario.brief` payload. `openingQuestion` is written as the lens-choice opener described in Section 7.3. `mock` fixtures include lenses.

**`apps/mobile`**

- `src/screens/ConversationScreen.tsx`: while the phase is `brainstorm`, show a small **「腦力激盪」** label with the same subtle elapsed timer style used for the 2-minute summary (`00:00 / 05:00`, no hard cutoff). The label disappears on transition. No subtitle or helper text.
- Coach Debrief Card: add the outline block at the top, titled **「我的觀點」**, with four plain labels: **主要論點**, **理由**, **例子**, **結論**. Rows with no content are hidden. No extra description text.

**`supabase/migrations`**

- No schema change. The outline is stored inside the existing nullable `debrief_json` column.

### 7.7 Additional Non-Goals

- No forced structure during the conversation and no on-screen form the user must fill in.
- No scoring or grading of the outline.
- No coach-written model answer. The outline is the user's own thinking, organized.
- No separate brainstorm screen, entry toggle, or skip dialog.
- No on-screen lens picker or lens chips in v1. Lenses are offered by the coach in conversation.
- No fixed universal lens list and no requirement that the user cover more than one lens.

### 7.8 Additional Acceptance Criteria

- [x] `packages/protocol`: `SpeakingOutline`, optional `SessionDebrief.outline`, and the `session.phase` event are exported; debriefs without `outline` still validate.
- [x] `apps/gateway`: a `podcast_coach` session starts in `brainstorm` and moves to `discussion` under the Section 7.4 conditions without cutting off a user turn.
- [ ] `apps/gateway`: `scenario.prepare` returns 4–6 topic-specific `lenses` for `podcast_coach` in both `live` and `mock` modes, with at least one outside the user's notes.
- [ ] `apps/gateway`: the brainstorm opens by hinting at two or three distinct lenses anchored in the notes and asking the user to choose, within 2–3 sentences and one question.
- [ ] `apps/gateway`: when the user stalls or asks for ideas during the Brainstorm, the coach hints at a lens not offered before; when the user brings their own angle, the coach follows it (verified by prompt eval or manual spot-check).
- [x] `apps/gateway`: during the Brainstorm the coach keeps to 2–3 sentences and one question per turn, never dictates a structure, and never supplies the user's opinion (verified by prompt eval or manual spot-check).
- [x] `apps/gateway`: the debrief returns an `outline` whose every line is traceable to the transcript, leaves `examples` empty when none were given, and omits `outline` for sessions too short to have a main point, in both `live` and `mock` modes.
- [x] `apps/mobile`: the 「腦力激盪」 label and timer appear only during the brainstorm phase, and the Debrief Card shows 「我的觀點」 above the existing strength and upgrades with empty rows hidden.
- [ ] (all but the live end-to-end run on a device) All Section 6 criteria and verification commands still pass.
