-- 後台可設定的權限：角色是資料、部門有預設角色、物件有讀建改刪與資料範圍、權限異動留稽核。
-- 對照元心現行做法：操作權限（DocPerm）/ 資料範圍（AICE Role Data Scope）/ 欄位權限 / 預設拒絕。

CREATE TABLE roles (
  name        TEXT PRIMARY KEY,           -- 代號，例如 clerk
  label       TEXT NOT NULL,              -- 畫面名稱，例如 店員
  description TEXT,
  is_admin    INTEGER NOT NULL DEFAULT 0, -- 1＝管理者：全部物件、全部欄位、全部資料，並能進後台
  builtin     INTEGER NOT NULL DEFAULT 0  -- 內建角色不能刪
);

CREATE TABLE departments (
  name          TEXT PRIMARY KEY,
  label         TEXT NOT NULL,
  default_role  TEXT,                     -- 部門預設角色：使用者沒有個人角色時沿用
  manager_phone TEXT                      -- 部門主管：資料範圍「自己＋下屬」的下屬＝他管的部門成員
);

-- 使用者：role 可以是空字串（＝沿用部門預設角色）
ALTER TABLE users ADD COLUMN department TEXT;

-- 角色 × 物件：能不能讀、建、改、刪，以及能看到哪些資料列
CREATE TABLE object_perms (
  role       TEXT NOT NULL,
  object     TEXT NOT NULL,
  can_read   INTEGER NOT NULL DEFAULT 0,
  can_create INTEGER NOT NULL DEFAULT 0,
  can_write  INTEGER NOT NULL DEFAULT 0,
  can_delete INTEGER NOT NULL DEFAULT 0,
  scope      TEXT NOT NULL DEFAULT 'self',   -- all / self / self_and_subordinates / department
  PRIMARY KEY (role, object)
);

CREATE TABLE audit_log (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     TEXT NOT NULL,
  actor  TEXT NOT NULL,
  action TEXT NOT NULL,     -- role.create、object_perm.update、denied …
  detail TEXT
);
CREATE INDEX idx_audit_at ON audit_log(at);

INSERT INTO roles (name,label,description,is_admin,builtin) VALUES
 ('manager','店長','管理者：全部物件、全部欄位、全部資料，可以進後台設定。',1,1),
 ('clerk','店員','日常作業：每個物件可讀、建、改，不能刪；看不到敏感欄位。',0,1),
 ('rider','外送員','只讀顧客、飲品、訂單；跟進記錄只能看與改自己寫的。',0,0);

INSERT INTO departments (name,label,default_role,manager_phone) VALUES
 ('hq','總部','manager',NULL),
 ('store','門市','clerk',NULL),
 ('delivery','外送','rider',NULL);

-- 店員：現有每個物件讀建改（跟之前行為一致）、不能刪、看全部資料
INSERT INTO object_perms (role,object,can_read,can_create,can_write,can_delete,scope)
  SELECT 'clerk', name, 1, 1, 1, 0, 'all' FROM objects;

-- 外送員：只讀三個主檔／單據；跟進記錄只管自己的
INSERT INTO object_perms (role,object,can_read,can_create,can_write,can_delete,scope) VALUES
 ('rider','customer',1,0,0,0,'all'),
 ('rider','drink',1,0,0,0,'all'),
 ('rider','order',1,0,0,0,'all'),
 ('rider','follow_up',1,1,1,0,'self');

-- 外送員的欄位組：基本組可讀可改，敏感組完全看不到
INSERT INTO role_perms (role,perm_group,can_read,can_write) VALUES ('rider',0,1,1),('rider',1,0,0);
