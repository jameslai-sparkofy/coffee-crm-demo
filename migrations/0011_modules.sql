-- 左邊圖示列的「模組」：每個物件歸屬一個模組，選單依模組分組（比照 AICE 的 App／選單）
CREATE TABLE modules (
  name  TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  icon  TEXT NOT NULL DEFAULT 'grid',
  sort  INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE objects ADD COLUMN module TEXT NOT NULL DEFAULT '';

INSERT INTO modules (name,label,icon,sort) VALUES
 ('sales','銷售','users',1),
 ('menu','商品','cup',2),
 ('store','門市活動','store',3),
 ('knowledge','知識庫','book',4),
 ('demo','元件示範','grid',5);

UPDATE objects SET module='sales' WHERE name IN ('customer','order','follow_up','coupon','point');
UPDATE objects SET module='menu' WHERE name IN ('drink');
UPDATE objects SET module='store' WHERE name IN ('booking','booking_item','branch');
UPDATE objects SET module='knowledge' WHERE name IN ('kb_folder','kb_article','kb_policy');
UPDATE objects SET module='demo' WHERE name IN ('showcase');
