// 最小的 MCP（Streamable HTTP，JSON-RPC）。只實作工具，不做串流。
const obj = (properties, required = []) => ({ type: 'object', properties, required });

export const TOOLS = [
  {
    name: 'describe_schema',
    description: '列出這個 CRM 有哪些物件、欄位（含類型、是否必填、你有沒有權限改）與規則。要建立或修改資料前先看一次。',
    inputSchema: obj({}),
  },
  {
    name: 'list_records',
    description: '列出某個物件的資料（連結欄位會一併帶出名稱）。',
    inputSchema: obj({ object: { type: 'string', description: '物件代號：customer、drink、order、point' }, limit: { type: 'number' } }, ['object']),
  },
  {
    name: 'get_record',
    description: '讀一筆資料。',
    inputSchema: obj({ object: { type: 'string' }, id: { type: 'number' } }, ['object', 'id']),
  },
  {
    name: 'search_knowledge',
    description: '搜尋知識庫文章（只搜尋已發布、而且你有權限看的）。回答店裡的做法、規範前先查這個。',
    inputSchema: obj({ query: { type: 'string', description: '問題或關鍵字，例如：拿鐵偏酸怎麼辦' }, limit: { type: 'number' }, kind: { type: 'string', description: '只找某一類：文章 或 Skill。遇到新需求，先用 kind=Skill 查「需求拆物件 SOP」' } }, ['query']),
  },
  {
    name: 'create_object',
    description: '【管理者專用】新增一個物件（主檔或單據）。會自動帶一個必填的「名稱」欄位。接著用 add_field 加欄位、add_rule 加規則、set_object_permission 設權限（新物件預設沒有任何人能看，管理者除外）。',
    inputSchema: obj({ name: { type: 'string', description: 'API Name：小寫英文、數字、底線，以英文開頭，例如 branch' }, label: { type: 'string', description: '畫面名稱，例如 分店' }, kind: { type: 'string', description: '主檔 或 單據' }, description: { type: 'string' }, module: { type: 'string', description: '放在左邊圖示列的哪個模組：sales 銷售、menu 商品、store 門市活動、knowledge 知識庫、demo 元件示範；不填就放「其他」' } }, ['name', 'label']),
  },
  {
    name: 'add_field',
    description: '【管理者專用】替物件加一個欄位。type 可為 text/longtext/number/date/datetime/select/link/bool/attachment/table 等（用 describe_access 看完整清單）。link 要帶 link_to（連到哪個物件）；select 要帶 options 陣列；table（子表）要帶 columns 陣列，每個欄位有 name、label、type（子表欄位不能再是子表）。perm_group 0 是基本組，1 是敏感欄位組。',
    inputSchema: obj({ object: { type: 'string' }, name: { type: 'string' }, label: { type: 'string' }, type: { type: 'string' }, link_to: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, columns: { type: 'array', items: { type: 'object' } }, required: { type: 'boolean' }, perm_group: { type: 'number' } }, ['object', 'name', 'label', 'type']),
  },
  {
    name: 'add_rule',
    description: '【管理者專用】替物件加規則。kind：unique（config: {fields:[…]}）、cond_required（config: {when_field, equals, require}）、transition、layout、sum_product。不確定格式時先用 describe_schema 看既有規則的 config 照著寫。',
    inputSchema: obj({ object: { type: 'string' }, kind: { type: 'string' }, label: { type: 'string', description: '規則的中文說明' }, config: { type: 'object' } }, ['object', 'kind', 'label', 'config']),
  },
  {
    name: 'set_object_permission',
    description: '【管理者專用】設定某角色對某物件能做什麼。預設拒絕：沒設就是沒有權限。scope：all／self／self_and_subordinates／department。',
    inputSchema: obj({ role: { type: 'string' }, object: { type: 'string' }, can_read: { type: 'boolean' }, can_create: { type: 'boolean' }, can_write: { type: 'boolean' }, can_delete: { type: 'boolean' }, scope: { type: 'string' } }, ['role', 'object']),
  },
  {
    name: 'delete_record',
    description: '刪除一筆資料。會經過跟畫面一樣的刪除權限與「還有別的資料指向它就不能刪」的檢查。刪除無法復原：務必先向使用者確認是哪一筆，確認後才帶 confirm=true。',
    inputSchema: obj({ object: { type: 'string' }, id: { type: 'number' }, confirm: { type: 'boolean', description: '使用者確認要刪之後才填 true' } }, ['object', 'id', 'confirm']),
  },
  {
    name: 'list_users',
    description: '【管理者專用】列出所有使用者（手機、姓名、個人角色、部門、有效角色與來源、是否停用）。',
    inputSchema: obj({}),
  },
  {
    name: 'create_user',
    description: '【管理者專用】新增使用者並給權限：用手機建立，初始密碼是手機後六碼。role（個人角色）與 department（部門）至少填一個；沒填角色時依部門的預設角色。先用 describe_access 看有哪些角色與部門。',
    inputSchema: obj({ name: { type: 'string' }, phone: { type: 'string' }, role: { type: 'string' }, department: { type: 'string' } }, ['name', 'phone']),
  },
  {
    name: 'update_user',
    description: '【管理者專用】改使用者的角色、部門、停用，或重設密碼為手機後六碼。用 id 或 phone 指定人；不能把最後一位管理者降權或停用。',
    inputSchema: obj({ id: { type: 'number' }, phone: { type: 'string' }, role: { type: 'string', description: '空字串＝清掉個人角色，改跟部門預設' }, department: { type: 'string' }, disabled: { type: 'boolean' }, reset_password: { type: 'boolean' } }),
  },
  {
    name: 'create_role',
    description: '【管理者專用】新增角色。新角色預設什麼權限都沒有（預設拒絕），要再用 set_object_permission 與 set_field_group_permission 給。',
    inputSchema: obj({ name: { type: 'string', description: '代號：小寫英文開頭，例如 supervisor' }, label: { type: 'string' }, description: { type: 'string' } }, ['name', 'label']),
  },
  {
    name: 'create_department',
    description: '【管理者專用】新增部門，可指定預設角色（部門成員沒有個人角色時用它）與部門主管（已有帳號的手機，用於「自己與下屬」的資料範圍）。',
    inputSchema: obj({ name: { type: 'string' }, label: { type: 'string' }, default_role: { type: 'string' }, manager_phone: { type: 'string' } }, ['name', 'label']),
  },
  {
    name: 'set_field_group_permission',
    description: '【管理者專用】設定某角色對某欄位組的讀寫。perm_group 0 是基本組、1 是敏感欄位組（成本、薪資、報價等）。',
    inputSchema: obj({ role: { type: 'string' }, perm_group: { type: 'number' }, can_read: { type: 'boolean' }, can_write: { type: 'boolean' } }, ['role', 'perm_group']),
  },
  {
    name: 'describe_access',
    description: '【管理者專用】列出角色、部門、各物件的權限設定，以及欄位類型、規則種類、資料範圍的可用值。設計權限前先看。',
    inputSchema: obj({}),
  },
  {
    name: 'create_record',
    description: '新增一筆資料。會經過跟畫面一樣的規則與權限檢查；失敗會回傳原因。合計等由規則計算的欄位不用填。',
    inputSchema: obj({ object: { type: 'string' }, data: { type: 'object', description: '欄位 API Name → 值；子表是陣列；連結欄位填對方的 id' } }, ['object', 'data']),
  },
  {
    name: 'update_record',
    description: '修改一筆資料，只需要帶要改的欄位。',
    inputSchema: obj({ object: { type: 'string' }, id: { type: 'number' }, data: { type: 'object' } }, ['object', 'id', 'data']),
  },
];

const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

/** 處理一則 JSON-RPC。通知（沒有 id）回傳 null。ctx.call(name, args) 執行工具。 */
export async function handleRpc(msg, ctx) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id ?? null, -32600, '不是正確的 JSON-RPC 請求');
  const isNote = msg.id === undefined || msg.id === null;
  switch (msg.method) {
    case 'initialize':
      return rpcResult(msg.id, {
        protocolVersion: msg.params?.protocolVersion || '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'coffee-crm', version: '0.1.0' },
        instructions: '小時光咖啡店 CRM。先用 describe_schema 看有哪些物件與規則。你的權限與這個帳號在網頁上完全相同。收到新需求（要新增物件、欄位、流程）時，先用 search_knowledge（kind=Skill）讀「需求拆物件 SOP」，再用 describe_schema 看現況、重用現有物件；管理者可用 create_object、add_field、add_rule、set_object_permission 真的建出來，用 create_role、create_department、create_user、update_user 建人與給權限（describe_access 看角色與可用值）。刪除資料要先問使用者，再用 delete_record 帶 confirm=true。',
      });
    case 'ping':
      return rpcResult(msg.id, {});
    case 'tools/list':
      return rpcResult(msg.id, { tools: TOOLS });
    case 'tools/call': {
      const name = msg.params?.name;
      if (!TOOLS.some((t) => t.name === name)) return rpcError(msg.id, -32602, `沒有這個工具：${name}`);
      try {
        const out = await ctx.call(name, msg.params?.arguments || {});
        return rpcResult(msg.id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] });
      } catch (e) {
        const text = e && e.errors ? e.errors.join('\n') : (e && e.message) || '工具執行失敗';
        return rpcResult(msg.id, { isError: true, content: [{ type: 'text', text }] });
      }
    }
    default:
      if (isNote) return null; // notifications/initialized 等
      return rpcError(msg.id, -32601, `不支援的方法：${msg.method}`);
  }
}
