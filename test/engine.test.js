import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRules, findReferences, stripRecord } from '../src/engine.js';

const orderItems = [
  { name: 'drink', label: '飲品', type: 'link', link_to: 'drink' },
  { name: 'qty', label: '杯數', type: 'number' },
  { name: 'unit_price', label: '單價', type: 'number' },
];
const f = (object, name, label, type, extra = {}) => ({
  object, name, label, type, options: [], link_to: null, perm_group: 0, required: 0, readonly: 0, ...extra,
});
const meta = {
  fields: [
    f('customer', 'name', '姓名', 'text', { required: 1 }),
    f('customer', 'phone', '手機', 'text', { required: 1 }),
    f('customer', 'type', '類型', 'select', { options: ['一般', '學生', '員工'], required: 1 }),
    f('customer', 'staff_no', '員工編號', 'text'),
    f('customer', 'note', '內部備註', 'text', { perm_group: 1 }),
    f('order', 'customer', '顧客', 'link', { link_to: 'customer', required: 1 }),
    f('order', 'category', '訂單類型', 'select', { options: ['堂食', '外送', '團購'], required: 1 }),
    f('order', 'table_no', '桌號', 'text'),
    f('order', 'address', '外送地址', 'text'),
    f('order', 'items', '訂單明細', 'table', { options: orderItems }),
    f('order', 'total', '合計', 'number', { readonly: 1 }),
    f('order', 'status', '狀態', 'select', { options: ['待製作', '製作中', '已完成', '已取餐'], required: 1 }),
  ],
  rules: [
    { object: 'customer', kind: 'unique', label: '手機不可重複', enabled: 1, config: { fields: ['phone'] } },
    { object: 'customer', kind: 'cond_required', label: '員工要有編號', enabled: 1, config: { when_field: 'type', equals: '員工', require: 'staff_no' } },
    { object: 'order', kind: 'sum_product', label: '合計', enabled: 1, config: { target: 'total', table: 'items', a: 'qty', b: 'unit_price' } },
    { object: 'order', kind: 'layout', label: '依類型', enabled: 1, config: { when_field: 'category', cases: { 堂食: { show: ['table_no'], required: ['table_no'] }, 外送: { show: ['address'], required: ['address'] } } } },
    { object: 'order', kind: 'transition', label: '狀態只能往前', enabled: 1, config: { field: 'status', order: ['待製作', '製作中', '已完成', '已取餐'] } },
  ],
  perms: [
    { role: 'clerk', perm_group: 0, can_read: 1, can_write: 1 },
    { role: 'clerk', perm_group: 1, can_read: 0, can_write: 0 },
    { role: 'manager', perm_group: 0, can_read: 1, can_write: 1 },
    { role: 'manager', perm_group: 1, can_read: 1, can_write: 1 },
  ],
};
const exists = () => true;
const run = (object, incoming, o = {}) =>
  applyRules({ meta, object, incoming, existing: null, role: 'clerk', others: [], linkExists: exists, ...o });

test('手機重複會被擋', () => {
  const r = run('customer', { name: 'A', phone: '0912', type: '一般' }, { others: [{ id: 1, data: { phone: '0912' } }] });
  assert.ok(r.errors.some((e) => e.includes('手機不可重複')));
});
test('手機不同就過', () => {
  const r = run('customer', { name: 'A', phone: '0999', type: '一般' }, { others: [{ id: 1, data: { phone: '0912' } }] });
  assert.deepEqual(r.errors, []);
});
test('員工類型沒填編號會被擋，填了就過', () => {
  assert.ok(run('customer', { name: 'A', phone: '1', type: '員工' }).errors.some((e) => e.includes('員工編號')));
  assert.deepEqual(run('customer', { name: 'A', phone: '1', type: '員工', staff_no: 'E1' }).errors, []);
});
test('合計由明細算出，使用者手填的合計會被覆蓋', () => {
  const r = run('order', {
    customer: 1, category: '堂食', table_no: 'A1', status: '待製作', total: 999,
    items: [{ drink: 1, qty: 2, unit_price: 120 }, { drink: 2, qty: 1, unit_price: 90 }],
  });
  assert.deepEqual(r.errors, []);
  assert.equal(r.data.total, 330);
});
test('外送沒填地址會被擋；堂食的桌號必填', () => {
  assert.ok(run('order', { customer: 1, category: '外送', status: '待製作' }).errors.some((e) => e.includes('外送地址')));
  assert.ok(run('order', { customer: 1, category: '堂食', status: '待製作' }).errors.some((e) => e.includes('桌號')));
});
test('換成別的類型，不顯示的欄位會被清空', () => {
  const r = run('order', { customer: 1, category: '外送', address: '某地', table_no: 'A1', status: '待製作' });
  assert.equal(r.data.table_no, '');
  assert.deepEqual(r.errors, []);
});
test('狀態不能跳級或倒退', () => {
  const existing = { customer: 1, category: '堂食', table_no: 'A1', status: '待製作', items: [], total: 0 };
  const skip = applyRules({ meta, object: 'order', incoming: { status: '已取餐' }, existing, role: 'clerk', others: [], linkExists: exists });
  assert.ok(skip.errors.some((e) => e.includes('不能從')));
  const ok = applyRules({ meta, object: 'order', incoming: { status: '製作中' }, existing, role: 'clerk', others: [], linkExists: exists });
  assert.deepEqual(ok.errors, []);
});
test('連結的對象不存在會被擋', () => {
  const r = run('order', { customer: 99, category: '堂食', table_no: 'A1', status: '待製作' }, { linkExists: () => false });
  assert.ok(r.errors.some((e) => e.includes('不存在')));
});
test('店員看不到敏感欄位；店長看得到', () => {
  const row = { id: 1, data: { name: 'A', phone: '1', type: '一般', note: '秘密' } };
  assert.equal('note' in stripRecord(meta, 'customer', row, 'clerk'), false);
  assert.equal(stripRecord(meta, 'customer', row, 'manager').note, '秘密');
});
test('店員不能改敏感欄位', () => {
  const existing = { name: 'A', phone: '1', type: '一般', staff_no: '', note: '秘密' };
  const r = applyRules({ meta, object: 'customer', incoming: { note: '改掉' }, existing, role: 'clerk', others: [], linkExists: exists });
  assert.ok(r.errors.some((e) => e.includes('不能修改')));
  assert.equal(r.data.note, '秘密');
});
test('被指向的資料能找出引用，避免變孤兒', () => {
  const rows = [
    { id: 8, object: 'order', data: { customer: 1, items: [{ drink: 4 }] } },
    { id: 9, object: 'order', data: { customer: 2, items: [] } },
  ];
  const m = { ...meta, fields: [...meta.fields, f('order', 'x', 'x', 'text')] };
  assert.equal(findReferences(m, 'customer', 1, rows).length, 1);
  assert.equal(findReferences(m, 'customer', 3, rows).length, 0);
  const m2 = { ...m, fields: m.fields.map((x) => (x.name === 'items' ? { ...x, options: [{ name: 'drink', type: 'link', link_to: 'drink' }] } : x)) };
  assert.equal(findReferences(m2, 'drink', 4, rows).length, 1);
});

// ===== 元件（欄位類型）驗證 =====
const typesMeta = {
  fields: [
    f('t', 'email', '信箱', 'email'), f('t', 'url', '網址', 'url'), f('t', 'age', '年齡', 'int'),
    f('t', 'amt', '金額', 'money'), f('t', 'pct', '折扣', 'percent'), f('t', 'day', '日期', 'date'),
    f('t', 'tm', '時間', 'time'), f('t', 'dt', '日期時間', 'datetime'), f('t', 'dur', '時長', 'duration'),
    f('t', 'ok', '訂閱', 'bool'),
  ],
  rules: [], perms: meta.perms,
};
const runT = (incoming) => applyRules({ meta: typesMeta, object: 't', incoming, existing: null, role: 'manager', others: [], linkExists: () => true });

test('每種元件都會驗證格式，錯的會被擋', () => {
  const bad = runT({ email: 'abc', url: 'ftp://x', age: 1.5, pct: 120, day: '2026/1/1', tm: '25:00', dt: 'x', dur: -3 });
  for (const label of ['信箱', '網址', '年齡', '折扣', '日期', '時間', '日期時間', '時長']) {
    assert.ok(bad.errors.some((e) => e.includes(`「${label}」`)), `${label} 應該被擋`);
  }
});

test('正確的值會通過，金額取到小數兩位，是否欄位存成布林', () => {
  const r = runT({ email: 'a@b.co', url: 'https://x.io', age: 30, amt: '12.345', pct: 15, day: '2026-01-02', tm: '09:30', dt: '2026-01-02T09:30', dur: 90, ok: '1' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.data.amt, 12.35);
  assert.equal(r.data.ok, true);
  assert.equal(runT({}).data.ok, false);
});

test('子表的格子也套用元件驗證（整數、日期）', () => {
  const m = { fields: [f('t', 'rows', '明細', 'table', { options: [{ name: 'n', label: '數量', type: 'int' }, { name: 'd', label: '日期', type: 'date' }] })], rules: [], perms: meta.perms };
  const r = applyRules({ meta: m, object: 't', incoming: { rows: [{ n: 1.5, d: '2026/1/1' }] }, existing: null, role: 'manager', others: [], linkExists: () => true });
  assert.ok(r.errors.some((e) => e.includes('數量')) && r.errors.some((e) => e.includes('日期')), r.errors.join('|'));
  assert.deepEqual(applyRules({ meta: m, object: 't', incoming: { rows: [{ n: 2, d: '2026-01-02' }] }, existing: null, role: 'manager', others: [], linkExists: () => true }).errors, []);
});

import { objectPerm, rowInScope, canObject } from '../src/engine.js';
const pm = {
  roles: [{ name: 'boss', is_admin: 1 }, { name: 'rider', is_admin: 0 }],
  objectPerms: [{ role: 'rider', object: 'follow_up', can_read: 1, can_create: 1, can_write: 0, can_delete: 0, scope: 'self' }],
};
test('物件權限：預設拒絕、管理者全開、未知範圍退回只有自己', () => {
  assert.equal(canObject(pm, 'rider', 'order', 'read'), false, '沒設定的物件一律不能讀');
  assert.equal(canObject(pm, 'rider', 'follow_up', 'read'), true);
  assert.equal(canObject(pm, 'rider', 'follow_up', 'write'), false);
  assert.equal(canObject(pm, 'boss', 'anything', 'delete'), true);
  assert.equal(canObject(pm, 'ghost', 'follow_up', 'read'), false, '不存在的角色沒有權限');
  const bad = { roles: [], objectPerms: [{ role: 'x', object: 'o', can_read: 1, scope: '亂寫' }] };
  assert.equal(objectPerm(bad, 'x', 'o').scope, 'self');
});
test('資料範圍：自己、自己＋下屬、同部門、全部', () => {
  const who = { phone: '0911', subordinates: new Set(['0922']), departmentMembers: new Set(['0933']) };
  assert.equal(rowInScope('all', 'seed', who), true);
  assert.equal(rowInScope('self', '0911', who), true);
  assert.equal(rowInScope('self', '0922', who), false);
  assert.equal(rowInScope('self_and_subordinates', '0922', who), true);
  assert.equal(rowInScope('self_and_subordinates', '0933', who), false);
  assert.equal(rowInScope('department', '0933', who), true);
  assert.equal(rowInScope('department', '0922', who), false);
  assert.equal(rowInScope('self', '', who), false, '沒有建立人的資料（例如示範資料），非全部範圍看不到');
});

import { kbLevel, rowAllowed } from '../src/engine.js';
const kbMeta = (policies, parents = {}) => ({ kb: { parents, policies } });
const person = { phone: '0911', role: 'clerk', department: 'store' };
const art = (folder, id) => ({ object: 'kb_article', id, data: { folder } });
test('知識庫政策：預設拒絕、允許、檢視／編輯取較高', () => {
  assert.equal(kbLevel(kbMeta([]), person, art(1, 9)), 'none');
  const m = kbMeta([{ target_type: '資料夾', folder: 1, mode: '追加', subjects: [{ subject_type: '角色', subject_id: 'clerk', level: '檢視', effect: '允許' }, { subject_type: '部門', subject_id: 'store', level: '編輯', effect: '允許' }] }]);
  assert.equal(kbLevel(m, person, art(1, 9)), 'editor');
  assert.equal(kbLevel(m, { ...person, department: 'x' }, art(1, 9)), 'viewer');
});
test('知識庫政策：子資料夾繼承上層；取代會丟掉上層；追加會疊上去', () => {
  const parents = { 2: 1, 3: 2 };
  const top = { target_type: '資料夾', folder: 1, mode: '追加', subjects: [{ subject_type: '所有人', level: '檢視', effect: '允許' }] };
  assert.equal(kbLevel(kbMeta([top], parents), person, art(3, 9)), 'viewer', '孫資料夾沿用最上層');
  const replace = { target_type: '資料夾', folder: 2, mode: '取代', subjects: [{ subject_type: '角色', subject_id: 'boss', level: '編輯', effect: '允許' }] };
  assert.equal(kbLevel(kbMeta([top, replace], parents), person, art(3, 9)), 'none', '取代後上層的「所有人」不算了');
  const extend = { target_type: '資料夾', folder: 2, mode: '追加', subjects: [{ subject_type: '個人', subject_id: '0911', level: '編輯', effect: '允許' }] };
  assert.equal(kbLevel(kbMeta([top, extend], parents), person, art(3, 9)), 'editor', '追加＝上層檢視＋自己編輯');
  const inherit = { target_type: '資料夾', folder: 2, mode: '繼承', subjects: [{ subject_type: '個人', subject_id: '0911', level: '編輯', effect: '允許' }] };
  assert.equal(kbLevel(kbMeta([top, inherit], parents), person, art(3, 9)), 'viewer', '繼承＝自己的設定不算，沿用上層');
});
test('知識庫政策：拒絕優先；單篇例外；到期不算；循環上層不會卡死', () => {
  const allow = { target_type: '資料夾', folder: 1, mode: '追加', subjects: [{ subject_type: '所有人', level: '編輯', effect: '允許' }] };
  const deny = { target_type: '文章', article: 9, mode: '追加', subjects: [{ subject_type: '角色', subject_id: 'clerk', level: '檢視', effect: '拒絕' }] };
  assert.equal(kbLevel(kbMeta([allow, deny]), person, art(1, 9)), 'none');
  assert.equal(kbLevel(kbMeta([allow, deny]), person, art(1, 10)), 'editor', '例外只影響那一篇');
  const old = { target_type: '資料夾', folder: 1, mode: '追加', subjects: [{ subject_type: '所有人', level: '編輯', effect: '允許', expires: '2000-01-01' }] };
  assert.equal(kbLevel(kbMeta([old]), person, art(1, 9)), 'none', '過期的對象不算');
  assert.equal(kbLevel(kbMeta([allow], { 1: 2, 2: 1 }), person, art(1, 9)), 'editor', '上層互相指向也不會無限迴圈');
});
test('rowAllowed：policy 範圍只對知識庫物件有效，改／刪要編輯權', () => {
  const m = kbMeta([{ target_type: '資料夾', folder: 1, mode: '追加', subjects: [{ subject_type: '所有人', level: '檢視', effect: '允許' }] }]);
  const perm = { scope: 'policy' };
  assert.equal(rowAllowed(m, person, perm, art(1, 9), 'read'), true);
  assert.equal(rowAllowed(m, person, perm, art(1, 9), 'write'), false);
  assert.equal(rowAllowed(m, person, perm, { object: 'customer', id: 1, data: {} }, 'read'), false);
});
