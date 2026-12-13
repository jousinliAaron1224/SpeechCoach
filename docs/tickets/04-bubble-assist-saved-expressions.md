# 04: 氣泡即時輔助（雙軌改寫）與「我的收藏」語料庫

**What to build:** 對話進行中保持自然流暢不打斷，但使用者可隨時點擊任一對話氣泡旁的輔助按鈕，展開查看「中文翻譯」與「更道地的說法（提供正式職場 vs. 同事口語雙軌參考）」，並可一鍵將喜歡的句子收藏至個人語料庫。在「我的收藏」頁面中，使用者可隨時瀏覽並透過快取音訊重播所有收藏句型，且既有收藏永久免費開放查看。

**Blocked by:** 02: 帳號登入、匿名試用、音訊快取與成本預留 Schema

**Status:** done, pending a device check (gateway, protocol and database verified against Supabase; mobile bubble help, save / un-save and the 我的收藏 page are covered by unit tests, typecheck and a web bundle, but have not yet been tried on a device against the real Supabase project)

- [x] 對話過程中不主動彈出糾錯或評分視窗；點擊 AI 氣泡可展開繁體中文翻譯，點擊使用者氣泡可展開「更道地的說法」雙軌建議（區分「正式職場」與「同事口語」兩種語氣）
- [x] 翻譯與雙軌改寫結果寫入 `messages` 對應快取欄位，同一氣泡重複點擊不再重新消耗 LLM Token
- [x] 建立 `saved_expressions` 資料表（含 RLS），支援在對話氣泡輔助卡片（及後續對話回顧）中一鍵收藏或取消收藏表達與例句（收藏走閘道 `expression.save`；取消收藏由行動端在 RLS 下直接刪除該列與 `<user_id>/saved/` 音檔；對話回顧的收藏留給對話回顧 ticket）
- [x] 新增「我的收藏」頁面，列出所有已收藏的道地句型、語氣標籤（正式職場／同事口語）與中文說明（目前從設定進入；Ticket 14 的分頁列再移過去）
- [x] 收藏句型支援一鍵播放語音並走 Storage / CDN 快取，不重複計算 TTS 費用；且無條件永久免費開放重播，確保資料不被付費牆綁架（行動端以 `tts-audio` 的簽名網址播放快取音檔，只受「讀自己的資料」RLS 限制）
