-- 結構：物件、欄位、規則、角色權限、資料。
-- 「物件長什麼樣」存在資料表裡，而不是寫死在程式，學員才能在後台改。

CREATE TABLE objects (
  name  TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind  TEXT NOT NULL            -- 主檔 / 單據
);

CREATE TABLE fields (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  object     TEXT NOT NULL,
  name       TEXT NOT NULL,      -- API Name：程式與規則引用它，建立後不可改
  label      TEXT NOT NULL,      -- 畫面名稱：可以隨時改
  type       TEXT NOT NULL,      -- text number date select link table
  options    TEXT,               -- select 的選項，或 table 的欄位定義（JSON）
  link_to    TEXT,               -- link 指向哪個物件
  perm_group INTEGER NOT NULL DEFAULT 0,
  required   INTEGER NOT NULL DEFAULT 0,
  readonly   INTEGER NOT NULL DEFAULT 0,
  default_value TEXT,            -- 新增資料時的預設值
  enabled    INTEGER NOT NULL DEFAULT 1,   -- 停用，不刪除
  sort       INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT,
  UNIQUE (object, name)
);

CREATE TABLE rules (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  object     TEXT NOT NULL,
  kind       TEXT NOT NULL,      -- unique / cond_required / layout / transition / sum_product
  label      TEXT NOT NULL,
  config     TEXT NOT NULL,      -- JSON
  enabled    INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TEXT
);

CREATE TABLE role_perms (
  role       TEXT NOT NULL,
  perm_group INTEGER NOT NULL,
  can_read   INTEGER NOT NULL DEFAULT 0,
  can_write  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (role, perm_group)
);

CREATE TABLE records (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  object     TEXT NOT NULL,
  data       TEXT NOT NULL,      -- JSON
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_records_object ON records(object);

-- ===== 物件 =====
INSERT INTO objects (name,label,kind) VALUES
 ('customer','顧客','主檔'),
 ('drink','飲品','主檔'),
 ('order','訂單','單據'),
 ('point','點數異動','單據');

-- ===== 欄位 =====
INSERT INTO fields (object,name,label,type,options,link_to,perm_group,required,readonly,sort) VALUES
 ('customer','name','姓名','text',NULL,NULL,0,1,0,1),
 ('customer','phone','手機','text',NULL,NULL,0,1,0,2),
 ('customer','type','類型','select','["一般","學生","員工"]',NULL,0,1,0,3),
 ('customer','staff_no','員工編號','text',NULL,NULL,0,0,0,4),
 ('customer','note','內部備註','text',NULL,NULL,1,0,0,5),

 ('drink','name','名稱','text',NULL,NULL,0,1,0,1),
 ('drink','size','大小','select','["中","大"]',NULL,0,1,0,2),
 ('drink','price','標準價','number',NULL,NULL,0,1,0,3),
 ('drink','cost','成本','number',NULL,NULL,1,0,0,4),

 ('order','customer','顧客','link',NULL,'customer',0,1,0,1),
 ('order','category','訂單類型','select','["堂食","外送","團購"]',NULL,0,1,0,2),
 ('order','table_no','桌號','text',NULL,NULL,0,0,0,3),
 ('order','address','外送地址','text',NULL,NULL,0,0,0,4),
 ('order','delivery_time','外送時間','text',NULL,NULL,0,0,0,5),
 ('order','company','公司抬頭','text',NULL,NULL,0,0,0,6),
 ('order','tax_id','統一編號','text',NULL,NULL,0,0,0,7),
 ('order','items','訂單明細','table','[{"name":"drink","label":"飲品","type":"link","link_to":"drink"},{"name":"qty","label":"杯數","type":"number"},{"name":"unit_price","label":"單價","type":"number"}]',NULL,0,0,0,8),
 ('order','total','合計','number',NULL,NULL,0,0,1,9),
 ('order','status','狀態','select','["待製作","製作中","已完成","已取餐"]',NULL,0,1,0,10),
 ('order','internal_note','內部備註','text',NULL,NULL,1,0,0,11),

 ('point','customer','顧客','link',NULL,'customer',0,1,0,1),
 ('point','order','來源訂單','link',NULL,'order',0,0,0,2),
 ('point','delta','點數變動','number',NULL,NULL,0,1,0,3),
 ('point','reason','原因','text',NULL,NULL,0,0,0,4);

-- ===== 規則 =====
INSERT INTO rules (object,kind,label,config) VALUES
 ('customer','unique','手機不可重複','{"fields":["phone"]}'),
 ('customer','cond_required','類型是員工時，員工編號必填','{"when_field":"type","equals":"員工","require":"staff_no"}'),
 ('order','sum_product','合計＝明細的杯數×單價加總','{"target":"total","table":"items","a":"qty","b":"unit_price"}'),
 ('order','layout','依訂單類型，顯示不同欄位','{"when_field":"category","cases":{"堂食":{"show":["table_no"],"required":["table_no"]},"外送":{"show":["address","delivery_time"],"required":["address"]},"團購":{"show":["company","tax_id"],"required":["company"]}}}'),
 ('order','transition','狀態只能照順序往前','{"field":"status","order":["待製作","製作中","已完成","已取餐"]}');

-- ===== 角色權限：欄位組 0＝基本、1＝敏感 =====
INSERT INTO role_perms (role,perm_group,can_read,can_write) VALUES
 ('clerk',0,1,1),
 ('clerk',1,0,0),
 ('manager',0,1,1),
 ('manager',1,1,1);

-- 新增訂單時，狀態預設是第一個
UPDATE fields SET default_value = '待製作' WHERE object = 'order' AND name = 'status';
