-- 布局、元件展示、關聯 vs 子表的對照範例。

ALTER TABLE objects ADD COLUMN description TEXT;

-- 每個物件一份布局：分組、欄位順序、欄數、隱藏的欄位。沒有布局的物件，畫面依欄位順序自動排。
CREATE TABLE layouts (
  object     TEXT PRIMARY KEY,
  config     TEXT NOT NULL,       -- {"columns":2,"groups":[{"label":"","items":["name",{"note":"說明"}]}],"hidden":["x"]}
  updated_by TEXT,
  updated_at TEXT
);

UPDATE objects SET description = '客人的基本資料。典型的「主檔」：很多張單會指向同一位顧客，所以它是獨立物件，用關聯連過來。' WHERE name = 'customer';
UPDATE objects SET description = '賣的東西。也是主檔，訂單明細與預訂項目都會指向它。' WHERE name = 'drink';
UPDATE objects SET description = '一張訂單。明細用「子表」放在訂單裡：明細沒有自己的編號、不會被別的單指向，跟著訂單一起存、一起刪。' WHERE name = 'order';
UPDATE objects SET description = '集點紀錄。它是獨立的單據，用「關聯」指向顧客與訂單，可以單獨列表、單獨查詢。' WHERE name = 'point';

-- ===== 新物件 =====
INSERT INTO objects (name,label,kind,description) VALUES
 ('booking','活動預訂','單據','團購、包場的預訂單。它的項目「不是」子表，而是另一個獨立物件（預訂項目），用關聯指回預訂單，用來對照訂單的子表做法。'),
 ('booking_item','預訂項目','單據','預訂單的項目，做成獨立物件：有自己的編號、可以單獨列表、也可以被別的物件指向。代價是要多維護一個物件與一條關聯。'),
 ('showcase','元件展示','主檔','把每一種元件各放一個：打開它，就知道布局設計器左邊那排元件做出來是什麼樣子。');

-- ===== 元件展示：一種元件一個欄位 =====
INSERT INTO fields (object,name,label,type,options,link_to,perm_group,required,readonly,sort) VALUES
 ('showcase','name','名稱（單行文字）','text',NULL,NULL,0,1,0,1),
 ('showcase','email','電子郵件','email',NULL,NULL,0,0,0,2),
 ('showcase','url','網址','url',NULL,NULL,0,0,0,3),
 ('showcase','intro','簡介（多行文字）','textarea',NULL,NULL,0,0,0,4),
 ('showcase','memo','備忘（長文字）','longtext',NULL,NULL,0,0,0,5),
 ('showcase','content','內容（富文字，簡化版）','richtext',NULL,NULL,0,0,0,6),
 ('showcase','level','等級（單選）','select','["銅","銀","金"]',NULL,0,0,0,7),
 ('showcase','age','年齡（整數）','int',NULL,NULL,0,0,0,8),
 ('showcase','score','評分（數字）','number',NULL,NULL,0,0,0,9),
 ('showcase','amount','消費金額（金額）','money',NULL,NULL,0,0,0,10),
 ('showcase','discount','折扣（百分比）','percent',NULL,NULL,0,0,0,11),
 ('showcase','birthday','生日（日期）','date',NULL,NULL,0,0,0,12),
 ('showcase','open_time','營業時間（時間）','time',NULL,NULL,0,0,0,13),
 ('showcase','meeting','下次會議（日期時間）','datetime',NULL,NULL,0,0,0,14),
 ('showcase','duration','通話時長（分鐘）','duration',NULL,NULL,0,0,0,15),
 ('showcase','subscribed','訂閱電子報（是／否）','bool',NULL,NULL,0,0,0,16),
 ('showcase','photo','附件（簡化版：只存檔名）','attachment',NULL,NULL,0,0,0,17),
 ('showcase','owner','負責顧客（關聯：連結）','link',NULL,'customer',0,0,0,18),
 ('showcase','todos','待辦（關聯：子表）','table','[{"name":"title","label":"待辦事項","type":"text"},{"name":"minutes","label":"預計分鐘","type":"duration"}]',NULL,0,0,0,19),

 ('booking','title','活動名稱','text',NULL,NULL,0,1,0,1),
 ('booking','customer','預訂人','link',NULL,'customer',0,1,0,2),
 ('booking','event_date','活動日期','date',NULL,NULL,0,1,0,3),
 ('booking','note','備註','textarea',NULL,NULL,0,0,0,4),

 ('booking_item','booking','所屬預訂單','link',NULL,'booking',0,1,0,1),
 ('booking_item','drink','飲品','link',NULL,'drink',0,1,0,2),
 ('booking_item','qty','杯數','int',NULL,NULL,0,1,0,3),
 ('booking_item','unit_price','單價','money',NULL,NULL,0,0,0,4);

-- 外送時間改用「時間」元件，並在外送時預設帶 15:00（主要分類的預設值）
UPDATE fields SET type = 'time' WHERE object = 'order' AND name = 'delivery_time';
UPDATE rules SET config = json_set(config, '$.defaults', json('{"外送":{"delivery_time":"15:00"}}'))
  WHERE object = 'order' AND kind = 'layout';

-- ===== 示範資料（全新資料庫時：顧客 1-3、飲品 4-7、訂單 8-9、點數 10-11 之後）=====
INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES
 ('showcase','{"name":"王小明的完整資料","email":"ming@example.com","url":"https://example.com/ming","intro":"常客，週末早上會來。\n喜歡靠窗的位子。","memo":"2026 年夏天辦過一次生日包場，當天訂了 20 杯。","content":"**VIP**：生日當月送一杯。","level":"金","age":32,"score":4.5,"amount":12840.5,"discount":15,"birthday":"1994-06-18","open_time":"09:30","meeting":"2027-01-10T14:00","duration":25,"subscribed":true,"photo":"ming-photo.jpg","owner":1,"todos":[{"title":"寄生日優惠","minutes":10},{"title":"電話回訪","minutes":15}]}','seed',datetime('now'),'seed',datetime('now')),
 ('booking','{"title":"公司下午茶","customer":2,"event_date":"2027-01-15","note":"請在 14:00 前送達"}','seed',datetime('now'),'seed',datetime('now'));
INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES
 ('booking_item', json_object('booking',(SELECT MAX(id) FROM records WHERE object='booking'),'drink',5,'qty',10,'unit_price',150),'seed',datetime('now'),'seed',datetime('now')),
 ('booking_item', json_object('booking',(SELECT MAX(id) FROM records WHERE object='booking'),'drink',6,'qty',6,'unit_price',90),'seed',datetime('now'),'seed',datetime('now')),
 ('booking_item', json_object('booking',(SELECT MAX(id) FROM records WHERE object='booking'),'drink',7,'qty',4,'unit_price',180),'seed',datetime('now'),'seed',datetime('now'));

-- ===== 預設布局 =====
INSERT INTO layouts (object,config,updated_by,updated_at) VALUES
 ('customer','{"columns":2,"groups":[{"label":"基本資料","items":["name","phone","type","staff_no"]},{"label":"內部資訊","items":["note"]}],"hidden":[]}','seed',datetime('now')),
 ('order','{"columns":2,"groups":[{"label":"訂單資訊","items":["customer","category","status"]},{"label":"內用／外送／團購","items":["table_no","address","delivery_time","company","tax_id"]},{"label":"明細（子表）","items":["items","total"]},{"label":"內部資訊","items":["internal_note"]}],"hidden":[]}','seed',datetime('now')),
 ('showcase','{"columns":2,"groups":[{"label":"文字類","items":["name","email","url","intro","memo","content"]},{"label":"選項與數字類","items":["level","age","score","amount","discount"]},{"label":"日期時間類","items":["birthday","open_time","meeting","duration"]},{"label":"其他","items":["subscribed","photo"]},{"label":"關聯","items":["owner","todos"]}],"hidden":[]}','seed',datetime('now'));
