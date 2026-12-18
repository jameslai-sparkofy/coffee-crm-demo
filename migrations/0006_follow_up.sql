-- 跟進記錄：參考元心的「跟進記錄」。同一種資料，電腦版（時間軸）與手機版 EMP（動態牆）共用。
-- 重點：它是一個獨立物件，用「關聯：連結」指向顧客與訂單，所以顧客頁、訂單頁都能拉出自己的時間軸。

INSERT INTO objects (name,label,kind,description) VALUES
 ('follow_up','跟進記錄','單據','業務與店員每次跟客人的互動：打電話、LINE、拜訪、客訴。用「連結」指向顧客與訂單（不是子表：它有自己的編號，顧客頁和訂單頁都要能看到它）。電腦版在顧客頁看時間軸，手機版 EMP 看動態牆。');

INSERT INTO fields (object,name,label,type,options,link_to,perm_group,required,readonly,sort,default_value) VALUES
 ('follow_up','customer','關聯顧客','link',NULL,'customer',0,1,0,1,NULL),
 ('follow_up','order','關聯訂單','link',NULL,'order',0,0,0,2,NULL),
 ('follow_up','content','跟進內容','longtext',NULL,NULL,0,1,0,3,NULL),
 ('follow_up','kind','跟進方式','select','["單純記錄","電話連絡","LINE","親自拜訪","客戶反饋"]',NULL,0,1,0,4,'單純記錄'),
 ('follow_up','event','事件標籤','select','["拜訪","送樣","報價","外送","客訴","點數","其他"]',NULL,0,0,0,5,NULL),
 ('follow_up','importance','重要性','select','["一般","重要","緊急"]',NULL,0,0,0,6,'一般'),
 ('follow_up','event_time','發生時間','datetime',NULL,NULL,0,0,0,7,NULL),
 ('follow_up','next_date','下次跟進日','date',NULL,NULL,0,0,0,8,NULL),
 ('follow_up','location','地點','text',NULL,NULL,0,0,0,9,NULL),
 ('follow_up','lat','緯度','number',NULL,NULL,0,0,0,10,NULL),
 ('follow_up','lng','經度','number',NULL,NULL,0,0,0,11,NULL),
 ('follow_up','photo','照片或附件（簡化版：只存檔名）','attachment',NULL,NULL,0,0,0,12,NULL);

-- 規則：跟元心的做法一樣，「到場」類要有地點；緊急的一定要排下次跟進
INSERT INTO rules (object,kind,label,config) VALUES
 ('follow_up','cond_required','親自拜訪時，地點必填','{"when_field":"kind","equals":"親自拜訪","require":"location"}'),
 ('follow_up','cond_required','重要性是「緊急」時，下次跟進日必填','{"when_field":"importance","equals":"緊急","require":"next_date"}');

INSERT INTO layouts (object,config,updated_by,updated_at) VALUES
 ('follow_up','{"columns":2,"groups":[{"label":"跟進對象","items":["customer","order"]},{"label":"內容","items":["content","kind","event","importance","event_time"]},{"label":"定位","items":["location","lat","lng"]},{"label":"後續","items":["next_date","photo"]}],"hidden":[]}','seed',datetime('now'));

-- 示範資料：顧客 1-3、訂單 8-9（全新資料庫的編號）。時間以台灣（UTC+8）為準，這樣手機上看到的「幾小時前」才對。
INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES
 ('follow_up', json_object('customer',2,'order',9,'content','客人說拿鐵偏酸，想改成淺焙豆。已跟吧檯確認下週三可以調整，到時再回電。','kind','電話連絡','event','客訴','importance','重要','event_time',strftime('%Y-%m-%dT%H:%M','now','+8 hours','-2 day'),'next_date',date('now','+8 hours','+1 day')),'seed',datetime('now','-2 day'),'seed',datetime('now','-2 day')),
 ('follow_up', json_object('customer',1,'content','生日當月，LINE 傳了免費升大杯的優惠。對方已讀，說週末會來。','kind','LINE','event','點數','importance','一般','event_time',strftime('%Y-%m-%dT%H:%M','now','+8 hours','-1 day')),'seed',datetime('now','-1 day'),'seed',datetime('now','-1 day')),
 ('follow_up', json_object('customer',3,'content','公司團購 20 杯，送到門口時跟總務聊了下個月的活動預訂。','kind','親自拜訪','event','拜訪','importance','一般','event_time',strftime('%Y-%m-%dT%H:%M','now','+8 hours','-1 day'),'location','台北市信義區松仁路 1 號','lat',25.0375,'lng',121.5679,'next_date',date('now','+8 hours')),'seed',datetime('now','-1 day'),'seed',datetime('now','-1 day')),
 ('follow_up', json_object('customer',2,'content','想問聖誕節有沒有限定飲品，先報價單杯 150 元，等她回覆人數。','kind','單純記錄','event','報價','importance','緊急','event_time',strftime('%Y-%m-%dT%H:%M','now','+8 hours','-3 hour'),'next_date',date('now','+8 hours','-1 day')),'seed',datetime('now','-3 hour'),'seed',datetime('now','-3 hour'));
