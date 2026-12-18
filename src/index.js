import {
  FIELD_TYPES, RULE_KINDS, applyRules, canGroup, fieldsOf, findReferences, readableFields, stripRecord,
} from './engine.js';
import { checkPassword, hashPassword, normEmail, randomHex, sha256Hex, validEmail, verifyPassword } from './auth.js';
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
  const [objects, fields, rules, perms] = await Promise.all([
    all(env, 'SELECT * FROM objects'),
    all(env, 'SELECT * FROM fields WHERE enabled = 1 ORDER BY object, sort, id'),
    all(env, 'SELECT * FROM rules ORDER BY id'),
    all(env, 'SELECT * FROM role_perms'),
  ]);
  return {
    objects,
    fields: fields.map((f) => ({ ...f, options: parse(f.options, f.type === 'table' ? [] : []) })),
    rules: rules.map((r) => ({ ...r, config: parse(r.config, {}) })),
    perms,
  };
}

const toRow = (r) => ({ ...r, data: parse(r.data, {}) });

const requireManager = (role) => {
  if (role !== 'manager') throw new HttpError(403, '只有店長能做這件事');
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
    `SELECT u.id, u.email, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
  ).bind(await sha256Hex(sid), now()).first();
}

async function userByKey(env, req) {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') || '');
  if (!m) return null;
  const h = await sha256Hex(m[1]);
  const row = await env.DB.prepare(
    `SELECT k.id AS key_id, u.id, u.email, u.name, u.role FROM api_keys k JOIN users u ON u.id = k.user_id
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
      return json({ setup_needed: count === 0, user: user || null });
    }
    if (!sameOrigin(req, url)) throw new HttpError(403, '來源不正確');
    if (parts[1] === 'setup' && method === 'POST') {
      if (count > 0) throw new HttpError(409, '已經建立過帳號了');
      const id = await createUser(env, { ...body, role: 'manager' });
      return json({ ok: true }, 201, { 'set-cookie': await startSession(env, id, secure) });
    }
    if (parts[1] === 'login' && method === 'POST') {
      const u = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(normEmail(body.email)).first();
      // 帳號不存在或密碼錯，回一樣的訊息，不讓人探測哪些帳號存在
      const ok = u && !u.disabled && await verifyPassword(String(body.password || ''), u.pw_salt, u.pw_hash);
      if (!ok) throw new HttpError(401, '帳號或密碼不正確');
      return json({ ok: true }, 200, { 'set-cookie': await startSession(env, u.id, secure) });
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
  const role = user.role;
  if (!meta.perms.some((p) => p.role === role)) throw new HttpError(403, `角色「${role}」沒有任何權限設定`);
  const actor = user.email;

  if (parts[0] === 'meta' && method === 'GET') {
    const visible = meta.fields.map((f) => ({
      ...f,
      readable: canGroup(meta.perms, role, f.perm_group, 'read'),
      writable: !f.readonly && canGroup(meta.perms, role, f.perm_group, 'write'),
    }));
    return json({ user, role, objects: meta.objects, fields: visible, rules: meta.rules, perms: meta.perms });
  }

  if (parts[0] === 'records') return records(env, meta, role, actor, parts, method, body);
  if (parts[0] === 'fields') return adminFields(env, actor, role, parts, method, body);
  if (parts[0] === 'rules') return adminRules(env, actor, role, parts, method, body);
  if (parts[0] === 'role_perms' && method === 'PUT') {
    requireManager(role);
    const { role: target, perm_group, can_read, can_write } = body;
    if (target === 'manager' && perm_group === 0) throw new HttpError(400, '店長的基本組權限不能關閉，不然沒人能管系統');
    await env.DB.prepare(
      'INSERT INTO role_perms (role,perm_group,can_read,can_write) VALUES (?,?,?,?) ON CONFLICT(role,perm_group) DO UPDATE SET can_read=excluded.can_read, can_write=excluded.can_write',
    ).bind(target, Number(perm_group), can_read ? 1 : 0, can_write ? 1 : 0).run();
    return json({ ok: true });
  }
  if (parts[0] === 'ai') return ai(env, meta, role, parts[1], body);
  if (parts[0] === 'users') return adminUsers(env, user, parts, method, body);
  if (parts[0] === 'me') return me(env, user, parts, method, body, url);

  throw new HttpError(404, '找不到這個 API');
}

// 瀏覽器送出寫入請求時一定帶 Origin；不一致就是別的網站在借你的登入狀態做事
function sameOrigin(req, url) {
  const o = req.headers.get('origin');
  return !!o && o === url.origin;
}

async function createUser(env, { email, name, password, role }) {
  const e = normEmail(email);
  const errors = [];
  if (!validEmail(e)) errors.push('信箱格式不正確');
  if (!String(name || '').trim()) errors.push('名稱必填');
  const pwErr = checkPassword(password);
  if (pwErr) errors.push(pwErr);
  if (!['clerk', 'manager'].includes(role)) errors.push('角色只能是店員或店長');
  if (errors.length) throw new HttpError(422, '帳號資料有問題', errors);
  if (await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(e).first()) {
    throw new HttpError(422, '帳號資料有問題', ['這個信箱已經有帳號了']);
  }
  const { salt, hash } = await hashPassword(password);
  const r = await env.DB.prepare('INSERT INTO users (email,name,role,pw_salt,pw_hash,created_at) VALUES (?,?,?,?,?,?)')
    .bind(e, String(name).trim(), role, salt, hash, now()).run();
  return r.meta.last_row_id;
}

async function adminUsers(env, me, parts, method, body) {
  requireManager(me.role);
  if (method === 'GET') {
    return json(await all(env, 'SELECT id,email,name,role,disabled,created_at FROM users ORDER BY id'));
  }
  if (method === 'POST') {
    await createUser(env, body);
    return json({ ok: true }, 201);
  }
  if (method === 'PUT') {
    const id = Number(parts[1]);
    const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!u) throw new HttpError(404, '找不到這個使用者');
    const role = body.role ?? u.role;
    const disabled = body.disabled === undefined ? u.disabled : body.disabled ? 1 : 0;
    if (!['clerk', 'manager'].includes(role)) throw new HttpError(422, '角色不正確', ['角色只能是店員或店長']);
    if (id === me.id && (role !== 'manager' || disabled)) throw new HttpError(400, '不能把自己降級或停用，不然可能沒人能管系統');
    let { pw_salt: salt, pw_hash: hash } = u;
    if (body.password) {
      const pwErr = checkPassword(body.password);
      if (pwErr) throw new HttpError(422, pwErr, [pwErr]);
      ({ salt, hash } = await hashPassword(body.password));
    }
    await env.DB.prepare('UPDATE users SET role=?, disabled=?, pw_salt=?, pw_hash=? WHERE id=?').bind(role, disabled, salt, hash, id).run();
    if (disabled || body.password) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
    if (disabled) await env.DB.prepare('UPDATE api_keys SET revoked = 1 WHERE user_id = ?').bind(id).run();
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
    await env.DB.prepare('UPDATE users SET pw_salt=?, pw_hash=? WHERE id=?').bind(salt, hash, user.id).run();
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
  if (!meta.perms.some((p) => p.role === user.role)) return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '這個角色沒有任何權限' } }, 403);
  const ctx = { call: (name, args) => mcpTool(env, meta, user, name, args) };
  const msg = await req.json().catch(() => null);
  if (Array.isArray(msg)) {
    const out = (await Promise.all(msg.map((m) => handleRpc(m, ctx)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const out = await handleRpc(msg, ctx);
  return out ? json(out) : new Response(null, { status: 202 });
}

async function mcpTool(env, meta, user, name, args) {
  const role = user.role;
  const check = (object) => {
    if (!meta.objects.some((o) => o.name === object)) throw new HttpError(404, `沒有這個物件：${object}`);
  };
  if (name === 'describe_schema') {
    return {
      你的角色: role,
      物件: meta.objects.map((o) => ({
        代號: o.name, 名稱: o.label, 種類: o.kind,
        欄位: fieldsOf(meta, o.name).filter((f) => canGroup(meta.perms, role, f.perm_group, 'read')).map((f) => ({
          API名稱: f.name, 名稱: f.label, 類型: f.type, 必填: !!f.required,
          可以改: !f.readonly && canGroup(meta.perms, role, f.perm_group, 'write'),
          ...(f.type === 'select' ? { 選項: f.options } : {}),
          ...(f.type === 'link' ? { 連到: f.link_to } : {}),
          ...(f.type === 'table' ? { 子表欄位: f.options.map((c) => ({ API名稱: c.name, 名稱: c.label, 類型: c.type, ...(c.link_to ? { 連到: c.link_to } : {}) })) } : {}),
        })),
        規則: meta.rules.filter((r) => r.object === o.name && r.enabled).map((r) => r.label),
      })),
    };
  }
  const rows = (await all(env, 'SELECT * FROM records')).map(toRow);
  if (name === 'list_records') {
    check(args.object);
    const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);
    const list = rows.filter((r) => r.object === args.object).sort((a, b) => b.id - a.id).slice(0, limit);
    return Promise.all(list.map((r) => describe(meta, rows, args.object, r, role)));
  }
  if (name === 'get_record') {
    check(args.object);
    const row = rows.find((r) => r.object === args.object && r.id === Number(args.id));
    if (!row) throw new HttpError(404, '找不到這筆資料');
    return describe(meta, rows, args.object, row, role);
  }
  if (name === 'create_record' || name === 'update_record') {
    check(args.object);
    const id = name === 'update_record' ? Number(args.id) : null;
    const saved = await saveRecord(env, meta, role, user.email, args.object, id, args.data || {});
    return { 已儲存: true, id: saved.id };
  }
  throw new HttpError(404, `沒有這個工具：${name}`);
}

async function records(env, meta, role, actor, parts, method, body) {
  const object = parts[1];
  if (!meta.objects.some((o) => o.name === object)) throw new HttpError(404, `沒有這個物件：${object}`);
  const id = parts[2] ? Number(parts[2]) : null;

  if (method === 'GET' && !id) {
    const rows = (await all(env, 'SELECT * FROM records WHERE object = ? ORDER BY id DESC', object)).map(toRow);
    return json(rows.map((r) => stripRecord(meta, object, r, role)));
  }
  if (method === 'GET' && id) {
    const row = await one(env, object, id);
    return json(stripRecord(meta, object, row, role));
  }

  if (method === 'DELETE') {
    requireManager(role);
    await one(env, object, id);
    const rows = (await all(env, 'SELECT * FROM records')).map(toRow);
    const refs = findReferences(meta, object, id, rows);
    if (refs.length) {
      throw new HttpError(409, '還有別的資料指向它，不能刪', [
        `還有 ${refs.length} 筆資料指向這一筆（${refs.slice(0, 3).map((r) => `${r.object} #${r.id}`).join('、')}${refs.length > 3 ? '…' : ''}），要先處理它們。`,
      ]);
    }
    await env.DB.prepare('DELETE FROM records WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }

  if (method === 'POST' || method === 'PUT') {
    const saved = await saveRecord(env, meta, role, actor, object, method === 'PUT' ? id : null, body);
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

async function adminFields(env, actor, role, parts, method, body) {
  requireManager(role);
  if (method === 'POST') {
    const { object, name, label, type, link_to, perm_group = 0, required = false } = body;
    const errors = [];
    if (!/^[a-z][a-z0-9_]{0,30}$/.test(name || '')) errors.push('API Name 只能用小寫英文、數字和底線，且要以英文開頭');
    if (!label) errors.push('畫面名稱必填');
    if (!FIELD_TYPES.includes(type) || type === 'table') errors.push('欄位類型不正確（這個版本不開放新增子表欄位）');
    if (type === 'link' && !link_to) errors.push('連結欄位要指定連到哪個物件');
    let options = null;
    if (type === 'select') {
      options = (body.options || []).map((s) => String(s).trim()).filter(Boolean);
      if (!options.length) errors.push('單選欄位至少要有一個選項');
    }
    if (errors.length) throw new HttpError(422, '欄位設定有問題', errors);
    const dup = await env.DB.prepare('SELECT 1 FROM fields WHERE object=? AND name=?').bind(object, name).first();
    if (dup) throw new HttpError(422, '欄位設定有問題', [`「${name}」這個 API Name 已經存在（停用的欄位也算）`]);
    const max = await env.DB.prepare('SELECT COALESCE(MAX(sort),0) AS m FROM fields WHERE object=?').bind(object).first();
    await env.DB.prepare(
      'INSERT INTO fields (object,name,label,type,options,link_to,perm_group,required,sort,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    ).bind(object, name, label, type, options ? JSON.stringify(options) : null, link_to || null,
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

async function adminRules(env, actor, role, parts, method, body) {
  requireManager(role);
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

async function ai(env, meta, role, action, body) {
  const rows = (await all(env, 'SELECT * FROM records')).map(toRow);
  if (action === 'ask') {
    const { object, id, question } = body;
    if (!question) throw new HttpError(422, '請輸入問題', ['請輸入問題']);
    const context = { 角色: role === 'manager' ? '店長' : '店員' };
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
    const result = await runAI(env, [
      { role: 'system', content: '你是小時光咖啡店的 CRM 助理。只根據下面提供的資料回答，資料裡沒有的就說不知道，不要編造。用繁體中文，簡短回答。你只能讀取資料，不能修改。\n資料：' + JSON.stringify(context) },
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
