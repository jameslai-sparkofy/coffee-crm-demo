// 規則引擎：不碰資料庫，只吃資料、吐結果，方便測試。
// meta = { fields: [...], rules: [...], perms: [...] }（fields 只含啟用中的，options/config 已解析）

export const FIELD_TYPES = ['text', 'number', 'date', 'select', 'link', 'table'];
export const RULE_KINDS = ['unique', 'cond_required', 'layout', 'transition', 'sum_product'];

export function canGroup(perms, role, group, mode) {
  const p = perms.find((x) => x.role === role && x.perm_group === group);
  return !!(p && (mode === 'write' ? p.can_write : p.can_read));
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
  const out = { id: row.id, updated_at: row.updated_at, updated_by: row.updated_by };
  for (const f of readableFields(meta, object, role)) {
    out[f.name] = row.data[f.name] ?? (f.type === 'table' ? [] : '');
  }
  return out;
}

const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

function coerce(field, value, errors) {
  if (isEmpty(value)) return field.type === 'table' ? [] : '';
  if (field.type === 'number') {
    const n = Number(value);
    if (Number.isNaN(n)) {
      errors.push(`「${field.label}」要是數字`);
      return '';
    }
    return n;
  }
  if (field.type === 'link') return Number(value);
  if (field.type === 'select') {
    if (!field.options.includes(value)) errors.push(`「${field.label}」不是有效的選項：${value}`);
    return String(value);
  }
  if (field.type === 'table') {
    if (!Array.isArray(value)) {
      errors.push(`「${field.label}」格式不正確`);
      return [];
    }
    return value.map((row) => {
      const clean = {};
      for (const col of field.options) {
        const v = row[col.name];
        clean[col.name] = isEmpty(v) ? '' : col.type === 'number' || col.type === 'link' ? Number(v) : v;
      }
      return clean;
    });
  }
  return String(value);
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

  for (const f of all) merged[f.name] = existing ? existing[f.name] ?? '' : f.type === 'table' ? [] : '';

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
