/**
 * 生成 UUID v4。
 *
 * 浏览器只在安全上下文（HTTPS 或 localhost）暴露 `crypto.randomUUID`；本系统经常以
 * `http://局域网 IP` 的方式打开（例如 10.1.5.232 的预览），此时直接调用会抛
 * `crypto.randomUUID is not a function`。这里统一兜底：优先用原生实现，否则用
 * `getRandomValues`（非安全上下文仍然可用）拼出 RFC 4122 的 v4 形式。
 */
export function randomUUID(): string {
  const generator = globalThis.crypto as Crypto | undefined;
  if (generator && typeof generator.randomUUID === 'function') return generator.randomUUID();
  const bytes = new Uint8Array(16);
  if (generator && typeof generator.getRandomValues === 'function') {
    generator.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
