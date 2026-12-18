// 手機版 EMP：跟電腦版共用同一組 API、同一份物件設定（選項、必填規則、權限都是同一套）。
// 差別只在「長相」：底部分頁、動態牆、面板式表單、定位。
const S = { user: null, meta: null, cache: { follow_up: [], customer: [], order: [] }, tab: 'home', filter: 'all', q: '', cq: '', open: new Set() };
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICON = { 單純記錄: '📝', 電話連絡: '📞', LINE: '💬', 親自拜訪: '🚗', 客戶反饋: '📣' };

async function api(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith('auth/')) { S.user = null; showLogin(); throw d; }
  if (!r.ok) throw d;
  return d;
}
const errList = (e) => (e && e.errors ? e.errors : [e && e.error ? e.error : '發生未知錯誤']);
const toast = (t) => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 2200); };

const pad = (n) => String(n).padStart(2, '0');
const localNow = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const today = () => localNow().slice(0, 10);
function ago(iso) {
  if (!iso) return '';
  const t = new Date(iso.length <= 16 ? iso : iso).getTime();
  if (Number.isNaN(t)) return iso;
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return '剛剛'; if (m < 60) return m + ' 分鐘前'; if (m < 1440) return Math.round(m / 60) + ' 小時前';
  if (m < 10080) return Math.round(m / 1440) + ' 天前';
  return String(iso).slice(0, 10);
}
const fieldsOf = (o) => S.meta.fields.filter((f) => f.object === o);
const field = (o, n) => fieldsOf(o).find((f) => f.name === n);
const optionsOf = (n) => (field('follow_up', n) || { options: [] }).options;
const custName = (id) => { const c = S.cache.customer.find((x) => x.id === Number(id)); return c ? c.name : id ? '#' + id : ''; };
const orderLabel = (id) => { const o = S.cache.order.find((x) => x.id === Number(id)); return o ? `訂單 #${o.id}${o.category ? '・' + o.category : ''}` : id ? '訂單 #' + id : ''; };
const fuTime = (r) => r.event_time || r.created_at || '';
const sorted = (rows) => [...rows].sort((a, b) => String(fuTime(b)).localeCompare(String(fuTime(a))));

const can = (action) => !!(S.meta && S.meta.perms && S.meta.perms.follow_up && S.meta.perms.follow_up[action]);

async function refresh() {
  S.meta = await api('meta');
  const [fu, cu, od] = await Promise.all([api('records/follow_up'), api('records/customer'), api('records/order')]);
  S.cache = { follow_up: fu, customer: cu, order: od };
}

// ---------- 登入 ----------
function showLogin(msg) {
  $('#tabs').hidden = true; $('#fab').hidden = true; $('#bar-user').hidden = true; $('#bar-title').textContent = '小時光';
  $('#view').innerHTML = `<div class="login"><h1>小時光 EMP</h1><div class="muted">手機版・用手機號碼登入</div>
    ${msg ? `<div class="errs" style="margin-top:12px">${esc(msg)}</div>` : ''}
    <div class="fld"><label>手機</label><input id="l-phone" inputmode="tel" autocomplete="username" placeholder="0912345678"></div>
    <div class="fld"><label>密碼</label><input id="l-pw" type="password" autocomplete="current-password" placeholder="第一次登入：手機後六碼"></div>
    <div class="fld"><button class="btn" id="l-go">登入</button></div>
    <p class="muted">還沒有帳號？請店長到電腦版「後台設定 → 使用者」幫你建立。</p></div>`;
  $('#l-go').onclick = async () => {
    try { await api('auth/login', 'POST', { phone: $('#l-phone').value, password: $('#l-pw').value }); await boot(); }
    catch (e) { showLogin(errList(e)[0]); }
  };
}

async function boot() {
  const st = await api('auth/state');
  if (!st.user) return showLogin(st.setup_needed ? '還沒有人建立店長帳號，請先到電腦版首頁建立。' : '');
  S.user = st.user;
  await refresh();
  if (!S.meta.objects.some((o) => o.name === 'follow_up') || !S.meta.objects.some((o) => o.name === 'customer')) {
    $('#view').innerHTML = '<div class="card"><h3>你沒有使用手機版的權限</h3><p class="muted">手機版需要「跟進記錄」和「顧客」的讀取權限。請管理者到電腦版後台幫你設定。</p><button class="btn ghost" id="out2">登出</button></div>';
    $('#tabs').hidden = true; $('#fab').hidden = true;
    $('#out2').onclick = async () => { await api('auth/logout', 'POST', {}); S.user = null; showLogin(); };
    return;
  }
  $('#tabs').hidden = false; $('#fab').hidden = false; $('#bar-user').hidden = false;
  $('#bar-user').textContent = (st.user.name || '?').slice(0, 1);
  go(S.tab);
}

// ---------- 分頁 ----------
function go(tab) {
  S.tab = tab;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
  $('#bar-title').textContent = { home: '小時光', feed: '跟進記錄', customers: '顧客', me: '我的' }[tab];
  $('#fab').hidden = tab === 'me' || !can('create');
  ({ home: renderHome, feed: renderFeed, customers: renderCustomers, me: renderMe })[tab]();
  window.scrollTo(0, 0);
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => go(b.dataset.t)));
$('#fab').onclick = () => openComposer(null, {});

// ---------- 跟進卡片 ----------
function fuCard(r, opts = {}) {
  const imp = r.importance && r.importance !== '一般' ? `<span class="tag ${r.importance === '緊急' ? 'bad' : 'warn'}">${esc(r.importance)}</span>` : '';
  const due = r.next_date ? `<span class="tag ${r.next_date < today() ? 'bad' : r.next_date === today() ? 'warn' : 'sub'}">${r.next_date < today() ? '逾期 ' : '下次 '}${esc(r.next_date.slice(5))}</span>` : '';
  const open = S.open.has(r.id);
  return `<div class="fu ${open ? 'open' : ''}" data-fu="${r.id}"><div class="ic">${ICON[r.kind] || '📝'}</div><div class="bd">
    <div class="hd"><span class="who">${opts.noWho ? esc(r.kind) : esc(custName(r.customer))}</span><span class="time">${esc(ago(fuTime(r)))}</span></div>
    <div>${opts.noWho ? '' : `<span class="tag">${esc(r.kind)}</span>`}${r.event ? `<span class="tag sub">${esc(r.event)}</span>` : ''}${imp}${due}${r.order ? `<span class="tag">${esc(orderLabel(r.order))}</span>` : ''}</div>
    <div class="ct">${esc(r.content)}</div>
    <div class="meta">${r.location ? '📍 ' + esc(r.location) + '　' : ''}${r.photo ? '📎 ' + esc(r.photo) + '　' : ''}${esc(r.created_by || '')}</div></div></div>`;
}
function bindCards(root) {
  root.querySelectorAll('[data-fu]').forEach((el) => (el.onclick = () => openDetail(Number(el.dataset.fu))));
}

// ---------- 首頁 ----------
function dueList() {
  return S.cache.follow_up.filter((r) => r.next_date && r.next_date <= today()).sort((a, b) => a.next_date.localeCompare(b.next_date));
}
function renderHome() {
  const due = dueList();
  const mine = S.cache.follow_up.filter((r) => r.created_by === S.user.phone).length;
  $('#view').innerHTML = `
    <h2>你好，${esc(S.user.name)}</h2>
    <div class="grid">
      <button class="tile" data-go="feed"><i>📝</i>跟進${due.length ? `<span class="badge">${due.length}</span>` : ''}</button>
      <button class="tile" data-go="customers"><i>👥</i>顧客</button>
      <button class="tile" id="t-new"><i>✍️</i>寫跟進</button>
      <button class="tile" data-go="me"><i>🙂</i>我的</button>
    </div>
    <div class="muted" style="margin-bottom:6px">共 ${S.cache.follow_up.length} 筆跟進，其中 ${mine} 筆是你寫的</div>
    <h3>今日待跟進（含逾期）</h3>
    ${due.length ? due.map((r) => fuCard(r)).join('') : '<div class="empty">今天沒有待跟進的客人 🎉</div>'}
    <h3>最近跟進</h3>
    ${sorted(S.cache.follow_up).slice(0, 3).map((r) => fuCard(r)).join('') || '<div class="empty">還沒有跟進記錄</div>'}`;
  document.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
  $('#t-new').onclick = () => openComposer(null, {});
  bindCards($('#view'));
}

// ---------- 跟進動態牆 ----------
function renderFeed() {
  const f = S.filter; const q = S.q.trim().toLowerCase();
  let rows = sorted(S.cache.follow_up);
  if (f === 'mine') rows = rows.filter((r) => r.created_by === S.user.phone);
  if (f === 'due') rows = rows.filter((r) => r.next_date && r.next_date <= today());
  if (f === 'important') rows = rows.filter((r) => r.importance && r.importance !== '一般');
  if (q) rows = rows.filter((r) => `${r.content} ${custName(r.customer)} ${r.event} ${r.kind} ${r.location}`.toLowerCase().includes(q));
  const chip = (k, l, cls = '') => `<button class="chip ${cls} ${f === k ? 'on' : ''}" data-f="${k}">${l}</button>`;
  $('#view').innerHTML = `
    <input class="search" id="q" placeholder="搜尋顧客、內容、地點" value="${esc(S.q)}">
    <div class="chips">${chip('all', '全部')}${chip('mine', '我寫的')}${chip('due', '待跟進', 'warn')}${chip('important', '重要／緊急', 'bad')}</div>
    <div id="feed">${rows.map((r) => fuCard(r)).join('') || '<div class="empty">沒有符合的跟進記錄</div>'}</div>`;
  document.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; renderFeed(); }));
  $('#q').oninput = (e) => { S.q = e.target.value; const pos = e.target.selectionStart; renderFeed(); const el = $('#q'); el.focus(); el.setSelectionRange(pos, pos); };
  bindCards($('#view'));
}

// ---------- 顧客 ----------
function renderCustomers() {
  const q = S.cq.trim().toLowerCase();
  const rows = S.cache.customer.filter((c) => !q || `${c.name} ${c.phone}`.toLowerCase().includes(q));
  $('#view').innerHTML = `<input class="search" id="cq" placeholder="搜尋姓名或手機" value="${esc(S.cq)}">
    ${rows.map((c) => { const n = S.cache.follow_up.filter((r) => Number(r.customer) === c.id).length; return `<div class="li" data-c="${c.id}"><div><b>${esc(c.name)}</b><div class="muted">${esc(c.phone || '')}${c.type ? '・' + esc(c.type) : ''}</div></div><span class="tag">${n} 筆跟進</span></div>`; }).join('') || '<div class="empty">找不到顧客</div>'}`;
  $('#cq').oninput = (e) => { S.cq = e.target.value; const pos = e.target.selectionStart; renderCustomers(); const el = $('#cq'); el.focus(); el.setSelectionRange(pos, pos); };
  document.querySelectorAll('[data-c]').forEach((el) => (el.onclick = () => openCustomer(Number(el.dataset.c))));
}

// ---------- 我的 ----------
function renderMe() {
  $('#view').innerHTML = `<div class="card"><div class="kv"><span>名稱</span><b>${esc(S.user.name)}</b></div>
    <div class="kv"><span>手機（帳號）</span><span>${esc(S.user.phone)}</span></div>
    <div class="kv"><span>角色</span><span>${esc(S.user.role_label || '沒有角色')}</span></div></div>
    <a class="btn ghost" style="display:block;text-align:center;text-decoration:none;margin-bottom:10px" href="/">打開電腦版（含後台設定與 MCP）</a>
    <button class="btn danger" id="out">登出</button>
    <h3>這個手機版跟電腦版有什麼不同？</h3>
    <div class="card muted">資料、規則、權限是同一套：電腦版後台改了「跟進方式」的選項、必填規則，這裡馬上跟著變。差別只在畫面：底部分頁、動態牆、下方彈出的表單、手機定位。<br><br>簡化的地方：定位只記座標與你填的地點名稱（不會自動查地址）、附件只記檔名、沒有 @同事。</div>`;
  $('#out').onclick = async () => { await api('auth/logout', 'POST', {}); S.user = null; showLogin(); };
}

// ---------- 面板 ----------
function openSheet(html) {
  const bg = document.createElement('div'); bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet">${html}</div>`;
  $('#sheet-host').appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  const x = $('[data-x]', bg); if (x) x.onclick = close;
  return { el: $('.sheet', bg), close };
}

function openDetail(id) {
  const r = S.cache.follow_up.find((x) => x.id === id); if (!r) return;
  const c = S.cache.customer.find((x) => x.id === Number(r.customer));
  const map = r.lat !== '' && r.lng !== '' && r.lat != null ? `https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lng}#map=17/${r.lat}/${r.lng}` : '';
  const sh = openSheet(`<h2>跟進詳情<button data-x>×</button></h2>
    ${fuCard(r)}
    <div class="card"><div class="kv"><span>顧客</span><b>${esc(custName(r.customer))}</b></div>
      ${r.order ? `<div class="kv"><span>關聯訂單</span><span>${esc(orderLabel(r.order))}</span></div>` : ''}
      <div class="kv"><span>發生時間</span><span>${esc(String(fuTime(r)).replace('T', ' ').slice(0, 16))}</span></div>
      <div class="kv"><span>記錄人</span><span>${esc(r.created_by || '')}</span></div>
      ${r.location ? `<div class="kv"><span>地點</span><span>${esc(r.location)}</span></div>` : ''}
      ${map ? `<div class="kv"><span>座標</span><a href="${map}" target="_blank" rel="noopener">${esc(r.lat)}, ${esc(r.lng)}（看地圖）</a></div>` : ''}</div>
    <div class="row">${c && c.phone ? `<a class="btn ghost" style="text-align:center;text-decoration:none" href="tel:${esc(c.phone)}">📞 撥打</a>` : ''}<button class="btn" id="d-edit">編輯</button></div>`);
  $('.fu', sh.el).classList.add('open'); $('.fu', sh.el).onclick = null;
  $('#d-edit', sh.el).onclick = () => { sh.close(); openComposer(id, {}); };
}

function openCustomer(id) {
  const c = S.cache.customer.find((x) => x.id === id); if (!c) return;
  const rows = sorted(S.cache.follow_up.filter((r) => Number(r.customer) === id));
  const sh = openSheet(`<h2>${esc(c.name)}<button data-x>×</button></h2>
    <div class="card"><div class="kv"><span>手機</span><span>${esc(c.phone || '')}</span></div><div class="kv"><span>類型</span><span>${esc(c.type || '')}</span></div></div>
    <div class="row" style="margin-bottom:6px">${c.phone ? `<a class="btn ghost" style="text-align:center;text-decoration:none" href="tel:${esc(c.phone)}">📞 撥打</a>` : ''}<button class="btn" id="c-new">＋ 寫跟進</button></div>
    <h3>跟進時間軸（${rows.length}）</h3>${rows.map((r) => fuCard(r, { noWho: true })).join('') || '<div class="empty">還沒有跟進記錄</div>'}`);
  $('#c-new', sh.el).onclick = () => { sh.close(); openComposer(null, { customer: id }); };
  sh.el.querySelectorAll('[data-fu]').forEach((el) => (el.onclick = () => { sh.close(); openDetail(Number(el.dataset.fu)); }));
}

// 選顧客：另開一個面板，選完回傳 id
function pickCustomer() {
  return new Promise((resolve) => {
    let q = '';
    const sh = openSheet(`<h2>選擇顧客<button data-x>×</button></h2><input class="search" id="pq" placeholder="搜尋姓名或手機"><div id="pl"></div>`);
    const draw = () => {
      const rows = S.cache.customer.filter((c) => !q || `${c.name} ${c.phone}`.toLowerCase().includes(q));
      $('#pl', sh.el).innerHTML = rows.map((c) => `<div class="li" data-id="${c.id}"><div><b>${esc(c.name)}</b><div class="muted">${esc(c.phone || '')}</div></div></div>`).join('') || '<div class="empty">找不到</div>';
      sh.el.querySelectorAll('[data-id]').forEach((el) => (el.onclick = () => { sh.close(); resolve(Number(el.dataset.id)); }));
    };
    $('#pq', sh.el).oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw(); };
    draw();
  });
}

// ---------- 新增／編輯跟進 ----------
function openComposer(id, prefill) {
  const old = id ? S.cache.follow_up.find((r) => r.id === id) : null;
  const d = old ? { ...old } : { kind: field('follow_up', 'kind').default_value || '', importance: field('follow_up', 'importance').default_value || '一般', event_time: localNow(), event: '', content: '', customer: '', order: '', next_date: '', location: '', lat: '', lng: '', photo: '', ...prefill };
  let errs = [];
  const sh = openSheet('');
  const draw = () => {
    const isReq = (n) => (field('follow_up', n) || {}).required;
    const chips = (name, list, cls = '') => `<div class="chips" style="flex-wrap:wrap">${list.map((o) => `<button type="button" class="chip ${name === 'importance' ? (o === '緊急' ? 'bad' : o === '重要' ? 'warn' : '') : cls} ${d[name] === o ? 'on' : ''}" data-ch="${name}" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
    sh.el.innerHTML = `<h2>${old ? '編輯跟進' : '寫跟進'}<button data-x>×</button></h2>
      ${errs.length ? `<div class="errs">${errs.map((e) => `<div>${esc(e)}</div>`).join('')}</div>` : ''}
      <div class="fld"><label>關聯顧客 <span class="req">*</span></label><div class="pick" id="p-cust"><span>${d.customer ? esc(custName(d.customer)) : '點一下選顧客'}</span><span class="muted">›</span></div></div>
      ${d.customer ? `<div class="fld"><label>關聯訂單（選填）</label><select id="p-order"><option value="">不關聯</option>${S.cache.order.filter((o) => Number(o.customer) === Number(d.customer)).map((o) => `<option value="${o.id}" ${Number(d.order) === o.id ? 'selected' : ''}>${esc(orderLabel(o.id))}</option>`).join('')}</select></div>` : ''}
      <div class="fld"><label>跟進內容 <span class="req">*</span></label><textarea id="p-content" placeholder="聊了什麼、客人怎麼說、接下來要做什麼">${esc(d.content)}</textarea></div>
      <div class="fld"><label>跟進方式 ${isReq('kind') ? '<span class="req">*</span>' : ''}</label>${chips('kind', optionsOf('kind'))}</div>
      <div class="fld"><label>事件標籤</label>${chips('event', optionsOf('event'))}</div>
      <div class="fld"><label>重要性</label>${chips('importance', optionsOf('importance'))}</div>
      <div class="fld"><label>發生時間</label><input type="datetime-local" id="p-time" value="${esc(d.event_time)}"></div>
      <div class="fld"><label>下次跟進日</label><input type="date" id="p-next" value="${esc(d.next_date)}"></div>
      <div class="fld"><label>地點</label><input id="p-loc" placeholder="輸入地點名稱，或按下面的定位" value="${esc(d.location)}">
        <div class="row" style="margin-top:8px"><button type="button" class="btn ghost" id="p-gps">📍 取得目前位置</button></div>
        <div class="muted" id="p-gpsmsg">${d.lat !== '' && d.lat != null ? `已定位：${esc(d.lat)}, ${esc(d.lng)}` : '定位只記座標，不會自動查地址。'}</div></div>
      <div class="fld"><label>照片或附件（簡化版：只記檔名）</label><input type="file" id="p-file"><div class="muted">${d.photo ? '目前：' + esc(d.photo) : ''}</div></div>
      <div class="row">${(old ? can('write') : can('create')) ? `<button class="btn" id="p-save">${old ? '儲存' : '送出'}</button>` : '<span class="tag off">唯讀</span>'}${old && can('delete') ? '<button class="btn danger" id="p-del">刪除</button>' : ''}</div>`;
    $('[data-x]', sh.el).onclick = sh.close;
    sh.el.querySelectorAll('[data-ch]').forEach((b) => (b.onclick = () => { sync(); const n = b.dataset.ch; d[n] = d[n] === b.dataset.v && n !== 'kind' ? '' : b.dataset.v; draw(); }));
    $('#p-cust', sh.el).onclick = async () => { sync(); const c = await pickCustomer(); if (c) { if (Number(c) !== Number(d.customer)) d.order = ''; d.customer = c; } draw(); };
    $('#p-gps', sh.el).onclick = locate;
    if ($('#p-save', sh.el)) $('#p-save', sh.el).onclick = save;
    const del = $('#p-del', sh.el);
    if (del) del.onclick = async () => { if (!confirm('刪除這筆跟進？')) return; try { await api('records/follow_up/' + id, 'DELETE'); await refresh(); sh.close(); go(S.tab); toast('已刪除'); } catch (e) { errs = errList(e); draw(); } };
  };
  const sync = () => {
    const g = (s) => $(s, sh.el);
    if (g('#p-content')) d.content = g('#p-content').value;
    if (g('#p-order')) d.order = g('#p-order').value;
    d.event_time = g('#p-time').value; d.next_date = g('#p-next').value; d.location = g('#p-loc').value;
    const f = g('#p-file').files[0]; if (f) d.photo = f.name;
  };
  function locate() {
    sync();
    const msg = $('#p-gpsmsg', sh.el);
    if (!navigator.geolocation) { msg.textContent = '這個瀏覽器不支援定位，請手動填地點。'; return; }
    msg.textContent = '定位中…（請在跳出的視窗按允許）';
    navigator.geolocation.getCurrentPosition(
      (p) => { d.lat = Math.round(p.coords.latitude * 1e6) / 1e6; d.lng = Math.round(p.coords.longitude * 1e6) / 1e6; draw(); $('#p-gpsmsg', sh.el).textContent = `已定位：${d.lat}, ${d.lng}（誤差約 ${Math.round(p.coords.accuracy)} 公尺）`; },
      (e) => { msg.textContent = e.code === 1 ? '你沒有允許定位，請手動填地點。' : '定位失敗，請手動填地點。'; },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }
  async function save() {
    sync();
    const body = { customer: d.customer, order: d.order, content: d.content, kind: d.kind, event: d.event, importance: d.importance, event_time: d.event_time, next_date: d.next_date, location: d.location, lat: d.lat, lng: d.lng, photo: d.photo };
    const btn = $('#p-save', sh.el); btn.disabled = true;
    try {
      await api('records/follow_up' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', body);
      await refresh(); sh.close(); go(S.tab); toast(id ? '已儲存' : '已送出跟進');
    } catch (e) { errs = errList(e); draw(); sh.el.scrollTo(0, 0); }
  }
  draw();
}

boot().catch(() => {});
