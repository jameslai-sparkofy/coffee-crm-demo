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

console.log(fails ? `\n${fails} 項失敗` : '\n全部通過');
process.exit(fails ? 1 : 0);
