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
