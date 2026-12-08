# 02: 帳號登入、匿名試用、音訊快取與成本預留 Schema

**What to build:** 新訪客無須註冊即可直接以匿名身分進入對話並保留當次紀錄；註冊用戶可透過 Email、Apple 或 Google 登入跨裝置同步所有對話歷史與偏好設定。系統於 Supabase 建立核心資料表並預留商業化與成本遙測欄位，同時將 AI 生成語音快取於雲端儲存／CDN 讓使用者隨時零成本重播上一句、調整 AI 語速（0.8x / 1.0x / 1.2x）與偏好聲音，並具備防濫用基礎護欄。

**Blocked by:** 01: 端到端 < 1 秒語音回合骨架（Tracer Bullet）

**Status:** in-progress (only Apple / Google sign-in remain; they need developer credentials and provider setup in Supabase)

- [ ] 整合 Supabase Auth，支援「免註冊匿名試用」以及 Email、Apple、Google 登入，並支援匿名帳號升級綁定為正式帳號而不遺失既有紀錄（已完成：匿名試用、Email 登入、匿名升級保留紀錄；未完成：Apple、Google 登入）
- [x] 建立 `profiles`、`sessions`、`messages` 資料表並啟用嚴格 Row-Level Security（RLS），確保用戶僅能讀寫自身資料
- [x] `profiles` 預留 `chinese_rescue_default`、`tts_speed`、`voice_preference`、`free_sessions_remaining`（匿名預設 1、註冊登入後 +2）、`subscription_status`、`locked_price_tier` 欄位（MVP 階段暫不阻擋付費牆，但狀態準確記錄）
- [x] `sessions` 預留並於每輪／結束時更新 `duration_seconds`、`turn_count`、`estimated_tts_chars`，可即時檢視單場真實算力成本遙測數據
- [x] 每輪 AI 合成語音自動快取至 Supabase Storage / CDN，使用者在對話畫面點擊「重播上一句」時直接播放快取音訊，不重新呼叫 TTS API
- [x] 對話畫面與設定頁支援切換 AI 語速（0.8x / 1.0x / 1.2x）與偏好聲音／口音，且設定持久化於 `profiles`
- [x] 後端閘道實作基礎防濫用護欄：單場對話軟上限（15 輪／12 分鐘）友善提示、匿名裝置 Rate Limit 與防止同一帳號異常並發多條語音串流
