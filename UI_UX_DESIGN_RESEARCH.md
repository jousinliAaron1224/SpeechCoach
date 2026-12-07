# SpeechCoach 行動端 UI/UX 深度調研與設計系統報告

**彙整日期**：2026-12-07  
**基準環境**：Expo SDK `~58.1.1` / React Native `0.88.1` / React `19.3.0`（`newArchEnabled: true`）  
**對應規格**：`SPEC.md`、`COMPETITOR_AND_BUSINESS_MODEL.md`、`apps/mobile/App.tsx`

---

## 一、現行介面診斷：為何 `apps/mobile/App.tsx` 顯得陽春且像除錯工具

逐行檢視現行 `apps/mobile/App.tsx`、`apps/mobile/src/session/createConversationController.ts` 與 `apps/mobile/package.json`，目前畫面給人工程原型感的核心根因可歸納為 **7 個結構性問題**：

1. **開發者遙測資訊直接暴露在消費級介面（最大出戲元兇）**
   - 頂部列直接掛著 `TTFA xxx ms` 膠囊與 `已連線（本機模擬）` 標籤；每則 AI 氣泡下方印出 `端到端 TTFA ... · STT ... · LLM ... · TTS ...`。
   - 處理中提示語寫著「句級切分極低延遲串流處理中」——屬於純工程術語，對職場學習者造成距離感。
   - 斷線橫幅直接暴露 `ws://...` 位址與 `npm run dev:gateway` 終端機指令。
2. **「零圖示、純文字方塊」的視覺貧瘠**
   - 全頁沒有任何圖示（無麥克風、無聲波、無重播喇叭、無翻譯／雙軌潤飾、無書籤收藏、無 AI 夥伴存在感視覺）。
   - 尚未接入 Expo SDK 58 原生內建的 `expo-symbols`、`@expo/vector-icons`、`expo-haptics`、`expo-blur`、`expo-glass-effect`、`react-native-reanimated`、`react-native-gesture-handler`。
3. **靜態僵硬、缺乏語音「臨場感（Voice Presence）」與微互動**
   - 沒有彈簧微動效、沒有觸覺回饋（Haptics）、沒有即時音量／聲波振幅反應（`pcmAudioRecorder.ts` 尚未輸出即時 RMS 振幅）。
   - Idle → Recording → Processing → Playing 四個關鍵狀態只靠底部大矩形按鈕突變顏色與換文字，缺乏「話語權正在誰手上」的柔和空間引導。
4. **表單式底部白框 Dock 與過時交互控件**
   - 佔據底部的純白矩形 `dock` 加上一條生硬 `1px` 分隔線，上方放全寬 `按住說話 / 點擊開始／結束` 分段條、下方放扁平矩形按鈕，視覺重心像傳統表單送出區，而非專為單手拇指區設計的語音對話舞台。
5. **視覺層次單調與過多 `1px` 硬框線**
   - `header`、`welcomeCard`、`bubbleAssistant`、`dock` 全部使用 `1px` 灰線切分，缺乏 Material 3 色調表面階梯（Tonal Surface Hierarchy）與 iOS 26 Liquid Glass／毛玻璃浮層所帶來的呼吸感與縱深。
6. **已棄用原生元件與安全區隱患**
   - 仍使用 `react-native` 內建 `SafeAreaView`（React Native 官方已正式棄用，無法精準處理 Android 手勢導覽列與現代 iOS Dynamic Island／Home Indicator 邊距）。
7. **中英雙語排版權重失衡**
   - 繁體中文 UI 與英文對話主文幾乎同字級且行距偏緊，英文學習句子未拉開閱讀重心；此外尚待補齊首頁（30 秒熱身／3 分鐘急救包）、氣泡點擊展開雙軌改寫、中文求救滑出卡、靜音回覆卡與「對話回顧」的統一設計語言。

---

## 二、四大一手文獻調研基石

### 支柱 1：官方行動平台設計規範（Apple HIG iOS 26 & Material Design 3 Expressive）

| 設計面向 | Apple HIG（iOS 26 / Modern iOS） | Material Design 3 / M3 Expressive | 對 SpeechCoach 的直接落地規範 |
| :--- | :--- | :--- | :--- |
| **材質與分層** | **Liquid Glass（`.regular` / `.clear` / `.identity`）** 僅用於浮在內容上方的導覽與控制層（Toolbar、浮動膠囊），**嚴禁用於主內容區塊（文字與列表）**；必須尊重 `Reduce Transparency` 退回實色高對比。 | **色調表面容器階梯**：以 `surface` → `surfaceContainerLowest / Low / Default / High / Highest` 取代傳統陰影疊層，區分卡片、彈窗與浮動工具列。 | 對話氣泡與回顧報告採「溫暖實色紙面分層」確保閱讀清晰；頂部情境膠囊與底部語音控制列在 iOS 26 採 `GlassView`（`expo-glass-effect`），舊版 iOS／Android 優雅降級為 `BlurView` 或 `surfaceContainerHigh`。 |
| **動效物理引擎** | 動效須短促精準、具空間因果性，不可為裝飾而動；必須完整支援 **Reduce Motion**（改以淡入淡出或直接定位）。 | **M3 Expressive 物理彈簧體系**取代固定時長曲線，分為：<br>• **Spatial Springs**（位移／縮放／形變）：帶細微彈性回饋；<br>• **Effects Springs**（顏色／透明度）：阻尼比恆為 `1.0`（絕不回彈閃爍）。 | 麥克風縮放、Sheet 彈出、氣泡展開用 **Spatial Spring**；色彩切換、文字淡入、狀態標籤用 **Effects Spring（無回彈）**；全域包覆 Reanimated `<ReducedMotionConfig mode="system" />`。 |
| **觸控熱區與人體工學** | 最低觸控熱區 **44 × 44 pt**；相鄰小控制項須補足 `hitSlop` 避免誤觸。 | 最低觸控熱區 **48 × 48 dp**（含 Bottom Sheet 拖曳把手熱區）。 | 所有次要按鈕（重播、語速、翻譯、求救開關）視覺可精巧（32–36pt），但實際觸控熱區一律 ≥ **44×44pt**（Android `48dp`）；核心麥克風主鍵 **76×76pt** 置於螢幕下 1/3 拇指自然區。 |
| **Sheet 與浮動工具列** | Sheet 承載與當前上下文緊密相關的聚焦子任務，支援 **Non-modal（不遮蔽父層互動）** 與多段停靠高度（Detents）。 | M3 Expressive 改推 **Floating Toolbar**（搭配主按鈕浮於內容上）與頂部圓角 `28dp` Bottom Sheet。 | 「即時切中文求救」卡片採 **非阻斷式半高 Sheet**（仍看得到 AI 上一句脈絡）；底部語音控制採「浮動透明漸層＋中央圓形語音主鍵」，移除笨重滿版白底 Dock。 |
| **對比度與動態字體** | 遵循 **WCAG AA**：一般字（<18pt）對比 ≥ **4.5:1**、大字（≥18pt 或 14pt 粗體）≥ **3:1**；支援 Dynamic Type 與 SF Symbols 權重同步縮放。 | 語意角色對（`onSurface` / `onPrimaryContainer` 等）在亮暗模式皆自動保證 AA 基準對比。 | 主文字對比 > **12:1**、次要說明文字 ≥ **5.2:1**、按鈕反白文字 ≥ **7:1**，絕不使用低對比淺灰字。 |
| **觸覺回饋（Haptics）** | 使用系統語意觸覺（`Impact` / `Notification` / `Selection`），與視覺／聲音配對，讓使用者不必緊盯螢幕即可感知話語權交接。 | 透過 Android 系統振動映射輕量回饋確認手勢邊界。 | 建立完整觸覺矩陣：開錄、送出、滑入取消區、鎖定免持、AI 首字音訊響起、求救卡片彈出、收藏成功皆有專屬輕觸感。 |

---

### 支柱 2：語音優先 AI 與口說教練 UI/UX 設計模式

1. **四態語音臨場編排（Voice State Choreography）與「雙訊號分離」**
   - **Idle（待命）**：柔和低振幅呼吸光暈（週期 ~3.2s），傳達「隨時等你開口、不催促」。
   - **Listening / Recording（聆聽中）**：**使用者的即時麥克風 RMS 音量驅動外圍光環與細緻 5–7 柱聲波**，同時於氣泡區顯示柔綠半透明即時串流草稿＋定心提示（`慢慢想，停頓不會切斷`），取代刺眼錄音紅塊。
   - **Processing / Thinking（理解中）**：放開後 **< 100ms 內立即收斂外環**，主鍵轉為沉靜石板藍＋內部柔和三點流波，平滑度過 525–950ms 的 TTFA 黃金區間，讓亞秒級等待幾乎無感。
   - **Speaking / Playing（AI 播報中）**：AI 語音能量驅動核心內層微脈動（與使用者外環區隔），同時逐字優雅淡入 AI 英文逐字稿，讓聽力與閱讀形成「雙重編碼（Dual-Coding）」。
2. **人體工學雙手勢＋防誤觸逃生門（Swipe-to-Cancel / Swipe-up-to-Lock）**
   - 預設「按住說話（Hold-to-Talk）」，將滿版模式切換列收斂為低干擾次要切換，把視覺舞台還給對話內容與中央 `76×76pt` 圓形主鍵。
   - **左滑取消（Swipe-to-Cancel）**：講一半卡住或周遭突然有雜音時，向左拖曳超過 `72pt` 觸發 `Warning` 輕震動並作廢本輪，放開即無痛取消。
   - **上滑鎖定（Swipe-up-to-Lock）**：按住時向上滑動 `56pt` 自動鎖定成免持錄音（等價點擊結束），講完再輕點送出——自然統一 Hold 與 Tap 兩派習慣，同時仍保留明確點擊模式切換滿足無障礙與個人偏好。
3. **三層漸進式揭露（Progressive Disclosure）**
   - **Level 1（預設純淨心流）**：對話中只呈現乾淨雙邊氣泡＋AI 語音，絕不主動跳出紅字糾錯或分數打斷心流。
   - **Level 2（按需微揭露）**：輕點任一氣泡原地彈簧展開精簡操作列——AI 氣泡支援 `重播`、`0.8x/1.0x/1.2x`、`繁中翻譯`、`收藏`；使用者氣泡支援 `✨ 這樣說更自然`（並列／切換 **「正式職場」vs.「同事口語」**）＋ `一鍵收藏`，全程零負面字眼。
   - **Level 3（課後編輯感沉澱）**：結束後進入如雜誌專欄般溫暖的「**對話回顧**」，聚焦正向亮點、關鍵句雙軌升級對照與 1–3 張可立即播音收藏的 Key Takeaways。
4. **消費級介面與開發者遙測嚴格隔離（Telemetry Hygiene）**
   - **消費級預設（Production Default）**：全面移除 Header 的 `TTFA xxx ms`、`（本機模擬）`、氣泡下的 `STT/LLM/TTS ms` 與 `ws://...` 錯誤字樣；連線異常僅顯示溫和人話提示（「網路暫時不太穩定，正在重新連線…」＋「重試」按鈕）。
   - **開發者隱藏遙測面板（Dev Telemetry HUD）**：透過「連點頂部標題 5 下」或 `__DEV__` 設定開關喚出可收合浮層，集中檢視 TTFA、STT/LLM/TTS 階段耗時、Provider 模式（Live/Mock）與閘道位址，兼顧工程驗證與產品體驗。

---

### 支柱 3：繁體中文（CJK）× 英文（Latin）雙語排版與低焦慮色彩心理學

1. **溫潤紙感編輯風（Warm Editorial Calm）降低開口焦慮**
   - 避開遊戲化高飽和色與考試診斷式紅黃綠，以 **溫潤亞麻暖白（`#F8F6F1`）** 為主畫布、**沉穩森林墨綠（`#1E4D42`）** 傳達職場專業與信任、**溫潤陶土橘（`#C95B3C`）** 標示錄音專注態（取代刺眼警報紅）、**柔和鼠尾草綠（`#E4F0EB`）** 承載即時中文求救與正向引導。
   - 同步規劃選配 **「沉靜錄音室深色舞台（`#111514`）」** 供夜間沉浸練習。
2. **中英雙語視覺權重平衡（Apple HIG × W3C CLREQ）**
   - iOS 採 `SF Pro` 搭配 `PingFang TC`；Android 採 `Roboto` 搭配 `Noto Sans CJK TC`；僅於「對話回顧」大標題或品牌問候可點綴溫潤襯線體，對話本體維持高辨識無襯線體。
   - 因方塊漢字筆畫密度高於拉丁字母，刻意將 **英文學習主文放大至 `17pt`（行高 `25pt`，約 `1.47×`）** 作為視覺主角，**繁中 UI 與翻譯收斂至 `13–15pt`（行高 `20–23pt`，約 `1.5×`、`letterSpacing: 0`）**；時間計數與連勝天數一律套用 `tabular-nums`。

---

### 支柱 4：Expo SDK 58 / React Native 0.88.1 原生工程技術棧驗證

對照工作區 `node_modules/expo/bundledNativeModules.json`，以下全數為 **Expo SDK 58 官方版本鎖定之原生套件**，免除臃腫第三方 UI 框架即可達成 60/120fps 原生流暢度：

| 套件名稱 | SDK 58 鎖定版本 | 角色與關鍵實作注意 |
| :--- | :--- | :--- |
| `react-native-safe-area-context` | `~5.11.1` | 取代已棄用的 RN `SafeAreaView`，精準控制動態島與 Android 手勢列安全區 |
| `react-native-reanimated` + `react-native-worklets` | `4.7.1` + `0.13.0` | UI 執行緒 120fps 物理彈簧（`withSpring`）、Reanimated 4 宣告式過場與 `<ReducedMotionConfig mode="system" />` |
| `react-native-gesture-handler` | `~3.3.0` | `Gesture.Simultaneous`（`Pan` + `LongPress`）打造「按住說話＋左滑取消＋上滑鎖定」流暢手勢 |
| `expo-haptics` | `~58.0.8` | 呼叫 iOS Taptic Engine 與 Android 原生微震動 |
| `expo-glass-effect` | `~58.0.6` | iOS 26 原生 Liquid Glass（`GlassView`）；須以 `isLiquidGlassAvailable()` 判斷且不可對其父層設 `opacity: 0` |
| `expo-blur` | `~58.0.6` | 舊版 iOS／Android 半透明毛玻璃降級層（頂部列、浮動卡片） |
| `expo-symbols` + `@expo/vector-icons` | `~58.0.5` + `^15.0.2` | iOS SF Symbols 與 Android Material Symbols 原生向量圖示 |
| `expo-linear-gradient` | `~58.0.4` | 對話流上下緣透明漸層羽化（取代生硬 `1px` 分隔線）與語音光環漸層 |
| `@shopify/flash-list` | `~2.3.2` | 取代 `ScrollView` 渲染長對話與歷史紀錄，避免展開氣泡時掉幀 |
| `react-native-svg` | `15.16.0` | 繪製 5–7 柱即時聲波條與微光環，直接綁定音量 `SharedValue` |
| `expo-audio`（已安裝） | `~58.0.12` | 搭配 `pcmAudioRecorder.ts` 16-bit PCM RMS 計算或 `isMeteringEnabled: true` 輸出即時音量振幅 |

---

## 三、設計系統 Tokens 參考規格

### 1. 色彩系統（亮色預設：Warm Editorial Paper）
- **畫布與表面階梯**：`canvas: #F8F6F1` → `containerLowest: #FFFFFF` → `containerLow: #F2EFE8` → `containerHigh: #EAE6DC` → `glassOverlay: rgba(248, 246, 241, 0.82)`
- **文字墨色（WCAG AA 驗證）**：`ink.primary: #1A2421`（vs 畫布 14.3:1）、`ink.secondary: #56635F`（vs 純白 6.1:1）、`ink.tertiary: #74817C`（限輔助標籤）
- **品牌與語音狀態色**：
  - `brand.primary: #1E4D42`（森林墨綠，白字對比 9.4:1）｜`brand.soft: #E4F0EB`（鼠尾草柔綠）
  - `voice.listening: #C95B3C`（溫潤陶土橘，白字對比 4.6:1）｜`voice.listeningHalo: rgba(201, 91, 60, 0.18)`
  - `voice.thinking: #3B6E8C`（沉靜石板藍）
  - `accent.warmGold: #C4842D`（連勝與收藏點綴）｜`accent.warmGoldSoft: #FDF4E7`
  - `border.hairline: rgba(26, 36, 33, 0.08)` ｜`semantic.danger: #B83B2A`（僅滑入取消區時出現）
- **深色選配（Calm Dark Studio）**：`canvas: #111514`、`containerLow: #1A201E`、`containerHigh: #232B28`、`ink.primary: #F2F4F2`、`brand.primary: #2F7564`、`voice.listening: #E06D4D`。

### 2. 動效彈簧參數（M3 Expressive × Reanimated 4）
- **Spatial Springs（位移／縮放／展開）**：
  - `snappy`: `{ stiffness: 420, damping: 32, mass: 0.9 }`（按鈕回饋、氣泡工具列展開）
  - `gentle`: `{ stiffness: 260, damping: 28, mass: 1.0 }`（中文求救 Sheet 滑出、卡片切換）
  - `voiceMic`: `{ stiffness: 320, damping: 24, mass: 0.85 }`（麥克風擴張與鎖定切換）
- **Effects Springs（色彩／透明度，阻尼比恆 1.0 無回彈）**：`effectFast: 180ms`、`effectCalm: 280ms`。

### 3. 觸覺回饋矩陣（`expo-haptics`）
- 開始錄音：`impactAsync(Medium)`
- 結束送出：`impactAsync(Light)`
- 左滑進入取消區：`notificationAsync(Warning)`
- 上滑鎖定免持：`impactAsync(Rigid)`
- AI 首字音訊響起：`selectionAsync()`
- 中文求救卡片彈出：`impactAsync(Soft)`
- 收藏句型／完成每日熱身：`notificationAsync(Success)`

---

## 四、核心畫面架構藍圖

1. **首頁（Home）**：問候＋極簡連勝膠囊 → 頂部「每日 30 秒一句話熱身」Hero 卡片（直接提供語音與靜音回覆雙鍵）→ 暖金「臨陣磨槍 3 分鐘急救包」次焦點卡 → 職場情境 2 欄卡片庫＋自訂入口 → 底部 Liquid Glass 浮動 Tab Bar（練習／收藏／回顧）。
2. **核心語音對話舞台（Conversation Stage）**：頂部自適應毛玻璃情境列（情境標題＋「中求救」開關＋靜音模式耳機鍵＋結束）→ 中段 `@shopify/flash-list` 純淨雙邊氣泡（17pt 英文主角，輕點展開重播／語速／繁中翻譯／雙軌更道地說法／收藏）→ 底部透明漸層浮動 `76×76pt` 圓形音量光環麥克風（支援按住說話＋左滑取消＋上滑鎖定，並保留點擊模式切換）。
3. **即時切中文求救滑出卡（Chinese Rescue Sheet）**：非阻斷式半高抽屜（圓角 `28pt`，上方仍可見 AI 上一句），呈現 2–3 張「正式職場／同事口語」建議卡，各附 `🔊` 試聽與簡短中文語氣說明，底部單一「按住跟著唸這句接續對話」主鍵。
4. **靜音／通勤模式（Silent Mode）**：頂部點擊 `[🎧]` 即時切換，底部麥克風平滑轉為 2–3 張上下文建議回覆卡（點選即播道地英文語音並送出）＋中轉英文字輸入列。
5. **課後「對話回顧」（Conversation Review）**：雜誌專欄式溫暖版面——鼓勵式亮點總結卡 → 1–3 張可播音收藏的 Key Takeaways → 原句對照「正式職場 vs. 同事口語」雙軌升級卡片（零分數、零紅叉、零貶義標籤）。

---

## 五、一手文獻引用來源（Primary Sources）

1. Apple Human Interface Guidelines — Materials & Liquid Glass (iOS 26): https://developer.apple.com/design/human-interface-guidelines/materials
2. Apple Human Interface Guidelines — Typography & Dynamic Type: https://developer.apple.com/design/human-interface-guidelines/typography
3. Apple Human Interface Guidelines — Layout & Hit Targets (44×44pt): https://developer.apple.com/design/human-interface-guidelines/layout
4. Apple Human Interface Guidelines — Playing Haptics: https://developer.apple.com/design/human-interface-guidelines/playing-haptics
5. Apple Human Interface Guidelines — Motion & Reduced Motion: https://developer.apple.com/design/human-interface-guidelines/motion
6. Apple Human Interface Guidelines — Sheets: https://developer.apple.com/design/human-interface-guidelines/sheets
7. Apple Human Interface Guidelines — Color & Accessibility Contrast (WCAG AA): https://developer.apple.com/design/human-interface-guidelines/color
8. Material Design 3 — Motion Physics & Expressive Spring Schemes: https://m3.material.io/styles/motion/overview/how-it-works
9. Material Design 3 — Color Roles & Tonal Surface Containers: https://m3.material.io/styles/color/roles
10. Material Design 3 — Bottom Sheets & Floating Toolbars: https://m3.material.io/components/bottom-sheets/overview 與 https://m3.material.io/components/toolbars/overview
11. W3C — Requirements for Chinese Text Layout（中文排版需求 CLREQ）: https://www.w3.org/TR/clreq/
12. Expo SDK Official Documentation:
    - `expo-glass-effect`: https://docs.expo.dev/versions/latest/sdk/glass-effect/
    - `expo-symbols`: https://docs.expo.dev/versions/latest/sdk/symbols/
    - `expo-haptics`: https://docs.expo.dev/versions/latest/sdk/haptics/
    - `expo-blur`: https://docs.expo.dev/versions/latest/sdk/blur-view/
    - `expo-audio`: https://docs.expo.dev/versions/latest/sdk/audio/
    - `expo-linear-gradient`: https://docs.expo.dev/versions/latest/sdk/linear-gradient/
13. Expo Router — Native Form Sheets (`sheetAllowedDetents`): https://docs.expo.dev/router/advanced/modals/
14. Software Mansion — React Native Reanimated 4: https://docs.swmansion.com/react-native-reanimated/
15. Software Mansion — React Native Gesture Handler: https://docs.swmansion.com/react-native-gesture-handler/
16. React Native Official Docs — `SafeAreaView` Deprecation & `react-native-safe-area-context`: https://reactnative.dev/docs/safeareaview
