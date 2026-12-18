# 課堂流程：從部署到「用 Claude 長出新物件」

給學員的步驟。全程約 60～90 分鐘。每一步都有「怎麼知道成功了」。

## 0. 事先準備
- Node.js 20 以上、一個 Cloudflare 帳號（免費即可）、**Claude 桌機版**（帳號方案要能新增自訂連接器）。
- 把這個 repo 抓下來：`git clone https://github.com/jameslai-sparkofy/coffee-crm-demo`，進資料夾後 `npm install`。

## 1. 部署到自己的 Cloudflare
照 README「部署到你自己的 Cloudflare 帳號」做：`npx wrangler login` → `npx wrangler d1 create coffee-crm` → 把 `database_id` 貼進 `wrangler.jsonc` → `npm run db:remote` → `npm run deploy`。
**成功了**：終端機印出一個 `https://….workers.dev` 網址，瀏覽器打得開，第一次會要求建立管理者。

> 想先在自己電腦試：`npm run db:local` 然後 `npm run dev:noai`，網址是 `http://127.0.0.1:8787`（本機沒有 AI 面板，但 MCP 與其他功能都能用）。

## 2. 建立自己的使用者
1. 第一次打開網址，會看到「建立管理者」：填姓名、手機、密碼。這個人就是你的管理者（可以改架構）。
2. 登入後到 **後台設定 → 使用者**，替自己再建一個店員帳號試試（初始密碼＝手機後六碼）。
**成功了**：用店員帳號登入，導覽列比管理者少「後台設定」。

## 3. 取得 MCP 金鑰
登入**管理者**帳號 → 右上角名字 → **MCP 設定** → 建立金鑰。金鑰以 `ck_` 開頭，**只顯示一次**，馬上複製。
**成功了**：畫面上出現一條 `claude mcp add …` 指令。

## 4. 把 MCP 設定放進 Claude（桌機版）
**必須先完成第 1 步的線上部署**：桌機版的自訂連接器要連得到公開網址，`127.0.0.1` 的本機網址連不上。

**最快（推薦）：一段提示詞搞定。** 建立金鑰後，畫面上有一個「複製提示詞」按鈕（內容已經帶好你的網址與金鑰）。把它貼給 **Claude 桌機版的 Code 分頁**（或終端機裡的 Claude Code），Claude 會自己執行 `claude mcp add`、用 `claude mcp list` 驗證，並提醒你開新工作階段。開了新工作階段後，它會先讀 Skill 再列出所有物件。

> 一般聊天分頁的 Claude 不能自己替你新增連接器；要用聊天分頁，就照下面手動新增。

手動新增（Claude 桌機版聊天分頁）：
1. **設定 → 連接器（Connectors）→ 新增自訂連接器（Add custom connector）**。
2. 名稱填 `coffee-crm`，網址填 `https://你的網址/mcp`。
3. 展開進階設定，找到 **Request headers（請求標頭）**，新增一個標頭：名稱 `Authorization`，值 `Bearer ck_你的金鑰`（Bearer 後面有一個空格）。不要填 OAuth 的欄位。
4. 儲存，並在新的對話裡啟用這個連接器，然後輸入：「先用 describe_schema 看這個 CRM 有哪些物件」。

**成功了**：Claude 列出顧客、飲品、訂單、知識文章等物件，和你在網頁上看到的一樣。

如果你的版本找不到「Request headers」（或帳號方案不能新增自訂連接器），退而求其次的兩條路：
- 桌機版的 **Code** 分頁／Claude Code：在終端機執行 `claude mcp add --transport http coffee-crm https://你的網址/mcp --header "Authorization: Bearer ck_你的金鑰"`，開新工作階段。
- 設定檔：在 `claude_desktop_config.json` 的 `mcpServers` 加 `"coffee-crm": { "command": "npx", "args": ["mcp-remote", "https://你的網址/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer ck_你的金鑰" } }`（需要 Node.js；金鑰會明文存在這個檔案）。

> 金鑰等於你的密碼：不要貼到公開地方。外洩了就回「MCP 設定」撤銷再建一把。

## 5. 做各種變化
1. 到網頁的 **知識文章 → 練習情境**，抽一題（或由講師指定），把整題貼給 Claude。
2. 提醒 Claude 照 SOP：「先用 search_knowledge（kind=Skill）讀『需求拆物件 SOP』，再用 describe_schema 看現況，**先給我設計**，我同意再建。」
3. 看它的設計：至少 3 個新物件？有沒有重用現有物件？連結還是子表有沒有說理由？權限有沒有想到？
4. 你同意後，請它真的建出來：`create_object`、`add_field`、`add_rule`、`set_object_permission` 建物件與權限；`create_role`、`create_department`、`create_user`、`update_user`、`set_field_group_permission` 建人與給權限；`create_record` 新增資料，`delete_record` 刪資料（Claude 會先問你確認）。這些改架構與管人的工具只有管理者金鑰能用，並會留在後台的稽核紀錄。
5. 到網頁重新整理，新物件已經在導覽列。請 Claude 新增一筆示範資料，試試規則有沒有擋住錯誤；再請它刪掉一筆（會先要你確認）。
6. 請 Claude 新增一位使用者並給角色，例如「新增督導小李，手機 09xx，放到營運部」，然後用他的手機＋後六碼登入，確認他**只看得到你允許的**。

**交件**：新增的物件清單、每個連結或子表的理由、規則、權限、三個驗收情境（正常、例外、權限不足）。

## 常見卡關
| 狀況 | 原因與處理 |
|---|---|
| 連接器加了卻看不到工具 | 要在新對話裡啟用該連接器；Claude Code 則要開新工作階段（`/mcp` 看連線狀態） |
| 儲存連接器時報錯 | 網址要是公開的 https；標頭名稱要是 `Authorization`，值前面要有 `Bearer `；金鑰有沒有複製完整 |
| 建立物件回「沒有權限」 | 金鑰是店員建的；改用管理者帳號建金鑰 |
| 新物件店員看不到 | 正常：預設拒絕。用 `set_object_permission` 或後台「物件權限」給他 |
| 連結欄位建不起來 | 要連到的物件必須已存在，先建對方 |
| 子表欄位建不起來 | 子表欄位不能再是子表；選單欄位要有選項 |
| 本機 AI 面板沒回應 | `dev:noai` 沒有 AI；要試 AI 請 `npm run dev` 並 `npx wrangler login` |
| 想重來 | 本機：刪掉 `.wrangler/state` 再 `npm run db:local`；線上：重建資料庫 |

## 講師備忘
- 16 題參考答案在知識庫「講師參考答案」資料夾（草稿，只有管理者看得到，AI 不會搜到）。學員用管理者帳號就看得到，請口頭交代先不要點。
- AI 的設計品質沒有保證：看 Claude 有沒有先讀 Skill、有沒有重用現有物件，比看它答得漂不漂亮更重要。
