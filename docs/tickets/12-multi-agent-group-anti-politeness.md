# 12: 多人同場群組對話（2–3 位 AI）與鮮明真實性格

**What to build:** 突破一對一與客服腔 AI 的框架，支援在同一場真實情境對話中與 **2 到 3 位不同身份、不同立場、不同聲線的 AI 角色** 同時互動（例如跨國會議裡的 PM、技術主管與客戶，或朋友聚會聊天）。角色具備鮮明且「不要太禮貌」的真實性格光譜，後端透過輕量輪次編排器（Turn Director）控制每輪由 1 位主角回應或 2 位角色短接力，搭配獨立 Inworld TTS 聲線依序播報與氣泡視覺區隔，還原真實群組對話張力。

**Blocked by:** 06: 角色選擇（取代自由對話）、前情提要與自訂角色, 11: 雙訓練模式（口說教練 × 真實情境）與 Prompt 行為評測

**Status:** ready-for-agent

- [ ] 擴充 `scenarios` 與 `messages` Schema：`scenarios` 完整支援 `solo` / `group` 人數模式與 `participants[]`（姓名、職務、鮮明性格原型、說話風格、獨立 Inworld `voiceId`、對使用者的權力關係）；`messages` 記錄每輪發言角色識別 `speaker_id` 與顯示名稱；上線 `docs/personas/` 中的多人情境：同事的專案分工 huddle（Jamie＋Priya）、主管的週會（Daniel＋Sarah）、海外客戶的簽約前 Q&A（Rachel＋Tom）、面試官的 Panel 面試（Karen＋Michael）、生活角色的派對雙人組（Emma＋Zoe）
- [ ] 實作去客服腔與鮮明性格光譜（Anti-Politeness & Personality Spectrum）：內建「直接趕時間型」、「犀利挑剔型」、「輕鬆愛吐槽型」、「務實防備型」等性格原型（禁用 *"Certainly!"*、*"That's a great question!"* 等客套套話，保持社會互動界線、不人身攻擊），並允許使用者在開場前挑選或於自訂情境中指定角色性格風格
- [ ] 實作後端「輪次編排器（Turn Director）」：使用者發言結束後，依發言對象、角色利害與節奏決定本輪由 **1 位主角直接回應** 或 **2 位角色依序短接力**（例如 A 提出質疑、B 立即用 1 句補充不同觀點或打圓場再拋球給使用者），避免 3 位 AI 同時長篇大論搶走開口時間，整輪最多拋出 1 個核心問題給使用者
- [ ] 支援多角色獨立聲線串流合成與播放：依序以各角色專屬 Inworld TTS `voiceId` 合成並無縫串流播報（同步寫入音訊快取與成本遙測）；行動端對話氣泡清楚標示發言角色名稱與獨立頭像色標，讓使用者一聽一看即能辨識發言者
- [ ] 完成「多角色群組編排與性格一致性接縫（Multi-Agent Group & Personality Seam）」自動化測試，驗證每輪最多 1–2 位角色短接力、獨立 `voiceId` 與 `speaker_id` 對應正確、角色間自然接續且維持各自鮮明性格不趨同、並清楚將話語權交回使用者
