# 自訂角色（取代「自由對話」）

## 定位
使用者自己做出一位角色，來練習內建角色沒有的對象，例如「明天要見的那位很兇的德國客戶」。

## 兩種建立方式
在同一個畫面，上方用分段切換：

### A. 用選項組
| 欄位 | 形式 | 選項 |
|---|---|---|
| 身分／職位 | 文字輸入 | 自由填，例如 *Procurement manager at a German car maker* |
| 和你的關係 | 單選 | 上司／同事／下屬／客戶／廠商／面試官／朋友／陌生人 |
| 性格 | 多選（最多 3 個） | 直接、急性子、愛開玩笑、挑剔、冷淡、熱情、多疑、愛抱怨、健談、話少 |
| 說話風格 | 單選 | 正式、商務口語、很隨性、簡短、囉嗦、愛用俚語 |
| 難度 | 單選 | 溫和／一般／難搞 |
| 口音 | 單選 | 美式／英式 |
| 情境 | 文字輸入 | 例如「我要跟他談延後交貨」 |

### B. 用一段話描述
一個大文字框，例如：
> 明天要跟一個德國客戶開會，他很在意細節，講話很直，上次我們延遲交貨他很不爽，我要跟他解釋這次又要延一週。

AI 會把這段話轉成跟 A 一樣的欄位，讓使用者確認或修改後再開始。

## 生成規則
- 兩種方式最後都會產生一份跟內建角色相同格式的 `persona` JSON（見 README 開發載入格式），再走同樣的情境生成和前情提要流程。
- 使用者沒填的欄位由 AI 依其他欄位合理補上。
- 「不要太禮貌」規則和安全界線與內建角色相同。如果使用者要求人身攻擊、歧視、色情內容，或冒充真實存在的特定人物，就忽略該部分，照其他設定生成。
- 建好的角色可以存起來重複練（寫入 `scenarios` 表，`is_custom = true`）。

## 介面
- 入口放在角色列表最後一格，標題「自訂角色」。
- 除了欄位名稱和選項，不放說明文字或副標。

```json
{
  "persona_id": "custom",
  "training_mode": "roleplay",
  "input_modes": ["form", "natural_language"],
  "form_fields": {
    "role": { "type": "text" },
    "relationship": { "type": "select", "options": ["boss", "peer", "report", "client", "vendor", "interviewer", "friend", "stranger"] },
    "traits": { "type": "multi_select", "max": 3, "options": ["direct", "impatient", "jokey", "picky", "cold", "warm", "suspicious", "complaining", "chatty", "quiet"] },
    "speaking_style": { "type": "select", "options": ["formal", "business_casual", "very_casual", "terse", "rambling", "slangy"] },
    "difficulty": { "type": "select", "options": ["gentle", "normal", "tough"] },
    "accent": { "type": "select", "options": ["us", "uk"] },
    "scenario": { "type": "text" }
  },
  "natural_language_flow": "LLM converts free text into form_fields; user confirms or edits before starting.",
  "output": "Same persona JSON shape as built-in characters, saved to scenarios with is_custom = true.",
  "safety": "Drop requests for personal attacks, discrimination, sexual content, or impersonating a specific real person; build the rest."
}
```
