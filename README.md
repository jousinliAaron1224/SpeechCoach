# SpeechCoach

專為中文母語職場人士打造的低壓力、極低延遲回合制 AI 英文口說練習 App（iOS / Android）。

## 專案架構

- `packages/protocol`：行動端與後端閘道共用的 WebSocket 事件契約、PCM16 ↔ WAV 音訊封裝與 Base64 工具（不含任何機密金鑰）。
- `apps/gateway`：Node.js + TypeScript 串流語音閘道（部署目標亞太區 `nrt` 東京／`sin` 新加坡），封裝可替換的 AI Provider Adapter：
  - **STT**：Deepgram Nova-3 Multilingual（`wss://api.deepgram.com/v1/listen?model=nova-3&language=multi`）
  - **LLM**：Gemini 2.5 Flash（`thinkingBudget: 0` 關閉思考模式）或 GPT-4o-mini 極速串流 + 標點句級切分（Sentence-level Chunking）
  - **TTS**：Inworld Realtime TTS-2（`inworld-tts-2-flash` / `inworld-tts-2` NDJSON `LINEAR16` 串流合成）
- `apps/mobile`：React Native (Expo) + TypeScript 原生行動端，支援「按住說話」與「點擊開始／點擊結束」雙手勢（思考停頓絕不搶話打斷）、邊收邊播音訊佇列與端到端 TTFA（Time-to-First-Audio）即時指標記錄。

## 即時切中文求救

對話畫面底部的「即時切中文求救」開關可隨時切換。開啟時若發言含中文，閘道會把該輪視為求救輪次：不推進主對話，改回傳 2–3 句符合上下文的英文建議（附中文說明與「正式職場／同事口語」語氣標籤，可點「試聽」），跟著唸出其中一句後對話照常接續。關閉時說中文不會出現建議卡片。`mock` 模式下每第 4 句模擬發言會切成中文，方便離線體驗。

## 帳號、對話紀錄與語音快取（Supabase）

在根目錄 `.env` 填入 `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`（secret key，只給閘道用）與 `EXPO_PUBLIC_SUPABASE_URL`、`EXPO_PUBLIC_SUPABASE_ANON_KEY`（publishable key，給 App 用）後：

- App 開啟時自動以匿名身分登入（免註冊試用），可在「設定」用 Email 建立帳號並保留既有紀錄，或登入既有帳號。
- 閘道會驗證每條連線的登入憑證，並把每輪對話、求救輪次、AI 回覆語音（WAV，存於私有 bucket `tts-audio`）與成本遙測寫入資料庫。資料庫暫時無法寫入時對話照常進行。
- 防濫用：單場 15 輪／12 分鐘的溫和提醒、同一帳號只保留一條語音連線、匿名使用者依裝置限制每小時開場次數（`ANON_SESSION_STARTS_PER_HOUR`，預設 30）。
- 資料表定義在 `supabase/migrations/`，依檔名順序套用。新增資料表時記得明確 `grant` 給 `service_role`。

未填 Supabase 設定時，閘道與 App 會以不需登入、不保存紀錄的方式運作，方便離線開發。

## 氣泡輔助與「我的收藏」

對話不會主動糾錯；使用者點氣泡時，App 才透過同一條 WebSocket 連線向閘道要內容：

- **求救建議的語氣標籤**：模型每行輸出 `[formal] English sentence ||| 中文說明`（或 `[casual]`），閘道解析後在 `rescue.suggestions` 的每句附上 `register`。沒有標籤或標籤看不懂時建議照樣顯示，只是不帶語氣。
- **氣泡輔助（`assist.request`）**：`translation` 回傳該輪 AI 回覆的繁體中文翻譯；`rewrite` 回傳「正式職場」與「同事口語」各一句更道地的說法（附簡短中文說明，不評論使用者原句）。求救輪次不提供改寫。
- **不重複花費**：同一氣泡的結果在連線期間記在閘道，重複點擊不再呼叫 LLM；同時合併寫入 `messages.assist_cache`：AI 訊息列為 `{ "translation": "…" }`，使用者訊息列為 `{ "rewrite": [{ "register": "formal", "english": "…", "chineseNote": "…" }, { "register": "casual", … }] }`。
- **我的收藏（`expression.save`）**：需登入（含匿名試用）。閘道把句子寫入 `saved_expressions`，以目前選的聲音、正常語速合成一次語音，存到 `tts-audio/<user_id>/saved/<expression_id>.wav`，之後重播只讀快取。同一句再收藏一次會回傳原本那一筆、不重新合成；語音一時做不出來時句子照樣收藏，下次收藏同一句會補上語音。
- **資料權限**：App 可直接讀取與刪除自己的收藏及其語音檔，新增與修改只經由閘道。讀取條件只有「是不是本人」，沒有任何付費條件，既有收藏永久可看可聽。
- **上限**：單一連線最多 120 次氣泡輔助的模型呼叫與 100 次收藏；收藏的句子與說明各 300 字以內。
- `mock` 模式內建翻譯與改寫範例，可離線體驗。資料表、權限與 `merge_message_assist_cache` 函式定義在 `supabase/migrations/20261207120000_saved_expressions.sql`。

## 本機快速啟動

1. 複製環境變數範本（未填入外部 API 金鑰時預設以 `AI_PROVIDER_MODE=mock` 啟動本機串流模擬模式，可直接體驗完整語音互動與播放流程；填入 Deepgram、Gemini/OpenAI 與 Inworld 金鑰並設為 `AI_PROVIDER_MODE=live` 即可切換真實串流模型）：
   ```bash
   cp .env.example .env
   ```
2. 啟動後端語音閘道（預設監聽 `http://localhost:8787` 與 `ws://localhost:8787/ws`）：
   ```bash
   npm run dev:gateway
   ```
3. 啟動 Expo 行動端：
   ```bash
   npm run dev:mobile
   ```

## 型別檢查與自動化測試

```bash
npm run typecheck
npm test
```
