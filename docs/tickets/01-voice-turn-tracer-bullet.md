# 01: 端到端 < 1 秒語音回合骨架（Tracer Bullet）

**What to build:** 使用者打開 App 進入單一語音對話畫面後，可以透過「按住說話」或「點擊開始／點擊結束」完成一輪完整英文語音對話。錄音過程中音訊即時串流傳送至 Deepgram Nova-3 Multilingual 進行轉錄，結束發言後由極速串流 LLM（關閉思考模式，如 GPT-4o-mini / Gemini 2.5 Flash）生成回應並做句級切分，再透過封裝好的 Inworld Realtime TTS-2 串流合成語音並邊收邊播，畫面上同步顯示使用者與 AI 的對話氣泡，端到端首字音訊延遲（TTFA）可被量測並朝 < 1 秒最佳化。

**Blocked by:** None (can start immediately)

**Status:** done

- [x] React Native (Expo) + TypeScript 行動端與後端串流語音閘道（具亞太低延遲部署組態與 AI Provider Adapter 抽象層）皆可於本機成功啟動並連線
- [x] 使用者在行動端支援「按住說話」與「點擊開始／點擊結束」兩種回合制錄音手勢，思考停頓期間不會被系統誤判打斷
- [x] 錄音期間透過 WebSocket 即時串流至 Deepgram Nova-3 Multilingual，結束發言後立即回傳最終轉錄文字並顯示於使用者氣泡
- [x] 後端將最終轉錄送入極速串流 LLM 並依標點符號進行句級切分，即時串流送往 Inworld Realtime TTS-2（透過可替換的 TTS Provider Adapter）
- [x] 行動端收到第一段音訊片段即開始播放，並同步串流呈現 AI 文字氣泡，且記錄並輸出每一輪的端到端 TTFA（Time-to-First-Audio）耗時指標
- [x] 行動端不直接持有或暴露任何 AI 供應商金鑰，所有外部 AI 呼叫皆經由後端閘道代理
- [x] 完成「語音回合管線接縫（Voice Turn Pipeline Seam）」自動化測試，注入可替換假 Provider 驗證正常英文輸入下的串流文字、句級音訊輸出契約與錯誤復原行為
