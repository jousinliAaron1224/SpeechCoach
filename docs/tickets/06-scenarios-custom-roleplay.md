# 06: 角色選擇（取代自由對話）、前情提要與自訂角色

**What to build:** 取消「自由對話」，所有練習改從選角色開始。使用者從 6 位內建角色（同事、雅思口說教練、主管、海外客戶、面試官、隨機生活角色）中選一位，設定難度與美式／英式口音，再從 4 個準備好的情境類型中選一個或自行輸入情境；生活角色則是點進去隨機遇到一位，可換一個。開始前顯示 AI 生成的前情提要。使用者也能用選項或一段話建立自訂角色並重複使用。人設、情境與 persona JSON 詳見 `docs/personas/`。

**Blocked by:** 02: 帳號登入、匿名試用、音訊快取與成本預留 Schema

**Status:** ready-for-agent（優先順序：02、04 之後，05 之前）

- [ ] 移除對話畫面的「自由對話」入口與標題，App 進入對話前一律經過角色列表
- [x] 建立 `scenarios` 資料表（含 RLS，支援系統內建角色情境與個人自訂私有角色；欄位含 `persona_id`、`is_custom`、對話人數模式 `solo` / `group`、角色設定陣列 `participants[]`、雙方目標、阻力觸發條件 `friction_triggers` 與自然收尾條件），並把 `docs/personas/` 的 6 位內建角色與各自情境類型匯入為種子資料
- [ ] 角色列表畫面：6 位內建角色＋最後一格「自訂角色」；點角色後選難度（溫和／一般／難搞；雅思教練為目標分數 5.5／6.5／7+）、口音（美式／英式，記住上次選擇）與 4 個情境類型或自行輸入；介面除欄位名稱與選項外不放說明文字或副標
- [ ] 面試官在選情境前多一步職缺設定：職位（常見職位或自行輸入）、年資、選填職缺內容（JD）
  - [x] 閘道：`scenario.prepare` 要求 `jobSetup`，職位、年資與 JD 寫入面試官 Prompt（App 設定畫面待做）
- [ ] 生活角色：點進去從 24 位角色池隨機抽一位（最近 10 場不重複），提供「換一個」
  - [x] 閘道：從 24 位角色池抽選，跳過最近 10 場（有資料庫時查 `sessions`，否則存在記憶體）與 `excludeLifeCharacterIds`（「換一個」按鈕待 App 做）
- [x] 閘道情境生成：以「情境類型＋隨機種子」請 LLM 生成本場細節與前情提要（你是誰／對方是誰／發生什麼事／你的目標）結構化 JSON，寫入 `sessions.scenario_brief`；App 顯示前情提要卡後按開始
- [x] `sessions` 記錄 `persona_id`、`difficulty` 或 `target_band`、`accent`、`training_mode`（由角色決定）；閘道依角色檔組裝 Roleplay Prompt（研究報告第 5 節範本），難度三檔對應 CEFR 上限、句長、阻力數量與「打斷」頻率，口音對應 Inworld `voiceId`
- [ ] 自訂角色：表單（身分、關係、性格最多 3 個、說話風格、難度、口音、情境）與自然語言描述兩種建立方式；自然語言由 LLM 轉成同一組欄位讓使用者確認；剔除人身攻擊、歧視、色情或冒充真實人物的要求；存入 `scenarios`（`is_custom = true`）可重複練習
  - [x] 閘道：`character.draft`（LLM 轉欄位並剔除不當要求，另有確定性過濾）、`character.save`、`character.list`，無資料庫時存在記憶體（表單與確認畫面待 App 做）
- [ ] AI 開場白與後續對話穩定維持角色身分、難度與情境目標，不出現客服腔套話
  - [x] 閘道：角色先開口（`scenario.started` 後走一般 assistant 串流）、每輪附 `<turn_state>` 與 `<turn_anchor>`、禁用客服腔套話（仍需以真實 LLM 實測）
- [x] 完成「角色與情境生成接縫（Persona & Scenario Generation Seam）」自動化測試
