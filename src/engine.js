// 規則引擎：不碰資料庫，只吃資料、吐結果，方便測試。
// meta = { fields: [...], rules: [...], perms: [...] }（fields 只含啟用中的，options/config 已解析）

// 元件（欄位類型）。前面是一般元件，link 與 table 是「關聯」的兩種做法。
export const FIELD_TYPES = [
  'text', 'email', 'url', 'textarea', 'longtext', 'richtext', 'select',
  'int', 'number', 'money', 'percent', 'date', 'time', 'datetime', 'duration', 'bool', 'attachment',
  'link', 'table',
];
const NUMERIC = new Set(['number', 'int', 'money', 'percent', 'duration']);
export const isNumericType = (t) => NUMERIC.has(t);
export const RULE_KINDS = ['unique', 'cond_required', 'layout', 'transition', 'sum_product'];

export function canGroup(perms, role, group, mode) {
  const p = perms.find((x) => x.role === role && x.perm_group === group);
  return !!(p && (mode === 'write' ? p.can_write : p.can_read));
}

// ---------- 物件權限與資料範圍 ----------
// 原則（對照元心）：預設拒絕；資料範圍只會「縮小」能看的列，不會多給操作權限；
// 管理者角色不受資料範圍限制（UI 會明講，不做看起來能設、其實沒用的開關）。
export const SCOPES = ['all', 'self', 'self_and_subordinates', 'department'];
export const SCOPE_LABEL = { all: '全部資料', self: '只有自己建立的', self_and_subordinates: '自己＋下屬', department: '同部門的人建立的' };

export function isAdminRole(meta, role) {
  return !!(meta.roles || []).find((r) => r.name === role && r.is_admin);
}

export function objectPerm(meta, role, object) {
  if (isAdminRole(meta, role)) return { read: true, create: true, write: true, delete: true, scope: 'all' };
  const p = (meta.objectPerms || []).find((x) => x.role === role && x.object === object);
  if (!p) return { read: false, create: false, write: false, delete: false, scope: 'self' };
  return { read: !!p.can_read, create: !!p.can_create, write: !!p.can_write, delete: !!p.can_delete, scope: SCOPES.includes(p.scope) ? p.scope : 'self' };
}

export const canObject = (meta, role, object, action) => !!objectPerm(meta, role, object)[action];

// who = { phone, subordinates:Set<手機>, departmentMembers:Set<手機> }；createdBy 是資料的建立人（手機）
export function rowInScope(scope, createdBy, who) {
  if (scope === 'all') return true;
  if (!createdBy) return false;
  if (createdBy === who.phone) return true;
  if (scope === 'self_and_subordinates') return who.subordinates.has(createdBy);
  if (scope === 'department') return who.departmentMembers.has(createdBy);
  return false;
}

export function fieldsOf(meta, object) {
  return meta.fields.filter((f) => f.object === object);
}

export function readableFields(meta, object, role) {
  return fieldsOf(meta, object).filter((f) => canGroup(meta.perms, role, f.perm_group, 'read'));
}

export function writableFields(meta, object, role) {
  return fieldsOf(meta, object).filter(
    (f) => !f.readonly && canGroup(meta.perms, role, f.perm_group, 'write'),
  );
}

// 輸出給前端前，拿掉這個角色看不到的欄位
export function stripRecord(meta, object, row, role) {
  const out = { id: row.id, created_at: row.created_at, created_by: row.created_by, updated_at: row.updated_at, updated_by: row.updated_by };
  for (const f of readableFields(meta, object, role)) {
    out[f.name] = row.data[f.name] ?? (f.type === 'table' ? [] : f.type === 'bool' ? false : '');
  }
  return out;
}

const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

function coerce(field, value, errors) {
  const t = field.type;
  if (t === 'bool') {
    if (value === true || value === 1 || value === '1' || value === 'true') return true;
    return false;
  }
  if (isEmpty(value)) return t === 'table' ? [] : '';
  const bad = (msg) => { errors.push(`「${field.label}」${msg}`); return ''; };
  if (NUMERIC.has(t)) {
    const n = Number(value);
    if (Number.isNaN(n)) return bad('要是數字');
    if (t === 'int' && !Number.isInteger(n)) return bad('要是整數');
    if (t === 'duration' && (!Number.isInteger(n) || n < 0)) return bad('要是不小於 0 的整數（分鐘）');
    if (t === 'percent' && (n < 0 || n > 100)) return bad('要在 0 到 100 之間');
    if (t === 'money') return Math.round(n * 100) / 100;
    return n;
  }
  const str = String(value).trim();
  if (t === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str)) return bad('不是正確的電子郵件');
  if (t === 'url' && !/^https?:\/\/\S+$/.test(str)) return bad('要以 http:// 或 https:// 開頭');
  if (t === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(str)) return bad('日期格式要是 年-月-日');
  if (t === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(str)) return bad('時間格式要是 時:分（例如 15:30）');
  if (t === 'datetime' && !/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d/.test(str)) return bad('日期時間格式不正確');
  if (t === 'link') return Number(value);
  if (t === 'select') {
    if (!field.options.includes(value)) errors.push(`「${field.label}」不是有效的選項：${value}`);
    return String(value);
  }
  if (t === 'table') {
    if (!Array.isArray(value)) {
      errors.push(`「${field.label}」格式不正確`);
      return [];
    }
    return value.map((row) => {
      const clean = {};
      for (const col of field.options) {
        // 子表的每個格子也用跟一般欄位一樣的元件驗證
        clean[col.name] = col.type === 'link'
          ? (isEmpty(row[col.name]) ? '' : Number(row[col.name]))
          : coerce({ ...col, label: `${field.label}的${col.label}`, options: col.options || [] }, row[col.name], errors);
      }
      return clean;
    });
  }
  return str;
}

/**
 * 儲存前的檢查與計算。
 * existing：原資料（新增時為 null）；others：同物件其他筆（查唯一用）；
 * linkExists(object, id)：連結的對象存在嗎。
 * 回傳 { errors, data }。
 */
export function applyRules({ meta, object, incoming, existing, role, others, linkExists }) {
  const errors = [];
  const all = fieldsOf(meta, object);
  const writable = new Set(writableFields(meta, object, role).map((f) => f.name));
  const merged = {};

  for (const f of all) merged[f.name] = existing ? existing[f.name] ?? (f.type === 'bool' ? false : '') : f.type === 'table' ? [] : f.type === 'bool' ? false : '';

  for (const f of all) {
    if (!(f.name in incoming)) continue;
    const next = coerce(f, incoming[f.name], errors);
    if (!writable.has(f.name)) {
      if (existing && JSON.stringify(next) !== JSON.stringify(existing[f.name] ?? '') && !f.readonly) {
        errors.push(`你的角色不能修改「${f.label}」`);
      }
      continue;
    }
    merged[f.name] = next;
  }

  const rules = meta.rules.filter((r) => r.object === object && r.enabled);

  // 布局規則：依主欄位決定哪些欄位顯示、哪些必填；不顯示的欄位清空
  const hidden = new Set();
  const layoutRequired = new Set();
  for (const r of rules.filter((x) => x.kind === 'layout')) {
    const cases = r.config.cases || {};
    const current = cases[merged[r.config.when_field]] || { show: [], required: [] };
    for (const c of Object.values(cases)) for (const n of c.show || []) hidden.add(n);
    for (const n of current.show || []) hidden.delete(n);
    for (const n of current.required || []) layoutRequired.add(n);
  }
  for (const n of hidden) if (n in merged && writable.has(n)) merged[n] = '';

  // 欄位自己的必填
  for (const f of all) {
    if (hidden.has(f.name) || f.readonly) continue;
    if ((f.required || layoutRequired.has(f.name)) && isEmpty(merged[f.name]) && writable.has(f.name)) {
      errors.push(`「${f.label}」必填`);
    }
  }
  for (const n of layoutRequired) {
    const f = all.find((x) => x.name === n);
    if (f && isEmpty(merged[n]) && !errors.some((e) => e.includes(`「${f.label}」必填`))) {
      errors.push(`「${f.label}」必填`);
    }
  }

  for (const r of rules) {
    const c = r.config;
    if (r.kind === 'cond_required') {
      const target = all.find((f) => f.name === c.require);
      if (merged[c.when_field] === c.equals && isEmpty(merged[c.require])) {
        const label = target ? target.label : c.require;
        if (!errors.some((e) => e.includes(`「${label}」必填`))) errors.push(`「${label}」必填（${r.label}）`);
      }
    }
    if (r.kind === 'unique') {
      const key = JSON.stringify(c.fields.map((n) => merged[n]));
      const clash = others.find((o) => JSON.stringify(c.fields.map((n) => o.data[n])) === key);
      if (clash && c.fields.every((n) => !isEmpty(merged[n]))) errors.push(`${r.label}：已經有一筆相同的資料（編號 ${clash.id}）`);
    }
    if (r.kind === 'transition' && existing) {
      const from = existing[c.field];
      const to = merged[c.field];
      if (from !== to) {
        const i = c.order.indexOf(from);
        const j = c.order.indexOf(to);
        if (j !== i + 1) errors.push(`${r.label}：不能從「${from}」改成「${to}」`);
      }
    }
    if (r.kind === 'sum_product') {
      const rows = merged[c.table] || [];
      merged[c.target] = rows.reduce((s, row) => s + (Number(row[c.a]) || 0) * (Number(row[c.b]) || 0), 0);
    }
  }

  // 連結的對象要存在
  for (const f of all) {
    if (f.type === 'link' && !isEmpty(merged[f.name]) && !linkExists(f.link_to, merged[f.name])) {
      errors.push(`「${f.label}」指向的資料不存在`);
    }
    if (f.type === 'table') {
      for (const row of merged[f.name] || []) {
        for (const col of f.options) {
          if (col.type === 'link' && !isEmpty(row[col.name]) && !linkExists(col.link_to, row[col.name])) {
            errors.push(`「${f.label}」裡有指向不存在資料的${col.label}`);
          }
        }
      }
    }
  }

  return { errors: [...new Set(errors)], data: merged };
}

// 刪除前：有沒有別的資料指向它（避免孤兒）
export function findReferences(meta, object, id, allRows) {
  const refs = [];
  for (const row of allRows) {
    for (const f of fieldsOf(meta, row.object)) {
      if (f.type === 'link' && f.link_to === object && Number(row.data[f.name]) === id) refs.push(row);
      if (f.type === 'table') {
        for (const r of row.data[f.name] || []) {
          for (const col of f.options) {
            if (col.type === 'link' && col.link_to === object && Number(r[col.name]) === id) refs.push(row);
          }
        }
      }
    }
  }
  return [...new Map(refs.map((r) => [r.id, r])).values()];
}
