-- 帳號改用手機，初始密碼是手機後六碼；第一次登入必須改密碼。
CREATE TABLE users_new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  phone       TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL,
  pw_salt     TEXT NOT NULL,
  pw_hash     TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 0,
  disabled    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
INSERT INTO users_new (id,phone,name,role,pw_salt,pw_hash,must_change,disabled,created_at)
  SELECT id,email,name,role,pw_salt,pw_hash,0,disabled,created_at FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;

-- 登入失敗紀錄：初始密碼很好猜，所以要限制嘗試次數
CREATE TABLE login_fails (
  phone TEXT NOT NULL,
  at    TEXT NOT NULL
);
CREATE INDEX idx_login_fails ON login_fails(phone, at);
