# 小時光咖啡店 CRM（教學示範）

配合「用咖啡店學 ERP 的物件設計」簡報的實作：一個很小的 CRM，跑在 Cloudflare 上（Workers + D1 + Workers AI）。
它的重點不是功能多，而是讓你親手改改看，感受「物件、欄位、規則、權限放在後台，而不是寫死在程式裡」。

> 這是教學玩具：沒有備份，不要放真實資料。登入採信箱＋密碼，第一次打開時建立店長帳號。

## 你可以動手試什麼

| 想體驗的概念 | 在哪裡試 |
|---|---|
| 規則跟著物件走 | 顧客：手機重複會被擋；類型選「員工」，員工編號就變必填 |
| 子表與連結 | 訂單的「明細」是子表，「飲品」「顧客」是連結；刪除被指向的顧客會被擋，避免孤兒 |
| 公式統一計算 | 訂單合計由規則算，手填的數字會被覆蓋 |
| 主要分類（布局規則） | 訂單類型選堂食／外送／團購，表單長出不同欄位 |
| 狀態由物件管 | 訂單狀態只能照順序往前，不能跳級 |
| 欄位權限 | 用店員帳號登入：看不到成本、內部備註。店長到「後台設定 → 權限」改權限組 |
| 帳號與 MCP | 右上角使用者選單 → 「MCP 設定」建立金鑰，讓 Claude 以你的身分讀寫（權限與網頁完全相同）；店長在「後台設定 → 使用者」新增店員 |
| 統一入口、好 DEBUG | 店長的「後台設定 → 規則總覽」：全部規則一頁看完，含最後修改人與時間 |
| 欄位只停用、不刪除 | 後台「欄位」頁：停用欄位，舊資料還在 |
| AI 讀目前頁面 | 開一筆資料，右邊 AI 助理就讀這一筆（只讀）；「草稿」只產生草稿，要你檢查後按儲存才寫入 |

## 用 Claude 連這個 CRM（MCP）

1. 登入後點右上角名字 → **MCP 設定** → 建立金鑰（只顯示一次）。
2. 照畫面上的指令貼進 Claude Code，例如：
   `claude mcp add --transport http coffee-crm https://你的網址/mcp --header "Authorization: Bearer ck_..."`
3. 對 Claude 說：「先看這個 CRM 有哪些物件，再幫我開一張王小明的外送訂單」。
   工具：`describe_schema`、`list_records`、`get_record`、`create_record`、`update_record`（沒有刪除）。

## 本機執行（不需要 Cloudflare 帳號）

需要 Node.js 20 以上。

```bash
npm install
npm run db:local      # 建立本機資料庫並放入示範資料
npm run dev:noai      # 開 http://127.0.0.1:8787  （這個模式沒有 AI）
npm test              # 規則引擎的測試
```

要在本機試 AI，改用 `npm run dev`，並先 `npx wrangler login`（Workers AI 一律連到 Cloudflare 執行）。

## 部署到你自己的 Cloudflare 帳號

```bash
npx wrangler login
npx wrangler d1 create coffee-crm
```

把輸出的 `database_id` 貼到 `wrangler.jsonc` 的 `d1_databases` 裡，然後：

```bash
npm run db:remote     # 建立線上資料庫並放入示範資料
npm run deploy
```

## 結構

```
src/engine.js     規則引擎（唯一性、條件必填、布局、狀態轉換、子表彙總、欄位權限）。不碰資料庫，有測試。
src/index.js      API：資料、後台設定、AI。
public/           畫面。所有畫面由「物件、欄位、規則」的設定長出來，不寫死某個物件。
migrations/       資料表與示範資料。物件與規則本身也是資料，存在資料表裡。
```

## 已知限制

- 登入是教學等級：沒有忘記密碼、沒有兩步驟驗證、沒有登入次數限制。
- AI 用 Cloudflare 的 Workers AI，模型較小，回答品質有限；AI 只能讀取，不能直接寫入。
- 不支援新增子表欄位、不支援刪除欄位（只能停用）。
- 一個資料表存所有物件（JSON），適合教學，不適合大量資料。
