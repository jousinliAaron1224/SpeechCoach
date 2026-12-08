# 14: 全域浮動導覽、深色錄音室主題與設計系統收尾

**What to build:** 在核心對話舞台（已採用 Warm Editorial Calm 亮色系統、語音四態手勢與隱藏式 Dev Telemetry HUD）之上，完成全 App 多頁面串聯與設計系統收尾：打造跨頁浮動 Tab Bar、新增選配「深色錄音室主題（`#111514`）」、全面落實系統無障礙（Dynamic Type、`Reduce Motion`、`Reduce Transparency` 與觸控熱區規範），並確保所有正式介面嚴格隔離工程遙測字樣。

**Blocked by:** 04: 氣泡即時輔助（雙軌改寫）與「我的收藏」語料庫, 05: 結束對話與「對話回顧」報告＋歷史紀錄, 08: 低門檻首頁動線、每日 30 秒一句話熱身與連勝

**Status:** ready-for-agent

- [ ] 實作全 App 浮動 Tab Bar 與導覽架構，流暢串聯「首頁（熱身／急救包／情境庫）」、「歷史紀錄」、「我的收藏」與「設定」，並依平台規範在 iOS 26 使用 `GlassView`、舊版 iOS／Android 降級為 `BlurView` 或高質感實色容器
- [ ] 新增選配「深色錄音室主題（`#111514` 基底）」並於設定頁提供亮色／深色／跟隨系統切換（持久化於本地與偏好設定），確保所有頁面（含氣泡、半高求救 Sheet、對話回顧與首頁卡片）在亮暗雙主題下皆符合 WCAG AA 對比（一般字 ≥ 4.5:1、大字 ≥ 3:1）
- [ ] 全域落實 Apple HIG / M3 無障礙與雙語排版基準：所有畫面完整支援系統 Dynamic Type 縮放、計時與連勝數字套用 `tabular-nums`、響應 `Reduce Motion`（動效降級）與 `Reduce Transparency`（玻璃浮層轉高對比實色），且所有次要按鈕觸控熱區 ≥ `44×44pt`（Android `48dp`）並維持同心圓角
- [ ] 執行全 App 消費級 UI 潔淨度盤點：確認所有正式頁面（含錯誤態、空狀態、載入態與離線提示）絕不顯示 `TTFA xxx ms`、`STT/LLM/TTS ms`、`本機模擬`、`ws://...` 或工程術語，延遲與 Provider 遙測僅能於隱藏式 Dev Telemetry HUD 查看
