# 12/19 工作坊｜先連上咖啡店，再上物件設計

09:30 看成果，09:40–10:10 部署，10:10–10:25 接上 MCP。12:30–13:30 午休，16:30 結束。

[直接下載課堂版 ZIP](https://github.com/jameslai-sparkofy/coffee-crm-demo/archive/refs/heads/codex/coffee-class.zip)。若已解壓縮，開啟有 package.json 的那一層，略過 git clone。

## 1. 在這台電腦開始

在 Claude 桌機版選 Code（</>），按 Ctrl+N。輸入框下方的執行環境選 **本機**，旁邊選「開啟資料夾」。請用空白工作資料夾。若顯示雲端、SSH 或另一台電腦名稱，請先切回本機。準備 Git、Node.js 24 LTS、Claude Code 和自己的 Cloudflare 帳號。

把這段交給本機 Claude Code，執行前看過指令。

> 檢查 git --version、node -v、npm -v。確認是 Node 24。在空白資料夾執行 git clone -b codex/coffee-class https://github.com/jameslai-sparkofy/coffee-crm-demo.git . （結尾的點代表目前資料夾），再執行 npm ci、npm run db:local、npm run dev:noai。回報本機網址，先不要部署或存取其他專案。

開啟終端機實際顯示的網址，通常是 http://127.0.0.1:8787 。建立練習管理者，查看訂單。全新庫自動新增 390 筆，合計 50 位顧客、16 款飲品、150 張訂單、144 筆點數及 45 筆跟進。已有使用者或額外紀錄的舊庫不自動匯入。保持伺服器運作，另開同專案終端機。

## 2. 從本機發佈到自己的 Cloudflare

> 在同一專案執行 npx wrangler login，等我在瀏覽器授權。用 npx wrangler whoami 確認帳號。確認沒有同名 D1 和 Worker 後才建立 npx wrangler d1 create coffee-crm。把 database_id 填入 wrangler.jsonc，保留 binding DB，不要提交帳號設定。有同名資源請停下來。

> 確認目標是我的新資料庫。依序執行 npm run db:remote 和 npm run deploy。失敗就停下，成功只回報網站網址，不要代填密碼。

本機與雲端分別初始化。網站一上線就可公開存取，請立即建立線上管理者後才分享網址。若開站時意外已有人註冊，停止使用並通知講師。只用虛構資料。若部署卡住，先用本機完成下一步。

## 3. 在本機接 MCP

登入要操作的 CRM，點右上角頭像 → MCP 設定 → 建立金鑰。確認網址是自己要操作的環境。停止投影，在同一專案的本機終端機執行頁面「Claude Code（終端機）」指令。金鑰只顯示一次，勿貼進對話、群組或 Git。用 `claude mcp list` 確認 Connected，再於同專案開新工作階段。若有同名連線先檢查指向。金鑰外洩請立即撤銷。

## 4. 驗收與備案

> 使用 coffee-crm 的 search_knowledge（kind=Skill，query=新需求 拆物件 設計）和 describe_schema，再用 list_records（object=order，limit=200）按類型統計筆數。只查詢，不修改。

核對「需求拆物件 SOP」與 83 張堂食、50 張外送、17 張團購。預設只回傳 50 筆。唯讀帳號只做查詢，改架構請用自己的管理者。

**另一種方式：桌機自訂連接器也能在本機使用。** 桌機版「外掛程式 → 新增 → 新增自訂連接器」，輸入自己的公開 HTTPS 網址加 /mcp，繼續 → API 金鑰，只填 ck_ 開頭的原值，傳送方式選 Authorization: Bearer。已存在就沿用。新增後開 Code 新工作階段，選「本機」和「從頭開始」，再執行上面的驗收。本機無資料夾與雲端都已實測成功。若指定其他電腦時找不到工具，先切回本機重試。

請分清楚兩個位置：工作階段選「本機」，桌機自訂連接器仍要填公開 HTTPS 網址。只有本機站 127.0.0.1 時，使用第 3 步的 CLI 方式。CLI 預設為專案限定，請在執行 claude mcp add 的專案確認連線。兩種設定選一種即可。

## 5. 做各種變化
1. 到網頁的 **知識文章 → 練習情境**，抽一題（或由講師指定），把整題貼給 Claude。
2. 提醒 Claude 照 SOP：「先用 search_knowledge（kind=Skill）讀『需求拆物件 SOP』，再用 describe_schema 看現況，**先給我設計**，我同意再建。」
3. 看它的設計：至少 3 個新物件？有沒有重用現有物件？連結還是子表有沒有說理由？權限有沒有想到？
4. 你同意後，請它真的建出來：`create_object`、`add_field`、`add_rule`、`set_object_permission` 建物件與權限；`create_role`、`create_department`、`create_user`、`update_user`、`set_field_group_permission` 建人與給權限；`create_record` 新增資料，`delete_record` 刪資料（Claude 會先問你確認）。這些改架構與管人的工具只有管理者金鑰能用，並會留在後台的稽核紀錄。
5. 到網頁重新整理，新物件已經在導覽列。請 Claude 新增一筆示範資料，試試規則有沒有擋住錯誤；再請它刪掉一筆（會先要你確認）。
6. 請 Claude 新增一位使用者並給角色，例如「新增督導小李，手機 09xx，放到營運部」，然後用他的手機＋後六碼登入，確認他**只看得到你允許的**。

**基本交件**：設計至少 3 個物件，實作其中 1 個並新增 1 筆示範資料。

**進階交件**：新增的物件清單、每個連結或子表的理由、規則、權限、三個驗收情境（正常、例外、權限不足）。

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
