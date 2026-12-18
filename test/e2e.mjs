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
const fus = (await call('GET', '/api/records/follow_up'))[1];
check('跟進記錄有示範資料且帶記錄人', fus.length === 4 && fus.every((r) => r.created_by));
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
await as(ADMIN, () => call('POST', '/api/users', { name: '新店員', phone: '0944000001', role: 'clerk' }));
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


// ================= 知識庫（KB）=================
const kbRider = (await as(RIDER1, () => get('/api/records/kb_article')))[1];
check('KB：外送員看得到文章，但敏感組的「內部備註」被拿掉', kbRider.length === 4 && kbRider.every((a) => !('internal_note' in a)), JSON.stringify(kbRider[0]).slice(0, 160));
const kbAdmin = (await as(ADMIN, () => get('/api/records/kb_article')))[1];
check('KB：管理者看得到內部備註', kbAdmin.some((a) => a.internal_note));
check('KB：外送員不能新增文章', (await as(RIDER1, () => call('POST', '/api/records/kb_article', { title: 'x', folder: 1, status: '草稿', body: 'x' })))[0] === 403);
check('KB：同資料夾標題不能重複（規則）', (await as(CLERK, () => call('POST', '/api/records/kb_article', { title: '開店流程', folder: kbAdmin.find((a) => a.title === '開店流程').folder, status: '草稿', body: 'x' })))[0] === 422);
const kbSearch = async (key, query) => JSON.parse((await mcp(key, 'tools/call', { name: 'search_knowledge', arguments: { query } }))[1].result.content[0].text);
const hit = await kbSearch(rkey, '拿鐵偏酸怎麼辦');
check('KB：MCP 搜尋找得到「拿鐵偏酸」文章', hit.length >= 1 && hit[0].標題 === '拿鐵偏酸怎麼辦', JSON.stringify(hit).slice(0, 200));
check('KB：搜尋結果不含敏感的內部備註', !JSON.stringify(hit).includes('內部備註') && !JSON.stringify(hit).includes('90 元'));
check('KB：草稿文章搜尋不到', (await kbSearch(rkey, '對帳 差額')).length === 0);
check('後台收回外送員讀取 KB 權限', (await as(ADMIN, () => call('PUT', '/api/access/object_perms', { role: 'rider', object: 'kb_article', can_read: false, can_create: false, can_write: false, can_delete: false, scope: 'all' })))[0] === 200);
check('KB：收回後搜尋立刻查不到（AI 一樣）', (await kbSearch(rkey, '拿鐵偏酸怎麼辦')).length === 0 && (await as(RIDER1, () => get('/api/records/kb_article')))[0] === 403);

console.log(fails ? `\n${fails} 項失敗` : '\n全部通過');
process.exit(fails ? 1 : 0);
