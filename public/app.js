// 小時光咖啡店 CRM：所有畫面都由「物件、欄位、規則」的設定長出來，不寫死某個物件。
const S = { role: 'clerk', user: null, meta: null, view: 'customer', cache: {}, form: null, flash: null, admin: { tab: 'fields', object: 'customer' }, aiCtx: null };
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPE_LABEL = { text: '文字', number: '數字', date: '日期', select: '單選', link: '連結', table: '子表' };
const KIND_LABEL = { unique: '唯一性', cond_required: '條件必填', layout: '布局', transition: '狀態轉換', sum_product: '子表彙總' };

async function api(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith('auth/')) { S.user = null; showAuth(); }
  if (!r.ok) throw d;
  return d;
}
const errList = (e) => (e && e.errors ? e.errors : [e && e.error ? e.error : '發生未知錯誤']);

async function refresh() {
  S.meta = await api('meta');
  for (const o of S.meta.objects) S.cache[o.name] = await api('records/' + o.name);
}
const fieldsOf = (obj) => S.meta.fields.filter((f) => f.object === obj);
const objLabel = (n) => (S.meta.objects.find((o) => o.name === n) || { label: n }).label;
function recLabel(obj, id) {
  const r = (S.cache[obj] || []).find((x) => x.id === Number(id));
  if (!r) return id ? '#' + id : '';
  return r.name ? r.name + (r.size ? `（${r.size}）` : '') : '#' + r.id;
}
const cellText = (f, v) => {
  if (f.type === 'link') return esc(recLabel(f.link_to, v));
  if (f.type === 'table') return `${(v || []).length} 筆`;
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
function renderNav() {
  const items = S.meta.objects.map((o) => `<button data-v="${o.name}" class="${S.view === o.name ? 'on' : ''}">${esc(o.label)}</button>`);
  if (S.role === 'manager') items.push(`<button data-v="admin" class="${S.view === 'admin' ? 'on' : ''}">後台設定</button>`);
  $('#nav').innerHTML = items.join('');
  $('#nav').querySelectorAll('button').forEach((b) => (b.onclick = () => go(b.dataset.v)));
}
function go(view) {
  S.view = view; S.form = null; S.flash = null; S.aiCtx = null;
  render();
}
function render() {
  renderNav();
  $('#ai-context').textContent = S.aiCtx ? `AI 正在讀：${objLabel(S.aiCtx.object)} #${S.aiCtx.id}` : '開一筆資料，AI 就會讀這一筆。';
  if (S.view === '_mcp') return renderMcp();
  if (S.view === '_pw') return renderPw();
  if (S.view === 'admin') return renderAdmin();
  if (S.form) return renderForm();
  renderList();
}

function renderList() {
  const o = S.view;
  const fs = fieldsOf(o).filter((f) => f.readable);
  const rows = S.cache[o] || [];
  $('#main').innerHTML = `
    <div class="bar"><h2>${esc(objLabel(o))}</h2><button class="btn" id="new">新增</button><span class="muted">${rows.length} 筆</span></div>
    ${S.flash ? `<div class="ok">${esc(S.flash)}</div>` : ''}
    <table><tr><th>#</th>${fs.map((f) => `<th>${esc(f.label)}</th>`).join('')}</tr>
    ${rows.map((r) => `<tr class="click" data-id="${r.id}"><td>${r.id}</td>${fs.map((f) => `<td>${cellText(f, r[f.name])}</td>`).join('')}</tr>`).join('')}
    </table>`;
  $('#new').onclick = () => openForm(o, null);
  document.querySelectorAll('tr.click').forEach((tr) => (tr.onclick = () => openForm(o, Number(tr.dataset.id))));
}

function openForm(object, id, prefill) {
  const base = id ? { ...S.cache[object].find((r) => r.id === id) } : {};
  const data = { ...base, ...(prefill || {}) };
  for (const f of fieldsOf(object)) if (!(f.name in data)) data[f.name] = f.type === 'table' ? [] : id ? '' : f.default_value || '';
  computeSums(object, data);
  S.form = { object, id, data, errors: [] };
  S.aiCtx = id ? { object, id } : null;
  render();
}

function renderForm() {
  const { object, id, data, errors } = S.form;
  const { hidden, required } = layoutState(object, data);
  const fs = fieldsOf(object).filter((f) => f.readable && !hidden.has(f.name));
  $('#main').innerHTML = `
    <div class="bar"><h2>${id ? '編輯' : '新增'}${esc(objLabel(object))}${id ? ' #' + id : ''}</h2></div>
    <div class="form">
      ${errors.length ? `<div class="errors">${errors.map((e) => `<div>${esc(e)}</div>`).join('')}</div>` : ''}
      ${fs.map((f) => fieldRow(f, data, required.has(f.name))).join('')}
      <div class="bar">
        <button class="btn" id="save">儲存</button>
        <button class="btn ghost" id="back">返回</button>
        ${id && S.role === 'manager' ? '<button class="btn danger" id="del">刪除</button>' : ''}
      </div>
      ${id ? `<div class="muted">最後修改：${esc(S.cache[object].find((r) => r.id === id)?.updated_by)}　${esc(S.cache[object].find((r) => r.id === id)?.updated_at)}</div>` : ''}
    </div>`;
  bindForm();
}

function fieldRow(f, data, req) {
  const ro = !f.writable;
  const mark = f.required || req ? '<span class="req">*</span>' : '';
  const v = data[f.name];
  let input;
  if (f.type === 'select') {
    input = `<select data-f="${f.name}" ${ro ? 'disabled' : ''}><option value=""></option>${f.options.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  } else if (f.type === 'link') {
    input = `<select data-f="${f.name}" ${ro ? 'disabled' : ''}><option value=""></option>${(S.cache[f.link_to] || []).map((r) => `<option value="${r.id}" ${Number(v) === r.id ? 'selected' : ''}>${esc(recLabel(f.link_to, r.id))}</option>`).join('')}</select>`;
  } else if (f.type === 'table') {
    input = tableEditor(f, v || [], ro);
  } else {
    input = `<input data-f="${f.name}" type="${f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}" value="${esc(v)}" ${ro ? 'disabled class="lock"' : ''}>`;
  }
  const note = f.readonly ? '<div class="muted">由規則自動計算</div>' : f.perm_group > 0 ? '<div class="muted">敏感欄位（欄位組 ' + f.perm_group + '）</div>' : '';
  return `<div class="row"><label class="l">${esc(f.label)} ${mark}</label><div>${input}${note}</div></div>`;
}

function tableEditor(f, rows, ro) {
  const head = f.options.map((c) => `<th>${esc(c.label)}</th>`).join('');
  const body = rows.map((r, i) => `<tr>${f.options.map((c) => {
    if (c.type === 'link') return `<td><select data-t="${f.name}" data-i="${i}" data-c="${c.name}" ${ro ? 'disabled' : ''}><option value=""></option>${(S.cache[c.link_to] || []).map((x) => `<option value="${x.id}" ${Number(r[c.name]) === x.id ? 'selected' : ''}>${esc(recLabel(c.link_to, x.id))}</option>`).join('')}</select></td>`;
    return `<td><input data-t="${f.name}" data-i="${i}" data-c="${c.name}" type="${c.type === 'number' ? 'number' : 'text'}" value="${esc(r[c.name])}" ${ro ? 'disabled' : ''}></td>`;
  }).join('')}<td>${ro ? '' : `<button class="btn ghost" data-rm="${f.name}" data-i="${i}">移除</button>`}</td></tr>`).join('');
  return `<table class="subtable"><tr>${head}<th></th></tr>${body}</table>${ro ? '' : `<button class="btn ghost" data-add="${f.name}">加一列</button>`}`;
}

function bindForm() {
  const F = S.form;
  document.querySelectorAll('[data-f]').forEach((el) => (el.onchange = () => { F.data[el.dataset.f] = el.value; computeSums(F.object, F.data); render(); }));
  document.querySelectorAll('[data-t]').forEach((el) => (el.onchange = () => {
    const f = fieldsOf(F.object).find((x) => x.name === el.dataset.t);
    const col = f.options.find((c) => c.name === el.dataset.c);
    const row = F.data[f.name][Number(el.dataset.i)];
    row[col.name] = el.value;
    // 選了飲品，就把標準價帶進單價（下單當下的價格存在明細裡，之後調價不影響舊單）
    if (col.type === 'link' && col.link_to === 'drink') {
      const d = (S.cache.drink || []).find((x) => x.id === Number(el.value));
      if (d && 'unit_price' in row && d.price !== undefined) row.unit_price = d.price;
    }
    computeSums(F.object, F.data); render();
  }));
  document.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => {
    const f = fieldsOf(F.object).find((x) => x.name === b.dataset.add);
    F.data[f.name].push(Object.fromEntries(f.options.map((c) => [c.name, ''])));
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
async function renderAdmin() {
  const A = S.admin;
  const tabs = [['fields', '欄位'], ['rules', '規則總覽'], ['perms', '權限'], ['users', '使用者']];
  $('#main').innerHTML = `<div class="bar"><h2>後台設定</h2></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${A.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${S.flash ? `<div class="ok">${esc(S.flash)}</div>` : ''}<div id="admin-body">載入中…</div>`;
  document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { A.tab = b.dataset.tab; S.flash = null; renderAdmin(); }));
  try {
    if (A.tab === 'fields') await adminFields();
    else if (A.tab === 'rules') adminRules();
    else if (A.tab === 'users') await adminUsers();
    else adminPerms();
  } catch (e) { $('#admin-body').innerHTML = `<div class="errors">${errList(e).map((x) => `<div>${esc(x)}</div>`).join('')}</div>`; }
}
async function adminAct(fn, okMsg) {
  try { await fn(); S.flash = okMsg; await refresh(); renderAdmin(); }
  catch (e) { $('#admin-body').insertAdjacentHTML('afterbegin', `<div class="errors">${errList(e).map((x) => `<div>${esc(x)}</div>`).join('')}</div>`); }
}

async function adminFields() {
  const A = S.admin;
  const all = (await api('fields')).filter((f) => f.object === A.object);
  $('#admin-body').innerHTML = `
    <div class="bar"><label>物件 <select id="obj">${S.meta.objects.map((o) => `<option value="${o.name}" ${o.name === A.object ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label></div>
    <table><tr><th>畫面名稱</th><th>API Name</th><th>類型</th><th>權限組</th><th>必填</th><th>啟用</th><th>最後修改</th></tr>
    ${all.map((f) => `<tr>
      <td><input data-id="${f.id}" data-k="label" value="${esc(f.label)}"></td>
      <td><code>${esc(f.name)}</code></td><td>${TYPE_LABEL[f.type]}</td>
      <td><select data-id="${f.id}" data-k="perm_group">${[0, 1, 2].map((g) => `<option ${f.perm_group === g ? 'selected' : ''}>${g}</option>`).join('')}</select></td>
      <td><input type="checkbox" data-id="${f.id}" data-k="required" ${f.required ? 'checked' : ''}></td>
      <td><input type="checkbox" data-id="${f.id}" data-k="enabled" ${f.enabled ? 'checked' : ''}> ${f.enabled ? '' : '<span class="tag off">已停用</span>'}</td>
      <td class="muted">${esc(f.updated_by || '')} ${esc(f.updated_at || '')}</td></tr>`).join('')}
    </table>
    <div class="form"><h3>新增欄位</h3>
      <div class="row"><label class="l">畫面名稱</label><input id="nf-label"></div>
      <div class="row"><label class="l">API Name</label><input id="nf-name" placeholder="小寫英文，例如 birthday"></div>
      <div class="row"><label class="l">類型</label><select id="nf-type">${['text', 'number', 'date', 'select', 'link'].map((t) => `<option value="${t}">${TYPE_LABEL[t]}</option>`).join('')}</select></div>
      <div class="row" id="nf-opt-row" style="display:none"><label class="l">選項</label><input id="nf-options" placeholder="用逗號分開，例如 紅,綠,藍"></div>
      <div class="row" id="nf-link-row" style="display:none"><label class="l">連到</label><select id="nf-link">${S.meta.objects.map((o) => `<option value="${o.name}">${esc(o.label)}</option>`).join('')}</select></div>
      <div class="row"><label class="l">權限組</label><select id="nf-group"><option>0</option><option>1</option></select></div>
      <div class="row"><label class="l">必填</label><input type="checkbox" id="nf-req" style="width:auto"></div>
      <button class="btn" id="nf-add">新增欄位</button>
      <p class="muted">欄位只能停用、不能刪除：舊資料還在，刪了報表會對不上。API Name 與類型建立後就不能改。</p>
    </div>`;
  $('#obj').onchange = (e) => { A.object = e.target.value; renderAdmin(); };
  document.querySelectorAll('[data-id]').forEach((el) => (el.onchange = () => {
    const k = el.dataset.k;
    const val = el.type === 'checkbox' ? el.checked : k === 'perm_group' ? Number(el.value) : el.value;
    adminAct(() => api('fields/' + el.dataset.id, 'PUT', { [k]: val }), '欄位已更新');
  }));
  $('#nf-type').onchange = () => {
    $('#nf-opt-row').style.display = $('#nf-type').value === 'select' ? '' : 'none';
    $('#nf-link-row').style.display = $('#nf-type').value === 'link' ? '' : 'none';
  };
  $('#nf-add').onclick = () => adminAct(() => api('fields', 'POST', {
    object: A.object, label: $('#nf-label').value.trim(), name: $('#nf-name').value.trim(), type: $('#nf-type').value,
    options: $('#nf-options').value.split(','), link_to: $('#nf-link').value, perm_group: Number($('#nf-group').value), required: $('#nf-req').checked,
  }), '欄位已新增');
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

function adminPerms() {
  const groups = [0, 1];
  const roles = ['clerk', 'manager'];
  const roleLabel = { clerk: '店員', manager: '店長' };
  const get = (r, g) => S.meta.perms.find((p) => p.role === r && p.perm_group === g) || { can_read: 0, can_write: 0 };
  $('#admin-body').innerHTML = `<p class="muted">欄位組 0＝基本，1＝敏感（成本、內部備註）。每個欄位屬於一個組，角色對整組設定「可讀、可改」。到「欄位」頁可以把欄位移到別的組。</p>
    <table><tr><th>角色</th>${groups.map((g) => `<th>欄位組 ${g}</th>`).join('')}</tr>
    ${roles.map((r) => `<tr><td>${roleLabel[r]}</td>${groups.map((g) => { const p = get(r, g); return `<td>
      <label><input type="checkbox" data-r="${r}" data-g="${g}" data-k="can_read" ${p.can_read ? 'checked' : ''}> 可讀</label>
      <label><input type="checkbox" data-r="${r}" data-g="${g}" data-k="can_write" ${p.can_write ? 'checked' : ''}> 可改</label></td>`; }).join('')}</tr>`).join('')}
    </table>`;
  document.querySelectorAll('[data-r]').forEach((el) => (el.onchange = () => {
    const r = el.dataset.r, g = Number(el.dataset.g);
    const cur = { ...get(r, g) };
    cur[el.dataset.k] = el.checked ? 1 : 0;
    if (cur.can_write) cur.can_read = 1;
    adminAct(() => api('role_perms', 'PUT', { role: r, perm_group: g, can_read: cur.can_read, can_write: cur.can_write }), '權限已更新');
  }));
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
  $('#layout').hidden = true; $('#usermenu').hidden = true; $('#nav').innerHTML = '';
  const box = $('#auth'); box.hidden = false;
  box.innerHTML = setup
    ? `<h2>建立管理者帳號</h2><p class="muted">第一次使用，請建立店長帳號。之後可以在「後台設定 → 使用者」新增店員。</p>
       <div class="row"><label>名稱</label><input id="a-name"></div>
       <div class="row"><label>信箱</label><input id="a-email" type="email"></div>
       <div class="row"><label>密碼（至少 8 個字）</label><input id="a-pw" type="password"></div>
       <div id="a-err"></div><button class="btn" id="a-go">建立並登入</button>`
    : `<h2>登入</h2>
       <div class="row"><label>信箱</label><input id="a-email" type="email" autocomplete="username"></div>
       <div class="row"><label>密碼</label><input id="a-pw" type="password" autocomplete="current-password"></div>
       <div id="a-err"></div><button class="btn" id="a-go">登入</button>`;
  const go = async () => {
    try {
      if (setup) await api('auth/setup', 'POST', { name: $('#a-name').value, email: $('#a-email').value, password: $('#a-pw').value });
      else await api('auth/login', 'POST', { email: $('#a-email').value, password: $('#a-pw').value });
      await boot();
    } catch (e) { $('#a-err').innerHTML = `<div class="errors">${errList(e).map((x) => `<div>${esc(x)}</div>`).join('')}</div>`; }
  };
  $('#a-go').onclick = go;
  box.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
}

async function boot() {
  const st = await api('auth/state');
  if (!st.user) return showAuth(st.setup_needed);
  S.user = st.user; S.role = st.user.role;
  $('#auth').hidden = true; $('#layout').hidden = false; $('#usermenu').hidden = false;
  $('#user-btn').textContent = `${st.user.name}（${st.user.role === 'manager' ? '店長' : '店員'}）▾`;
  await refresh(); render();
}

// ---------- 右上角使用者選單 ----------
$('#user-btn').onclick = (e) => {
  e.stopPropagation();
  const pop = $('#user-pop');
  if (!pop.hidden) { pop.hidden = true; return; }
  pop.innerHTML = `<div class="who">${esc(S.user.email)}</div>
    <button data-m="mcp">MCP 設定</button><button data-m="pw">修改密碼</button><button data-m="out">登出</button>`;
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
    <p class="muted">AI 可用的工具：describe_schema（看有哪些物件與規則）、list_records、get_record、create_record、update_record。沒有刪除；刪除只能由店長在網頁上做。</p>`;
  $('#k-new').onclick = async () => {
    try {
      const r = await api('me/keys', 'POST', { label: $('#k-label').value });
      $('#k-once').innerHTML = `<div class="keyonce"><b>金鑰已建立，只會顯示這一次，請現在複製：</b>
        <div class="codebox" id="k-val">${esc(r.key)}</div>
        <div><b>Claude Code（終端機）</b></div><div class="codebox">${esc(cli(r.key))}</div>
        <div><b>其他支援 MCP 的工具（設定檔）</b></div><div class="codebox">${esc(cfg(r.key))}</div></div>`;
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
  const list = await api('users');
  const RL = { clerk: '店員', manager: '店長' };
  $('#admin-body').innerHTML = `<p class="muted">帳號由店長建立。停用帳號會同時撤銷他的金鑰與登入狀態。</p>
    <table><tr><th>名稱</th><th>信箱</th><th>角色</th><th>狀態</th><th></th></tr>
    ${list.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td>
      <td><select data-u="${u.id}" data-k="role">${['clerk', 'manager'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${RL[r]}</option>`).join('')}</select></td>
      <td><input type="checkbox" data-u="${u.id}" data-k="active" ${u.disabled ? '' : 'checked'}> ${u.disabled ? '<span class="tag off">已停用</span>' : '啟用'}</td>
      <td><button class="btn ghost" data-pw="${u.id}">重設密碼</button></td></tr>`).join('')}</table>
    <div class="form"><h3>新增使用者</h3>
      <div class="row"><label class="l">名稱</label><input id="nu-name"></div>
      <div class="row"><label class="l">信箱</label><input id="nu-email" type="email"></div>
      <div class="row"><label class="l">密碼</label><input id="nu-pw" type="password" placeholder="至少 8 個字"></div>
      <div class="row"><label class="l">角色</label><select id="nu-role"><option value="clerk">店員</option><option value="manager">店長</option></select></div>
      <button class="btn" id="nu-add">新增</button></div>`;
  document.querySelectorAll('[data-u]').forEach((el) => (el.onchange = () => {
    const body = el.dataset.k === 'role' ? { role: el.value } : { disabled: !el.checked };
    adminAct(() => api('users/' + el.dataset.u, 'PUT', body), '使用者已更新');
  }));
  document.querySelectorAll('[data-pw]').forEach((b) => (b.onclick = () => {
    const pw = prompt('輸入新密碼（至少 8 個字）');
    if (pw) adminAct(() => api('users/' + b.dataset.pw, 'PUT', { password: pw }), '密碼已重設');
  }));
  $('#nu-add').onclick = () => adminAct(() => api('users', 'POST', { name: $('#nu-name').value, email: $('#nu-email').value, password: $('#nu-pw').value, role: $('#nu-role').value }), '使用者已新增');
}

boot().catch((e) => { $('#main').innerHTML = `<div class="errors">${errList(e).join('、')}。資料庫是不是還沒建立？請照 README 執行 db:local。</div>`; $('#layout').hidden = false; });
