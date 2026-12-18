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
        instructions: '小時光咖啡店 CRM。先用 describe_schema 看有哪些物件與規則。你的權限與這個帳號在網頁上完全相同。',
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
