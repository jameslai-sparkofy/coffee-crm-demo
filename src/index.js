import {
  FIELD_TYPES, RULE_KINDS, SCOPES, SCOPE_LABEL, applyRules, canGroup, canObject, fieldsOf, findReferences, isAdminRole, objectPerm, readableFields, rowAllowed, stripRecord, writableFields,
} from './engine.js';
import { checkPassword, hashPassword, lastSix, normPhone, randomHex, sha256Hex, validPhone, verifyPassword } from './auth.js';
import { handleRpc } from './mcp.js';

class HttpError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra } });

const now = () => new Date().toISOString();
const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

async function all(env, sql, ...args) {
  const { results } = await env.DB.prepare(sql).bind(...args).all();
  return results;
}

async function loadMeta(env) {
  const [objects, fields, rules, rawPerms, layouts, roles, departments, objectPerms] = await Promise.all([
    all(env, 'SELECT * FROM objects'),
    all(env, 'SELECT * FROM fields WHERE enabled = 1 ORDER BY object, sort, id'),
    all(env, 'SELECT * FROM rules ORDER BY id'),
    all(env, 'SELECT * FROM role_perms'),
    all(env, 'SELECT * FROM layouts'),
    all(env, 'SELECT * FROM roles ORDER BY builtin DESC, name'),
    all(env, 'SELECT * FROM departments ORDER BY name'),
    all(env, 'SELECT * FROM object_perms'),
  ]);
  // 管理者角色一律所有欄位組可讀可改（欄位組編號 0 到 5）
  const adminRoles = roles.filter((r) => r.is_admin).map((r) => r.name);
  const perms = rawPerms.filter((p) => !adminRoles.includes(p.role));
  for (const r of adminRoles) for (let g = 0; g <= 5; g++) perms.push({ role: r, perm_group: g, can_read: 1, can_write: 1 });
  // 知識庫政策：資料夾樹（誰的上層是誰）與生效中的政策。每次請求重讀，所以後台一改立刻生效。
  const kb = { parents: {}, policies: [] };
  if (objects.some((o) => o.name === 'kb_policy')) {
    for (const r of await all(env, "SELECT id, data FROM records WHERE object = 'kb_folder'")) kb.parents[r.id] = parse(r.data, {}).parent || 0;
    for (const r of await all(env, "SELECT id, data FROM records WHERE object = 'kb_policy'")) {
      const d = parse(r.data, {});
      if (d.status !== '生效') continue;
      kb.policies.push({ id: r.id, target_type: d.target_type, folder: d.folder, article: d.article, mode: d.mode || '追加', subjects: d.subjects || [] });
    }
  }
  return {
    kb,
    objects,
    fields: fields.map((f) => ({ ...f, options: parse(f.options, f.type === 'table' ? [] : []) })),
    rules: rules.map((r) => ({ ...r, config: parse(r.config, {}) })),
    perms, roles, departments, objectPerms,
    layouts: Object.fromEntries(layouts.map((l) => [l.object, parse(l.config, null)])),
  };
}

const toRow = (r) => ({ ...r, data: parse(r.data, {}) });

const requireAdmin = (who) => {
  if (!who.isAdmin) throw new HttpError(403, '只有管理者角色能做這件事');
};

async function audit(env, actor, action, detail) {
  await env.DB.prepare('INSERT INTO audit_log (at,actor,action,detail) VALUES (?,?,?,?)')
    .bind(now(), actor, action, typeof detail === 'string' ? detail : JSON.stringify(detail)).run();
}
// 被權限擋下來也留紀錄：這是「誰在試不該試的事」的線索
async function deny(env, who, action, message) {
  await audit(env, who.phone, 'denied', `${action}：${message}`);
  throw new HttpError(403, message, [message]);
}

// 把登入者換成「有效身分」：個人角色 > 部門預設角色 > 無角色（沒有任何權限）
function effectiveRole(meta, user) {
  const dept = meta.departments.find((d) => d.name === user.department) || null;
  if (user.role && meta.roles.some((r) => r.name === user.role)) return { role: user.role, source: '個人角色', dept };
  if (dept && dept.default_role && meta.roles.some((r) => r.name === dept.default_role)) return { role: dept.default_role, source: `部門「${dept.label}」的預設角色`, dept };
  return { role: '', source: '無（沒有角色，等於沒有任何權限）', dept };
}

// 改動後還有沒有「啟用中、有效角色是管理者」的人？沒有就拒絕（不然沒人能進後台改回來）
async function assertAdminRemains(env, meta, changeUser) {
  const users = await all(env, 'SELECT id, department, role, disabled FROM users');
  const left = users.map((u) => (changeUser && changeUser.id === u.id ? { ...u, ...changeUser } : u))
    .filter((u) => !u.disabled && isAdminRole(meta, effectiveRole(meta, u).role));
  if (!left.length) throw new HttpError(400, '這樣改完就沒有任何管理者了，不然沒人能管系統', ['這樣改完就沒有任何管理者了']);
}

async function resolveWho(env, meta, user) {
  const { role, source, dept } = effectiveRole(meta, user);
  const users = await all(env, 'SELECT phone, department FROM users');
  const subordinates = new Set(); const departmentMembers = new Set();
  const managed = meta.departments.filter((d) => d.manager_phone === user.phone).map((d) => d.name);
  for (const u of users) {
    if (managed.includes(u.department)) subordinates.add(u.phone);
    if (user.department && u.department === user.department) departmentMembers.add(u.phone);
  }
  return {
    id: user.id, phone: user.phone, name: user.name, department: user.department || '', departmentLabel: dept ? dept.label : '',
    role, roleLabel: (meta.roles.find((r) => r.name === role) || {}).label || '', roleSource: source,
    isAdmin: isAdminRole(meta, role), subordinates, departmentMembers,
  };
}
const publicWho = (who) => ({
  id: who.id, phone: who.phone, name: who.name, role: who.role, role_label: who.roleLabel, role_source: who.roleSource,
  department: who.department, department_label: who.departmentLabel, is_admin: who.isAdmin,
});

// 這個人看得到的資料列（已過物件讀取權限與資料範圍）；沒有讀取權限回 null
function visibleRows(meta, who, object, rows) {
  const perm = objectPerm(meta, who.role, object);
  if (!perm.read) return null;
  return rows.filter((r) => r.object === object && rowAllowed(meta, who, perm, r));
}
const canSee = (meta, who) => (row) => {
  const perm = objectPerm(meta, who.role, row.object);
  return perm.read && rowAllowed(meta, who, perm, row);
};

const SESSION_DAYS = 14;

function readCookie(req, name) {
  const m = (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
}

async function userBySession(env, req) {
  const sid = readCookie(req, 'sid');
  if (!sid) return null;
  return env.DB.prepare(
    `SELECT u.id, u.phone, u.name, u.role, u.department, u.must_change FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
  ).bind(await sha256Hex(sid), now()).first();
}

async function userByKey(env, req) {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') || '');
  if (!m) return null;
  const h = await sha256Hex(m[1]);
  const row = await env.DB.prepare(
    `SELECT k.id AS key_id, u.id, u.phone, u.name, u.role, u.department FROM api_keys k JOIN users u ON u.id = k.user_id
     WHERE k.key_hash = ? AND k.revoked = 0 AND u.disabled = 0`,
  ).bind(h).first();
  if (row) await env.DB.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').bind(now(), row.key_id).run();
  return row;
}

async function startSession(env, userId, secure) {
  const token = randomHex(32);
  const exp = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)')
    .bind(await sha256Hex(token), userId, now(), exp).run();
  return `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const isApi = url.pathname.startsWith('/api/');
    if (!isApi && url.pathname !== '/mcp') return env.ASSETS.fetch(req);
    try {
      return url.pathname === '/mcp' ? await mcpRoute(req, env) : await route(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, errors: e.errors || [e.message] }, e.status);
      console.error(e);
      return json({ error: '伺服器發生錯誤', errors: ['伺服器發生錯誤'] }, 500);
    }
  },
};

async function route(req, env, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // 去掉 api
  const method = req.method;
  const secure = url.protocol === 'https:';
  const body = method === 'GET' || method === 'DELETE' ? {} : await req.json().catch(() => ({}));

  // ---- 不需要登入：狀態、第一次設定、登入 ----
  if (parts[0] === 'auth') {
    const count = (await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first()).n;
    if (parts[1] === 'state' && method === 'GET') {
      const user = await userBySession(env, req);
      if (!user) return json({ setup_needed: count === 0, user: null });
      const meta = await loadMeta(env);
      const who = await resolveWho(env, meta, user);
      return json({ setup_needed: false, user: { ...publicWho(who), must_change: user.must_change, perms: permsFor(meta, who) } });
    }
    if (!sameOrigin(req, url)) throw new HttpError(403, '來源不正確');
    if (parts[1] === 'setup' && method === 'POST') {
      if (count > 0) throw new HttpError(409, '已經建立過帳號了');
      const id = await createUser(env, { ...body, role: 'manager', department: 'hq' });
      return json({ ok: true }, 201, { 'set-cookie': await startSession(env, id, secure) });
    }
    if (parts[1] === 'login' && method === 'POST') {
      const phone = normPhone(body.phone);
      // 初始密碼是手機後六碼，很好猜：15 分鐘內失敗 5 次就先鎖住
      const since = new Date(Date.now() - 15 * 60000).toISOString();
      const fails = (await env.DB.prepare('SELECT COUNT(*) AS n FROM login_fails WHERE phone = ? AND at > ?').bind(phone, since).first()).n;
      if (fails >= 5) throw new HttpError(429, '登入失敗太多次，請 15 分鐘後再試', ['登入失敗太多次，請 15 分鐘後再試']);
      const u = await env.DB.prepare('SELECT * FROM users WHERE phone = ?').bind(phone).first();
      // 帳號不存在或密碼錯，回一樣的訊息，不讓人探測哪些手機有帳號
      const ok = u && !u.disabled && await verifyPassword(String(body.password || ''), u.pw_salt, u.pw_hash);
      if (!ok) {
        await env.DB.prepare('INSERT INTO login_fails (phone,at) VALUES (?,?)').bind(phone, now()).run();
        throw new HttpError(401, '手機或密碼不正確');
      }
      await env.DB.prepare('DELETE FROM login_fails WHERE phone = ?').bind(phone).run();
      return json({ ok: true, must_change: !!u.must_change }, 200, { 'set-cookie': await startSession(env, u.id, secure) });
    }
    if (parts[1] === 'logout' && method === 'POST') {
      const sid = readCookie(req, 'sid');
      if (sid) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(sid)).run();
      return json({ ok: true }, 200, { 'set-cookie': 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
    }
    throw new HttpError(404, '找不到這個 API');
  }

  // ---- 以下都要登入（網頁用 cookie）----
  const user = await userBySession(env, req);
  if (!user) throw new HttpError(401, '請先登入');
  if (method !== 'GET' && !sameOrigin(req, url)) throw new HttpError(403, '來源不正確');
  const meta = await loadMeta(env);
  const who = await resolveWho(env, meta, user);
  const role = who.role;
  const actor = user.phone;

  if (parts[0] === 'meta' && method === 'GET') {
    // 只送出這個人讀得到的物件與欄位；沒有讀取權限的物件連名字都不給
    const objects = meta.objects.filter((o) => canObject(meta, role, o.name, 'read'));
    const names = new Set(objects.map((o) => o.name));
    const visible = meta.fields.filter((f) => names.has(f.object)).map((f) => ({
      ...f,
      readable: canGroup(meta.perms, role, f.perm_group, 'read'),
      writable: !f.readonly && canGroup(meta.perms, role, f.perm_group, 'write'),
    }));
    // 管理者要在後台看到全部物件（含已設定的布局），其他人只看自己的
    const layouts = who.isAdmin ? meta.layouts : Object.fromEntries(Object.entries(meta.layouts).filter(([k]) => names.has(k)));
    return json({
      user: publicWho(who), role, is_admin: who.isAdmin, objects, modules: await all(env, 'SELECT * FROM modules ORDER BY sort, name'), fields: visible,
      rules: meta.rules.filter((r) => names.has(r.object)), layouts, perms: permsFor(meta, who),
    });
  }

  if (parts[0] === 'records') return records(env, meta, who, parts, method, body);
  if (parts[0] === 'objects') return adminObjects(env, actor, who, parts, method, body);
  if (parts[0] === 'layouts') return adminLayouts(env, meta, actor, who, parts, method, body);
  if (parts[0] === 'fields') return adminFields(env, actor, who, parts, method, body);
  if (parts[0] === 'rules') return adminRules(env, actor, who, parts, method, body);
  if (parts[0] === 'access') return access(env, meta, who, parts, method, body);
  if (parts[0] === 'ai') return ai(env, meta, who, parts[1], body);
  if (parts[0] === 'users') return adminUsers(env, meta, who, parts, method, body);
  if (parts[0] === 'me') return me(env, user, parts, method, body, url);

  throw new HttpError(404, '找不到這個 API');
}

// 瀏覽器送出寫入請求時一定帶 Origin；不一致就是別的網站在借你的登入狀態做事
function sameOrigin(req, url) {
  const o = req.headers.get('origin');
  return !!o && o === url.origin;
}

async function createUser(env, { phone, name, password, role, department }, meta) {
  const ph = normPhone(phone);
  const errors = [];
  if (!validPhone(ph)) errors.push('手機格式不正確（8 到 15 位數字）');
  if (!String(name || '').trim()) errors.push('名稱必填');
  role = role || '';
  department = department || '';
  if (meta) {
    if (role && !meta.roles.some((r) => r.name === role)) errors.push('沒有這個角色');
    if (department && !meta.departments.some((d) => d.name === department)) errors.push('沒有這個部門');
    if (!role && !department) errors.push('要選個人角色或部門（兩個都沒有＝沒有任何權限）');
  }
  // 沒給密碼＝初始密碼是手機後六碼（上課用，不強制改）
  const initial = !password;
  if (!initial) { const pwErr = checkPassword(password); if (pwErr) errors.push(pwErr); }
  if (errors.length) throw new HttpError(422, '帳號資料有問題', errors);
  if (await env.DB.prepare('SELECT 1 FROM users WHERE phone = ?').bind(ph).first()) {
    throw new HttpError(422, '帳號資料有問題', ['這個手機已經有帳號了']);
  }
  const { salt, hash } = await hashPassword(initial ? lastSix(ph) : password);
  const r = await env.DB.prepare('INSERT INTO users (phone,name,role,department,pw_salt,pw_hash,must_change,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(ph, String(name).trim(), role, department, salt, hash, 0, now()).run();
  return r.meta.last_row_id;
}

async function adminUsers(env, meta, who, parts, method, body) {
  requireAdmin(who);
  if (method === 'GET') {
    const rows = await all(env, 'SELECT id,phone,name,role,department,must_change,disabled,created_at FROM users ORDER BY id');
    return json(rows.map((u) => {
      const e = effectiveRole(meta, u);
      return { ...u, effective_role: e.role, effective_label: (meta.roles.find((r) => r.name === e.role) || {}).label || '（無）', source: e.source };
    }));
  }
  if (method === 'POST') {
    // 後台建立的帳號一律用初始密碼（手機後六碼），不接受自訂密碼
    await createUser(env, { phone: body.phone, name: body.name, role: body.role, department: body.department }, meta);
    await audit(env, who.phone, 'user.create', { phone: normPhone(body.phone), role: body.role || '', department: body.department || '' });
    return json({ ok: true, note: '初始密碼是手機後六碼。' }, 201);
  }
  if (method === 'PUT') {
    const id = Number(parts[1]);
    const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!u) throw new HttpError(404, '找不到這個使用者');
    const role = body.role === undefined ? u.role : body.role || '';
    const department = body.department === undefined ? u.department || '' : body.department || '';
    const disabled = body.disabled === undefined ? u.disabled : body.disabled ? 1 : 0;
    if (role && !meta.roles.some((r) => r.name === role)) throw new HttpError(422, '角色不正確', ['沒有這個角色']);
    if (department && !meta.departments.some((d) => d.name === department)) throw new HttpError(422, '部門不正確', ['沒有這個部門']);
    await assertAdminRemains(env, meta, { id, role, department, disabled });
    if (id === who.id && disabled) throw new HttpError(400, '不能停用自己');
    let { pw_salt: salt, pw_hash: hash, must_change: mc } = u;
    if (body.reset_password) {
      ({ salt, hash } = await hashPassword(lastSix(u.phone)));
      mc = 0;
    }
    await env.DB.prepare('UPDATE users SET role=?, department=?, disabled=?, pw_salt=?, pw_hash=?, must_change=? WHERE id=?').bind(role, department, disabled, salt, hash, mc, id).run();
    if (disabled || body.reset_password) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
    if (disabled) await env.DB.prepare('UPDATE api_keys SET revoked = 1 WHERE user_id = ?').bind(id).run();
    if (role !== (u.role || '') || department !== (u.department || '') || disabled !== u.disabled) {
      await audit(env, who.phone, 'user.update', { phone: u.phone, role: [u.role || '', role], department: [u.department || '', department], disabled: [u.disabled, disabled] });
    }
    return json({ ok: true });
  }
  throw new HttpError(405, '不支援的方法');
}

async function me(env, user, parts, method, body, url) {
  if (parts[1] === 'password' && method === 'POST') {
    const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    if (!(await verifyPassword(String(body.old || ''), u.pw_salt, u.pw_hash))) throw new HttpError(401, '舊密碼不正確');
    const pwErr = checkPassword(body.new);
    if (pwErr) throw new HttpError(422, pwErr, [pwErr]);
    const { salt, hash } = await hashPassword(body.new);
    await env.DB.prepare('UPDATE users SET pw_salt=?, pw_hash=?, must_change=0 WHERE id=?').bind(salt, hash, user.id).run();
    return json({ ok: true });
  }
  if (parts[1] === 'keys') {
    if (method === 'GET') {
      return json({
        endpoint: `${url.origin}/mcp`,
        keys: await all(env, 'SELECT id,label,prefix,created_at,last_used_at,revoked FROM api_keys WHERE user_id = ? ORDER BY id DESC', user.id),
      });
    }
    if (method === 'POST') {
      const label = String(body.label || '').trim();
      if (!label) throw new HttpError(422, '請幫這把金鑰取個名字', ['請幫這把金鑰取個名字（例如：我的 Claude）']);
      const key = 'ck_' + randomHex(24);
      await env.DB.prepare('INSERT INTO api_keys (user_id,label,prefix,key_hash,created_at) VALUES (?,?,?,?,?)')
        .bind(user.id, label, key.slice(0, 7), await sha256Hex(key), now()).run();
      return json({ key, note: '金鑰只會顯示這一次，請現在複製。' }, 201);
    }
    if (method === 'DELETE') {
      await env.DB.prepare('UPDATE api_keys SET revoked = 1 WHERE id = ? AND user_id = ?').bind(Number(parts[2]), user.id).run();
      return json({ ok: true });
    }
  }
  throw new HttpError(404, '找不到這個 API');
}

// ================= MCP =================
async function mcpRoute(req, env) {
  if (req.method === 'GET') return new Response('這個 MCP 端點只接受 POST（JSON-RPC）。', { status: 405, headers: { allow: 'POST' } });
  if (req.method !== 'POST') return new Response('不支援的方法', { status: 405 });
  const user = await userByKey(env, req);
  if (!user) return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '金鑰不正確或已撤銷' } }, 401, { 'www-authenticate': 'Bearer' });
  const meta = await loadMeta(env);
  const who = await resolveWho(env, meta, user);
  if (!who.role) return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '這個帳號沒有任何角色，沒有權限' } }, 403);
  const ctx = { call: (name, args) => mcpTool(env, meta, who, name, args) };
  const msg = await req.json().catch(() => null);
  if (Array.isArray(msg)) {
    const out = (await Promise.all(msg.map((m) => handleRpc(m, ctx)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const out = await handleRpc(msg, ctx);
  return out ? json(out) : new Response(null, { status: 202 });
}

async function mcpTool(env, meta, who, name, args) {
  const role = who.role;
  const check = (object) => {
    if (!meta.objects.some((o) => o.name === object)) throw new HttpError(404, `沒有這個物件：${object}`);
  };
  // ---- 管理者專用：用 MCP 改架構（跟後台畫面同一組函式、同一個管理者檢查，並留稽核紀錄）----
  const schemaTools = {
    create_object: (a) => adminObjects(env, who.phone, who, ['objects'], 'POST', a),
    add_field: (a) => adminFields(env, who.phone, who, ['fields'], 'POST', a),
    add_rule: (a) => adminRules(env, who.phone, who, ['rules'], 'POST', a),
    set_object_permission: (a) => access(env, meta, who, ['access', 'object_perms'], 'PUT', a),
    set_field_group_permission: (a) => access(env, meta, who, ['access', 'role_perms'], 'PUT', a),
    create_role: (a) => access(env, meta, who, ['access', 'roles'], 'POST', a),
    create_department: (a) => access(env, meta, who, ['access', 'departments'], 'POST', a),
    list_users: () => adminUsers(env, meta, who, ['users'], 'GET', {}),
    create_user: (a) => adminUsers(env, meta, who, ['users'], 'POST', a),
    update_user: async (a) => {
      requireAdmin(who);
      const u = a.id ? { id: Number(a.id) } : await env.DB.prepare('SELECT id FROM users WHERE phone = ?').bind(normPhone(a.phone || '')).first();
      if (!u) throw new HttpError(404, '找不到這個使用者（請給 id 或手機）');
      const { id: _i, phone: _p, ...rest } = a;
      return adminUsers(env, meta, who, ['users', String(u.id)], 'PUT', rest);
    },
  };
  if (schemaTools[name]) {
    requireAdmin(who);
    const res = await schemaTools[name](args || {});
    await audit(env, who.phone, `mcp.${name}`, args || {});
    const out = await res.json();
    return Array.isArray(out) ? { 動作: name, 使用者: out } : { 完成: true, 動作: name, ...out };
  }
  if (name === 'delete_record') {
    check(args.object);
    if (args.confirm !== true) throw new HttpError(422, '刪除前要確認', ['刪除無法復原：請先向使用者確認是哪一筆，再帶 confirm: true 重新呼叫。']);
    await deleteFor(env, meta, who, args.object, Number(args.id));
    await audit(env, who.phone, 'mcp.delete_record', { object: args.object, id: Number(args.id) });
    return { 完成: true, 已刪除: `${args.object} #${args.id}` };
  }
  if (name === 'describe_access') {
    requireAdmin(who);
    return {
      角色: meta.roles.map((r) => ({ 代號: r.name, 名稱: r.label, 管理者: !!r.is_admin })),
      部門: meta.departments.map((d) => ({ 代號: d.name, 名稱: d.label, 預設角色: d.default_role })),
      物件權限: meta.objectPerms.map((p) => ({ 角色: p.role, 物件: p.object, 讀: !!p.can_read, 新增: !!p.can_create, 修改: !!p.can_write, 刪除: !!p.can_delete, 資料範圍: p.scope })),
      欄位類型: FIELD_TYPES, 規則種類: RULE_KINDS, 資料範圍: SCOPES,
    };
  }
  if (name === 'describe_schema') {
    return {
      你的角色: who.roleLabel, 角色來源: who.roleSource,
      物件: meta.objects.filter((o) => canObject(meta, role, o.name, 'read')).map((o) => {
        const perm = objectPerm(meta, role, o.name);
        return {
          代號: o.name, 名稱: o.label, 種類: o.kind,
          你能做: [perm.read && '讀', perm.create && '新增', perm.write && '修改', perm.delete && '刪除'].filter(Boolean),
          資料範圍: SCOPE_LABEL[perm.scope],
          欄位: fieldsOf(meta, o.name).filter((f) => canGroup(meta.perms, role, f.perm_group, 'read')).map((f) => ({
            API名稱: f.name, 名稱: f.label, 類型: f.type, 必填: !!f.required,
            可以改: !f.readonly && canGroup(meta.perms, role, f.perm_group, 'write'),
            ...(f.type === 'select' ? { 選項: f.options } : {}),
            ...(f.type === 'link' ? { 連到: f.link_to } : {}),
            ...(f.type === 'table' ? { 子表欄位: f.options.map((c) => ({ API名稱: c.name, 名稱: c.label, 類型: c.type, ...(c.link_to ? { 連到: c.link_to } : {}) })) } : {}),
          })),
          規則: meta.rules.filter((r) => r.object === o.name && r.enabled).map((r) => r.label),
        };
      }),
    };
  }
  if (name === 'list_records') {
    check(args.object);
    const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);
    const list = (await listFor(env, meta, who, args.object, 'mcp list')).slice(0, limit);
    const rows = await visibleAll(env, meta, who);
    return Promise.all(list.map((r) => describe(meta, rows, args.object, r, role)));
  }
  if (name === 'get_record') {
    check(args.object);
    const row = await getFor(env, meta, who, args.object, Number(args.id));
    return describe(meta, await visibleAll(env, meta, who), args.object, row, role);
  }
  if (name === 'search_knowledge') {
    return searchKb(env, meta, who, args.query, Math.min(Number(args.limit) || 3, 10), args.kind || null);
  }
  if (name === 'create_record' || name === 'update_record') {
    check(args.object);
    const id = name === 'update_record' ? Number(args.id) : null;
    const saved = await writeFor(env, meta, who, args.object, id, args.data || {});
    return { 已儲存: true, id: saved.id };
  }
  throw new HttpError(404, `沒有這個工具：${name}`);
}

// 權限的唯一入口：網頁、手機 EMP、MCP、AI 都走這幾個函式，不各寫一套
async function loadRows(env) {
  return (await all(env, 'SELECT * FROM records')).map(toRow);
}

async function listFor(env, meta, who, object, action = 'list') {
  if (!canObject(meta, who.role, object, 'read')) await deny(env, who, `${action} ${object}`, '你沒有讀取這個物件的權限');
  const perm = objectPerm(meta, who.role, object);
  return (await all(env, 'SELECT * FROM records WHERE object = ? ORDER BY id DESC', object)).map(toRow)
    .filter((r) => rowAllowed(meta, who, perm, r));
}

async function getFor(env, meta, who, object, id) {
  // 先查物件層級，再找資料：沒有權限的人，連「這筆存不存在」都問不出來
  if (!canObject(meta, who.role, object, 'read')) await deny(env, who, `read ${object} #${id}`, '你沒有權限看這筆資料');
  const row = await one(env, object, id);
  if (!rowAllowed(meta, who, objectPerm(meta, who.role, object), row)) await deny(env, who, `read ${object} #${id}`, '你沒有權限看這筆資料');
  if (object === 'kb_article') await audit(env, who.phone, 'kb.read', { id, title: row.data.title }); // 讀取紀錄（照 AICE 的 Knowledge Read Log）
  return row;
}

async function deleteFor(env, meta, who, object, id) {
  const perm = objectPerm(meta, who.role, object);
  if (!perm.delete) await deny(env, who, `delete ${object} #${id}`, '你沒有刪除這筆資料的權限');
  const row = await one(env, object, id);
  if (!rowAllowed(meta, who, perm, row, 'write')) await deny(env, who, `delete ${object} #${id}`, '你沒有刪除這筆資料的權限');
  const rows = await loadRows(env);
  const refs = findReferences(meta, object, id, rows);
  if (refs.length) {
    throw new HttpError(409, '還有別的資料指向它，不能刪', [`還有 ${refs.length} 筆資料指向這一筆，要先處理它們。`]);
  }
  await env.DB.prepare('DELETE FROM records WHERE id = ?').bind(id).run();
}

// 新增／搬移時，要檢查權限的「落點」：文章看它的資料夾，資料夾看它的上層
function kbTarget(object, data) {
  return object === 'kb_folder' ? { object: 'kb_folder', id: Number(data.parent) || 0 } : { object: 'kb_article', data: { folder: data.folder } };
}

async function writeFor(env, meta, who, object, id, body) {
  const perm = objectPerm(meta, who.role, object);
  if (!id) {
    if (!perm.create) await deny(env, who, `create ${object}`, '你沒有新增這個物件的權限');
    // 知識庫：要在「有編輯權限的資料夾」底下才能新增（新增資料夾看上層）
    if (perm.scope === 'policy' && !rowAllowed(meta, who, perm, kbTarget(object, body), 'write')) await deny(env, who, `create ${object}`, '你沒有在這個資料夾新增的權限');
  } else {
    if (!perm.write) await deny(env, who, `update ${object} #${id}`, '你沒有修改這筆資料的權限');
    const row = await one(env, object, id);
    if (!rowAllowed(meta, who, perm, row, 'write')) await deny(env, who, `update ${object} #${id}`, '你沒有修改這筆資料的權限');
    // 搬到別的資料夾：目的地也要有編輯權限
    if (perm.scope === 'policy' && (body.folder !== undefined || body.parent !== undefined) && !rowAllowed(meta, who, perm, kbTarget(object, { ...row.data, ...body }), 'write')) await deny(env, who, `move ${object} #${id}`, '你沒有在目的資料夾編輯的權限');
  }
  return saveRecord(env, meta, who.role, who.phone, object, id, body);
}

async function records(env, meta, who, parts, method, body) {
  const object = parts[1];
  if (!meta.objects.some((o) => o.name === object)) throw new HttpError(404, `沒有這個物件：${object}`);
  const id = parts[2] ? Number(parts[2]) : null;
  const role = who.role;

  if (method === 'GET' && !id) return json((await listFor(env, meta, who, object)).map((r) => stripRecord(meta, object, r, role)));
  if (method === 'GET' && id) return json(stripRecord(meta, object, await getFor(env, meta, who, object, id), role));
  if (method === 'DELETE') { await deleteFor(env, meta, who, object, id); return json({ ok: true }); }
  if (method === 'POST' || method === 'PUT') {
    const saved = await writeFor(env, meta, who, object, method === 'PUT' ? id : null, body);
    return json({ id: saved.id }, method === 'POST' ? 201 : 200);
  }
  throw new HttpError(405, '不支援的方法');
}

// 網頁與 MCP 共用同一個寫入入口：一樣的規則、一樣的權限檢查
async function saveRecord(env, meta, role, actor, object, id, body) {
  const existingRow = id ? await one(env, object, id) : null;
  const allRows = (await all(env, 'SELECT * FROM records')).map(toRow);
  const result = applyRules({
    meta, object, incoming: body, existing: existingRow ? existingRow.data : null, role,
    others: allRows.filter((r) => r.object === object && r.id !== id),
    linkExists: (o, i) => allRows.some((r) => r.object === o && r.id === Number(i)),
  });
  if (result.errors.length) throw new HttpError(422, '資料沒有通過檢查', result.errors);
  const stamp = now();
  if (!id) {
    const r = await env.DB.prepare(
      'INSERT INTO records (object,data,created_by,created_at,updated_by,updated_at) VALUES (?,?,?,?,?,?)',
    ).bind(object, JSON.stringify(result.data), actor, stamp, actor, stamp).run();
    return { id: r.meta.last_row_id };
  }
  await env.DB.prepare('UPDATE records SET data=?, updated_by=?, updated_at=? WHERE id=?')
    .bind(JSON.stringify(result.data), actor, stamp, id).run();
  return { id };
}

async function one(env, object, id) {
  const row = await env.DB.prepare('SELECT * FROM records WHERE id = ? AND object = ?').bind(id, object).first();
  if (!row) throw new HttpError(404, '找不到這筆資料');
  return toRow(row);
}

async function adminFields(env, actor, who, parts, method, body) {
  requireAdmin(who);
  if (method === 'POST') {
    const { object, name, label, type, link_to, perm_group = 0, required = false } = body;
    const errors = [];
    if (!/^[a-z][a-z0-9_]{0,30}$/.test(name || '')) errors.push('API Name 只能用小寫英文、數字和底線，且要以英文開頭');
    if (!label) errors.push('畫面名稱必填');
    if (!FIELD_TYPES.includes(type)) errors.push('欄位類型不正確');
    if (!(await env.DB.prepare('SELECT 1 FROM objects WHERE name=?').bind(object).first())) errors.push('找不到這個物件');
    if (type === 'link' && !(await env.DB.prepare('SELECT 1 FROM objects WHERE name=?').bind(link_to || '').first())) errors.push('關聯（連結）欄位要指定連到哪個物件');
    if (type === 'table') {
      const cols = Array.isArray(body.columns) ? body.columns : [];
      const okType = (t) => FIELD_TYPES.includes(t) && t !== 'table';
      if (!cols.length) errors.push('子表至少要有一個欄位');
      const seen = new Set();
      for (const c of cols) {
        if (!/^[a-z][a-z0-9_]{0,30}$/.test(c.name || '') || seen.has(c.name)) errors.push(`子表欄位的 API Name 不正確或重複：${c.name || '（空白）'}`);
        seen.add(c.name);
        if (!c.label) errors.push('子表欄位要有畫面名稱');
        if (!okType(c.type)) errors.push(`子表欄位類型不正確：${c.label || c.name}`);
        if (c.type === 'link' && !(await env.DB.prepare('SELECT 1 FROM objects WHERE name=?').bind(c.link_to || '').first())) errors.push(`子表欄位「${c.label}」要指定連到哪個物件`);
        if (c.type === 'select' && !(c.options || []).length) errors.push(`子表欄位「${c.label}」至少要有一個選項`);
      }
      if (!errors.length) body.__cols = cols.map((c) => ({ name: c.name, label: c.label, type: c.type, ...(c.link_to ? { link_to: c.link_to } : {}), ...(c.type === 'select' ? { options: c.options.map(String) } : {}) }));
    }
    let options = null;
    if (type === 'select') {
      options = (body.options || []).map((s) => String(s).trim()).filter(Boolean);
      if (!options.length) errors.push('單選欄位至少要有一個選項');
    }
    if (type === 'table' && !errors.length) options = body.__cols;
    if (errors.length) throw new HttpError(422, '欄位設定有問題', errors);
    const dup = await env.DB.prepare('SELECT 1 FROM fields WHERE object=? AND name=?').bind(object, name).first();
    if (dup) throw new HttpError(422, '欄位設定有問題', [`「${name}」這個 API Name 已經存在（停用的欄位也算）`]);
    const max = await env.DB.prepare('SELECT COALESCE(MAX(sort),0) AS m FROM fields WHERE object=?').bind(object).first();
    await env.DB.prepare(
      'INSERT INTO fields (object,name,label,type,options,link_to,perm_group,required,sort,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    ).bind(object, name, label, type, options ? JSON.stringify(options) : null, type === 'link' ? link_to : null,
      Number(perm_group), required ? 1 : 0, max.m + 1, actor, now()).run();
    return json({ ok: true }, 201);
  }
  if (method === 'PUT') {
    const id = Number(parts[1]);
    const cur = await env.DB.prepare('SELECT * FROM fields WHERE id=?').bind(id).first();
    if (!cur) throw new HttpError(404, '找不到這個欄位');
    // API Name 與類型建立後不可改；其他可以
    const label = body.label ?? cur.label;
    const perm_group = body.perm_group ?? cur.perm_group;
    const required = body.required === undefined ? cur.required : body.required ? 1 : 0;
    const enabled = body.enabled === undefined ? cur.enabled : body.enabled ? 1 : 0;
    await env.DB.prepare('UPDATE fields SET label=?, perm_group=?, required=?, enabled=?, updated_by=?, updated_at=? WHERE id=?')
      .bind(label, Number(perm_group), required, enabled, actor, now(), id).run();
    return json({ ok: true });
  }
  if (method === 'GET') {
    // 後台要看到停用的欄位
    return json(await all(env, 'SELECT * FROM fields ORDER BY object, sort, id'));
  }
  throw new HttpError(405, '不支援的方法');
}

async function adminObjects(env, actor, who, parts, method, body) {
  requireAdmin(who);
  if (method === 'POST') {
    const { name, label, kind = '主檔', description = '', module = '' } = body;
    const errors = [];
    if (!/^[a-z][a-z0-9_]{0,30}$/.test(name || '')) errors.push('API Name 只能用小寫英文、數字和底線，且要以英文開頭');
    if (!label) errors.push('畫面名稱必填');
    if (!['主檔', '單據'].includes(kind)) errors.push('種類只能是主檔或單據');
    if (await env.DB.prepare('SELECT 1 FROM objects WHERE name=?').bind(name || '').first()) errors.push('這個 API Name 已經存在');
    if (module && !(await env.DB.prepare('SELECT 1 FROM modules WHERE name=?').bind(module).first())) errors.push('沒有這個模組（左邊圖示列的分組）');
    if (errors.length) throw new HttpError(422, '物件設定有問題', errors);
    await env.DB.prepare('INSERT INTO objects (name,label,kind,description,module) VALUES (?,?,?,?,?)').bind(name, label, kind, description, module).run();
    // 一個物件至少要有「名稱」欄位，不然新增時畫面是空的
    await env.DB.prepare("INSERT INTO fields (object,name,label,type,required,sort,updated_by,updated_at) VALUES (?, 'name', '名稱', 'text', 1, 1, ?, ?)").bind(name, actor, now()).run();
    return json({ ok: true }, 201);
  }
  if (method === 'PUT') {
    const name = parts[1];
    const cur = await env.DB.prepare('SELECT * FROM objects WHERE name=?').bind(name).first();
    if (!cur) throw new HttpError(404, '找不到這個物件');
    const mod = body.module ?? cur.module;
    if (mod && !(await env.DB.prepare('SELECT 1 FROM modules WHERE name=?').bind(mod).first())) throw new HttpError(422, '物件設定有問題', ['沒有這個模組（左邊圖示列的分組）']);
    await env.DB.prepare('UPDATE objects SET label=?, description=?, module=? WHERE name=?').bind(body.label || cur.label, body.description ?? cur.description, mod, name).run();
    return json({ ok: true });
  }
  throw new HttpError(405, '不支援的方法');
}

// 布局只管呈現（分組、順序、欄數、隱藏）。顯示與必填的條件在「主要分類／布局規則」。
async function adminLayouts(env, meta, actor, who, parts, method, body) {
  requireAdmin(who);
  if (method !== 'PUT') throw new HttpError(405, '不支援的方法');
  const object = parts[1];
  if (!meta.objects.some((o) => o.name === object)) throw new HttpError(404, '找不到這個物件');
  const fields = fieldsOf(meta, object);
  const names = new Set(fields.map((f) => f.name));
  const errors = [];
  const columns = Number(body.columns) === 1 ? 1 : 2;
  const groups = Array.isArray(body.groups) ? body.groups : [];
  const hidden = Array.isArray(body.hidden) ? body.hidden : [];
  const seen = new Set();
  const cleanGroups = groups.map((g, i) => ({
    label: String(g.label || `分組 ${i + 1}`).slice(0, 40),
    items: (g.items || []).filter((it) => {
      if (it && typeof it === 'object') return typeof it.note === 'string';
      if (!names.has(it)) { errors.push(`布局裡有不存在的欄位：${it}`); return false; }
      if (seen.has(it)) { errors.push(`欄位「${it}」放了兩次`); return false; }
      seen.add(it); return true;
    }),
  }));
  for (const h of hidden) {
    if (!names.has(h)) errors.push(`隱藏清單裡有不存在的欄位：${h}`);
    if (seen.has(h)) errors.push(`欄位「${h}」不能同時在畫面上又被隱藏`);
    const f = fields.find((x) => x.name === h);
    // 必填欄位被隱藏，表單就存不了：不允許
    if (f && (f.required) && !f.readonly) errors.push(`「${f.label}」是必填欄位，不能隱藏`);
  }
  if (errors.length) throw new HttpError(422, '布局設定有問題', [...new Set(errors)]);
  await env.DB.prepare(
    'INSERT INTO layouts (object,config,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(object) DO UPDATE SET config=excluded.config, updated_by=excluded.updated_by, updated_at=excluded.updated_at',
  ).bind(object, JSON.stringify({ columns, groups: cleanGroups, hidden }), actor, now()).run();
  return json({ ok: true });
}

async function adminRules(env, actor, who, parts, method, body) {
  requireAdmin(who);
  if (method === 'POST') {
    const { object, kind, label, config } = body;
    if (!RULE_KINDS.includes(kind)) throw new HttpError(422, '規則種類不正確', [`規則種類要是：${RULE_KINDS.join('、')}`]);
    if (!label || typeof config !== 'object' || !config) throw new HttpError(422, '規則設定有問題', ['名稱與設定都要填']);
    await env.DB.prepare('INSERT INTO rules (object,kind,label,config,updated_by,updated_at) VALUES (?,?,?,?,?,?)')
      .bind(object, kind, label, JSON.stringify(config), actor, now()).run();
    return json({ ok: true }, 201);
  }
  if (method === 'PUT') {
    const id = Number(parts[1]);
    const cur = await env.DB.prepare('SELECT * FROM rules WHERE id=?').bind(id).first();
    if (!cur) throw new HttpError(404, '找不到這條規則');
    const config = body.config === undefined ? cur.config : JSON.stringify(body.config);
    const enabled = body.enabled === undefined ? cur.enabled : body.enabled ? 1 : 0;
    await env.DB.prepare('UPDATE rules SET label=?, config=?, enabled=?, updated_by=?, updated_at=? WHERE id=?')
      .bind(body.label ?? cur.label, config, enabled, actor, now(), id).run();
    return json({ ok: true });
  }
  throw new HttpError(405, '不支援的方法');
}

// ================= AI 面板 =================
const MODEL = '@cf/meta/llama-3.1-8b-instruct';

async function runAI(env, messages) {
  if (!env.AI) return { response: '（AI 沒有啟用：wrangler.jsonc 要有 ai 綁定，而且本機測試需要 wrangler login。）' };
  return env.AI.run(MODEL, { messages, max_tokens: 600 });
}

async function labelOf(meta, rows, object, id) {
  const row = rows.find((r) => r.object === object && r.id === Number(id));
  if (!row) return `#${id}`;
  return row.data.name ? `${row.data.name}${row.data.size ? `（${row.data.size}）` : ''}` : `#${id}`;
}

// 這個人看得到的所有資料列（AI 與 MCP 用來把連結換成名字，看不到的物件不會洩漏名字）
async function visibleAll(env, meta, who) {
  return (await loadRows(env)).filter(canSee(meta, who));
}

// 知識庫搜尋：只在「這個人看得到、已發布」的文章裡找。AI 與 MCP 共用，所以不會講出你沒權限看的內容。
const grams = (t) => {
  const out = new Set();
  for (const w of String(t || '').toLowerCase().split(/[\s，。、？！?!,.;:：；（）()]+/).filter(Boolean)) {
    if (/^[\x00-\x7f]+$/.test(w)) { if (w.length > 1) out.add(w); continue; }
    for (let i = 0; i < w.length - 1; i++) out.add(w.slice(i, i + 2));
  }
  return [...out];
};
async function searchKb(env, meta, who, query, limit = 3, kind = null) {
  if (!canObject(meta, who.role, 'kb_article', 'read')) return [];
  const rows = await visibleAll(env, meta, who);
  const q = grams(query);
  if (!q.length) return [];
  const scored = rows.filter((r) => r.object === 'kb_article' && r.data.status === '已發布' && (!kind || (r.data.kind || '文章') === kind)).map((r) => {
    const title = String(r.data.title || '').toLowerCase();
    const rest = `${r.data.tags || ''} ${r.data.body || ''}`.toLowerCase();
    return { row: r, score: q.reduce((n, g) => n + (title.includes(g) ? 3 : 0) + (rest.includes(g) ? 1 : 0), 0) };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  return Promise.all(scored.map(async ({ row }) => {
    const d = await describe(meta, rows, 'kb_article', row, who.role);
    return { ...d, 命中分數: undefined };
  }));
}

// 新需求用：目前有哪些物件與關聯（只列這個人讀得到的），以及知識庫裡的 Skill（做事 SOP）
function schemaSummary(meta, who) {
  return meta.objects.filter((o) => canObject(meta, who.role, o.name, 'read') && !['kb_policy'].includes(o.name)).map((o) => ({
    物件: `${o.label}（${o.name}，${o.kind}）`,
    欄位: readableFields(meta, o.name, who.role).map((f) => f.type === 'link' ? `${f.label}→連結${f.link_to}` : f.type === 'table' ? `${f.label}（子表：${f.options.map((c) => c.label).join('、')}）` : `${f.label}（${f.type}）`),
  }));
}
async function skillsFor(env, meta, who) {
  if (!canObject(meta, who.role, 'kb_article', 'read')) return [];
  const rows = await visibleAll(env, meta, who);
  return rows.filter((r) => r.object === 'kb_article' && r.data.status === '已發布' && r.data.kind === 'Skill').map((r) => ({ 標題: r.data.title, SOP: r.data.body }));
}
const NEEDS_DESIGN = /新增.{0,6}(物件|功能|需求)|新需求|想(要|做|追蹤|加)|要加|怎麼設計|設計.{0,4}(物件|欄位|關聯)|拆.{0,3}物件|情境|變化|開分店|訂閱|加盟|外送|排班|庫存|配方/;

// 把一筆資料轉成角色看得到的文字（連結換成名字），給 AI 當上下文
async function describe(meta, rows, object, row, role) {
  const s = stripRecord(meta, object, row, role);
  const out = { 編號: s.id };
  for (const f of readableFields(meta, object, role)) {
    let v = s[f.name];
    if (f.type === 'link' && v) v = await labelOf(meta, rows, f.link_to, v);
    if (f.type === 'table') {
      v = await Promise.all((v || []).map(async (r) => {
        const o = {};
        for (const col of f.options) o[col.label] = col.type === 'link' ? await labelOf(meta, rows, col.link_to, r[col.name]) : r[col.name];
        return o;
      }));
    }
    out[f.label] = v;
  }
  return out;
}

async function ai(env, meta, who, action, body) {
  const role = who.role;
  const rows = await visibleAll(env, meta, who);
  if (action === 'ask') {
    const { object, id, question } = body;
    if (!question) throw new HttpError(422, '請輸入問題', ['請輸入問題']);
    const context = { 角色: who.roleLabel || '（沒有角色）', 資料範圍說明: '只能看到使用者權限內的資料，沒有的就說看不到或不知道' };
    if (object && id) {
      const row = rows.find((r) => r.object === object && r.id === Number(id));
      if (row) {
        context['目前這筆資料'] = await describe(meta, rows, object, row, role);
        // 顧客：附上他最近的訂單；訂單：附上顧客資料
        if (object === 'customer') {
          const orders = rows.filter((r) => r.object === 'order' && Number(r.data.customer) === Number(id)).slice(-5);
          context['這位顧客的訂單'] = await Promise.all(orders.map((r) => describe(meta, rows, 'order', r, role)));
          const points = rows.filter((r) => r.object === 'point' && Number(r.data.customer) === Number(id));
          context['這位顧客的點數異動'] = await Promise.all(points.map((r) => describe(meta, rows, 'point', r, role)));
        }
        if (object === 'order' && row.data.customer) {
          const c = rows.find((r) => r.object === 'customer' && r.id === Number(row.data.customer));
          if (c) context['訂單的顧客'] = await describe(meta, rows, 'customer', c, role);
        }
      }
    }
    const kb = await searchKb(env, meta, who, question);
    if (kb.length) context['知識庫文章（依你的權限搜尋）'] = kb;
    if (NEEDS_DESIGN.test(question)) {
      const skills = await skillsFor(env, meta, who);
      if (skills.length) context['Skill（做事 SOP：遇到新需求，照這個做）'] = skills;
      context['目前 CRM 已有的物件與欄位（先重用，不要重建）'] = schemaSummary(meta, who);
    }
    const result = await runAI(env, [
      { role: 'system', content: '你是小時光咖啡店的 CRM 助理。只根據下面提供的資料回答（含知識庫文章），資料裡沒有的就說不知道，不要編造；引用知識庫時說出文章標題。若使用者描述的是新需求，就照資料裡的 Skill 步驟：先重用現有物件，再列出要新增的物件（至少說明名稱、主檔或單據、重點欄位、連結或子表與理由、規則、權限），並說明你的取捨。用繁體中文，簡短回答。你只能讀取資料，不能修改。\n資料：' + JSON.stringify(context) },
      { role: 'user', content: question },
    ]);
    return json({ answer: result.response });
  }

  if (action === 'draft') {
    const { text } = body;
    if (!text) throw new HttpError(422, '請描述要開的單', ['請描述要開的單']);
    const customers = rows.filter((r) => r.object === 'customer').map((r) => ({ id: r.id, 姓名: r.data.name }));
    const drinks = rows.filter((r) => r.object === 'drink').map((r) => ({ id: r.id, 名稱: r.data.name, 大小: r.data.size, 價格: r.data.price }));
    const result = await runAI(env, [
      { role: 'system', content: '把使用者的話整理成訂單草稿。只輸出一個 JSON，不要其他文字，格式：{"customer_id":數字或null,"category":"堂食|外送|團購或null","items":[{"drink_id":數字,"qty":數字}]}。顧客與飲品只能從下面清單挑 id。\n顧客：' + JSON.stringify(customers) + '\n飲品：' + JSON.stringify(drinks) },
      { role: 'user', content: text },
    ]);
    const match = /\{[\s\S]*\}/.exec(result.response || '');
    let parsed = null;
    try { parsed = match ? JSON.parse(match[0]) : null; } catch { parsed = null; }
    if (!parsed) return json({ answer: 'AI 沒有整理出草稿，請換個說法再試。', raw: result.response });
    // 草稿不信任 AI：id 要真的存在、價格一律取自飲品主檔
    const items = [];
    for (const it of parsed.items || []) {
      const d = rows.find((r) => r.object === 'drink' && r.id === Number(it.drink_id));
      if (d && Number(it.qty) > 0) items.push({ drink: d.id, qty: Number(it.qty), unit_price: d.data.price });
    }
    const customer = rows.find((r) => r.object === 'customer' && r.id === Number(parsed.customer_id));
    const category = ['堂食', '外送', '團購'].includes(parsed.category) ? parsed.category : '';
    return json({
      draft: { customer: customer ? customer.id : '', category, items, status: '待製作' },
      note: '這只是草稿，還沒有寫入。檢查後按「確認建立」才會存。',
    });
  }
  throw new HttpError(404, '找不到這個 AI 功能');
}


// 這個人在每個物件上的操作與資料範圍（給前端決定要不要顯示按鈕；真正的檢查永遠在伺服器）
function permsFor(meta, who) {
  const out = {};
  for (const o of meta.objects) {
    const p = objectPerm(meta, who.role, o.name);
    out[o.name] = { read: p.read, create: p.create, write: p.write, delete: p.delete, scope: p.scope };
  }
  return out;
}

const SLUG = /^[a-z][a-z0-9_]{1,30}$/;

// 後台：角色、部門、物件權限、欄位組、有效權限、稽核紀錄。全部只有管理者角色能用。
async function access(env, meta, who, parts, method, body) {
  requireAdmin(who);
  const sub = parts[1];
  const fresh = () => loadMeta(env);

  if (sub === 'overview' && method === 'GET') {
    const users = await all(env, 'SELECT department, role, disabled FROM users');
    return json({
      roles: meta.roles.map((r) => ({ ...r, users: users.filter((u) => u.role === r.name).length })),
      departments: meta.departments.map((d) => ({ ...d, users: users.filter((u) => u.department === d.name).length })),
      object_perms: meta.objectPerms,
      role_perms: (await all(env, 'SELECT * FROM role_perms')),
      objects: meta.objects.map((o) => ({ name: o.name, label: o.label, kind: o.kind })),
      scopes: SCOPES.map((k) => ({ key: k, label: SCOPE_LABEL[k] })),
    });
  }

  if (sub === 'roles') {
    if (method === 'POST') {
      const name = String(body.name || '').trim();
      const label = String(body.label || '').trim();
      const errs = [];
      if (!SLUG.test(name)) errs.push('代號要用小寫英文字母開頭，只能有小寫英文、數字、底線（2 到 31 字）');
      if (!label) errs.push('名稱必填');
      if (meta.roles.some((r) => r.name === name)) errs.push('這個代號已經有了');
      if (errs.length) throw new HttpError(422, '角色資料有問題', errs);
      await env.DB.prepare('INSERT INTO roles (name,label,description,is_admin,builtin) VALUES (?,?,?,?,0)')
        .bind(name, label, String(body.description || ''), body.is_admin ? 1 : 0).run();
      // 新角色預設什麼都沒有（預設拒絕）：欄位組也先全關
      for (const g of [0, 1]) await env.DB.prepare('INSERT INTO role_perms (role,perm_group,can_read,can_write) VALUES (?,?,0,0)').bind(name, g).run();
      await audit(env, who.phone, 'role.create', { name, label, is_admin: !!body.is_admin });
      return json({ ok: true }, 201);
    }
    const name = parts[2];
    const role = meta.roles.find((r) => r.name === name);
    if (!role) throw new HttpError(404, '找不到這個角色');
    if (method === 'PUT') {
      const label = body.label === undefined ? role.label : String(body.label).trim();
      const is_admin = body.is_admin === undefined ? role.is_admin : body.is_admin ? 1 : 0;
      if (!label) throw new HttpError(422, '名稱必填', ['名稱必填']);
      if (role.builtin && role.is_admin && !is_admin) throw new HttpError(400, '內建的管理者角色不能取消管理者身分');
      if (is_admin !== role.is_admin) {
        const next = { ...meta, roles: meta.roles.map((r) => (r.name === name ? { ...r, is_admin } : r)) };
        await assertAdminRemains(env, next, null);
      }
      await env.DB.prepare('UPDATE roles SET label=?, description=?, is_admin=? WHERE name=?')
        .bind(label, body.description === undefined ? role.description : String(body.description), is_admin, name).run();
      await audit(env, who.phone, 'role.update', { name, label: [role.label, label], is_admin: [role.is_admin, is_admin] });
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      if (role.builtin) throw new HttpError(400, '內建角色不能刪');
      const used = (await all(env, 'SELECT id FROM users WHERE role = ?', name)).length
        + meta.departments.filter((d) => d.default_role === name).length;
      if (used) throw new HttpError(409, '還有人或部門在用這個角色', [`還有 ${used} 個使用者／部門在用這個角色，要先改掉。`]);
      await env.DB.prepare('DELETE FROM roles WHERE name = ?').bind(name).run();
      await env.DB.prepare('DELETE FROM object_perms WHERE role = ?').bind(name).run();
      await env.DB.prepare('DELETE FROM role_perms WHERE role = ?').bind(name).run();
      await audit(env, who.phone, 'role.delete', { name });
      return json({ ok: true });
    }
  }

  if (sub === 'departments') {
    const validate = async (d) => {
      const errs = [];
      if (!String(d.label || '').trim()) errs.push('名稱必填');
      if (d.default_role && !meta.roles.some((r) => r.name === d.default_role)) errs.push('沒有這個預設角色');
      if (d.manager_phone) {
        const ph = normPhone(d.manager_phone);
        if (!(await env.DB.prepare('SELECT 1 FROM users WHERE phone = ?').bind(ph).first())) errs.push('部門主管要是已經有帳號的人（用手機）');
      }
      if (errs.length) throw new HttpError(422, '部門資料有問題', errs);
    };
    if (method === 'POST') {
      const name = String(body.name || '').trim();
      if (!SLUG.test(name)) throw new HttpError(422, '部門資料有問題', ['代號要用小寫英文字母開頭，只能有小寫英文、數字、底線']);
      if (meta.departments.some((d) => d.name === name)) throw new HttpError(422, '部門資料有問題', ['這個代號已經有了']);
      await validate(body);
      await env.DB.prepare('INSERT INTO departments (name,label,default_role,manager_phone) VALUES (?,?,?,?)')
        .bind(name, String(body.label).trim(), body.default_role || null, body.manager_phone ? normPhone(body.manager_phone) : null).run();
      await audit(env, who.phone, 'department.create', { name, label: body.label, default_role: body.default_role || null });
      return json({ ok: true }, 201);
    }
    const name = parts[2];
    const dept = meta.departments.find((d) => d.name === name);
    if (!dept) throw new HttpError(404, '找不到這個部門');
    if (method === 'PUT') {
      const next = {
        label: body.label === undefined ? dept.label : String(body.label).trim(),
        default_role: body.default_role === undefined ? dept.default_role : body.default_role || null,
        manager_phone: body.manager_phone === undefined ? dept.manager_phone : body.manager_phone ? normPhone(body.manager_phone) : null,
      };
      await validate(next);
      await assertAdminRemains(env, { ...meta, departments: meta.departments.map((d) => (d.name === name ? { ...d, ...next } : d)) }, null);
      await env.DB.prepare('UPDATE departments SET label=?, default_role=?, manager_phone=? WHERE name=?')
        .bind(next.label, next.default_role, next.manager_phone, name).run();
      await audit(env, who.phone, 'department.update', { name, label: [dept.label, next.label], default_role: [dept.default_role, next.default_role], manager_phone: [dept.manager_phone, next.manager_phone] });
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      const n = (await all(env, 'SELECT id FROM users WHERE department = ?', name)).length;
      if (n) throw new HttpError(409, '部門裡還有人', [`部門裡還有 ${n} 個使用者，要先把他們移走。`]);
      await env.DB.prepare('DELETE FROM departments WHERE name = ?').bind(name).run();
      await audit(env, who.phone, 'department.delete', { name });
      return json({ ok: true });
    }
  }

  if (sub === 'object_perms' && method === 'PUT') {
    const { role, object } = body;
    const r = meta.roles.find((x) => x.name === role);
    if (!r) throw new HttpError(404, '找不到這個角色');
    if (r.is_admin) throw new HttpError(400, '管理者角色永遠擁有全部權限，不用也不能設定');
    if (!meta.objects.some((o) => o.name === object)) throw new HttpError(404, '找不到這個物件');
    const scope = body.scope || 'self';
    if (!SCOPES.includes(scope)) throw new HttpError(422, '資料範圍不正確', ['資料範圍不正確']);
    if (scope === 'policy' && !['kb_folder', 'kb_article'].includes(object)) throw new HttpError(422, '「依知識庫政策」只能用在知識資料夾與知識文章', ['「依知識庫政策」只能用在知識資料夾與知識文章']);
    const read = body.can_read ? 1 : 0;
    const create = body.can_create ? 1 : 0;
    const write = body.can_write ? 1 : 0;
    const del = body.can_delete ? 1 : 0;
    // 沒有讀取權限卻能改，會變成「看不到、卻改得動」：一律要求先能讀
    const canRead = read || create || write || del ? 1 : 0;
    const before = meta.objectPerms.find((p) => p.role === role && p.object === object) || null;
    await env.DB.prepare(
      `INSERT INTO object_perms (role,object,can_read,can_create,can_write,can_delete,scope) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(role,object) DO UPDATE SET can_read=excluded.can_read, can_create=excluded.can_create, can_write=excluded.can_write, can_delete=excluded.can_delete, scope=excluded.scope`,
    ).bind(role, object, canRead, create, write, del, scope).run();
    await audit(env, who.phone, 'object_perm.update', { role, object, before, after: { can_read: canRead, can_create: create, can_write: write, can_delete: del, scope } });
    return json({ ok: true, can_read: canRead });
  }

  if (sub === 'role_perms' && method === 'PUT') {
    const { role, perm_group, can_read, can_write } = body;
    const r = meta.roles.find((x) => x.name === role);
    if (!r) throw new HttpError(404, '找不到這個角色');
    if (r.is_admin) throw new HttpError(400, '管理者角色永遠擁有全部欄位，不用也不能設定');
    const g = Number(perm_group);
    if (![0, 1].includes(g)) throw new HttpError(422, '欄位組不正確', ['欄位組不正確']);
    const rd = can_read || can_write ? 1 : 0; // 能改的欄位一定要能讀
    await env.DB.prepare(
      'INSERT INTO role_perms (role,perm_group,can_read,can_write) VALUES (?,?,?,?) ON CONFLICT(role,perm_group) DO UPDATE SET can_read=excluded.can_read, can_write=excluded.can_write',
    ).bind(role, g, rd, can_write ? 1 : 0).run();
    await audit(env, who.phone, 'field_group_perm.update', { role, perm_group: g, can_read: rd, can_write: can_write ? 1 : 0 });
    return json({ ok: true });
  }

  if (sub === 'effective' && method === 'GET') {
    const uid = Number(parts[2]);
    const u = await env.DB.prepare('SELECT id, phone, name, role, department FROM users WHERE id = ?').bind(uid).first();
    if (!u) throw new HttpError(404, '找不到這個使用者');
    const target = await resolveWho(env, meta, u);
    const rows = await loadRows(env);
    return json({
      user: publicWho(target),
      subordinates: [...target.subordinates].filter((ph) => ph !== target.phone),
      objects: meta.objects.map((o) => {
        const p = objectPerm(meta, target.role, o.name);
        const total = rows.filter((r) => r.object === o.name).length;
        const visible = p.read ? rows.filter((r) => r.object === o.name && rowAllowed(meta, target, p, r)).length : 0;
        return {
          name: o.name, label: o.label, ...p, scope_label: SCOPE_LABEL[p.scope], total, visible,
          read_fields: p.read ? readableFields(meta, o.name, target.role).map((f) => f.label) : [],
          write_fields: p.read ? writableFields(meta, o.name, target.role).map((f) => f.label) : [],
        };
      }),
    });
  }

  if (sub === 'audit' && method === 'GET') {
    return json(await all(env, 'SELECT * FROM audit_log ORDER BY id DESC LIMIT 200'));
  }
  throw new HttpError(404, '找不到這個 API');
}
