// 端到端冒煙測試：需要先 `npm run db:local` 且 `npm run dev:noai` 開著（空資料庫）。
// 執行：node test/e2e.mjs
const O = process.env.BASE || 'http://127.0.0.1:8787';
let cookie = '';
let fails = 0;
const call = async (m, p, b, hdr = {}) => {
  const r = await fetch(O + p, { method: m, headers: { 'content-type': 'application/json', origin: O, cookie, ...hdr }, body: b ? JSON.stringify(b) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  let d = null; try { d = await r.json(); } catch {}
  return [r.status, d];
};
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(ok ? '✅' : '❌', name, ok ? '' : extra); };
const mcp = async (key, method, params) => {
  const r = await fetch(O + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return [r.status, await r.json().catch(() => null)];
};

// ---- 手機登入 ----
check('空資料庫要求建立管理者', (await call('GET', '/api/auth/state'))[1].setup_needed === true);
check('手機格式不對被擋', (await call('POST', '/api/auth/setup', { name: 'A', phone: 'abc', password: 'password123' }))[0] === 422);
check('建立店長（手機＋自訂密碼）', (await call('POST', '/api/auth/setup', { name: '店長', phone: '0911-111-111', password: 'password123' }))[0] === 201);
check('店長新增店員：不需要密碼', (await call('POST', '/api/users', { name: '小店員', phone: '0922333444', role: 'clerk' }))[0] === 201);
check('重複手機被擋', (await call('POST', '/api/users', { name: 'x', phone: '0922333444', role: 'clerk' }))[0] === 422);
cookie = '';
check('店員用「手機後六碼」登入', (await call('POST', '/api/auth/login', { phone: '0922333444', password: '333444' }))[0] === 200);
check('登入後不用改密碼就能用', (await call('GET', '/api/records/customer'))[0] === 200);
check('店員不能管使用者', (await call('GET', '/api/users'))[0] === 403);
cookie = '';
for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { phone: '0922333444', password: 'wrong' + i });
check('連續輸錯 5 次後鎖住（連對的也不行）', (await call('POST', '/api/auth/login', { phone: '0922333444', password: '333444' }))[0] === 429);

// ---- 布局與新元件 ----
cookie = '';
await call('POST', '/api/auth/login', { phone: '0911111111', password: 'password123' });
const meta = (await call('GET', '/api/meta'))[1];
check('有元件展示物件', meta.objects.some((o) => o.name === 'showcase'));
const types = new Set(meta.fields.filter((f) => f.object === 'showcase').map((f) => f.type));
for (const t of ['email', 'url', 'textarea', 'longtext', 'richtext', 'select', 'int', 'number', 'money', 'percent', 'date', 'time', 'datetime', 'duration', 'bool', 'attachment', 'link', 'table']) check(`元件展示含 ${t}`, types.has(t));
const sc = (await call('GET', '/api/records/showcase'))[1];
check('元件展示每個欄位都有值', sc.length === 1 && Object.entries(sc[0]).filter(([k]) => !['id', 'updated_at', 'updated_by'].includes(k)).every(([, v]) => v !== '' && !(Array.isArray(v) && !v.length)), JSON.stringify(sc[0]).slice(0, 200));
check('活動預訂有 3 筆獨立的預訂項目', (await call('GET', '/api/records/booking_item'))[1].length === 3);
check('訂單明細是子表（在訂單裡）', (await call('GET', '/api/records/order'))[1].every((o) => Array.isArray(o.items)));
check('預設布局有分組', meta.layouts.customer.groups.length === 2);

const lay = { columns: 1, groups: [{ label: '全部', items: ['phone', 'name', 'type', 'staff_no', 'note'] }], hidden: [] };
check('儲存布局', (await call('PUT', '/api/layouts/customer', lay))[0] === 200);
check('布局存下來了', (await call('GET', '/api/meta'))[1].layouts.customer.columns === 1);
check('必填欄位不能隱藏', (await call('PUT', '/api/layouts/customer', { ...lay, groups: [{ label: 'x', items: ['phone', 'type', 'staff_no', 'note'] }], hidden: ['name'] }))[0] === 422);
check('布局裡不存在的欄位被擋', (await call('PUT', '/api/layouts/customer', { ...lay, groups: [{ label: 'x', items: ['name', 'nope'] }] }))[0] === 422);
check('同一欄位放兩次被擋', (await call('PUT', '/api/layouts/customer', { ...lay, groups: [{ label: 'x', items: ['name', 'name'] }] }))[0] === 422);

// ---- 後台新增物件、元件、子表 ----
check('新增物件', (await call('POST', '/api/objects', { name: 'coupon', label: '優惠券', kind: '主檔' }))[0] === 201);
check('新增金額欄位', (await call('POST', '/api/fields', { object: 'coupon', name: 'amt', label: '面額', type: 'money' }))[0] === 201);
check('新增子表欄位', (await call('POST', '/api/fields', { object: 'coupon', name: 'rules', label: '使用條件', type: 'table', columns: [{ name: 'item', label: '品項', type: 'text' }, { name: 'min', label: '最低杯數', type: 'int' }] }))[0] === 201);
check('子表欄位 API Name 重複被擋', (await call('POST', '/api/fields', { object: 'coupon', name: 'rules2', label: 'x', type: 'table', columns: [{ name: 'a', label: 'a', type: 'text' }, { name: 'a', label: 'b', type: 'text' }] }))[0] === 422);
check('新元件寫入驗證：金額取兩位、子表整數', (await call('POST', '/api/records/coupon', { name: '九折', amt: '10.456', rules: [{ item: '拿鐵', min: 2 }] }))[0] === 201);
check('子表裡的整數格式錯也被擋', (await call('POST', '/api/records/coupon', { name: 'x', rules: [{ item: 'a', min: 1.5 }] }))[0] === 422);
const bad = await call('POST', '/api/records/showcase', { name: 'x', email: 'bad', discount: 150, age: 1.5 });
check('錯的電子郵件／百分比／整數被擋', bad[0] === 422 && bad[1].errors.length >= 3, JSON.stringify(bad[1]));


// ---- 跟進記錄 ----
const fuMeta = (await call('GET', '/api/meta'))[1];
check('有跟進記錄物件與規則', fuMeta.objects.some((o) => o.name === 'follow_up') && fuMeta.rules.filter((r) => r.object === 'follow_up').length === 2);
for (const [object, count] of Object.entries({customer: 50, drink: 16, order: 150, point: 144})) {
  const records = (await call('GET', '/api/records/' + object))[1];
  check('課堂示範資料 ' + object, records.length === count);
  if (object === 'order') check('訂單金額符合明細', records.every(o => o.total === o.items.reduce((n, row) => n + row.qty * row.unit_price, 0)));
}
const fus = (await call('GET', '/api/records/follow_up'))[1];
check('跟進記錄有示範資料且帶記錄人', fus.length === 45 && fus.filter((r) => r.created_by === 'demo-20261218').length === 41 && fus.every((r) => r.created_by));
check('跟進記錄只能指向存在的顧客', (await call('POST', '/api/records/follow_up', { customer: 9999, content: 'x', kind: '單純記錄' }))[0] === 422);
check('親自拜訪沒填地點被擋', (await call('POST', '/api/records/follow_up', { customer: 1, content: 'x', kind: '親自拜訪' }))[0] === 422);
check('緊急沒填下次跟進日被擋', (await call('POST', '/api/records/follow_up', { customer: 1, content: 'x', kind: '單純記錄', importance: '緊急' }))[0] === 422);
const okFu = await call('POST', '/api/records/follow_up', { customer: 1, content: '手機版寫的', kind: '親自拜訪', location: '門市', lat: '25.03', lng: 121.56, event_time: '2027-01-01T10:00' });
check('合法的跟進可以新增（定位座標會轉成數字）', okFu[0] === 201);
check('顧客有跟進時，刪不掉（還有資料指向它）', (await call('DELETE', '/api/records/customer/1'))[0] === 409);

// ---- 主要分類（布局規則）可以改 ----
const rules = (await call('GET', '/api/meta'))[1].rules;
const lr = rules.find((r) => r.object === 'order' && r.kind === 'layout');
check('訂單的主要分類帶有預設值設定', lr.config.defaults && lr.config.defaults['外送'].delivery_time === '15:00');
const cfg = { ...lr.config, defaults: { 外送: { delivery_time: '16:00' } } };
check('修改主要分類設定', (await call('PUT', '/api/rules/' + lr.id, { config: cfg }))[0] === 200);

// ---- MCP 看得到新元件，店員看不到敏感欄位 ----
const key = (await call('POST', '/api/me/keys', { label: 't' }))[1].key;
const schema = JSON.parse((await mcp(key, 'tools/call', { name: 'describe_schema', arguments: {} }))[1].result.content[0].text);
const showObj = schema.物件.find((o) => o.代號 === 'showcase');
check('MCP describe_schema 列出新元件類型', ['money', 'percent', 'bool', 'duration'].every((t) => showObj.欄位.some((f) => f.類型 === t)));


// ================= 權限系統（後台可設定）=================
const loginAs = async (phone, pw) => { cookie = ''; const r = await call('POST', '/api/auth/login', { phone, password: pw }); return r[0] === 200 ? cookie : null; };
const as = async (c, fn) => { const keep = cookie; cookie = c; try { return await fn(); } finally { cookie = keep; } };
const ADMIN = await loginAs('0911111111', 'password123');
const get = (path) => call('GET', path);

// 後台建使用者：外送員用「部門預設角色」，不指定個人角色
check('建立兩位外送部門的人（不指定個人角色）',
  (await as(ADMIN, () => call('POST', '/api/users', { name: '阿外', phone: '0933000001', department: 'delivery' })))[0] === 201
  && (await as(ADMIN, () => call('POST', '/api/users', { name: '小送', phone: '0933000002', department: 'delivery' })))[0] === 201);
const users = (await as(ADMIN, () => get('/api/users')))[1];
const r1 = users.find((u) => u.phone === '0933000001');
check('沿用部門預設角色：有效角色是外送員，來源寫明', r1.effective_label === '外送員' && /部門/.test(r1.source), JSON.stringify(r1));
const RIDER1 = await loginAs('0933000001', '000001');
const RIDER2 = await loginAs('0933000002', '000002');
await as(ADMIN, () => call('POST', '/api/users', { name: '新店員', phone: '0944000001', role: 'clerk', department: 'store' }));
const CLERK = await loginAs('0944000001', '000001');  // 前面的店員帳號已被登入鎖定測試鎖住，換一位

// 沒有任何角色 ＝ 什麼都不能做（預設拒絕）
await as(ADMIN, () => call('POST', '/api/users', { name: '無角色', phone: '0933000009', role: 'clerk' }));
const nobodyId = (await as(ADMIN, () => get('/api/users')))[1].find((u) => u.phone === '0933000009').id;
check('把人的角色與部門都清掉', (await as(ADMIN, () => call('PUT', '/api/users/' + nobodyId, { role: '', department: '' })))[0] === 200);
const NOBODY = await loginAs('0933000009', '000009');
check('沒有角色的人：meta 沒有任何物件', (await as(NOBODY, () => get('/api/meta')))[1].objects.length === 0);
check('沒有角色的人：讀顧客被擋', (await as(NOBODY, () => get('/api/records/customer')))[0] === 403);

// 外送員：只讀三個物件，看不到其他物件的存在
const rm = (await as(RIDER1, () => get('/api/meta')))[1];
check('外送員只看得到被授權的 6 個物件', rm.objects.map((o) => o.name).sort().join() === 'customer,drink,follow_up,kb_article,kb_folder,order', rm.objects.map((o) => o.name).join());
check('外送員讀顧客可以', (await as(RIDER1, () => get('/api/records/customer')))[0] === 200);
check('外送員讀沒授權的物件（元件展示）被擋', (await as(RIDER1, () => get('/api/records/showcase')))[0] === 403);
check('外送員不能新增顧客', (await as(RIDER1, () => call('POST', '/api/records/customer', { name: '偷建', phone: '0900', type: '一般' })))[0] === 403);
check('外送員不能改顧客', (await as(RIDER1, () => call('PUT', '/api/records/customer/1', { name: '被改了' })))[0] === 403);
check('外送員不能進後台 API', (await as(RIDER1, () => get('/api/access/overview')))[0] === 403 && (await as(RIDER1, () => get('/api/users')))[0] === 403);

// 資料範圍：只有自己建立的
check('外送員看不到別人寫的跟進（示範資料與店長寫的）', (await as(RIDER1, () => get('/api/records/follow_up')))[1].length === 0);
const mine = await as(RIDER1, () => call('POST', '/api/records/follow_up', { customer: 2, content: '阿外送完餐', kind: '單純記錄' }));
check('外送員可以新增自己的跟進', mine[0] === 201);
check('外送員看得到自己寫的，而且只有 1 筆', (await as(RIDER1, () => get('/api/records/follow_up')))[1].length === 1);
check('另一位外送員看不到阿外的跟進', (await as(RIDER2, () => get('/api/records/follow_up')))[1].length === 0);
check('另一位外送員直接讀那一筆也被擋', (await as(RIDER2, () => get('/api/records/follow_up/' + mine[1].id)))[0] === 403);
check('另一位外送員改那一筆也被擋', (await as(RIDER2, () => call('PUT', '/api/records/follow_up/' + mine[1].id, { content: '偷改' })))[0] === 403);
check('外送員自己的可以改', (await as(RIDER1, () => call('PUT', '/api/records/follow_up/' + mine[1].id, { content: '改過' })))[0] === 200);
check('外送員不能刪（沒有刪除權限）', (await as(RIDER1, () => call('DELETE', '/api/records/follow_up/' + mine[1].id)))[0] === 403);

// MCP 與 AI 走同一套
const rkey = (await as(RIDER1, () => call('POST', '/api/me/keys', { label: 'r' })))[1].key;
const rschema = JSON.parse((await mcp(rkey, 'tools/call', { name: 'describe_schema', arguments: {} }))[1].result.content[0].text);
check('MCP：外送員只看得到 6 個物件，並寫明資料範圍', rschema.物件.length === 6 && rschema.物件.find((o) => o.代號 === 'follow_up').資料範圍 === '只有自己建立的');
const rlist = await mcp(rkey, 'tools/call', { name: 'list_records', arguments: { object: 'follow_up' } });
check('MCP：列表一樣只有自己的 1 筆', JSON.parse(rlist[1].result.content[0].text).length === 1);
const rbad = await mcp(rkey, 'tools/call', { name: 'create_record', arguments: { object: 'customer', data: { name: 'MCP偷建', phone: '1', type: '一般' } } });
check('MCP：沒有新增權限被擋', rbad[1].result.isError === true || !!rbad[1].error, JSON.stringify(rbad[1]).slice(0, 160));

// 後台改權限，立刻生效，也能收回
const setPerm = (body) => as(ADMIN, () => call('PUT', '/api/access/object_perms', { role: 'rider', object: 'customer', can_read: true, can_create: false, can_write: false, can_delete: false, scope: 'all', ...body }));
check('後台給外送員「修改顧客」', (await setPerm({ can_write: true }))[0] === 200);
check('立刻生效：外送員可以改顧客', (await as(RIDER1, () => call('PUT', '/api/records/customer/1', { phone: '0900111222' })))[0] === 200);
check('後台收回', (await setPerm({ can_write: false }))[0] === 200);
check('立刻收回：外送員又不能改顧客', (await as(RIDER1, () => call('PUT', '/api/records/customer/1', { phone: '0900333444' })))[0] === 403);
const strange = await setPerm({ can_read: false, can_write: true });
check('只勾「修改」沒勾讀取：伺服器自動補上讀取', strange[0] === 200 && strange[1].can_read === 1);
await setPerm({});
check('資料範圍不是合法值被擋', (await setPerm({ scope: '亂寫' }))[0] === 422);

// 資料範圍：自己＋下屬（部門主管）
check('把「阿外」設成外送部門主管', (await as(ADMIN, () => call('PUT', '/api/access/departments/delivery', { manager_phone: '0933000001' })))[0] === 200);
check('外送員跟進範圍改成「自己＋下屬」', (await as(ADMIN, () => call('PUT', '/api/access/object_perms', { role: 'rider', object: 'follow_up', can_read: true, can_create: true, can_write: true, can_delete: false, scope: 'self_and_subordinates' })))[0] === 200);
const theirs = await as(RIDER2, () => call('POST', '/api/records/follow_up', { customer: 3, content: '小送的', kind: '單純記錄' }));
check('主管（阿外）看得到下屬（小送）寫的，加上自己的共 2 筆', (await as(RIDER1, () => get('/api/records/follow_up')))[1].length === 2);
check('下屬（小送）看不到主管的，只有自己 1 筆', (await as(RIDER2, () => get('/api/records/follow_up')))[1].length === 1);
check('主管可以改下屬的', (await as(RIDER1, () => call('PUT', '/api/records/follow_up/' + theirs[1].id, { content: '主管補充' })))[0] === 200);

// 有效權限檢視、稽核
const eff = (await as(ADMIN, () => get('/api/access/effective/' + r1.id)))[1];
const effFu = eff.objects.find((o) => o.name === 'follow_up');
check('有效權限：看得到的資料筆數與總數', effFu.visible === 2 && effFu.total >= 6, JSON.stringify(effFu));
check('有效權限：看不到沒授權的物件', eff.objects.find((o) => o.name === 'showcase').read === false);
const audit = (await as(ADMIN, () => get('/api/access/audit')))[1];
check('稽核：有權限異動紀錄', audit.some((a) => a.action === 'object_perm.update') && audit.some((a) => a.action === 'department.update'));
check('稽核：被擋下的嘗試有留紀錄（誰、做什麼）', audit.some((a) => a.action === 'denied' && a.actor === '0933000002' && /follow_up/.test(a.detail)));

// 角色、部門管理與防呆
check('新增角色：預設什麼權限都沒有', (await as(ADMIN, () => call('POST', '/api/access/roles', { name: 'barista', label: '吧台' })))[0] === 201);
await as(ADMIN, () => call('POST', '/api/users', { name: '吧台人', phone: '0933000010', role: 'barista' }));
const BAR = await loginAs('0933000010', '000010');
check('新角色一開始看不到任何物件', (await as(BAR, () => get('/api/meta')))[1].objects.length === 0);
check('代號格式不對被擋', (await as(ADMIN, () => call('POST', '/api/access/roles', { name: 'Bad Name', label: 'x' })))[0] === 422);
check('角色有人在用時不能刪', (await as(ADMIN, () => call('DELETE', '/api/access/roles/barista')))[0] === 409);
check('內建角色不能刪', (await as(ADMIN, () => call('DELETE', '/api/access/roles/manager')))[0] === 400);
check('不能取消內建管理者角色的管理者身分', (await as(ADMIN, () => call('PUT', '/api/access/roles/manager', { is_admin: false })))[0] === 400);
const adminId = users.find((u) => u.phone === '0911111111').id;
check('不能把最後一位管理者降級（不然沒人能管系統）', (await as(ADMIN, () => call('PUT', '/api/users/' + adminId, { role: 'clerk', department: '' })))[0] === 400);
check('不能把最後一位管理者停用', (await as(ADMIN, () => call('PUT', '/api/users/' + adminId, { disabled: true })))[0] === 400);
check('管理者角色不能被設定物件權限', (await as(ADMIN, () => call('PUT', '/api/access/object_perms', { role: 'manager', object: 'customer', can_read: false })))[0] === 400);
check('部門裡有人不能刪', (await as(ADMIN, () => call('DELETE', '/api/access/departments/delivery')))[0] === 409);
check('店員（有物件權限但不是管理者）進不了權限 API', (await as(CLERK, () => get('/api/access/audit')))[0] === 403);
const drinkId = (await as(ADMIN, () => get('/api/records/drink')))[1][0].id;
check('店員仍然不能刪除（設定檔給的）', (await as(CLERK, () => call('DELETE', '/api/records/drink/' + drinkId)))[0] === 403);
check('沒有權限的人問不存在的編號，也只得到「沒權限」，不洩漏存不存在', (await as(RIDER1, () => call('DELETE', '/api/records/showcase/99999')))[0] === 403 && (await as(RIDER1, () => get('/api/records/showcase/99999')))[0] === 403);


// ================= 知識庫（KB）：資料夾樹＋政策物件 =================
const names = (rows, k) => rows.map((r) => r[k]).sort().join('、');
const kbAdminArts = (await as(ADMIN, () => get('/api/records/kb_article')))[1];
check('KB：管理者看得到全部 38 篇（5 篇示範＋16 情境＋16 參考答案＋1 Skill）與內部備註', kbAdminArts.length === 38 && kbAdminArts.some((a) => a.internal_note), String(kbAdminArts.length));
const polAdmin = (await as(ADMIN, () => get('/api/records/kb_policy')))[1];
check('KB：政策是物件，有子表「對象」，共 7 條', polAdmin.length === 7 && polAdmin.every((p) => Array.isArray(p.subjects) && p.subjects.length), JSON.stringify(polAdmin[0]).slice(0, 200));
check('KB：政策只有管理者能看（外送員、店員都被擋）', (await as(RIDER1, () => get('/api/records/kb_policy')))[0] === 403 && (await as(CLERK, () => get('/api/records/kb_policy')))[0] === 403);

const riderArts = (await as(RIDER1, () => get('/api/records/kb_article')))[1];
const plain = (rows) => rows.filter((a) => !a.title.startsWith('情境') && !a.title.startsWith('Skill'));
check('KB：外送員依政策只看得到開店流程與外送範圍（草稿被單篇拒絕、客訴與大客戶沒開給他），另外看得到 16 個情境與 Skill', names(plain(riderArts), 'title') === '外送範圍與時間、開店流程' && riderArts.length === 19, String(riderArts.length));
check('KB：外送員看不到講師參考答案（沒有政策＝預設拒絕）', !riderArts.some((a) => a.title.startsWith('參考答案')));
check('KB：敏感欄位「內部備註」仍被拿掉', riderArts.every((a) => !('internal_note' in a)));
const riderFolders = (await as(RIDER1, () => get('/api/records/kb_folder')))[1];
check('KB：資料夾也依政策過濾（外送員 4 個）', names(riderFolders, 'name') === 'Skill 做事方法、外送規範、營業 SOP、練習情境', names(riderFolders, 'name'));
const clerkArts = (await as(CLERK, () => get('/api/records/kb_article')))[1];
check('KB：店員（門市部門）看得到 22 篇（5 篇示範＋16 情境＋Skill；參考答案看不到）', clerkArts.length === 22, names(clerkArts, 'title'));
const idOf = (rows, t) => rows.find((r) => r.title === t || r.name === t).id;
check('KB：讀取不在範圍的單篇被擋（外送員讀拿鐵文章）', (await as(RIDER1, () => get('/api/records/kb_article/' + idOf(kbAdminArts, '拿鐵偏酸怎麼辦'))))[0] === 403);

// 操作權限與政策是兩層：外送員先被授權「可修改文章」，但政策只讓他編輯「外送規範」
check('後台給外送員「新增、修改文章」', (await as(ADMIN, () => call('PUT', '/api/access/object_perms', { role: 'rider', object: 'kb_article', can_read: true, can_create: true, can_write: true, can_delete: false, scope: 'policy' })))[0] === 200);
check('KB：外送員可以改「外送規範」底下的文章（政策給了編輯）', (await as(RIDER1, () => call('PUT', '/api/records/kb_article/' + idOf(kbAdminArts, '外送範圍與時間'), { tags: '外送 範圍 保溫 時間 雨天' })))[0] === 200);
check('KB：外送員改「營業 SOP」文章被擋（政策只給檢視）', (await as(RIDER1, () => call('PUT', '/api/records/kb_article/' + idOf(kbAdminArts, '開店流程'), { tags: '亂改' })))[0] === 403);
const folders = (await as(ADMIN, () => get('/api/records/kb_folder')))[1];
const deliveryFolder = idOf(folders, '外送規範');
const sopFolder = idOf(folders, '營業 SOP');
check('KB：外送員在「外送規範」新增文章可以', (await as(RIDER1, () => call('POST', '/api/records/kb_article', { title: '雨天外送', folder: deliveryFolder, status: '草稿', body: '雨天加 10 分鐘' })))[0] === 201);
check('KB：外送員在「營業 SOP」新增文章被擋（沒有編輯權）', (await as(RIDER1, () => call('POST', '/api/records/kb_article', { title: '亂建', folder: sopFolder, status: '草稿', body: 'x' })))[0] === 403);
const rainId = idOf((await as(RIDER1, () => get('/api/records/kb_article')))[1], '雨天外送');
check('KB：把文章搬進沒編輯權的資料夾也被擋', (await as(RIDER1, () => call('PUT', '/api/records/kb_article/' + rainId, { folder: sopFolder })))[0] === 403);
check('KB：店員不能改「取代」資料夾「大客戶」的文章（只有檢視）', (await as(CLERK, () => call('PUT', '/api/records/kb_article/' + idOf(kbAdminArts, 'VIP 客人招待'), { tags: 'x' })))[0] === 403);
check('KB：店員可以改「客訴處理」的文章（門市部門有編輯）', (await as(CLERK, () => call('PUT', '/api/records/kb_article/' + idOf(kbAdminArts, '拿鐵偏酸怎麼辦'), { tags: '拿鐵 酸 客訴 重做 淺焙' })))[0] === 200);

// 搜尋（AI／MCP）與讀取紀錄
const kbSearch = async (key, query, kind) => JSON.parse((await mcp(key, 'tools/call', { name: 'search_knowledge', arguments: { query, kind } }))[1].result.content[0].text);
check('KB：外送員搜不到沒開給他的「拿鐵偏酸」文章', !(await kbSearch(rkey, '拿鐵偏酸怎麼辦')).some((h) => h.標題 === '拿鐵偏酸怎麼辦'));
const hit = (await kbSearch(rkey, '開店前 預熱')).filter((h) => h.標題 === '開店流程');
check('KB：外送員搜得到有權限的「開店流程」，且沒有內部備註', hit.length === 1 && !JSON.stringify(hit).includes('零用金短少'), JSON.stringify(hit).slice(0, 160));
check('KB：草稿被單篇政策拒絕，搜尋不到', !(await kbSearch(rkey, '對帳 差額')).some((h) => h.標題 === '關店對帳（草稿）'));
const akey = (await as(ADMIN, () => call('POST', '/api/me/keys', { label: 'a2' })))[1].key;
check('Skill：用 kind=Skill 能找到「需求拆物件 SOP」，包含步驟與輸出格式', (await kbSearch(rkey, '新需求 拆物件 設計', 'Skill')).some((h) => h.標題 === 'Skill：需求拆物件 SOP' && String(h.內容).includes('輸出格式')));
check('Skill：kind=Skill 不會混進一般文章', (await kbSearch(rkey, '新需求 拆物件 設計', 'Skill')).every((h) => h.類型 === 'Skill'));
check('參考答案是草稿：連管理者的 AI／MCP 搜尋也不會用到', !(await kbSearch(akey, '參考答案 要新增的物件 連鎖展店')).some((h) => String(h.標題).startsWith('參考答案')));
const scen = kbAdminArts.filter((a) => a.title.startsWith('情境'));
const answers = kbAdminArts.filter((a) => a.title.startsWith('參考答案'));
check('16 個練習情境、16 份參考答案', scen.length === 16 && answers.length === 16, `${scen.length}/${answers.length}`);
check('每份參考答案至少新增 3 個物件', answers.every((a) => { const m = /要新增的物件（(\d+) 個）/.exec(a.body); return m && Number(m[1]) >= 3; }));
check('每個情境都要求至少 3 個物件並附先想一想', scen.every((a) => a.body.includes('至少 3 個') && a.body.includes('先想一想')));
await as(RIDER1, () => get('/api/records/kb_article/' + idOf(kbAdminArts, '開店流程')));
const audit2 = (await as(ADMIN, () => get('/api/access/audit')))[1];
check('KB：讀取文章有留紀錄（誰讀了哪篇）', audit2.some((a) => a.action === 'kb.read' && /開店流程|外送範圍/.test(a.detail)));

// 政策改了立刻生效：把「客訴處理」的政策停用 → 店員（門市）預設拒絕
const complaint = polAdmin.find((p) => p.reason === '客訴只有門市處理');
check('管理者停用「客訴處理」的政策', (await as(ADMIN, () => call('PUT', '/api/records/kb_policy/' + complaint.id, { status: '停用' })))[0] === 200);
check('KB：政策停用後，店員立刻看不到客訴文章（預設拒絕）', !(await as(CLERK, () => get('/api/records/kb_article')))[1].some((a) => a.title === '拿鐵偏酸怎麼辦'));
check('管理者重新啟用', (await as(ADMIN, () => call('PUT', '/api/records/kb_policy/' + complaint.id, { status: '生效' })))[0] === 200);
check('KB：重新啟用後店員又看得到', (await as(CLERK, () => get('/api/records/kb_article')))[1].some((a) => a.title === '拿鐵偏酸怎麼辦'));
check('「依知識庫政策」不能用在別的物件', (await as(ADMIN, () => call('PUT', '/api/access/object_perms', { role: 'rider', object: 'customer', can_read: true, scope: 'policy' })))[0] === 422);
check('政策規則：套用到資料夾卻沒選資料夾被擋', (await as(ADMIN, () => call('POST', '/api/records/kb_policy', { target_type: '資料夾', mode: '追加', status: '草稿', subjects: [] })))[0] === 422);
check('有效權限：外送員的知識文章看得到 20 筆（開店流程、外送範圍、新建一篇＋16 情境＋Skill）', (await as(ADMIN, () => get('/api/access/effective/' + r1.id)))[1].objects.find((o) => o.name === 'kb_article').visible === 20);


// ================= 用 MCP 改架構（管理者專用）=================
const tool = async (key, name, args) => { const r = (await mcp(key, 'tools/call', { name, arguments: args }))[1].result; return { err: !!r.isError, out: r.content[0].text }; };
const J = (t) => { try { return JSON.parse(t); } catch { return {}; } };
check('MCP 改架構：外送員（非管理者）不能建物件', (await tool(rkey, 'create_object', { name: 'hack', label: '偷建' })).err);
check('MCP 改架構：外送員不能看 describe_access', (await tool(rkey, 'describe_access', {})).err);
check('MCP：管理者建立物件「分店」', !(await tool(akey, 'create_object', { name: 'branch', label: '分店', kind: '主檔', description: '連鎖分店' })).err);
check('MCP：重複建立同名物件被擋', (await tool(akey, 'create_object', { name: 'branch', label: '分店' })).err);
check('MCP：加選單欄位', !(await tool(akey, 'add_field', { object: 'branch', name: 'status', label: '狀態', type: 'select', options: ['籌備中', '營業中', '歇業'] })).err);
check('MCP：加子表欄位「營業時段」', !(await tool(akey, 'add_field', { object: 'branch', name: 'hours', label: '營業時段', type: 'table', columns: [{ name: 'weekday', label: '星期', type: 'text' }, { name: 'open', label: '開店', type: 'text' }] })).err);
check('MCP：連結欄位指向不存在的物件被擋', (await tool(akey, 'add_field', { object: 'branch', name: 'x', label: 'X', type: 'link', link_to: 'nope' })).err);
check('MCP：訂單加「分店」連結', !(await tool(akey, 'add_field', { object: 'order', name: 'branch', label: '分店', type: 'link', link_to: 'branch' })).err);
check('MCP：加規則（分店名稱不可重複）', !(await tool(akey, 'add_rule', { object: 'branch', kind: 'unique', label: '分店名稱不可重複', config: { fields: ['name'] } })).err);
check('MCP：不認得的規則種類被擋', (await tool(akey, 'add_rule', { object: 'branch', kind: 'magic', label: 'x', config: {} })).err);
const rbr = async () => J((await mcp(rkey, 'tools/call', { name: 'describe_schema', arguments: {} }))[1].result.content[0].text).物件.some((o) => o.代號 === 'branch');
check('新物件預設拒絕：外送員的物件清單裡沒有「分店」', !(await rbr()));
check('MCP：替外送員設定「分店」唯讀（資料範圍 all）', !(await tool(akey, 'set_object_permission', { role: 'rider', object: 'branch', can_read: true, scope: 'all' })).err);
const mk = await mcp(akey, 'tools/call', { name: 'create_record', arguments: { object: 'branch', data: { name: '信義店', status: '營業中', hours: [{ weekday: '一', open: '08:00' }] } } });
check('架構改完立刻能用：新增一筆分店資料（含子表）', !mk[1].result.isError, JSON.stringify(mk[1]).slice(0, 160));
check('架構改完立刻能用：同名分店被規則擋下', (await mcp(akey, 'tools/call', { name: 'create_record', arguments: { object: 'branch', data: { name: '信義店', status: '營業中' } } }))[1].result.isError === true);
check('外送員看得到新物件，但不能新增', (await rbr()) && (await mcp(rkey, 'tools/call', { name: 'create_record', arguments: { object: 'branch', data: { name: '偷建店' } } }))[1].result.isError === true);
const da = J((await tool(akey, 'describe_access', {})).out);
check('MCP：describe_access 列出角色與可用值', da.角色?.length >= 3 && da.欄位類型?.includes('table') && da.物件權限?.some((p) => p.物件 === 'branch'));
check('MCP 改架構有留稽核紀錄', (await as(ADMIN, () => get('/api/access/audit')))[1].some((a) => a.action === 'mcp.create_object' && /branch/.test(a.detail)));


// ================= MCP：刪除資料、建使用者與給權限 =================
const mkb = await mcp(akey, 'tools/call', { name: 'create_record', arguments: { object: 'branch', data: { name: '待刪分店', status: '籌備中' } } });
const delId = J(mkb[1].result.content[0].text).id;
check('MCP：刪除前沒帶 confirm 會被擋（要先問使用者）', (await tool(akey, 'delete_record', { object: 'branch', id: delId, confirm: false })).err);
check('MCP：外送員沒有刪除權限，刪不掉（即使帶 confirm）', (await tool(rkey, 'delete_record', { object: 'branch', id: delId, confirm: true })).err);
check('MCP：管理者確認後可刪除', !(await tool(akey, 'delete_record', { object: 'branch', id: delId, confirm: true })).err);
check('MCP：刪掉的資料真的不見了', (await tool(akey, 'get_record', { object: 'branch', id: delId })).err);
const cust1 = (await tool(akey, 'list_records', { object: 'customer', limit: 1 }));
check('MCP：還有別的資料指向它就不能刪（顧客有訂單）', (await tool(akey, 'delete_record', { object: 'customer', id: 1, confirm: true })).err);
check('MCP：刪除有留稽核紀錄', (await as(ADMIN, () => get('/api/access/audit')))[1].some((a) => a.action === 'mcp.delete_record'));

check('MCP：非管理者不能建使用者、角色、部門', (await tool(rkey, 'create_user', { name: 'x', phone: '0955000001', role: 'clerk' })).err && (await tool(rkey, 'create_role', { name: 'zz', label: 'ZZ' })).err && (await tool(rkey, 'create_department', { name: 'zz', label: 'ZZ' })).err);
check('MCP：建立角色「督導」', !(await tool(akey, 'create_role', { name: 'supervisor', label: '督導', description: '巡店用' })).err);
check('MCP：新角色預設沒有任何權限（預設拒絕）', J((await tool(akey, 'describe_access', {})).out).物件權限.filter((p) => p.角色 === 'supervisor').length === 0);
check('MCP：建立部門並指定預設角色', !(await tool(akey, 'create_department', { name: 'ops', label: '營運部', default_role: 'supervisor' })).err);
check('MCP：給督導「分店」唯讀、「顧客」唯讀', !(await tool(akey, 'set_object_permission', { role: 'supervisor', object: 'branch', can_read: true, scope: 'all' })).err && !(await tool(akey, 'set_object_permission', { role: 'supervisor', object: 'customer', can_read: true, scope: 'all' })).err);
check('MCP：建立使用者（只給部門，角色沿用部門預設）', !(await tool(akey, 'create_user', { name: '督導小李', phone: '0955111222', department: 'ops' })).err);
const us = J((await tool(akey, 'list_users', {})).out).使用者;
const lee = us.find((u) => u.phone === '0955111222');
check('MCP：list_users 顯示有效角色來自部門預設', lee && lee.effective_role === 'supervisor' && lee.source !== '', JSON.stringify(lee).slice(0, 160));
check('MCP：重複的手機被擋', (await tool(akey, 'create_user', { name: '重複', phone: '0955111222', department: 'ops' })).err);
check('MCP：新使用者能用手機＋後六碼登入，只看得到被授權的物件', await (async () => {
  const L = await loginAs('0955111222', '111222');
  const sch = await as(L, () => get('/api/meta'));
  const names = sch[1].objects.map((o) => o.name).sort().join();
  return names === 'branch,customer';
})());
check('MCP：用手機改個人角色（個人角色蓋過部門）', !(await tool(akey, 'update_user', { phone: '0955111222', role: 'clerk' })).err && J((await tool(akey, 'list_users', {})).out).使用者.find((u) => u.phone === '0955111222').effective_role === 'clerk');
check('MCP：清掉個人角色又回到部門預設', !(await tool(akey, 'update_user', { phone: '0955111222', role: '' })).err && J((await tool(akey, 'list_users', {})).out).使用者.find((u) => u.phone === '0955111222').effective_role === 'supervisor');
check('MCP：設定欄位組權限（督導可讀敏感組）', !(await tool(akey, 'set_field_group_permission', { role: 'supervisor', perm_group: 1, can_read: true, can_write: false })).err);
check('MCP：停用使用者後不能登入', !(await tool(akey, 'update_user', { phone: '0955111222', disabled: true })).err && (await call('POST', '/api/auth/login', { phone: '0955111222', password: '111222' }))[0] !== 200);
check('MCP：不能把最後一位管理者降權', (await tool(akey, 'update_user', { phone: '0911111111', role: 'clerk' })).err);

// ================= 左側圖示列：模組 =================
{
  const meta = (await as(ADMIN, () => get('/api/meta')))[1];
  check('模組：meta 帶出模組清單', Array.isArray(meta.modules) && meta.modules.length >= 5);
  check('模組：顧客屬於銷售、知識文章屬於知識庫', meta.objects.find((o) => o.name === 'customer').module === 'sales' && meta.objects.find((o) => o.name === 'kb_article').module === 'knowledge');
  check('模組：建立物件時指定不存在的模組被擋', (await as(ADMIN, () => call('POST', '/api/objects', { name: 'modx', label: 'x', module: 'nope' })))[0] === 422);
  check('模組：既有物件可改所屬模組', (await as(ADMIN, () => call('PUT', '/api/objects/point', { module: 'menu' })))[0] === 200 && (await as(ADMIN, () => get('/api/meta')))[1].objects.find((o) => o.name === 'point').module === 'menu');
  check('模組：建立物件可指定模組', (await as(ADMIN, () => call('POST', '/api/objects', { name: 'mody', label: 'y', module: 'menu' })))[0] === 201 && (await as(ADMIN, () => get('/api/meta')))[1].objects.find((o) => o.name === 'mody').module === 'menu');
}

console.log(fails ? `\n${fails} 項失敗` : '\n全部通過');
process.exit(fails ? 1 : 0);
