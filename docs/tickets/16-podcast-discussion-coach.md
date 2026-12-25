# 16: Podcast & Material Discussion Coach (Notes-Driven Guided Speaking)

**Status:** done in code, pending rollout and a device check (typecheck, unit tests, a browser walkthrough with a scripted microphone, and live-LLM prompt spot-checks pass; the migration is not applied to the live Supabase project, the gateway is not deployed, and live STT / TTS and the iPhone app have not been tried)  
**Blocked by:** `04-bubble-assist-saved-expressions.md`, `06-scenarios-custom-roleplay.md`  
**Target Modules:** `packages/protocol`, `apps/gateway`, `apps/mobile`, `supabase/migrations`  
**Addendum:** Section 7 adds the Brainstorm side chat and the structured Speaking Outline. It extends Sections 2–6 and overrides none of them.  
**Section 7 revisions (2026-12-25):** (1) the Brainstorm is built around lens guidance; (2) the Brainstorm moved out of the main conversation into a separate side chat run by its own AI, which replaces the earlier automatic opening phase. Both are implemented. The side chat was checked with recorded speech through live speech recognition and a live model (`gpt-oss-20b`), and its screen in a desktop browser; a person speaking into the microphone and the iPhone app have not been tried.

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

## 7. Addendum: Brainstorm Side Chat & Structured Speaking Outline

This section is additive. Every locked decision, non-goal, prompt rule, and acceptance criterion in Sections 2–6 stays in force. Where this section is silent, the earlier sections apply.

### 7.1 Goal

Learners often arrive with scattered notes and no formed opinion, or run out of things to say halfway through, so the discussion produces loose fragments rather than a point of view. Two additions close that gap:

1. **Brainstorm side chat:** at any moment the user can step out of the main discussion into a separate chat dedicated to generating ideas. A second AI, the **brainstorm partner**, runs it. It has read the notes and the main conversation so far, helps the user choose a **lens** on the topic (for example political, economic, or philosophical), surfaces angles the user would not have thought of, and helps them find what they actually think. The main discussion is left exactly where it was and resumes when the user comes back.
2. **Speaking Outline at session end:** the user leaves with their own ideas organized as **main point → reasons → examples → conclusion**, instead of scattered words.

The structure belongs to the **output**, not to the conversation. Neither AI walks the user through the four parts in order or names them aloud.

### 7.2 Additional Product Decisions

| Dimension | Decision |
| :--- | :--- |
| **Where the Brainstorm lives** | In a **side chat that branches off the main conversation**, not inside it. The main conversation has no brainstorm phase: it runs exactly as Section 3, step 4 describes, from the coach's opening question onward. |
| **Who runs it** | A **separate AI, the brainstorm partner**, with its own system prompt and its own message history. It is not the coach persona and the coach never speaks in the side chat. |
| **What the partner knows** | `topicSummary`, `cleanedNotes`, the prepared lenses, the **main conversation transcript up to the moment the side chat is opened**, and the side chat's own earlier turns. The main transcript is re-read every time the side chat is opened, so the partner is always current. |
| **Entry** | User-initiated only, from a single **「腦力激盪」** button on the conversation screen. Available for the whole session, including before the user's first turn. It never opens automatically and adds no toggle at entry. |
| **Effect on the main conversation** | None. The main conversation is turn-based, so it simply waits. Side-chat turns are never added to the main transcript, do not advance the coach's turn rhythm, and do not count toward the 40-turn soft limit. Coming back shows the main conversation exactly as the user left it. |
| **One side chat per session** | The side chat keeps its history for the session. Opening it again continues the same thread with the main transcript refreshed. |
| **Length** | Target **3–5 minutes per visit**, soft, shown by a subtle timer. No hard cutoff and no automatic return. Time spent there counts toward the 30-minute soft limit. |
| **Partner behavior** | **Lens-led idea generation.** The partner hints at a few distinct perspectives on the topic, including at least one the user is unlikely to have considered, lets the user pick or bring their own, and helps them reach a point of view through it. No fixed order, no template, no checklist of parts to fill. |
| **Lenses** | Topic-specific, not a fixed list. Example for *AI cyber attacks*: political (who is responsible, how states respond), economic (who pays, who profits), philosophical (can we trust systems we cannot inspect). The partner offers perspectives to look through, never a position to hold. |
| **No-pressure zone** | Nothing the user says in the side chat is corrected, and nothing from it is used for the debrief's phrasing upgrades. Fragments, single words, and Chinese are welcome. |
| **What carries back** | On return, a short private summary of the user's ideas from the side chat (lens chosen, stance, reasons, examples) is added to the coach's `<turn_state>` so the coach can pick up the thread with a relevant question. The coach does not quote the side chat or announce that it has seen it. |
| **Session-end output** | The Coach Debrief Card gains a **Speaking Outline** block above the existing strength and upgrades. The existing strength and upgrades are unchanged. |
| **Ownership of ideas** | The outline contains only what the user actually said, in the main conversation, the 2-minute takeaway, or the side chat. The AI organizes and lightly cleans the wording; it never adds arguments, reasons, or examples of its own. |
| **Outline language** | English, in plain natural phrasing the user could say out loud, consistent with Section 4.1. |

### 7.3 User Flow Additions

These slot into the Section 3 flow without replacing any step.

- **Step 4 (Guided Discussion):** unchanged. The coach opens with one open-ended question anchored in the notes and the discussion proceeds as specified. A **「腦力激盪」** button is available on the conversation screen throughout.
- **Opening the side chat:** tapping the button opens the side chat over the conversation. The brainstorm partner speaks first: one short line that picks up where the main conversation is (or, if the user has not spoken yet, the topic from the notes), then a hint at two or three lenses in a single sentence and one question asking which the user wants to look through. Hold/tap speech, Chinese Rescue, and bubble assist work the same way there.
- **Inside the side chat:** the user develops ideas through the chosen lens. If they run dry, stay generic, or ask for ideas, the partner hints at a fresh lens. The user can switch lenses or combine two at any time.
- **Returning:** the user closes the side chat whenever they like. The main conversation is exactly where they left it: the coach's last question is still waiting and the coach says nothing new until the user speaks. When the user seems to have a clear point, the partner may say so in one sentence and suggest taking it back to the discussion, but it never closes the side chat itself.
- **Reopening:** tapping the button again continues the same side chat. The partner has re-read the main conversation and picks up from what was said since.
- **Step 4, after returning:** the four guidance levers in Section 4.3 also serve the outline: asking for a concrete example and raising a counterargument are how missing reasons and examples get filled in naturally. The coach can build on the ideas summary carried back from the side chat.
- **Step 5 (wrap-up choice):** unchanged. The optional 2-minute takeaway remains unscripted. The side chat is not available during the takeaway turn, and the outline is not shown before or during it.
- **Step 6 (Coach Debrief Card):** shows the Speaking Outline first, then the strength, then the upgrades.

### 7.4 Brainstorm Partner Rules (extends Section 4)

The brainstorm partner has its own prompt. It shares the coach's voice and register rules from Section 4.1 and the same turn discipline: 2–3 sentence replies, exactly one question per turn, zero correction, no empty flattery, plain natural English. It does not use the four guidance levers in Section 4.3, which belong to the coach.

**Use of context**

- **Read before speaking.** The partner's first line on each visit reflects where the main conversation actually is: the question the coach last asked, the point the user was making, or where they got stuck. It does not restart the topic from zero.
- **Help with the live question.** If the user stepped out because they did not know how to answer the coach, the partner helps them find something to say about that question, not a different one.
- **Do not replay the main conversation.** One short line of pickup is enough. No summaries of what was said.
- **Stay in its lane.** The partner does not answer the coach's question for the user, does not role-play the coach, and does not comment on the user's English.

**Lens guidance (the core of the Brainstorm)**

- **Open with lenses.** The partner's first turn hints at two or three lenses and asks the user to choose. Each lens is a short phrase plus the question it raises, all inside one sentence, so the turn still fits the 2–3 sentence limit and ends in exactly one question.
- **Make the lenses specific to the topic.** Derive them from `topicSummary`, `cleanedNotes`, and what has been discussed. Draw on families such as political, economic, philosophical or ethical, technological, social or cultural, historical, legal, psychological, personal or everyday, and stakeholder views (company, government, ordinary user, attacker and defender). Pick the few that open the most interesting questions for this topic rather than cycling a fixed list.
- **Include one the user would not think of.** At least one hinted lens should be clearly outside what the notes and the main conversation already cover.
- **Spread them out.** The lenses in one turn should differ in kind. Do not offer three variations of the same angle.
- **Hint, do not lecture.** A lens is a doorway question, not an explanation of the field. The partner never gives a mini-lecture on the politics or economics of the topic.
- **The user's own lens wins.** If the user brings an angle of their own, the partner goes with it and does not steer back to its suggestions.
- **Offer a new lens when it helps.** When the user stalls, gives very short answers, stays generic, or asks for ideas, hint at one or two lenses not used yet. Track which have been offered so none is repeated, across visits as well.
- **Allow switching and combining.** The user may drop a lens or connect two. Connecting two lenses often produces the strongest main point, so the partner may ask how they relate.

**General brainstorm rules**

- **Angle first, position second.** Start from which lens interests the user, then ask what they see through it.
- **Accept fragments.** Half-formed ideas, single words, and Chinese turns are valid brainstorm input. The partner reflects the idea back in one clean sentence and builds on it.
- **Diverge, then narrow.** Early turns open up angles. Later turns help the user settle on the one idea they care about most.
- **Do not supply the opinion.** The partner supplies perspectives and questions. The stance must come from the user.
- **Do not impose structure aloud.** No "first give me your main point, then two reasons". This restates the Section 4.1 ban on robotic templates.
- **Do not evaluate ideas.** No ranking the user's ideas or chosen lens as good or weak.
- **Keep the register plain.** Lens names are said in everyday words, consistent with Section 4.1 (for example "the money side of it" is as acceptable as "the economic angle").

**Suggesting a return.** The partner suggests going back to the discussion, once and in one sentence, when either of these is true. It is a suggestion only, and the user decides.

1. The user has stated a clear stance plus at least one reason for it.
2. About 5 minutes have passed in this visit and the user has at least one idea to develop.

### 7.5 Speaking Outline Specification (extends Section 4.4)

Generated in the same session-end debrief call defined in Section 4.4, from the main conversation transcript, the 2-minute takeaway if completed, and the user's own turns in the Brainstorm side chat. It adds no extra LLM call on the critical path.

- `mainPoint`: one sentence stating the user's overall position.
- `reasons`: 1–3 items, each one sentence.
- `examples`: 0–3 items, each tied to something concrete the user mentioned.
- `conclusion`: one sentence. It may be empty if the user never landed one.

Rules:

- **Grounded only.** Every line must trace back to something the user said. Lines spoken by the coach or the brainstorm partner, including the lenses the partner hinted at, are never outline content unless the user took them up in their own words. If the user gave no example, `examples` is an empty array. Never pad and never invent.
- **Latest view wins.** If the user changed their mind during the session, the outline reflects where they ended up.
- **Speakable wording.** Each line is cleaned to how a clear speaker would say it, keeping the user's own idea and key words. It is not rewritten into essay prose.
- **Omit when there is too little.** If the session is too short to yield a main point, the `outline` field is omitted and the card shows only the strength and upgrades as before.
- The existing `strength` and `upgrades` rules are unchanged, and upgrades are still chosen from the user's original phrasing, not from the cleaned outline and never from the side chat.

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
- Add client messages:
  - `{ type: "brainstorm.open"; requestId: string }` opens or reopens the side chat.
  - `{ type: "brainstorm.close"; requestId: string }` returns to the main conversation.
- Add gateway events:
  - `{ type: "brainstorm.opened"; requestId: string; startedAt: string; openingTurnId: string }`, followed by the partner's opening line through the standard `assistant.*` stream.
  - `{ type: "brainstorm.closed"; requestId: string }`
  - `{ type: "brainstorm.failed"; requestId: string; message: string }`
- Route turns by thread. The existing `turn.*`, `transcript.*`, `assistant.*`, and `assist.*` messages gain an optional `thread?: "main" | "brainstorm"` field. Omitted means `"main"`, so every other persona and existing client is unaffected.
- `session.phase` with `"brainstorm" | "discussion"`, introduced by the first version of this section, is superseded by the events above. The main conversation is always in discussion, so the event is no longer emitted for `podcast_coach` and can be removed once the client stops reading it.

**`apps/gateway`**

- **Two conversations per session.** A `podcast_coach` session holds the main conversation (coach prompt, main history) and a lazily created brainstorm thread (partner prompt, its own history). They never share a message list.
- `src/scenarios/conversationPrompt.ts`: add a brainstorm partner prompt builder implementing Section 7.4. Its context block contains `topicSummary`, `cleanedNotes`, the lenses, the main transcript snapshot taken at `brainstorm.open`, and the lenses already offered. The coach prompt builder no longer has a brainstorm mode.
- Brainstorm thread state: visit start time, lenses offered, lens or lenses chosen, and a short running list of the user's ideas (stance, reasons, examples).
- `src/gatewayServer.ts`:
  - `brainstorm.open`: allowed at any time in a `podcast_coach` session except during the `summary` phase and while a main-thread turn is in flight. Snapshot the main transcript, create or resume the thread, emit `brainstorm.opened`, and stream the partner's opening line.
  - Turns tagged `thread: "brainstorm"` run through the same STT, LLM, and TTS pipeline against the brainstorm thread. They are not appended to the main history, do not touch the coach's `<turn_state>` note coverage, and do not count toward the 40-turn soft limit.
  - `brainstorm.close`: write the ideas summary into the coach's `<turn_state>` as private context and emit `brainstorm.closed`. No coach reply is generated on close.
  - Abuse guardrail: the brainstorm thread has its own gentle cap of 30 turns per session, and its time counts toward the existing 30-minute soft limit.
- `scenario.prepare`: the strict JSON for `podcast_coach` additionally returns `lenses`, 4–6 topic-specific items, each with a short plain-English `label` and one `hint` question, with at least one lens outside what the notes cover. The list stays gateway-internal as prompt context and is not added to the `scenario.brief` payload. `openingQuestion` stays as Section 5.2 defines it. `mock` fixtures include lenses and a scripted partner.
- Debrief generator: extend the strict JSON output with the optional `outline` object under the Section 7.5 rules. It receives the user's side-chat turns as a separate, labelled input used for the outline only. The per-session cache and the `mock` fixtures include it.
- Voice: the partner uses a different TTS voice from the coach in the same accent, so the two are easy to tell apart by ear.

**`apps/mobile`**

- `src/screens/ConversationScreen.tsx`: add one **「腦力激盪」** button for `podcast_coach` sessions. It is hidden during the 2-minute summary phase. No subtitle or helper text.
- **New side-chat surface** (`src/ui/conversation/BrainstormSheet.tsx` or a screen pushed over the conversation): its own message list, the same hold/tap talk control, Chinese Rescue toggle and bubble assist, a subtle elapsed timer in the style of the 2-minute summary (`00:00 / 05:00`, no hard cutoff), and a single **「回到討論」** action. Titled **「腦力激盪」** with no subtitle. It looks clearly different from the main conversation so the user always knows which chat they are in.
- Closing the side chat restores the main conversation with its scroll position and messages untouched. Reopening shows the earlier side-chat messages.
- The 「今日筆記」 drawer stays available in both places.
- Coach Debrief Card: add the outline block at the top, titled **「我的觀點」**, with four plain labels: **主要論點**, **理由**, **例子**, **結論**. Rows with no content are hidden. No extra description text.

**`supabase/migrations`**

- No schema change. The outline is stored inside the existing nullable `debrief_json` column. The side chat is kept in memory for the session and is not persisted or shown in history in v1.

### 7.7 Additional Non-Goals

- No forced structure during the conversation and no on-screen form the user must fill in.
- No scoring or grading of the outline.
- No AI-written model answer. The outline is the user's own thinking, organized.
- No automatic brainstorm phase in the main conversation and no entry toggle. The side chat opens only when the user asks for it.
- No correction, debrief upgrades, or saved expressions sourced from the side chat.
- No more than one side chat per session, and no branching from an earlier point in the conversation.
- No coach and partner speaking in the same chat.
- No on-screen lens picker or lens chips in v1. Lenses are offered by the partner in conversation.
- No fixed universal lens list and no requirement that the user cover more than one lens.
- No history view of past side chats in v1.

### 7.8 Additional Acceptance Criteria

- [x] `packages/protocol`: `SpeakingOutline` and optional `SessionDebrief.outline` are exported; debriefs without `outline` still validate.
- [x] `packages/protocol`: `brainstorm.open`, `brainstorm.close`, `brainstorm.opened`, `brainstorm.closed`, `brainstorm.failed`, and the optional `thread` field are exported; messages without `thread` behave as before.
- [x] `apps/gateway`: a `podcast_coach` main conversation starts directly with the coach's opening question and has no brainstorm phase.
- [x] `apps/gateway`: opening the side chat mid-discussion and returning leaves the main history, the coach's note coverage, and the main turn count byte-for-byte unchanged, and generates no coach reply.
- [x] `apps/gateway`: the brainstorm partner runs on its own prompt and history, and its first line reflects the latest main-conversation turns present at open time (verified with a transcript that changes between two visits).
- [x] `apps/gateway`: `scenario.prepare` returns 4–6 topic-specific `lenses` for `podcast_coach` in both `live` and `mock` modes, with at least one outside the user's notes.
- [x] `apps/gateway`: the partner opens by hinting at two or three distinct lenses and asking the user to choose, within 2–3 sentences and one question; when the user stalls or asks for ideas it hints at a lens not offered before; when the user brings their own angle it follows it (verified by prompt eval or manual spot-check).
- [x] `apps/gateway`: the partner never dictates a structure, never supplies the user's opinion, never corrects English, and only suggests returning, never closes the side chat itself.
- [x] `apps/gateway`: after `brainstorm.close`, the coach's next reply can build on the user's side-chat ideas without quoting or mentioning the side chat.
- [x] `apps/gateway`: the debrief returns an `outline` whose every line is traceable to the user's own words in the main conversation, the takeaway, or the side chat, leaves `examples` empty when none were given, omits `outline` when there is too little, and never draws `upgrades` from the side chat, in both `live` and `mock` modes.
- [x] `apps/mobile`: the 「腦力激盪」 button opens the side chat at any point outside the 2-minute summary, 「回到討論」 restores the main conversation untouched, and reopening shows the earlier side-chat messages.
- [x] `apps/mobile`: the Debrief Card shows 「我的觀點」 above the existing strength and upgrades with empty rows hidden.
- [ ] (all but the live end-to-end run on a device) All Section 6 criteria and verification commands still pass.
