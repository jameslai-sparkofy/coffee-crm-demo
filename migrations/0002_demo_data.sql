-- 示範資料。全新資料庫時 id 依序為：顧客 1-3、飲品 4-7、訂單 8-9、點數 10-11。
INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES
 ('customer','{"name":"王小明","phone":"0912000111","type":"一般","staff_no":"","note":"喜歡少冰"}','seed',datetime('now'),'seed',datetime('now')),
 ('customer','{"name":"陳小美","phone":"0922000222","type":"學生","staff_no":"","note":""}','seed',datetime('now'),'seed',datetime('now')),
 ('customer','{"name":"林店員","phone":"0933000333","type":"員工","staff_no":"E001","note":""}','seed',datetime('now'),'seed',datetime('now')),
 ('drink','{"name":"拿鐵","size":"中","price":120,"cost":35}','seed',datetime('now'),'seed',datetime('now')),
 ('drink','{"name":"拿鐵","size":"大","price":150,"cost":45}','seed',datetime('now'),'seed',datetime('now')),
 ('drink','{"name":"美式","size":"中","price":90,"cost":20}','seed',datetime('now'),'seed',datetime('now')),
 ('drink','{"name":"手沖單品","size":"中","price":180,"cost":60}','seed',datetime('now'),'seed',datetime('now')),
 ('order','{"customer":1,"category":"堂食","table_no":"A3","address":"","delivery_time":"","company":"","tax_id":"","items":[{"drink":4,"qty":2,"unit_price":120},{"drink":6,"qty":1,"unit_price":90}],"total":330,"status":"已取餐","internal_note":""}','seed',datetime('now'),'seed',datetime('now')),
 ('order','{"customer":2,"category":"外送","table_no":"","address":"台北市信義路 100 號","delivery_time":"15:30","company":"","tax_id":"","items":[{"drink":5,"qty":1,"unit_price":150}],"total":150,"status":"製作中","internal_note":""}','seed',datetime('now'),'seed',datetime('now')),
 ('point','{"customer":1,"order":8,"delta":6,"reason":"消費加點"}','seed',datetime('now'),'seed',datetime('now')),
 ('point','{"customer":2,"order":9,"delta":3,"reason":"消費加點"}','seed',datetime('now'),'seed',datetime('now'));
