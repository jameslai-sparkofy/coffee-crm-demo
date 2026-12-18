// 密碼與憑證的小工具。只用 Web Crypto，Workers 與 Node 都能跑。
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(hex.match(/../g) || [], (h) => parseInt(h, 16));

export const randomHex = (bytes = 16) => toHex(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256Hex = async (text) => toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Workers 的 PBKDF2 疊代上限是 100000
export async function hashPassword(password, saltHex = randomHex(16)) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations: 100000 }, key, 256);
  return { salt: saltHex, hash: toHex(bits) };
}

export async function verifyPassword(password, salt, hash) {
  const r = await hashPassword(password, salt);
  return timingSafeEqual(r.hash, hash);
}

export function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 8) return '密碼至少要 8 個字';
  return null;
}

// 手機：去掉空白與連字號，保留數字與開頭的 +
export const normPhone = (p) => String(p || '').replace(/[\s-]/g, '');
export const validPhone = (p) => /^\+?\d{8,15}$/.test(p);
export const lastSix = (p) => p.replace(/\D/g, '').slice(-6);
