-- 知識庫本身也是物件，而且「誰能看哪篇」也是物件：照 AICE 的做法
--   資料夾（樹）→ 文章（連結到資料夾）→ 存取政策（掛在資料夾或單篇上，帶一張「對象」子表）
-- 政策語意：繼承＝沿用上層／追加＝在上層上再加／取代＝丟掉上層只用自己的；拒絕優先；沒命中＝預設拒絕。
-- 操作權限（能不能讀寫知識庫）仍由「物件權限」管；政策只回答「哪些資料夾與文章」。

INSERT INTO fields (object,name,label,type,options,link_to,perm_group,required,readonly,sort,default_value) VALUES
 ('kb_folder','parent','上層資料夾（空白＝最上層）','link',NULL,'kb_folder',0,0,0,3,NULL);

INSERT INTO objects (name,label,kind,description) VALUES
 ('kb_policy','知識庫政策','主檔','誰能看、誰能編輯哪個資料夾或哪篇文章。掛在資料夾上，底下的子資料夾與文章會繼承；掛在單篇上是例外。對象是一張子表（所有人／角色／部門／個人，檢視或編輯，允許或拒絕，可設到期日）。只有管理者能改。');

INSERT INTO fields (object,name,label,type,options,link_to,perm_group,required,readonly,sort,default_value) VALUES
 ('kb_policy','target_type','套用到','select','["資料夾","文章"]',NULL,0,1,0,1,'資料夾'),
 ('kb_policy','folder','資料夾','link',NULL,'kb_folder',0,0,0,2,NULL),
 ('kb_policy','article','文章（單篇例外）','link',NULL,'kb_article',0,0,0,3,NULL),
 ('kb_policy','mode','繼承方式','select','["繼承","追加","取代"]',NULL,0,1,0,4,'追加'),
 ('kb_policy','status','狀態','select','["草稿","生效","停用"]',NULL,0,1,0,5,'草稿'),
 ('kb_policy','subjects','對象','table','[{"name":"subject_type","label":"對象種類","type":"select","options":["所有人","角色","部門","個人"]},{"name":"subject_id","label":"代號（角色／部門代號，個人填手機）","type":"text"},{"name":"level","label":"能做什麼","type":"select","options":["檢視","編輯"]},{"name":"effect","label":"允許或拒絕","type":"select","options":["允許","拒絕"]},{"name":"expires","label":"到期日（空白＝不到期）","type":"date"}]',NULL,0,0,0,6,NULL),
 ('kb_policy','reason','設定原因','textarea',NULL,NULL,0,0,0,7,NULL);

INSERT INTO rules (object,kind,label,config) VALUES
 ('kb_policy','cond_required','套用到「資料夾」時，資料夾必填','{"when_field":"target_type","equals":"資料夾","require":"folder"}'),
 ('kb_policy','cond_required','套用到「文章」時，文章必填','{"when_field":"target_type","equals":"文章","require":"article"}');

-- 店員／外送員讀寫知識庫，改成「依知識庫政策」決定能碰哪些資料夾與文章
UPDATE object_perms SET scope = 'policy' WHERE object IN ('kb_folder','kb_article') AND role IN ('clerk','rider');

-- 示範：多一個子資料夾（用來看「取代」）與一篇文章
INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES
 ('kb_folder', json_object('name','大客戶','description','VIP 與公司客戶的特別做法（只開給店員看）','parent',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='客訴處理')),'seed',datetime('now'),'seed',datetime('now'));

INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES
 ('kb_article', json_object('title','VIP 客人招待','folder',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='大客戶'),'status','已發布','tags','VIP 大客戶 招待','body','VIP 客人到店，主動送一份小點心；不收服務費；有問題直接找店長處理，不要先走一般客訴流程。','internal_note','VIP 名單在店長手上，不外流。'),'seed',datetime('now'),'seed',datetime('now'));


-- 政策（status 都是「生效」）
INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES
 ('kb_policy', json_object('target_type','資料夾','folder',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='營業 SOP'),'mode','追加','status','生效','reason','門市可編輯，外送員只能看',
   'subjects', json_array(json_object('subject_type','部門','subject_id','store','level','編輯','effect','允許'), json_object('subject_type','角色','subject_id','rider','level','檢視','effect','允許'))),'seed',datetime('now'),'seed',datetime('now')),
 ('kb_policy', json_object('target_type','資料夾','folder',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='客訴處理'),'mode','追加','status','生效','reason','客訴只有門市處理',
   'subjects', json_array(json_object('subject_type','部門','subject_id','store','level','編輯','effect','允許'))),'seed',datetime('now'),'seed',datetime('now')),
 ('kb_policy', json_object('target_type','資料夾','folder',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='外送規範'),'mode','追加','status','生效','reason','全員可看，外送部門可編輯',
   'subjects', json_array(json_object('subject_type','所有人','subject_id','','level','檢視','effect','允許'), json_object('subject_type','部門','subject_id','delivery','level','編輯','effect','允許'))),'seed',datetime('now'),'seed',datetime('now')),
 ('kb_policy', json_object('target_type','資料夾','folder',(SELECT id FROM records WHERE object='kb_folder' AND json_extract(data,'$.name')='大客戶'),'mode','取代','status','生效','reason','取代：不沿用「客訴處理」的設定，只開給店員角色檢視',
   'subjects', json_array(json_object('subject_type','角色','subject_id','clerk','level','檢視','effect','允許'))),'seed',datetime('now'),'seed',datetime('now')),
 ('kb_policy', json_object('target_type','文章','article',(SELECT id FROM records WHERE object='kb_article' AND json_extract(data,'$.title')='關店對帳（草稿）'),'mode','追加','status','生效','reason','草稿還沒定案，外送員不要看到（單篇例外：拒絕優先）',
   'subjects', json_array(json_object('subject_type','角色','subject_id','rider','level','檢視','effect','拒絕'))),'seed',datetime('now'),'seed',datetime('now'));
