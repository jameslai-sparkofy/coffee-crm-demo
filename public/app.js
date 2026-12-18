// 小時光咖啡店 CRM：所有畫面都由「物件、欄位、規則」的設定長出來，不寫死某個物件。
const S = { role: 'clerk', user: null, meta: null, view: 'customer', cache: {}, form: null, flash: null, admin: { tab: 'objects', object: 'customer', otab: 'layout' }, aiCtx: null };
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPE_LABEL = { text: '單行文字', email: '電子郵件', url: '網址', textarea: '多行文字', longtext: '長文字', richtext: '富文字（簡化）', select: '單選', int: '整數', number: '數字', money: '金額', percent: '百分比', date: '日期', time: '時間', datetime: '日期時間', duration: '時長', bool: '是／否', attachment: '附件（簡化）', link: '關聯：連結', table: '關聯：子表' };
const PALETTE = ['text', 'email', 'url', 'textarea', 'longtext', 'richtext', 'select', 'int', 'number', 'money', 'percent', 'date', 'time', 'datetime', 'duration', 'bool', 'attachment'];
const NUM = new Set(['number', 'int', 'money', 'percent', 'duration']);
const TYPE_HINT = { text: '一行字，例如姓名', email: '會檢查格式', url: '要以 http(s):// 開頭', textarea: '幾行文字，例如備註', longtext: '很長的文字，例如會議紀錄', richtext: '簡化版：純文字框，沒有排版工具列', select: '從固定選項選一個', int: '只能填整數，例如年齡', number: '一般數字，可有小數', money: '金額，自動取到小數兩位', percent: '0 到 100', date: '年-月-日', time: '時:分', datetime: '日期加時間', duration: '分鐘數', bool: '勾選，是或否', attachment: '簡化版：只記檔名，不真的上傳' };
const KIND_LABEL = { unique: '唯一性', cond_required: '條件必填', layout: '布局', transition: '狀態轉換', sum_product: '子表彙總' };

async function api(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith('auth/')) { S.user = null; showAuth(); }
  if (!r.ok) throw d;
  return d;
}
const errList = (e) => (e && e.errors ? e.errors : [e && e.error ? e.error : '發生未知錯誤']);

// 這個人對某個物件能不能做某件事（只用來決定顯示哪些按鈕；真正的檢查在伺服器）
const can = (object, action) => !!(S.meta && S.meta.perms && S.meta.perms[object] && S.meta.perms[object][action]);

async function refresh() {
  S.meta = await api('meta');
  for (const o of S.meta.objects) S.cache[o.name] = await api('records/' + o.name);
}
const fieldsOf = (obj) => S.meta.fields.filter((f) => f.object === obj);
const objLabel = (n) => (S.meta.objects.find((o) => o.name === n) || { label: n }).label;
function recLabel(obj, id) {
  const r = (S.cache[obj] || []).find((x) => x.id === Number(id));
  if (!r) return id ? '#' + id : '';
  if (r.name) return r.name + (r.size ? `（${r.size}）` : '');
  if (r.content) return String(r.content).replace(/\s+/g, ' ').slice(0, 14) + (String(r.content).length > 14 ? '…' : '');
  return '#' + r.id;
}
const cellText = (f, v) => {
  if (f.type === 'link') return esc(recLabel(f.link_to, v));
  if (f.type === 'table') return `${(v || []).length} 筆`;
  if (f.type === 'bool') return v ? '是' : '否';
  if (v === '' || v === undefined || v === null) return '';
  if (f.type === 'money') return esc(Number(v).toLocaleString());
  if (f.type === 'percent') return esc(v) + '%';
  if (f.type === 'duration') return esc(v) + ' 分';
  if (f.type === 'datetime') return esc(String(v).replace('T', ' '));
  if (['textarea', 'longtext', 'richtext'].includes(f.type)) return esc(String(v).replace(/\s+/g, ' ').slice(0, 24)) + (String(v).length > 24 ? '…' : '');
  return esc(v);
};

// ---------- 布局規則（跟伺服器同一套邏輯，只為了即時顯示）----------
function layoutState(object, data) {
  const hidden = new Set(), required = new Set();
  for (const r of S.meta.rules.filter((x) => x.object === object && x.enabled && x.kind === 'layout')) {
    const cases = r.config.cases || {};
    const cur = cases[data[r.config.when_field]] || { show: [], required: [] };
    for (const c of Object.values(cases)) for (const n of c.show || []) hidden.add(n);
    for (const n of cur.show || []) hidden.delete(n);
    for (const n of cur.required || []) required.add(n);
  }
  return { hidden, required };
}
function computeSums(object, data) {
  for (const r of S.meta.rules.filter((x) => x.object === object && x.enabled && x.kind === 'sum_product')) {
    const c = r.config;
    data[c.target] = (data[c.table] || []).reduce((s, row) => s + (Number(row[c.a]) || 0) * (Number(row[c.b]) || 0), 0);
  }
}

// ---------- 版面 ----------
const ICONS = {
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M21 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  cup: '<path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8z"/><path d="M17 10h2a2 2 0 0 1 0 4h-2M7 2v3M11 2v3M15 2v3"/>',
  store: '<path d="M3 9l1.5-5h15L21 9"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8"/>',
  book: '<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  dots: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[k] || ICONS.grid}</svg>`;

// 左邊三欄：圖示列（模組）→ 選單（該模組的物件）→ 右邊內容（列表）
function railModules() {
  const mods = (S.meta.modules || []).map((m) => ({ ...m, items: S.meta.objects.filter((o) => o.module === m.name) })).filter((m) => m.items.length);
  const known = new Set((S.meta.modules || []).map((m) => m.name));
  const other = S.meta.objects.filter((o) => !known.has(o.module));
  if (other.length) mods.push({ name: '_other', label: '其他', icon: 'dots', items: other });
  return mods;
}
function currentModule(mods) {
  if (S.view === 'admin') return '_admin';
  if (S.view === '_mcp' || S.view === '_pw') return '_account';
  const o = S.meta.objects.find((x) => x.name === S.view);
  const m = mods.find((x) => x.items.some((i) => i.name === (o || {}).name));
  return m ? m.name : (mods[0] || {}).name;
}
function renderNav() {
  const mods = railModules();
  const cur = currentModule(mods);
  const tab = (id, label, icon, on) => `<button class="rail-btn ${on ? 'on' : ''}" data-mod="${id}" title="${esc(label)}">${svg(icon)}<span>${esc(label)}</span></button>`;
  const items = mods.map((m) => tab(m.name, m.label, m.icon, cur === m.name));
  if (S.isAdmin) items.push(tab('_admin', '後台設定', 'cog', cur === '_admin'));
  $('#rail-items').innerHTML = items.join('');
  $('#rail-items').querySelectorAll('[data-mod]').forEach((b) => (b.onclick = () => {
    const id = b.dataset.mod;
    if (id === '_admin') return go('admin');
    const m = mods.find((x) => x.name === id);
    go(m.items[0].name);
  }));
  // 第二欄：選單
  let title = '', rows = [];
  if (cur === '_admin') { title = '後台設定'; rows = [['admin', '物件、使用者與權限']]; }
  else if (cur === '_account') { title = '我的帳號'; rows = [['_mcp', 'MCP 設定'], ['_pw', '修改密碼']]; }
  else { const m = mods.find((x) => x.name === cur) || { label: '', items: [] }; title = m.label; rows = m.items.map((o) => [o.name, o.label]); }
  $('#menu').innerHTML = `<div class="menu-title">${esc(title)}</div>` + rows.map(([v, l]) => `<button data-v="${v}" class="${S.view === v ? 'on' : ''}">${esc(l)}</button>`).join('');
  $('#menu').querySelectorAll('button').forEach((b) => (b.onclick = () => go(b.dataset.v)));
  $('#rail').hidden = false; $('#menu').hidden = false;
}
function go(view) {
  S.view = view; S.form = null; S.flash = null; S.aiCtx = null;
  render();
}
function render() {
  if (!S.view || (!['admin', '_mcp', '_pw'].includes(S.view) && !S.meta.objects.some((o) => o.name === S.view))) S.view = (S.meta.objects[0] || {}).name || '_none';
  renderNav();
  const noAiView = ['admin', '_mcp', '_pw'].includes(S.view);
  if (S.aiOpen === undefined) S.aiOpen = window.innerWidth >= 1300;
  $('#layout').classList.toggle('noai', noAiView || !S.aiOpen);
  $('#ai-toggle').hidden = noAiView; $('#ai-toggle').textContent = S.aiOpen ? '收起 AI 助理' : 'AI 助理';
  $('#ai-toggle').onclick = () => { S.aiOpen = !S.aiOpen; render(); };
  $('#ai-context').textContent = S.aiCtx ? `AI 正在讀：${objLabel(S.aiCtx.object)} #${S.aiCtx.id}` : '開一筆資料，AI 就會讀這一筆。';
  if (S.view === '_mcp') return renderMcp();
  if (S.view === '_pw') return renderPw();
  if (S.view === 'admin') return renderAdmin();
  if (S.view === '_none') { $('#main').innerHTML = '<div class="card"><h3>你還沒有任何權限</h3><p class="muted">這個帳號沒有角色，或角色還沒被授權任何物件。請管理者到「後台設定 → 使用者／權限」幫你設定。</p></div>'; return; }
  if (S.form) return renderForm();
  renderList();
}

function renderList() {
  const o = S.view;
  const fs = fieldsOf(o).filter((f) => f.readable);
  const rows = S.cache[o] || [];
  $('#main').innerHTML = `
    <div class="bar"><h2>${esc(objLabel(o))}</h2>${can(o, 'create') ? '<button class="btn" id="new">新增</button>' : ''}<span class="muted">${rows.length} 筆</span></div>
    ${S.flash ? `<div class="ok">${esc(S.flash)}</div>` : ''}
    <table><tr><th>#</th>${fs.map((f) => `<th>${esc(f.label)}</th>`).join('')}</tr>
    ${rows.map((r) => `<tr class="click" data-id="${r.id}"><td>${r.id}</td>${fs.map((f) => `<td>${cellText(f, r[f.name])}</td>`).join('')}</tr>`).join('')}
    </table>`;
  if ($('#new')) $('#new').onclick = () => openForm(o, null);
  document.querySelectorAll('tr.click').forEach((tr) => (tr.onclick = () => openForm(o, Number(tr.dataset.id))));
}

// ---------- 布局：畫面怎麼排 ----------
// 沒有放進任何分組、也沒被隱藏的欄位，一律放到最後的「未分配的欄位」，不會憑空消失。
function effectiveLayout(object, forDesigner) {
  const fs = fieldsOf(object).filter((f) => forDesigner || f.readable);
  const L = (S.meta.layouts || {})[object];
  const names = new Set(fs.map((f) => f.name));
  const seen = new Set();
  const groups = ((L && L.groups) || []).map((g) => ({
    label: g.label,
    items: (g.items || []).filter((it) => {
      if (typeof it === 'object') return true;
      if (!names.has(it) || seen.has(it)) return false;
      seen.add(it); return true;
    }),
  }));
  const hidden = ((L && L.hidden) || []).filter((n) => names.has(n) && !seen.has(n));
  const loose = fs.filter((f) => !seen.has(f.name) && !hidden.includes(f.name)).map((f) => f.name);
  if (!groups.length && !loose.length) groups.push({ label: '基本資料', items: [] });
  if (loose.length) groups.push({ label: groups.length ? '未分配的欄位' : '基本資料', items: loose });
  return { columns: (L && L.columns) === 1 ? 1 : 2, groups, hidden };
}

function openForm(object, id, prefill) {
  const base = id ? { ...S.cache[object].find((r) => r.id === id) } : {};
  const data = { ...base, ...(prefill || {}) };
  for (const f of fieldsOf(object)) {
    if (!(f.name in data)) data[f.name] = f.type === 'table' ? [] : f.type === 'bool' ? false : id ? '' : f.default_value || '';
  }
  computeSums(object, data);
  applyDefaults(object, data);
  S.form = { object, id, data, errors: [] };
  S.aiCtx = id ? { object, id } : null;
  render();
}

// 主要分類的預設值：新增時，選了分類就把該分類的預設值帶進空欄位
function applyDefaults(object, data) {
  if (S.form && S.form.id) return;
  for (const r of S.meta.rules.filter((x) => x.object === object && x.enabled && x.kind === 'layout')) {
    const d = ((r.config.defaults || {})[data[r.config.when_field]]) || {};
    for (const [k, v] of Object.entries(d)) if (data[k] === '' || data[k] === undefined) data[k] = v;
  }
}

function renderForm() {
  const { object, id, data, errors } = S.form;
  const { hidden, required } = layoutState(object, data);
  const lay = effectiveLayout(object);
  const byName = Object.fromEntries(fieldsOf(object).map((f) => [f.name, f]));
  const cards = lay.groups.map((g) => {
    const cells = g.items.map((it) => {
      if (typeof it === 'object') return `<div class="note-item">${esc(it.note)}</div>`;
      const f = byName[it];
      if (!f || hidden.has(f.name)) return '';
      return fieldRow(f, data, required.has(f.name), lay.columns);
    }).filter(Boolean);
    if (!cells.length) return '';
    return `<section class="gcard"><h4>${esc(g.label)}</h4><div class="ggrid c${lay.columns}">${cells.join('')}</div></section>`;
  }).join('');
  const rec = id ? S.cache[object].find((r) => r.id === id) : null;
  $('#main').innerHTML = `
    <div class="bar"><h2>${id ? '編輯' : '新增'}${esc(objLabel(object))}${id ? ' #' + id : ''}</h2></div>
    ${errors.length ? `<div class="errors">${errors.map((e) => `<div>${esc(e)}</div>`).join('')}</div>` : ''}
    <div class="formwrap">${cards}</div>
    <div class="bar">
      ${can(object, id ? 'write' : 'create') ? '<button class="btn" id="save">儲存</button>' : '<span class="tag off">唯讀：你沒有修改的權限</span>'}
      <button class="btn ghost" id="back">返回</button>
      ${id && can(object, 'delete') ? '<button class="btn danger" id="del">刪除</button>' : ''}
    </div>
    ${id ? timelineHtml(object, id) : ''}
    ${rec ? `<div class="muted">最後修改：${esc(rec.updated_by)}　${esc(rec.updated_at)}</div>` : ''}
    ${S.isAdmin ? `<div class="muted">想改這個畫面的排法？到「後台設定 → 對象管理 → ${esc(objLabel(object))} → 布局」。</div>` : ''}`;
  bindForm();
  bindTimeline(object, id, data);
}

// ---------- 跟進時間軸：其他物件（跟進記錄）指向「我」的資料，不用在顧客裡另存一份 ----------
const FU_ICON = { 單純記錄: '📝', 電話連絡: '📞', LINE: '💬', 親自拜訪: '🚗', 客戶反饋: '📣' };
function timelineHtml(object, id) {
  if (!S.meta.objects.some((o) => o.name === 'follow_up') || !['customer', 'order'].includes(object)) return '';
  const linkField = fieldsOf('follow_up').find((f) => f.type === 'link' && f.link_to === object);
  if (!linkField) return '';
  const rows = (S.cache.follow_up || []).filter((r) => Number(r[linkField.name]) === id)
    .sort((a, b) => String(b.event_time || b.created_at).localeCompare(String(a.event_time || a.created_at)));
  return `<section class="gcard tl"><h4>跟進時間軸 <small class="muted">（${rows.length} 筆；它們是「跟進記錄」物件，用連結指向這${esc(objLabel(object))}）</small></h4>
    ${can('follow_up', 'create') ? '<button class="btn ghost" id="tl-new">＋ 新增跟進</button>' : ''}
    ${rows.map((r) => `<div class="tl-item" data-fu="${r.id}"><span class="tl-ic">${FU_ICON[r.kind] || '📝'}</span><div><div class="tl-h"><b>${esc(r.kind)}</b>${r.event ? ` <span class="tag">${esc(r.event)}</span>` : ''}${r.importance && r.importance !== '一般' ? ` <span class="tag ${r.importance === '緊急' ? 'off' : 'sub'}">${esc(r.importance)}</span>` : ''}<span class="muted"> ${esc(String(r.event_time || r.created_at || '').replace('T', ' ').slice(0, 16))}・${esc(r.created_by || '')}</span></div><div>${esc(r.content)}</div>${r.next_date ? `<div class="muted">下次跟進：${esc(r.next_date)}</div>` : ''}</div></div>`).join('') || '<p class="muted">還沒有跟進記錄。</p>'}</section>`;
}
function bindTimeline(object, id, data) {
  if (!id || !$('#tl-new')) return;
  $('#tl-new').onclick = () => {
    const pre = object === 'customer' ? { customer: id } : { order: id, customer: data.customer };
    S.view = 'follow_up'; openForm('follow_up', null, pre);
  };
  document.querySelectorAll('[data-fu]').forEach((el) => (el.onclick = () => { S.view = 'follow_up'; openForm('follow_up', Number(el.dataset.fu)); }));
}

const inputType = { int: 'number', number: 'number', money: 'number', percent: 'number', duration: 'number', date: 'date', time: 'time', datetime: 'datetime-local', email: 'email', url: 'url' };
function controlHtml(f, v, ro, attrs) {
  const dis = ro ? 'disabled' : '';
  if (f.type === 'select') return `<select ${attrs} ${dis}><option value=""></option>${f.options.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  if (f.type === 'link') return `<select ${attrs} ${dis}><option value=""></option>${(S.cache[f.link_to] || []).map((r) => `<option value="${r.id}" ${Number(v) === r.id ? 'selected' : ''}>${esc(recLabel(f.link_to, r.id))}</option>`).join('')}</select>`;
  if (f.type === 'bool') return `<label class="chk"><input type="checkbox" ${attrs} ${v ? 'checked' : ''} ${dis}> 是</label>`;
  if (f.type === 'textarea') return `<textarea rows="3" ${attrs} ${dis}>${esc(v)}</textarea>`;
  if (f.type === 'longtext') return `<textarea rows="7" ${attrs} ${dis}>${esc(v)}</textarea>`;
  if (f.type === 'richtext') return `<textarea rows="5" ${attrs} ${dis}>${esc(v)}</textarea>`;
  const step = f.type === 'int' || f.type === 'duration' ? 'step="1"' : f.type === 'money' ? 'step="0.01"' : f.type === 'percent' ? 'min="0" max="100" step="any"' : f.type === 'number' ? 'step="any"' : '';
  const val = f.type === 'datetime' ? String(v ?? '').slice(0, 16) : v;
  const suffix = f.type === 'percent' ? ' %' : f.type === 'duration' ? ' 分鐘' : '';
  return `<input ${attrs} type="${inputType[f.type] || 'text'}" ${step} value="${esc(val)}" ${ro ? 'disabled class="lock"' : ''}>${suffix}`;
}

function fieldRow(f, data, req, cols) {
  const ro = !f.writable;
  const mark = f.required || req ? '<span class="req">*</span>' : '';
  let input;
  if (f.type === 'table') input = tableEditor(f, data[f.name] || [], ro);
  else input = controlHtml(f, data[f.name], ro, `data-f="${f.name}"`);
  const notes = [];
  if (f.readonly) notes.push('由規則自動計算');
  else if (f.perm_group > 0) notes.push('敏感欄位（欄位組 ' + f.perm_group + '）');
  if (f.type === 'richtext' || f.type === 'attachment') notes.push(TYPE_HINT[f.type]);
  const wide = ['table', 'longtext', 'richtext', 'textarea'].includes(f.type) || cols === 1;
  return `<div class="frow ${wide ? 'wide' : ''}"><label class="l">${esc(f.label)} ${mark}</label><div>${input}${notes.map((n) => `<div class="muted">${esc(n)}</div>`).join('')}</div></div>`;
}

function tableEditor(f, rows, ro) {
  const head = f.options.map((c) => `<th>${esc(c.label)}</th>`).join('');
  const body = rows.map((r, i) => `<tr>${f.options.map((c) => `<td>${controlHtml(c, r[c.name], ro, `data-t="${f.name}" data-i="${i}" data-c="${c.name}"`)}</td>`).join('')}<td>${ro ? '' : `<button class="btn ghost" data-rm="${f.name}" data-i="${i}">移除</button>`}</td></tr>`).join('');
  return `<table class="subtable"><tr>${head}<th></th></tr>${body}</table>${ro ? '' : `<button class="btn ghost" data-add="${f.name}">加一列</button>`}`;
}

function readCtl(el) {
  if (el.type === 'checkbox') return el.checked;
  return el.value;
}

function bindForm() {
  const F = S.form;
  const classifiers = new Set(S.meta.rules.filter((r) => r.object === F.object && r.enabled && r.kind === 'layout').map((r) => r.config.when_field));
  // 只有「會改變畫面」的欄位才重畫；其他欄位只記值，避免輸入到一半、按儲存時畫面被換掉
  document.querySelectorAll('[data-f]').forEach((el) => (el.onchange = () => {
    const name = el.dataset.f;
    F.data[name] = readCtl(el);
    computeSums(F.object, F.data);
    if (classifiers.has(name)) { applyDefaults(F.object, F.data); render(); }
  }));
  document.querySelectorAll('[data-t]').forEach((el) => (el.onchange = () => {
    const f = fieldsOf(F.object).find((x) => x.name === el.dataset.t);
    const col = f.options.find((c) => c.name === el.dataset.c);
    const row = F.data[f.name][Number(el.dataset.i)];
    row[col.name] = readCtl(el);
    // 選了飲品，就把標準價帶進單價（下單當下的價格存在明細裡，之後調價不影響舊單）
    if (col.type === 'link' && col.link_to === 'drink') {
      const d = (S.cache.drink || []).find((x) => x.id === Number(el.value));
      if (d && 'unit_price' in row && d.price !== undefined) row.unit_price = d.price;
    }
    computeSums(F.object, F.data);
    render();
  }));
  document.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => {
    const f = fieldsOf(F.object).find((x) => x.name === b.dataset.add);
    F.data[f.name].push(Object.fromEntries(f.options.map((c) => [c.name, c.type === 'bool' ? false : ''])));
    render();
  }));
  document.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { F.data[b.dataset.rm].splice(Number(b.dataset.i), 1); computeSums(F.object, F.data); render(); }));
  $('#back').onclick = () => go(F.object);
  $('#save').onclick = save;
  if ($('#del')) $('#del').onclick = remove;
}

async function save() {
  const F = S.form;
  const payload = {};
  for (const f of fieldsOf(F.object)) if (f.writable) payload[f.name] = F.data[f.name];
  try {
    if (F.id) await api(`records/${F.object}/${F.id}`, 'PUT', payload);
    else await api(`records/${F.object}`, 'POST', payload);
    S.view = F.object; S.form = null; S.aiCtx = null; S.flash = '已儲存';
    await refresh(); render();
  } catch (e) { F.errors = errList(e); render(); }
}
async function remove() {
  const F = S.form;
  if (!confirm('確定要刪除這一筆嗎？')) return;
  try {
    await api(`records/${F.object}/${F.id}`, 'DELETE');
    S.view = F.object; S.form = null; S.aiCtx = null; S.flash = '已刪除';
    await refresh(); render();
  } catch (e) { F.errors = errList(e); render(); }
}

// ---------- 後台 ----------
const errBox = (e) => `<div class="errors">${errList(e).map((x) => `<div>${esc(x)}</div>`).join('')}</div>`;

async function renderAdmin() {
  const A = S.admin;
  const tabs = [['objects', '對象管理'], ['rules', '規則總覽'], ['perms', '權限'], ['users', '使用者']];
  $('#main').innerHTML = `<div class="bar"><h2>後台設定</h2></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${A.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${S.flash ? `<div class="ok">${esc(S.flash)}</div>` : ''}<div id="admin-body">載入中…</div>`;
  document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { A.tab = b.dataset.tab; S.flash = null; renderAdmin(); }));
  try {
    if (A.tab === 'objects') await adminObjects();
    else if (A.tab === 'rules') adminRules();
    else if (A.tab === 'users') await adminUsers();
    else await adminPerms();
  } catch (e) { $('#admin-body').innerHTML = errBox(e); }
}
async function adminAct(fn, okMsg) {
  try { await fn(); S.flash = okMsg; await refresh(); renderAdmin(); }
  catch (e) { $('#admin-body').insertAdjacentHTML('afterbegin', errBox(e)); }
}

// ===== 對象管理 =====
async function adminObjects() {
  const A = S.admin;
  if (!S.meta.objects.some((o) => o.name === A.object)) A.object = S.meta.objects[0].name;
  const o = S.meta.objects.find((x) => x.name === A.object);
  const otabs = [['fields', '欄位列表'], ['relations', '關聯'], ['layout', '布局'], ['primary', '主要分類（布局規則）']];
  $('#admin-body').innerHTML = `<div class="om">
    <aside class="om-list">${S.meta.objects.map((x) => `<button data-o="${x.name}" class="${x.name === A.object ? 'on' : ''}"><b>${esc(x.label)}</b><small>${esc(x.name)}・${esc(x.kind)}</small></button>`).join('')}
      <button class="ghost" id="o-new">＋ 新增物件</button></aside>
    <section class="om-main">
      <div class="obj-head"><h3>${esc(o.label)} <small>${esc(o.name)}</small></h3><p class="muted">${esc(o.description || '（還沒有說明）')}</p>
        <p class="muted">所屬模組（左邊圖示列）：<select id="o-mod"><option value="">（其他）</option>${(S.meta.modules || []).map((m) => `<option value="${esc(m.name)}" ${o.module === m.name ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></p></div>
      <div class="tabs sub">${otabs.map(([k, l]) => `<button data-ot="${k}" class="${A.otab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div id="om-body"></div></section></div>`;
  document.querySelectorAll('[data-o]').forEach((b) => (b.onclick = () => { A.object = b.dataset.o; S.designer = null; S.primary = null; renderAdmin(); }));
  document.querySelectorAll('[data-ot]').forEach((b) => (b.onclick = () => { A.otab = b.dataset.ot; S.flash = null; renderAdmin(); }));
  $('#o-new').onclick = newObjectForm;
  $('#o-mod').onchange = async (e) => { try { await api('objects/' + o.name, 'PUT', { module: e.target.value }); await refresh(); render(); } catch (err) { alert(errList(err).join('\n')); } };
  if (A.otab === 'fields') await omFields(o);
  else if (A.otab === 'relations') omRelations(o);
  else if (A.otab === 'layout') omLayout(o);
  else omPrimary(o);
}

function newObjectForm() {
  $('#om-body').innerHTML = `<div class="form"><h3>新增物件</h3>
    <div class="row"><label class="l">畫面名稱</label><input id="no-label" placeholder="例如：優惠券"></div>
    <div class="row"><label class="l">API Name</label><input id="no-name" placeholder="小寫英文，例如 coupon"></div>
    <div class="row"><label class="l">種類</label><select id="no-kind"><option>主檔</option><option>單據</option></select></div>
    <div class="row"><label class="l">所屬模組</label><select id="no-mod"><option value="">（其他）</option>${(S.meta.modules || []).map((m) => `<option value="${esc(m.name)}">${esc(m.label)}</option>`).join('')}</select></div>
    <div class="row"><label class="l">說明</label><input id="no-desc"></div>
    <div id="no-err"></div><button class="btn" id="no-go">建立物件</button>
    <p class="muted">新物件會先有一個「名稱」欄位。接著到「布局」把需要的元件拖進來。</p></div>`;
  $('#no-go').onclick = async () => {
    try {
      const name = $('#no-name').value.trim();
      await api('objects', 'POST', { name, label: $('#no-label').value.trim(), kind: $('#no-kind').value, description: $('#no-desc').value, module: $('#no-mod').value });
      S.admin.object = name; S.admin.otab = 'layout'; S.designer = null; S.flash = '物件已建立';
      await refresh(); renderAdmin();
    } catch (e) { $('#no-err').innerHTML = errBox(e); }
  };
}

// ---- 欄位列表 ----
async function omFields(o) {
  const all = (await api('fields')).filter((f) => f.object === o.name);
  $('#om-body').innerHTML = `
    <table><tr><th>畫面名稱</th><th>API Name</th><th>元件</th><th>權限組</th><th>必填</th><th>啟用</th><th>最後修改</th></tr>
    ${all.map((f) => `<tr>
      <td><input data-id="${f.id}" data-k="label" value="${esc(f.label)}"></td>
      <td><code>${esc(f.name)}</code></td><td>${TYPE_LABEL[f.type] || f.type}${f.link_to ? `（→ ${esc(objLabel(f.link_to))}）` : ''}</td>
      <td><select data-id="${f.id}" data-k="perm_group">${[0, 1, 2].map((g) => `<option ${f.perm_group === g ? 'selected' : ''}>${g}</option>`).join('')}</select></td>
      <td><input type="checkbox" data-id="${f.id}" data-k="required" ${f.required ? 'checked' : ''}></td>
      <td><input type="checkbox" data-id="${f.id}" data-k="enabled" ${f.enabled ? 'checked' : ''}> ${f.enabled ? '' : '<span class="tag off">已停用</span>'}</td>
      <td class="muted">${esc(f.updated_by || '')} ${esc(f.updated_at || '')}</td></tr>`).join('')}
    </table>
    <p class="muted">欄位只能停用、不能刪除：舊資料還在，刪了報表會對不上。API Name 與元件建立後不能改。</p>
    <div id="creator"></div>`;
  document.querySelectorAll('[data-id]').forEach((el) => (el.onchange = () => {
    const k = el.dataset.k;
    const val = el.type === 'checkbox' ? el.checked : k === 'perm_group' ? Number(el.value) : el.value;
    adminAct(() => api('fields/' + el.dataset.id, 'PUT', { [k]: val }), '欄位已更新');
  }));
  fieldCreator($('#creator'), o.name, { onCreated: async () => { S.flash = '欄位已新增'; await refresh(); renderAdmin(); } });
}

// ---- 新增欄位（欄位列表與布局設計器共用）----
const SUB_TYPES = ['text', 'int', 'number', 'money', 'percent', 'date', 'time', 'duration', 'bool', 'link'];
function fieldCreator(host, object, opts = {}) {
  const st = { type: opts.type || 'text', label: '', name: '', options: '', link_to: S.meta.objects[0].name, required: false, group: 0, cols: [{ name: '', label: '', type: 'text', link_to: S.meta.objects[0].name }], err: '' };
  const draw = () => {
    host.innerHTML = `<div class="form creator"><h3>新增欄位</h3>
      ${st.err}
      <div class="row"><label class="l">元件</label><select id="c-type">${[...PALETTE, 'link', 'table'].map((t) => `<option value="${t}" ${st.type === t ? 'selected' : ''}>${TYPE_LABEL[t]}</option>`).join('')}</select></div>
      <div class="muted hint">${esc(st.type === 'link' ? '連到另一個獨立物件（例如訂單的顧客）。對方有自己的編號與頁面。' : st.type === 'table' ? '明細列住在這筆資料裡，沒有自己的編號（例如訂單的明細）。' : TYPE_HINT[st.type])}</div>
      <div class="row"><label class="l">畫面名稱</label><input id="c-label" value="${esc(st.label)}"></div>
      <div class="row"><label class="l">API Name</label><input id="c-name" value="${esc(st.name)}" placeholder="小寫英文，例如 birthday"></div>
      ${st.type === 'select' ? `<div class="row"><label class="l">選項</label><input id="c-options" value="${esc(st.options)}" placeholder="用逗號分開，例如 紅,綠,藍"></div>` : ''}
      ${st.type === 'link' ? `<div class="row"><label class="l">連到</label><select id="c-link">${S.meta.objects.map((x) => `<option value="${x.name}" ${st.link_to === x.name ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>` : ''}
      ${st.type === 'table' ? `<div class="row"><label class="l">子表欄位</label><div>${st.cols.map((c, i) => `<div class="colrow">
          <input data-ci="${i}" data-ck="name" value="${esc(c.name)}" placeholder="api_name" style="width:110px">
          <input data-ci="${i}" data-ck="label" value="${esc(c.label)}" placeholder="畫面名稱" style="width:110px">
          <select data-ci="${i}" data-ck="type">${SUB_TYPES.map((t) => `<option value="${t}" ${c.type === t ? 'selected' : ''}>${TYPE_LABEL[t]}</option>`).join('')}</select>
          ${c.type === 'link' ? `<select data-ci="${i}" data-ck="link_to">${S.meta.objects.map((x) => `<option value="${x.name}" ${c.link_to === x.name ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>` : ''}
          <button class="btn ghost" data-cdel="${i}">移除</button></div>`).join('')}
          <button class="btn ghost" id="c-addcol">加一個欄位</button></div></div>` : ''}
      <div class="row"><label class="l">必填</label><input type="checkbox" id="c-req" ${st.required ? 'checked' : ''} style="width:auto"></div>
      <div class="row"><label class="l">權限組</label><select id="c-group"><option value="0" ${st.group === 0 ? 'selected' : ''}>0（基本）</option><option value="1" ${st.group === 1 ? 'selected' : ''}>1（敏感）</option></select></div>
      <button class="btn" id="c-go">建立欄位</button> ${opts.onCancel ? '<button class="btn ghost" id="c-cancel">取消</button>' : ''}</div>`;
    const sync = () => {
      st.label = host.querySelector('#c-label').value; st.name = host.querySelector('#c-name').value; st.required = host.querySelector('#c-req').checked; st.group = Number(host.querySelector('#c-group').value);
      if (host.querySelector('#c-options')) st.options = host.querySelector('#c-options').value;
      if (host.querySelector('#c-link')) st.link_to = host.querySelector('#c-link').value;
    };
    host.querySelectorAll('input,select').forEach((el) => el.addEventListener('change', () => {
      if (el.dataset.ci !== undefined) { st.cols[Number(el.dataset.ci)][el.dataset.ck] = el.value; if (el.dataset.ck === 'type') { sync(); draw(); } return; }
      sync();
      if (el.id === 'c-type') { st.type = el.value; draw(); }
    }));
    host.querySelectorAll('[data-cdel]').forEach((b) => (b.onclick = () => { sync(); st.cols.splice(Number(b.dataset.cdel), 1); draw(); }));
    if (host.querySelector('#c-addcol')) host.querySelector('#c-addcol').onclick = () => { sync(); st.cols.push({ name: '', label: '', type: 'text', link_to: S.meta.objects[0].name }); draw(); };
    if (host.querySelector('#c-cancel')) host.querySelector('#c-cancel').onclick = opts.onCancel;
    host.querySelector('#c-go').onclick = async () => {
      sync();
      try {
        await api('fields', 'POST', {
          object, type: st.type, label: st.label.trim(), name: st.name.trim(), required: st.required, perm_group: st.group,
          options: st.options.split(',').map((x) => x.trim()).filter(Boolean), link_to: st.link_to,
          columns: st.type === 'table' ? st.cols.map((c) => ({ ...c, link_to: c.type === 'link' ? c.link_to : undefined })) : undefined,
        });
        await opts.onCreated(st.name.trim());
      } catch (e) { st.err = errBox(e); draw(); }
    };
  };
  draw();
}

// ---- 關聯：連結 vs 子表 ----
function omRelations(o) {
  const out = []; const inc = [];
  for (const f of S.meta.fields) {
    if (f.object === o.name) {
      if (f.type === 'link') out.push({ field: f.label, kind: '連結', to: f.link_to });
      if (f.type === 'table') {
        out.push({ field: f.label, kind: '子表', cols: f.options });
        for (const c of f.options) if (c.type === 'link') out.push({ field: `${f.label} 的 ${c.label}`, kind: '連結', to: c.link_to, sub: true });
      }
    } else {
      if (f.type === 'link' && f.link_to === o.name) inc.push({ obj: f.object, field: f.label, kind: '連結', fname: f.name });
      if (f.type === 'table') for (const c of f.options) if (c.type === 'link' && c.link_to === o.name) inc.push({ obj: f.object, field: `${f.label} 的 ${c.label}`, kind: '子表欄位', fname: f.name, col: c.name });
    }
  }
  const rec = (S.cache[o.name] || [])[0];
  const refCount = (x) => !rec ? 0 : (S.cache[x.obj] || []).filter((r) => x.col ? (r[x.fname] || []).some((row) => Number(row[x.col]) === rec.id) : Number(r[x.fname]) === rec.id).length;
  const subEx = S.meta.fields.filter((f) => f.object === o.name && f.type === 'table').map((f) => {
    const r = (S.cache[o.name] || []).find((x) => (x[f.name] || []).length);
    if (!r) return '';
    return `<div class="ex"><b>子表範例：</b>${esc(o.label)} #${r.id} 的「${esc(f.label)}」有 ${r[f.name].length} 列。這些列沒有自己的編號，只存在這筆${esc(o.label)}裡；刪掉這筆${esc(o.label)}，它們一起消失。
      <table class="subtable"><tr>${f.options.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr>${r[f.name].map((row) => `<tr>${f.options.map((c) => `<td>${cellText(c, row[c.name])}</td>`).join('')}</tr>`).join('')}</table></div>`;
  }).join('');
  const linkEx = out.filter((x) => x.kind === '連結' && !x.sub).map((x) => {
    const f = S.meta.fields.find((y) => y.object === o.name && y.label === x.field);
    const r = (S.cache[o.name] || []).find((q) => q[f.name]);
    if (!r) return '';
    return `<div class="ex"><b>連結範例：</b>${esc(o.label)} #${r.id} 的「${esc(x.field)}」存的是${esc(objLabel(x.to))}的編號 ${r[f.name]}（${esc(recLabel(x.to, r[f.name]))}）。${esc(objLabel(x.to))}是獨立的資料，有自己的頁面，也可以被別的單指向。</div>`;
  }).join('');
  $('#om-body').innerHTML = `
    <div class="cmp">
      <div class="cmpcard"><h4>關聯：連結</h4><p>兩個<strong>獨立物件</strong>，A 的欄位存 B 的編號。</p><ul>
        <li>B 有自己的編號、頁面、列表</li><li>B 可以被很多張單指向</li><li>刪 B 之前，要先處理指向它的資料</li></ul>
        <p class="muted">例：點數異動 → 顧客；預訂項目 → 活動預訂</p></div>
      <div class="cmpcard"><h4>關聯：子表</h4><p>明細列<strong>住在主單裡</strong>，不是獨立物件。</p><ul>
        <li>明細沒有自己的編號</li><li>不能單獨列表，也不會被別的單指向</li><li>主單刪掉，明細一起消失</li></ul>
        <p class="muted">例：訂單 → 訂單明細；元件展示 → 待辦</p></div>
    </div>
    <table class="cmptable"><tr><th></th><th>連結（獨立物件）</th><th>子表（住在主單裡）</th></tr>
      <tr><td>有自己的編號？</td><td>有</td><td>沒有</td></tr>
      <tr><td>能單獨列表、搜尋？</td><td>能</td><td>不能</td></tr>
      <tr><td>能被別的物件指向？</td><td>能</td><td>不能</td></tr>
      <tr><td>刪掉主單時</td><td>明細還在（所以要先處理）</td><td>一起刪掉</td></tr>
      <tr><td>適合</td><td>會被多處引用、有自己生命週期</td><td>只是這張單的內容</td></tr></table>
    <p class="muted">同一件事可以兩種做：<strong>訂單</strong>的明細用「子表」，<strong>活動預訂</strong>的項目用「連結」（獨立的預訂項目物件）。兩邊都打開比比看。</p>
    <h4>${esc(o.label)} 指向誰</h4>
    ${out.length ? `<table><tr><th>欄位</th><th>做法</th><th>對象</th></tr>${out.map((x) => `<tr><td>${esc(x.field)}</td><td><span class="tag ${x.kind === '子表' ? 'sub' : ''}">${x.kind}</span></td><td>${x.kind === '子表' ? '（住在這裡面）' : esc(objLabel(x.to))}</td></tr>`).join('')}</table>` : '<p class="muted">沒有。</p>'}
    <h4>誰指向${esc(o.label)}</h4>
    ${inc.length ? `<table><tr><th>物件</th><th>欄位</th><th>做法</th>${rec ? `<th>指向「${esc(recLabel(o.name, rec.id))}」的筆數</th>` : ''}</tr>${inc.map((x) => `<tr><td>${esc(objLabel(x.obj))}</td><td>${esc(x.field)}</td><td><span class="tag ${x.kind === '子表欄位' ? 'sub' : ''}">${x.kind}</span></td>${rec ? `<td>${refCount(x)}</td>` : ''}</tr>`).join('')}</table>
      <p class="muted">${esc(o.label)}之所以不能隨便刪，就是因為上面這些資料還指向它。</p>` : '<p class="muted">沒有別的物件指向它，可以隨時刪。</p>'}
    ${subEx}${linkEx}`;
}

// ---- 布局設計器 ----
let DRAG = null;
const WIDE = new Set(['table', 'longtext', 'richtext', 'textarea']);
function omLayout(o) {
  if (!S.designer || S.designer.object !== o.name) {
    const l = effectiveLayout(o.name, true);
    S.designer = { object: o.name, columns: l.columns, groups: JSON.parse(JSON.stringify(l.groups)), hidden: [...l.hidden], sel: null, side: 'new', right: 'global', creating: null, dirty: false };
  }
  drawDesigner();
}

function removeItem(D, ref) {
  for (const g of D.groups) { const i = g.items.indexOf(ref); if (i >= 0) { g.items.splice(i, 1); return { g, i }; } }
  const h = D.hidden.indexOf(ref); if (h >= 0) D.hidden.splice(h, 1);
  return null;
}
function dropAt(gi, ii) {
  const D = S.designer; if (!DRAG) return;
  const d = DRAG; DRAG = null;
  if (d.kind === 'group') { D.groups.push({ label: `新分組 ${D.groups.length + 1}`, items: [] }); D.dirty = true; return drawDesigner(); }
  if (d.kind === 'newfield') { D.creating = { type: d.type, gi, ii }; D.right = 'props'; return drawDesigner(); }
  let item = d.ref;
  if (d.kind === 'note') item = { note: '說明文字，可以直接改' };
  const g = D.groups[gi];
  const at = ii === undefined ? g.items.length : ii;
  const old = d.kind === 'move' ? removeItem(D, item) : null;
  const adj = old && old.g === g && old.i < at ? at - 1 : at;
  g.items.splice(adj, 0, item);
  D.dirty = true; D.msg = ''; drawDesigner();
}
function hideField(name) {
  const D = S.designer;
  const f = S.meta.fields.find((x) => x.object === D.object && x.name === name);
  if (f && f.required && !f.readonly) { D.msg = `「${f.label}」是必填欄位，不能隱藏（隱藏了表單就存不了）。`; return drawDesigner(); }
  removeItem(D, name); D.hidden.push(name); D.dirty = true; D.msg = ''; drawDesigner();
}

function drawDesigner() {
  const D = S.designer;
  const fs = Object.fromEntries(S.meta.fields.filter((f) => f.object === D.object).map((f) => [f.name, f]));
  const item = (it, gi, ii) => {
    if (typeof it === 'object') return `<div class="d-item note wide" draggable="true" data-gi="${gi}" data-ii="${ii}"><span class="grip">⠿</span><input data-note="${gi}:${ii}" value="${esc(it.note)}"><button class="x" data-del="${gi}:${ii}" title="移除">×</button></div>`;
    const f = fs[it]; if (!f) return '';
    return `<div class="d-item ${D.sel === it ? 'sel' : ''} ${WIDE.has(f.type) || D.columns === 1 ? 'wide' : ''}" draggable="true" data-gi="${gi}" data-ii="${ii}" data-name="${it}"><span class="grip">⠿</span><span class="nm">${esc(f.label)}${f.required ? '<span class="req">*</span>' : ''}</span><span class="tag ${f.type === 'table' || f.type === 'link' ? 'sub' : ''}">${TYPE_LABEL[f.type]}</span><button class="x" data-hide="${it}" title="隱藏這個欄位">×</button></div>`;
  };
  const sel = D.sel ? fs[D.sel] : null;
  const left = D.side === 'hidden'
    ? `<div class="d-hidden dz-hide">${D.hidden.length ? D.hidden.map((n) => fs[n] ? `<div class="chip" draggable="true" data-hn="${n}">${esc(fs[n].label)}<span class="tag">${TYPE_LABEL[fs[n].type]}</span></div>` : '').join('') : '<p class="muted">沒有隱藏的欄位。把畫布上的欄位按 × 或拖到這裡，就會隱藏（資料還在）。</p>'}</div>`
    : `<div class="pal-title">版面元件</div><div class="pal"><div class="pal-i" draggable="true" data-pk="group">欄位分組</div><div class="pal-i" draggable="true" data-pk="note">文字區塊</div></div>
       <div class="pal-title">一般元件（拖進分組，或點一下）</div><div class="pal">${PALETTE.map((t) => `<div class="pal-i" draggable="true" data-pt="${t}" title="${esc(TYPE_HINT[t])}">${TYPE_LABEL[t]}</div>`).join('')}</div>
       <div class="pal-title">關聯元件</div><div class="pal"><div class="pal-i rel" draggable="true" data-pt="link" title="連到另一個獨立物件">關聯：連結</div><div class="pal-i rel" draggable="true" data-pt="table" title="明細住在這筆資料裡">關聯：子表</div></div>`;
  let right;
  if (D.creating) right = `<div class="r-tabs"><span class="on">新增欄位</span></div><div id="d-creator"></div>`;
  else right = `<div class="r-tabs"><button data-rt="global" class="${D.right === 'global' ? 'on' : ''}">全局</button><button data-rt="props" class="${D.right === 'props' ? 'on' : ''}">屬性</button></div>` + (D.right === 'global'
    ? `<div class="r-body"><div class="muted">欄數</div><div class="seg"><button data-col="2" class="${D.columns === 2 ? 'on' : ''}">雙欄</button><button data-col="1" class="${D.columns === 1 ? 'on' : ''}">單欄</button></div>
       <p class="muted">${Object.keys(fs).length} 個欄位・${D.groups.length} 個分組・${D.hidden.length} 個隱藏</p>
       <p class="muted">布局只管「怎麼排」。「某個分類才顯示、才必填」是另一件事，在「主要分類」頁設定。</p>
       <p class="muted">必填欄位不能隱藏，否則新增資料時沒有地方填，存不了。</p></div>`
    : sel ? `<div class="r-body"><div class="muted">畫面名稱</div><input id="p-label" value="${esc(sel.label)}">
       <div class="muted">API Name</div><code>${esc(sel.name)}</code>
       <div class="muted">元件</div><div>${TYPE_LABEL[sel.type]}${sel.link_to ? `（→ ${esc(objLabel(sel.link_to))}）` : ''}</div><div class="muted hint">${esc(TYPE_HINT[sel.type] || '')}</div>
       <label class="chk"><input type="checkbox" id="p-req" ${sel.required ? 'checked' : ''} ${sel.readonly ? 'disabled' : ''}> 必填</label>
       <div class="muted">權限組</div><select id="p-group">${[0, 1, 2].map((g) => `<option ${sel.perm_group === g ? 'selected' : ''}>${g}</option>`).join('')}</select></div>`
      : '<div class="r-body"><p class="muted">點畫布上的欄位，這裡就會出現它的屬性。</p></div>');
  $('#om-body').innerHTML = `
    <div class="d-bar"><button class="btn" id="d-save" ${D.dirty ? '' : 'disabled'}>儲存布局</button><button class="btn ghost" id="d-reload">重新讀取</button><span class="muted">${D.dirty ? '有還沒儲存的變更' : '已是最新'}</span></div>
    ${D.msg ? `<div class="errors"><div>${esc(D.msg)}</div></div>` : ''}
    <div class="designer">
      <div class="d-left"><div class="r-tabs"><button data-sd="hidden" class="${D.side === 'hidden' ? 'on' : ''}">隱藏欄位 (${D.hidden.length})</button><button data-sd="new" class="${D.side === 'new' ? 'on' : ''}">新增欄位</button></div>${left}</div>
      <div class="d-mid"><div class="muted d-count">顯示中 ${D.groups.reduce((n, g) => n + g.items.filter((i) => typeof i === 'string').length, 0)} 個欄位・${D.groups.length} 個分組</div>
        ${D.groups.map((g, gi) => `<section class="d-group"><div class="d-ghead"><input class="gl" data-gl="${gi}" value="${esc(g.label)}"><span class="gbtn"><button data-gup="${gi}" title="上移">↑</button><button data-gdn="${gi}" title="下移">↓</button><button data-gdel="${gi}" title="刪除分組（欄位會被隱藏）">刪除</button></span></div>
          <div class="d-zone c${D.columns}" data-gz="${gi}">${g.items.map((it, ii) => item(it, gi, ii)).join('') || '<div class="muted empty">把欄位拖到這裡</div>'}</div></section>`).join('')}
        <button class="btn ghost" id="d-addgroup">＋ 新增分組</button></div>
      <div class="d-right">${right}</div>
    </div>`;
  bindDesigner(fs);
}

function bindDesigner(fs) {
  const D = S.designer;
  $('#d-save').onclick = async () => {
    try {
      await api('layouts/' + D.object, 'PUT', { columns: D.columns, groups: D.groups, hidden: D.hidden });
      await refresh(); S.designer = null; S.flash = '布局已儲存，表單會立刻照這個排法顯示'; renderAdmin();
    } catch (e) { D.msg = errList(e).join('；'); drawDesigner(); }
  };
  $('#d-reload').onclick = () => { S.designer = null; renderAdmin(); };
  document.querySelectorAll('[data-sd]').forEach((b) => (b.onclick = () => { D.side = b.dataset.sd; drawDesigner(); }));
  document.querySelectorAll('[data-rt]').forEach((b) => (b.onclick = () => { D.right = b.dataset.rt; drawDesigner(); }));
  document.querySelectorAll('[data-col]').forEach((b) => (b.onclick = () => { D.columns = Number(b.dataset.col); D.dirty = true; drawDesigner(); }));
  $('#d-addgroup').onclick = () => { D.groups.push({ label: `新分組 ${D.groups.length + 1}`, items: [] }); D.dirty = true; drawDesigner(); };
  document.querySelectorAll('[data-gl]').forEach((el) => (el.onchange = () => { D.groups[Number(el.dataset.gl)].label = el.value; D.dirty = true; drawDesigner(); }));
  document.querySelectorAll('[data-gup]').forEach((b) => (b.onclick = () => { const i = Number(b.dataset.gup); if (i > 0) { [D.groups[i - 1], D.groups[i]] = [D.groups[i], D.groups[i - 1]]; D.dirty = true; drawDesigner(); } }));
  document.querySelectorAll('[data-gdn]').forEach((b) => (b.onclick = () => { const i = Number(b.dataset.gdn); if (i < D.groups.length - 1) { [D.groups[i + 1], D.groups[i]] = [D.groups[i], D.groups[i + 1]]; D.dirty = true; drawDesigner(); } }));
  document.querySelectorAll('[data-gdel]').forEach((b) => (b.onclick = () => {
    const g = D.groups[Number(b.dataset.gdel)];
    const req = g.items.filter((n) => typeof n === 'string').map((n) => fs[n]).find((f) => f && f.required && !f.readonly);
    if (req) { D.msg = `分組裡有必填欄位「${req.label}」，先把它拖到別的分組，再刪除這個分組。`; return drawDesigner(); }
    D.groups.splice(Number(b.dataset.gdel), 1);
    for (const n of g.items) if (typeof n === 'string') D.hidden.push(n);
    D.dirty = true; D.msg = ''; drawDesigner();
  }));
  document.querySelectorAll('[data-hide]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); hideField(b.dataset.hide); }));
  document.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { const [gi, ii] = b.dataset.del.split(':').map(Number); D.groups[gi].items.splice(ii, 1); D.dirty = true; drawDesigner(); }));
  document.querySelectorAll('[data-note]').forEach((el) => (el.onchange = () => { const [gi, ii] = el.dataset.note.split(':').map(Number); D.groups[gi].items[ii].note = el.value; D.dirty = true; }));
  document.querySelectorAll('.d-item[data-name]').forEach((el) => (el.onclick = () => { D.sel = el.dataset.name; D.right = 'props'; D.creating = null; drawDesigner(); }));
  document.querySelectorAll('.pal-i[data-pt]').forEach((el) => (el.onclick = () => { D.creating = { type: el.dataset.pt, gi: D.groups.length - 1, ii: undefined }; D.right = 'props'; drawDesigner(); }));
  const lastG = () => D.groups.length - 1;
  document.querySelector('.pal-i[data-pk=group]')?.addEventListener('click', () => { D.groups.push({ label: `新分組 ${D.groups.length + 1}`, items: [] }); D.dirty = true; drawDesigner(); });
  document.querySelector('.pal-i[data-pk=note]')?.addEventListener('click', () => { D.groups[lastG()].items.push({ note: '說明文字，可以直接改' }); D.dirty = true; drawDesigner(); });
  // 拖放
  document.querySelectorAll('.pal-i[data-pt]').forEach((el) => (el.ondragstart = () => { DRAG = { kind: 'newfield', type: el.dataset.pt }; }));
  document.querySelector('.pal-i[data-pk=group]')?.addEventListener('dragstart', () => { DRAG = { kind: 'group' }; });
  document.querySelector('.pal-i[data-pk=note]')?.addEventListener('dragstart', () => { DRAG = { kind: 'note' }; });
  document.querySelectorAll('.d-item').forEach((el) => {
    el.ondragstart = (e) => { const gi = Number(el.dataset.gi), ii = Number(el.dataset.ii); DRAG = { kind: 'move', ref: D.groups[gi].items[ii] }; e.dataTransfer?.setData('text/plain', 'x'); };
    el.ondragover = (e) => { e.preventDefault(); el.classList.add('over'); };
    el.ondragleave = () => el.classList.remove('over');
    el.ondrop = (e) => { e.preventDefault(); e.stopPropagation(); dropAt(Number(el.dataset.gi), Number(el.dataset.ii)); };
  });
  document.querySelectorAll('.chip[data-hn]').forEach((el) => (el.ondragstart = () => { DRAG = { kind: 'move', ref: el.dataset.hn }; }));
  document.querySelectorAll('.d-zone').forEach((el) => {
    el.ondragover = (e) => { e.preventDefault(); el.classList.add('over'); };
    el.ondragleave = () => el.classList.remove('over');
    el.ondrop = (e) => { e.preventDefault(); el.classList.remove('over'); dropAt(Number(el.dataset.gz)); };
  });
  const hz = document.querySelector('.dz-hide');
  if (hz) { hz.ondragover = (e) => e.preventDefault(); hz.ondrop = (e) => { e.preventDefault(); const d = DRAG; DRAG = null; if (d && d.kind === 'move' && typeof d.ref === 'string') hideField(d.ref); }; }
  // 屬性
  const sel = D.sel && fs[D.sel];
  if (sel && $('#p-label')) {
    const put = (body) => adminAct0(() => api('fields/' + sel.id, 'PUT', body));
    $('#p-label').onchange = () => put({ label: $('#p-label').value });
    $('#p-req').onchange = () => put({ required: $('#p-req').checked });
    $('#p-group').onchange = () => put({ perm_group: Number($('#p-group').value) });
  }
  if (D.creating) {
    fieldCreator($('#d-creator'), D.object, {
      type: D.creating.type,
      onCancel: () => { D.creating = null; drawDesigner(); },
      onCreated: async (name) => {
        const c = D.creating; D.creating = null;
        const g = D.groups[Math.min(c.gi, D.groups.length - 1)];
        g.items.splice(c.ii === undefined ? g.items.length : c.ii, 0, name);
        D.dirty = true; D.sel = name;
        await refresh(); drawDesigner();
      },
    });
  }
}
async function adminAct0(fn) {
  const D = S.designer;
  try { await fn(); await refresh(); D.msg = ''; drawDesigner(); } catch (e) { D.msg = errList(e).join('；'); drawDesigner(); }
}

// ---- 主要分類（布局規則）----
function omPrimary(o) {
  const rule = S.meta.rules.find((r) => r.object === o.name && r.kind === 'layout');
  const selects = fieldsOf(o.name).filter((f) => f.type === 'select');
  if (!S.primary || S.primary.object !== o.name) {
    const c = rule ? rule.config : {};
    S.primary = { object: o.name, when: c.when_field || '', cases: JSON.parse(JSON.stringify(c.cases || {})), defaults: JSON.parse(JSON.stringify(c.defaults || {})), enabled: rule ? !!rule.enabled : true, msg: '' };
  }
  const P = S.primary;
  const cf = selects.find((f) => f.name === P.when);
  const others = fieldsOf(o.name).filter((f) => f.name !== P.when && f.type !== 'table');
  const inAny = new Set(Object.values(P.cases).flatMap((c) => c.show || []));
  $('#om-body').innerHTML = `
    <div class="pc-head"><h4>${rule ? esc(rule.label) : '還沒有設定主要分類'}</h4>
      <p class="muted">主要分類＝用一個單選欄位，決定「這筆資料長什麼樣子」：每個分類值各自顯示哪些欄位、哪些必填、預設帶什麼。它是布局之上的一層規則，不是布局本身。</p></div>
    ${P.msg ? errBox(P.msg) : ''}
    <div class="pc-cards">
      <div class="pc-card"><small>決定主要分類的欄位</small>
        <select id="pc-when"><option value="">（不使用主要分類）</option>${selects.map((f) => `<option value="${f.name}" ${P.when === f.name ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>
        <code>${esc(P.when || '—')}</code></div>
      <div class="pc-card"><small>分類值數量</small><b>${cf ? cf.options.length : 0}</b><span class="muted">取自該單選欄位的選項</span></div>
      <div class="pc-card"><small>只在特定分類出現的欄位</small><b>${inAny.size}</b><span class="muted">沒被任何分類勾選的欄位，永遠顯示</span></div>
      <div class="pc-card"><small>狀態</small><label class="chk"><input type="checkbox" id="pc-on" ${P.enabled ? 'checked' : ''}> 啟用</label></div>
    </div>
    ${cf ? `<h4>各分類值綁定的欄位</h4>
    <p class="muted">依「${esc(cf.label)}」的值，決定畫面會顯示、變成必填、或預設帶入的欄位。</p>
    <table class="pc-table"><tr><th>${esc(cf.label)}</th><th>顯示的欄位</th><th>其中必填</th><th>預設值</th></tr>
    ${cf.options.map((v) => {
      const c = P.cases[v] || { show: [], required: [] };
      const d = P.defaults[v] || {};
      return `<tr><td><b>${esc(v)}</b></td>
        <td>${others.map((f) => `<label class="chip2 ${c.show.includes(f.name) ? 'on' : ''}"><input type="checkbox" data-pv="${esc(v)}" data-pf="${f.name}" data-pk="show" ${c.show.includes(f.name) ? 'checked' : ''}>${esc(f.label)}</label>`).join('') || '<span class="muted">沒有可選的欄位</span>'}</td>
        <td>${c.show.map((n) => { const f = fieldsOf(o.name).find((x) => x.name === n); return f ? `<label class="chip2 ${c.required.includes(n) ? 'on' : ''}"><input type="checkbox" data-pv="${esc(v)}" data-pf="${n}" data-pk="required" ${c.required.includes(n) ? 'checked' : ''}>${esc(f.label)}</label>` : ''; }).join('') || '<span class="muted">先勾顯示的欄位</span>'}</td>
        <td>${c.show.map((n) => { const f = fieldsOf(o.name).find((x) => x.name === n); return f ? `<div class="dv"><span>${esc(f.label)}</span>${controlHtml(f, d[n] ?? '', false, `data-dv="${esc(v)}" data-df="${n}"`)}</div>` : ''; }).join('') || '<span class="muted">—</span>'}</td></tr>`;
    }).join('')}</table>
    <div class="pc-note muted">沒被這個分類勾選的欄位，在這個分類下會被清空並隱藏。必填只在欄位被顯示時才檢查。</div>` : '<p class="muted">先選一個單選欄位當主要分類。</p>'}
    <button class="btn" id="pc-save">儲存</button>`;
  $('#pc-when').onchange = () => {
    const w = $('#pc-when').value;
    if (rule && P.when && w !== P.when && !confirm('換掉分類欄位，原本每個分類值的設定會清空。確定嗎？')) { $('#pc-when').value = P.when; return; }
    P.when = w; P.cases = {}; P.defaults = {};
    const f = selects.find((x) => x.name === w); if (f) for (const v of f.options) P.cases[v] = { show: [], required: [] };
    omPrimary(o);
  };
  $('#pc-on').onchange = () => { P.enabled = $('#pc-on').checked; };
  document.querySelectorAll('[data-pk]').forEach((el) => (el.onchange = () => {
    const v = el.dataset.pv;
    const c = P.cases[v] || (P.cases[v] = { show: [], required: [] });
    const arr = c[el.dataset.pk]; const n = el.dataset.pf;
    if (el.checked) { if (!arr.includes(n)) arr.push(n); } else { arr.splice(arr.indexOf(n), 1); if (el.dataset.pk === 'show') { c.required = c.required.filter((x) => x !== n); if (P.defaults[v]) delete P.defaults[v][n]; } }
    omPrimary(o);
  }));
  document.querySelectorAll('[data-dv]').forEach((el) => (el.onchange = () => {
    const v = el.dataset.dv; (P.defaults[v] || (P.defaults[v] = {}))[el.dataset.df] = el.type === 'checkbox' ? el.checked : el.value;
  }));
  $('#pc-save').onclick = async () => {
    try {
      if (!P.when) { if (rule) await api('rules/' + rule.id, 'PUT', { enabled: false }); }
      else {
        const defaults = {};
        for (const [v, d] of Object.entries(P.defaults)) { const clean = Object.fromEntries(Object.entries(d).filter(([, x]) => x !== '' && x !== false)); if (Object.keys(clean).length) defaults[v] = clean; }
        const config = { when_field: P.when, cases: P.cases, defaults };
        if (rule) await api('rules/' + rule.id, 'PUT', { config, enabled: P.enabled });
        else await api('rules', 'POST', { object: o.name, kind: 'layout', label: `依${cf.label}，顯示不同欄位`, config });
      }
      S.primary = null; S.flash = '主要分類已儲存'; await refresh(); renderAdmin();
    } catch (e) { P.msg = e; omPrimary(o); }
  };
}

function adminRules() {
  $('#admin-body').innerHTML = `<p class="muted">規則總覽：所有規則都在這裡，不藏在程式裡。誰、什麼時候改過，一眼看得到。</p>
    <table><tr><th>物件</th><th>種類</th><th>名稱</th><th>啟用</th><th>設定（JSON）</th><th>最後修改</th></tr>
    ${S.meta.rules.map((r) => `<tr>
      <td>${esc(objLabel(r.object))}</td><td><span class="tag">${KIND_LABEL[r.kind] || r.kind}</span></td>
      <td><input data-rid="${r.id}" data-k="label" value="${esc(r.label)}"></td>
      <td><input type="checkbox" data-rid="${r.id}" data-k="enabled" ${r.enabled ? 'checked' : ''}></td>
      <td><textarea data-rid="${r.id}" data-k="config">${esc(JSON.stringify(r.config, null, 1))}</textarea></td>
      <td class="muted">${esc(r.updated_by || '（初始設定）')}<br>${esc(r.updated_at || '')}</td></tr>`).join('')}
    </table>`;
  document.querySelectorAll('[data-rid]').forEach((el) => (el.onchange = () => {
    const k = el.dataset.k;
    let val = el.type === 'checkbox' ? el.checked : el.value;
    if (k === 'config') {
      try { val = JSON.parse(val); } catch { alert('設定不是正確的 JSON，沒有儲存。'); return; }
    }
    adminAct(() => api('rules/' + el.dataset.rid, 'PUT', { [k]: val }), '規則已更新');
  }));
}

async function adminPerms() {
  const A = S.admin;
  A.ptab = A.ptab || 'roles';
  const ptabs = [['roles', '角色與部門'], ['objects', '物件權限'], ['fields', '欄位組'], ['effective', '有效權限'], ['audit', '稽核紀錄']];
  const ov = await api('access/overview');
  $('#admin-body').innerHTML = `<div class="tabs sub">${ptabs.map(([k, l]) => `<button data-pt="${k}" class="${A.ptab === k ? 'on' : ''}">${l}</button>`).join('')}</div><div id="perm-body"></div>`;
  document.querySelectorAll('[data-pt]').forEach((b) => (b.onclick = () => { A.ptab = b.dataset.pt; S.flash = null; renderAdmin(); }));
  const host = $('#perm-body');
  const adminRoles = new Set(ov.roles.filter((r) => r.is_admin).map((r) => r.name));
  const roleOpts = (sel, blank) => `${blank ? `<option value="">${blank}</option>` : ''}${ov.roles.map((r) => `<option value="${r.name}" ${sel === r.name ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}`;

  if (A.ptab === 'roles') {
    host.innerHTML = `<p class="muted"><strong>角色是資料，不是程式碼</strong>：在這裡新增、改名、刪除都不用改程式。使用者的有效角色＝<strong>個人角色 &gt; 部門預設角色 &gt; 無角色（什麼都不能做）</strong>。「管理者」角色永遠擁有全部物件、欄位與資料，並能進後台，所以至少要留一位。</p>
      <h3>角色</h3>
      <table><tr><th>名稱</th><th>代號</th><th>說明</th><th>管理者</th><th>人數</th><th></th></tr>
      ${ov.roles.map((r) => `<tr><td><input data-rn="${r.name}" data-k="label" value="${esc(r.label)}"></td><td class="muted">${esc(r.name)}${r.builtin ? ' <span class="tag">內建</span>' : ''}</td>
        <td><input data-rn="${r.name}" data-k="description" value="${esc(r.description || '')}"></td>
        <td><input type="checkbox" data-rn="${r.name}" data-k="is_admin" ${r.is_admin ? 'checked' : ''} ${r.builtin && r.is_admin ? 'disabled' : ''}></td>
        <td>${r.users}</td><td>${r.builtin ? '' : `<button class="btn ghost" data-rdel="${r.name}">刪除</button>`}</td></tr>`).join('')}</table>
      <div class="form"><h3>新增角色</h3>
        <div class="row"><label class="l">名稱</label><input id="nr-label" placeholder="例如：外場"></div>
        <div class="row"><label class="l">代號</label><input id="nr-name" placeholder="小寫英文，例如 floor"></div>
        <div class="row"><label class="l">說明</label><input id="nr-desc"></div>
        <div class="muted">新角色預設什麼權限都沒有（預設拒絕），建好後到「物件權限」「欄位組」逐項打開。</div>
        <button class="btn" id="nr-add">新增角色</button></div>
      <h3>部門</h3>
      <table><tr><th>名稱</th><th>代號</th><th>預設角色</th><th>部門主管（手機）</th><th>人數</th><th></th></tr>
      ${ov.departments.map((d) => `<tr><td><input data-dn="${d.name}" data-k="label" value="${esc(d.label)}"></td><td class="muted">${esc(d.name)}</td>
        <td><select data-dn="${d.name}" data-k="default_role">${roleOpts(d.default_role, '（無）')}</select></td>
        <td><input data-dn="${d.name}" data-k="manager_phone" value="${esc(d.manager_phone || '')}" placeholder="主管的手機"></td>
        <td>${d.users}</td><td><button class="btn ghost" data-ddel="${d.name}">刪除</button></td></tr>`).join('')}</table>
      <div class="muted">部門主管的「下屬」＝他管的部門裡的人，資料範圍選「自己＋下屬」時會用到。</div>
      <div class="form"><h3>新增部門</h3>
        <div class="row"><label class="l">名稱</label><input id="nd-label" placeholder="例如：烘豆"></div>
        <div class="row"><label class="l">代號</label><input id="nd-name" placeholder="小寫英文，例如 roast"></div>
        <div class="row"><label class="l">預設角色</label><select id="nd-role">${roleOpts('', '（無）')}</select></div>
        <button class="btn" id="nd-add">新增部門</button></div>`;
    document.querySelectorAll('[data-rn]').forEach((el) => (el.onchange = () => {
      const val = el.type === 'checkbox' ? el.checked : el.value;
      adminAct(() => api('access/roles/' + el.dataset.rn, 'PUT', { [el.dataset.k]: val }), '角色已更新');
    }));
    document.querySelectorAll('[data-rdel]').forEach((b) => (b.onclick = () => { if (confirm('刪除這個角色？')) adminAct(() => api('access/roles/' + b.dataset.rdel, 'DELETE'), '角色已刪除'); }));
    $('#nr-add').onclick = () => adminAct(() => api('access/roles', 'POST', { label: $('#nr-label').value, name: $('#nr-name').value, description: $('#nr-desc').value }), '角色已新增（目前沒有任何權限，請到「物件權限」設定）');
    document.querySelectorAll('[data-dn]').forEach((el) => (el.onchange = () => adminAct(() => api('access/departments/' + el.dataset.dn, 'PUT', { [el.dataset.k]: el.value }), '部門已更新')));
    document.querySelectorAll('[data-ddel]').forEach((b) => (b.onclick = () => { if (confirm('刪除這個部門？')) adminAct(() => api('access/departments/' + b.dataset.ddel, 'DELETE'), '部門已刪除'); }));
    $('#nd-add').onclick = () => adminAct(() => api('access/departments', 'POST', { label: $('#nd-label').value, name: $('#nd-name').value, default_role: $('#nd-role').value }), '部門已新增');
    return;
  }

  if (A.ptab === 'objects') {
    const editable = ov.roles.filter((r) => !r.is_admin);
    A.prole = editable.some((r) => r.name === A.prole) ? A.prole : (editable[0] || {}).name;
    if (!A.prole) { host.innerHTML = '<p class="muted">目前只有管理者角色，沒有需要設定的角色。先到「角色與部門」新增。</p>'; return; }
    const cur = (o) => ov.object_perms.find((p) => p.role === A.prole && p.object === o) || { can_read: 0, can_create: 0, can_write: 0, can_delete: 0, scope: 'self' };
    host.innerHTML = `<p class="muted"><strong>預設拒絕</strong>：沒打勾就是不能做。打勾「新增／修改／刪除」會自動要求「讀取」。<strong>資料範圍只會縮小能看到的資料列</strong>（依資料的建立人判斷），不會多給操作權限；示範資料沒有建立人，所以範圍不是「全部」的角色看不到它們。管理者角色不受限制，所以不在這裡設定。</p>
      <div class="row"><label class="l">設定哪個角色</label><select id="pr-role">${editable.map((r) => `<option value="${r.name}" ${A.prole === r.name ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></div>
      <table><tr><th>物件</th><th>讀取</th><th>新增</th><th>修改</th><th>刪除</th><th>資料範圍</th></tr>
      ${ov.objects.map((o) => { const p = cur(o.name); return `<tr data-orow="${o.name}"><td>${esc(o.label)}</td>
        ${['can_read', 'can_create', 'can_write', 'can_delete'].map((k) => `<td><input type="checkbox" data-k="${k}" ${p[k] ? 'checked' : ''}></td>`).join('')}
        <td><select data-k="scope">${ov.scopes.map((x) => `<option value="${x.key}" ${p.scope === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></td></tr>`; }).join('')}</table>`;
    $('#pr-role').onchange = (e) => { A.prole = e.target.value; renderAdmin(); };
    document.querySelectorAll('[data-orow]').forEach((tr) => tr.querySelectorAll('[data-k]').forEach((el) => (el.onchange = () => {
      const g = (k) => tr.querySelector(`[data-k="${k}"]`);
      const body = { role: A.prole, object: tr.dataset.orow, can_read: g('can_read').checked, can_create: g('can_create').checked, can_write: g('can_write').checked, can_delete: g('can_delete').checked, scope: g('scope').value };
      adminAct(() => api('access/object_perms', 'PUT', body), '物件權限已更新');
    })));
    return;
  }

  if (A.ptab === 'fields') {
    const groups = [0, 1];
    const editable = ov.roles.filter((r) => !r.is_admin);
    const get = (r, g) => ov.role_perms.find((p) => p.role === r && p.perm_group === g) || { can_read: 0, can_write: 0 };
    host.innerHTML = `<p class="muted">欄位組 0＝基本，1＝敏感（成本、內部備註）。每個欄位屬於一個組，角色對整組設定「可讀、可改」。到「對象管理 → 欄位」可以把欄位移到別的組。這是在「物件權限」之上再收一層：先要能讀這個物件，欄位組才有意義。</p>
      <table><tr><th>角色</th>${groups.map((g) => `<th>欄位組 ${g}</th>`).join('')}</tr>
      ${editable.map((r) => `<tr><td>${esc(r.label)}</td>${groups.map((g) => { const p = get(r.name, g); return `<td>
        <label><input type="checkbox" data-r="${r.name}" data-g="${g}" data-k="can_read" ${p.can_read ? 'checked' : ''}> 可讀</label>
        <label><input type="checkbox" data-r="${r.name}" data-g="${g}" data-k="can_write" ${p.can_write ? 'checked' : ''}> 可改</label></td>`; }).join('')}</tr>`).join('')}
      </table>`;
    document.querySelectorAll('[data-r]').forEach((el) => (el.onchange = () => {
      const r = el.dataset.r, g = Number(el.dataset.g);
      const c = { ...get(r, g) };
      c[el.dataset.k] = el.checked ? 1 : 0;
      adminAct(() => api('access/role_perms', 'PUT', { role: r, perm_group: g, can_read: c.can_read, can_write: c.can_write }), '欄位組權限已更新');
    }));
    return;
  }

  if (A.ptab === 'effective') {
    const users = await api('users');
    A.effUser = users.some((u) => u.id === A.effUser) ? A.effUser : (users[0] || {}).id;
    const eff = A.effUser ? await api('access/effective/' + A.effUser) : null;
    host.innerHTML = `<p class="muted">選一位使用者，看他<strong>實際</strong>能做什麼、看得到幾筆資料。這是用同一套判斷算出來的，不是另外寫的說明。</p>
      <div class="row"><label class="l">使用者</label><select id="ef-user">${users.map((u) => `<option value="${u.id}" ${A.effUser === u.id ? 'selected' : ''}>${esc(u.name)}（${esc(u.phone)}）</option>`).join('')}</select></div>
      ${eff ? `<div class="card"><b>${esc(eff.user.name)}</b>　有效角色：<span class="tag">${esc(eff.user.role_label || '無')}</span>　來源：${esc(eff.user.role_source)}
        ${eff.subordinates.length ? `<br>下屬：${eff.subordinates.length} 人` : ''}</div>
      <table><tr><th>物件</th><th>讀</th><th>新增</th><th>改</th><th>刪</th><th>資料範圍</th><th>看得到的資料</th><th>可讀欄位</th><th>可改欄位</th></tr>
      ${eff.objects.map((o) => `<tr><td>${esc(o.label)}</td>${['read', 'create', 'write', 'delete'].map((k) => `<td>${o[k] ? '✔' : '－'}</td>`).join('')}
        <td>${o.read ? esc(o.scope_label) : '－'}</td><td>${o.read ? `${o.visible} / ${o.total} 筆` : '看不到'}</td>
        <td class="muted">${esc(o.read_fields.join('、') || '－')}</td><td class="muted">${esc(o.write_fields.join('、') || '－')}</td></tr>`).join('')}</table>` : ''}`;
    $('#ef-user').onchange = (e) => { A.effUser = Number(e.target.value); renderAdmin(); };
    return;
  }

  const log = await api('access/audit');
  host.innerHTML = `<p class="muted">權限怎麼改的、誰被擋下來，都留在這裡（最近 200 筆）。「denied」是被擋下來的嘗試。</p>
    <table><tr><th>時間</th><th>誰</th><th>動作</th><th>內容</th></tr>
    ${log.map((l) => `<tr><td class="muted">${esc(l.at)}</td><td>${esc(l.actor)}</td><td><span class="tag ${l.action === 'denied' ? 'off' : ''}">${esc(l.action)}</span></td><td class="muted">${esc(l.detail || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">還沒有紀錄</td></tr>'}</table>`;
}

// ---------- AI 面板 ----------
function say(cls, text) {
  const d = document.createElement('div');
  d.className = 'msg ' + cls; d.textContent = text;
  $('#ai-log').appendChild(d); $('#ai-log').scrollTop = 1e9;
  return d;
}
$('#ai-ask').onclick = async () => {
  const q = $('#ai-input').value.trim();
  if (!q) return;
  $('#ai-input').value = ''; say('me', q);
  const wait = say('bot', '想一下…');
  try {
    const r = await api('ai/ask', 'POST', { question: q, ...(S.aiCtx || {}) });
    wait.textContent = r.answer;
  } catch (e) { wait.textContent = errList(e).join('\n'); }
};
$('#ai-draft').onclick = async () => {
  const t = $('#ai-draft-input').value.trim();
  if (!t) return;
  $('#ai-draft-input').value = ''; say('me', '草稿：' + t);
  const wait = say('bot', '整理中…');
  try {
    const r = await api('ai/draft', 'POST', { text: t });
    if (!r.draft) { wait.textContent = r.answer; return; }
    wait.textContent = r.note;
    const d = r.draft;
    const card = $('#ai-draft-card');
    card.innerHTML = `<div class="card"><b>訂單草稿</b><br>顧客：${esc(recLabel('customer', d.customer) || '（未辨識）')}<br>類型：${esc(d.category || '（未辨識）')}<br>
      ${d.items.map((i) => `${esc(recLabel('drink', i.drink))} × ${i.qty}（單價 ${i.unit_price}）`).join('<br>') || '（沒有品項）'}<br><br>
      <button class="btn" id="draft-open">帶入表單檢查</button></div>`;
    $('#draft-open').onclick = () => { S.view = 'order'; card.innerHTML = ''; openForm('order', null, d); };
  } catch (e) { wait.textContent = errList(e).join('\n'); }
};

// ---------- 登入、首次設定 ----------
function showAuth(setup) {
  $('#layout').hidden = true; $('#usermenu').hidden = true; $('#rail').hidden = true; $('#menu').hidden = true;
  const box = $('#auth'); box.hidden = false;
  box.innerHTML = setup
    ? `<h2>建立管理者帳號</h2><p class="muted">第一次使用，請建立店長帳號。之後可以在「後台設定 → 使用者」新增店員。</p>
       <div class="row"><label>名稱</label><input id="a-name"></div>
       <div class="row"><label>手機</label><input id="a-phone" inputmode="tel" placeholder="0912345678"></div>
       <div class="row"><label>密碼（至少 8 個字）</label><input id="a-pw" type="password"></div>
       <div id="a-err"></div><button class="btn" id="a-go">建立並登入</button>`
    : `<h2>登入</h2>
       <div class="row"><label>手機</label><input id="a-phone" inputmode="tel" autocomplete="username" placeholder="0912345678"></div>
       <div class="row"><label>密碼</label><input id="a-pw" type="password" autocomplete="current-password" placeholder="第一次登入：手機後六碼"></div>
       <div id="a-err"></div><button class="btn" id="a-go">登入</button>`;
  const go = async () => {
    try {
      if (setup) await api('auth/setup', 'POST', { name: $('#a-name').value, phone: $('#a-phone').value, password: $('#a-pw').value });
      else await api('auth/login', 'POST', { phone: $('#a-phone').value, password: $('#a-pw').value });
      await boot();
    } catch (e) { $('#a-err').innerHTML = `<div class="errors">${errList(e).map((x) => `<div>${esc(x)}</div>`).join('')}</div>`; }
  };
  $('#a-go').onclick = go;
  box.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
}

async function boot() {
  const st = await api('auth/state');
  if (!st.user) return showAuth(st.setup_needed);
  S.user = st.user; S.role = st.user.role; S.isAdmin = !!st.user.is_admin;
  $('#auth').hidden = true; $('#layout').hidden = false; $('#usermenu').hidden = false;
  $('#user-btn').textContent = (st.user.name || '?').slice(0, 1);
  $('#user-btn').title = `${st.user.name}（${st.user.role_label || '沒有角色'}）`;
  await refresh(); render();
}

// ---------- 右上角使用者選單 ----------
$('#user-btn').onclick = (e) => {
  e.stopPropagation();
  const pop = $('#user-pop');
  if (!pop.hidden) { pop.hidden = true; return; }
  pop.innerHTML = `<div class="who">${esc(S.user.name)}（${esc(S.user.role_label || '沒有角色')}）<br>${esc(S.user.phone)}</div>
    <a class="popl" href="/emp.html">手機版 EMP</a><button data-m="mcp">MCP 設定</button><button data-m="pw">修改密碼</button><button data-m="out">登出</button>`;
  pop.hidden = false;
  pop.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => { pop.hidden = true; userAction(b.dataset.m); }));
};
document.addEventListener('click', () => { $('#user-pop').hidden = true; });

async function userAction(m) {
  if (m === 'out') { await api('auth/logout', 'POST', {}); S.user = null; S.cache = {}; return boot(); }
  S.form = null; S.aiCtx = null; S.flash = null;
  S.view = m === 'mcp' ? '_mcp' : '_pw';
  render();
}

async function renderMcp() {
  const d = await api('me/keys');
  const cfg = (key) => JSON.stringify({ mcpServers: { 'coffee-crm': { type: 'http', url: d.endpoint, headers: { Authorization: `Bearer ${key}` } } } }, null, 2);
  const prompt = (key) => `請幫我把 coffee-crm 這個 MCP 加進 Claude Code：
1. 在終端機執行：${`claude mcp add --transport http coffee-crm ${d.endpoint} --header "Authorization: Bearer ${key}"`}
2. 執行 claude mcp list，確認 coffee-crm 顯示已連線；沒有的話，告訴我原因與怎麼修。
3. 提醒我要開新的工作階段，新的工作階段才會載入這個 MCP。
4. 開了新工作階段後，先用 describe_schema 列出所有物件，再用 search_knowledge（kind=Skill）讀「需求拆物件 SOP」，然後告訴我你學到了什麼。
金鑰等於密碼：不要貼到公開的地方，也不要寫進專案檔案。`;
  const cli = (key) => `claude mcp add --transport http coffee-crm ${d.endpoint} --header "Authorization: Bearer ${key}"`;
  $('#main').innerHTML = `<div class="bar"><h2>MCP 設定</h2></div>
    <p>讓 Claude 等 AI 工具用<strong>你的身分</strong>讀寫這個 CRM。它看到的欄位、能改的欄位、會被擋的規則，跟你在網頁上完全一樣。</p>
    <div class="step">步驟 1：建立金鑰</div>
    <div class="row"><input id="k-label" placeholder="取個名字，例如：我的 Claude" style="max-width:320px"> <button class="btn" id="k-new">建立金鑰</button></div>
    <div id="k-once"></div>
    <div class="step">步驟 2：把金鑰放進 AI 工具</div>
    <p class="muted">端點網址（Streamable HTTP）：</p><div class="codebox">${esc(d.endpoint)}</div>
    <p class="muted">建立金鑰後，這裡會出現可以直接複製的設定。金鑰只顯示一次。</p>
    <div class="step">你的金鑰</div>
    <table><tr><th>名稱</th><th>前綴</th><th>建立</th><th>最後使用</th><th>狀態</th><th></th></tr>
    ${d.keys.map((k) => `<tr><td>${esc(k.label)}</td><td><code>${esc(k.prefix)}…</code></td><td class="muted">${esc(k.created_at)}</td><td class="muted">${esc(k.last_used_at || '還沒用過')}</td>
      <td>${k.revoked ? '<span class="tag off">已撤銷</span>' : '使用中'}</td><td>${k.revoked ? '' : `<button class="btn ghost" data-rv="${k.id}">撤銷</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">還沒有金鑰</td></tr>'}
    </table>
    <p class="muted">AI 可用的工具：describe_schema、list_records、get_record、search_knowledge、create_record、update_record、delete_record（要先經你確認）。管理者金鑰另外能建物件、欄位、規則、角色、部門、使用者並設定權限。</p>`;
  $('#k-new').onclick = async () => {
    try {
      const r = await api('me/keys', 'POST', { label: $('#k-label').value });
      $('#k-once').innerHTML = `<div class="keyonce"><b>金鑰已建立，只會顯示這一次，請現在複製：</b>
        <div class="codebox" id="k-val">${esc(r.key)}</div>
        <div><b>最快：複製這段提示詞，貼給 Claude Code（桌機版的 Code 分頁或終端機），它會幫你把 MCP 加進去並驗證</b></div>
        <div class="codebox" id="k-prompt" style="white-space:pre-wrap">${esc(prompt(r.key))}</div>
        <div><button class="btn" id="k-copy">複製提示詞</button> <span id="k-copied" class="muted"></span></div>
        <div><b>Claude Code（終端機）</b></div><div class="codebox">${esc(cli(r.key))}</div>
        <div><b>其他支援 MCP 的工具（設定檔）</b></div><div class="codebox">${esc(cfg(r.key))}</div></div>`;
      $('#k-copy').onclick = async () => {
        try { await navigator.clipboard.writeText(prompt(r.key)); $('#k-copied').textContent = '已複製，貼給 Claude Code 就好'; }
        catch { const rg = document.createRange(); rg.selectNodeContents($('#k-prompt')); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg); $('#k-copied').textContent = '瀏覽器不讓程式複製，已幫你選取，請按 Ctrl+C'; }
      };
      const list = await api('me/keys'); d.keys = list.keys;
    } catch (e) { $('#k-once').innerHTML = `<div class="errors">${errList(e).map((x) => `<div>${esc(x)}</div>`).join('')}</div>`; }
  };
  document.querySelectorAll('[data-rv]').forEach((b) => (b.onclick = async () => {
    if (!confirm('撤銷後，用這把金鑰的工具會立刻失去連線。確定嗎？')) return;
    await api('me/keys/' + b.dataset.rv, 'DELETE'); renderMcp();
  }));
}

function renderPw() {
  $('#main').innerHTML = `<div class="bar"><h2>修改密碼</h2></div><div class="form">
    <div class="row"><label class="l">舊密碼</label><input id="p-old" type="password"></div>
    <div class="row"><label class="l">新密碼</label><input id="p-new" type="password"></div>
    <div id="p-msg"></div><button class="btn" id="p-go">修改</button></div>`;
  $('#p-go').onclick = async () => {
    try { await api('me/password', 'POST', { old: $('#p-old').value, new: $('#p-new').value }); $('#p-msg').innerHTML = '<div class="ok">已修改</div>'; }
    catch (e) { $('#p-msg').innerHTML = `<div class="errors">${errList(e).map((x) => `<div>${esc(x)}</div>`).join('')}</div>`; }
  };
}

async function adminUsers() {
  const [list, ov] = await Promise.all([api('users'), api('access/overview')]);
  const roleOpts = (sel) => `<option value="">（沿用部門預設角色）</option>${ov.roles.map((r) => `<option value="${r.name}" ${sel === r.name ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}`;
  const deptOpts = (sel) => `<option value="">（無部門）</option>${ov.departments.map((d) => `<option value="${d.name}" ${sel === d.name ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}`;
  $('#admin-body').innerHTML = `<p class="muted">用<strong>手機</strong>當帳號，<strong>初始密碼是手機後六碼</strong>（例如 0912345678 的初始密碼是 345678）。上課用，不強制改密碼；想改的人可以在右上角自己改。<br>有效角色＝<strong>個人角色 &gt; 部門預設角色 &gt; 無角色</strong>；兩個都沒有的人登入後什麼都不能做。</p>
    <table><tr><th>名稱</th><th>手機（帳號）</th><th>部門</th><th>個人角色</th><th>有效角色</th><th>狀態</th><th></th></tr>
    ${list.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.phone)}</td>
      <td><select data-u="${u.id}" data-k="department">${deptOpts(u.department || '')}</select></td>
      <td><select data-u="${u.id}" data-k="role">${roleOpts(u.role || '')}</select></td>
      <td><span class="tag">${esc(u.effective_label)}</span><div class="muted">${esc(u.source)}</div></td>
      <td><input type="checkbox" data-u="${u.id}" data-k="active" ${u.disabled ? '' : 'checked'}> ${u.disabled ? '<span class="tag off">已停用</span>' : '啟用'}</td>
      <td><button class="btn ghost" data-pw="${u.id}">重設為手機後六碼</button></td></tr>`).join('')}</table>
    <div class="form"><h3>新增使用者</h3>
      <div class="row"><label class="l">名稱</label><input id="nu-name"></div>
      <div class="row"><label class="l">手機</label><input id="nu-phone" inputmode="tel" placeholder="0912345678"></div>
      <div class="row"><label class="l">部門</label><select id="nu-dept">${deptOpts('store')}</select></div>
      <div class="row"><label class="l">個人角色</label><select id="nu-role">${roleOpts('')}</select></div>
      <div class="muted">初始密碼＝手機後六碼。個人角色留空就用部門的預設角色。</div>
      <button class="btn" id="nu-add">新增</button></div>`;
  document.querySelectorAll('[data-u]').forEach((el) => (el.onchange = () => {
    const k = el.dataset.k;
    const body = k === 'active' ? { disabled: !el.checked } : { [k]: el.value };
    adminAct(() => api('users/' + el.dataset.u, 'PUT', body), '使用者已更新');
  }));
  document.querySelectorAll('[data-pw]').forEach((b) => (b.onclick = () => {
    if (confirm('把這位使用者的密碼重設為手機後六碼？')) adminAct(() => api('users/' + b.dataset.pw, 'PUT', { reset_password: true }), '已重設為手機後六碼');
  }));
  $('#nu-add').onclick = () => adminAct(() => api('users', 'POST', { name: $('#nu-name').value, phone: $('#nu-phone').value, department: $('#nu-dept').value, role: $('#nu-role').value }), '使用者已新增，初始密碼是手機後六碼');
}

boot().catch((e) => { $('#main').innerHTML = `<div class="errors">${errList(e).join('、')}。資料庫是不是還沒建立？請照 README 執行 db:local。</div>`; $('#layout').hidden = false; });
