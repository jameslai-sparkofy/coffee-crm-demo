-- 簡化版知識庫（KB）：資料夾 + 文章。AI 面板與 MCP 都能查，而且查到的內容一樣受權限限制。
-- 重點：KB 不是特別的東西，它就是兩個普通物件，所以角色、資料範圍、欄位組全部沿用同一套。
-- 真實系統的知識庫還有「資料夾層級的存取政策」「單篇例外」；這裡簡化成物件權限＋欄位組（內部備註放敏感組）。

INSERT INTO objects (name,label,kind,description) VALUES
 ('kb_folder','知識資料夾','主檔','知識庫的分類，例如「營業SOP」「客訴處理」。文章用「連結」指向資料夾（不是子表：文章有自己的編號、可以單獨被搜尋與引用）。'),
 ('kb_article','知識文章','單據','店裡的做法與規範。AI 助理回答問題時，會先搜尋你「看得到」的文章再回答；看不到的文章 AI 也看不到。');

INSERT INTO fields (object,name,label,type,options,link_to,perm_group,required,readonly,sort,default_value) VALUES
 ('kb_folder','name','名稱','text',NULL,NULL,0,1,0,1,NULL),
 ('kb_folder','description','說明','textarea',NULL,NULL,0,0,0,2,NULL),
 ('kb_article','title','標題','text',NULL,NULL,0,1,0,1,NULL),
 ('kb_article','folder','資料夾','link',NULL,'kb_folder',0,1,0,2,NULL),
 ('kb_article','status','狀態','select','["草稿","已發布"]',NULL,0,1,0,3,'草稿'),
 ('kb_article','tags','關鍵字（空白分隔）','text',NULL,NULL,0,0,0,4,NULL),
 ('kb_article','body','內容','longtext',NULL,NULL,0,1,0,5,NULL),
 ('kb_article','internal_note','內部備註（敏感組：外送員看不到）','textarea',NULL,NULL,1,0,0,6,NULL);

INSERT INTO rules (object,kind,label,config) VALUES
 ('kb_article','unique','同一個資料夾內標題不能重複','{"fields":["folder","title"]}');

-- 店員：可讀、可寫文章與資料夾；外送員：只能讀
INSERT INTO object_perms (role,object,can_read,can_create,can_write,can_delete,scope) VALUES
 ('clerk','kb_folder',1,1,1,0,'all'),
 ('clerk','kb_article',1,1,1,0,'all'),
 ('rider','kb_folder',1,0,0,0,'all'),
 ('rider','kb_article',1,0,0,0,'all');

INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES
 ('kb_folder', json_object('name','營業 SOP','description','開店、關店、交接的標準做法'),'seed',datetime('now'),'seed',datetime('now')),
 ('kb_folder', json_object('name','客訴處理','description','客人不滿意時怎麼回應、怎麼補償'),'seed',datetime('now'),'seed',datetime('now')),
 ('kb_folder', json_object('name','外送規範','description','外送範圍、時間、保溫'),'seed',datetime('now'),'seed',datetime('now'));

INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES
 ('kb_article', json_object('title','開店流程','folder',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='營業 SOP'),'status','已發布','tags','開店 關店 吧檯 清潔','body','開店前 30 分鐘：1. 開機器預熱、檢查蒸氣壓力。2. 磨一份測試濃縮，確認萃取 25 到 30 秒。3. 補齊杯蓋、吸管、糖包。4. 打開 POS，核對零用金 3000 元。','internal_note','零用金短少要當天回報店長。'),'seed',datetime('now'),'seed',datetime('now')),
 ('kb_article', json_object('title','拿鐵偏酸怎麼辦','folder',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='客訴處理'),'status','已發布','tags','拿鐵 酸 客訴 重做','body','先道歉並重做一杯，不要先解釋。重做時改用淺焙豆、水溫降 2 度。紀錄到「跟進記錄」，事件標籤選「客訴」。若客人要退費，單筆 200 元內店員可直接處理。','internal_note','這類客訴本月有 3 件，成本約 90 元，主要是豆子批次問題（內部資訊，不外傳）。'),'seed',datetime('now'),'seed',datetime('now')),
 ('kb_article', json_object('title','外送範圍與時間','folder',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='外送規範'),'status','已發布','tags','外送 範圍 保溫 時間','body','外送範圍：門市 3 公里內。接單後 30 分鐘內送達；超過 3 杯要用保溫袋。雨天延長 10 分鐘並先通知客人。','internal_note','外送員抽成：每單 30 元（內部資訊）。'),'seed',datetime('now'),'seed',datetime('now')),
 ('kb_article', json_object('title','關店對帳（草稿）','folder',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='營業 SOP'),'status','草稿','tags','關店 對帳 現金','body','1. 結帳並列印日結。2. 清點現金與 POS 比對。3. 差額超過 100 元要寫說明。（尚未完成，待店長確認）','internal_note',''),'seed',datetime('now'),'seed',datetime('now'));
