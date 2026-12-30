import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from '../../src/services/uuid';

/**
 * 非安全上下文（http://局域网 IP，如 10.1.5.232 预览）下 `crypto.randomUUID` 不存在，
 * 直接调用会抛 `crypto.randomUUID is not a function`（添加成本费用 → 添加上下游保存时报错）。
 * 这里把原生实现摘掉，验证封装仍能给出 RFC 4122 v4 形式的 id 且每次不同。
 */
const original = globalThis.crypto;
afterEach(() => {
  vi.stubGlobal('crypto', original);
});

function withoutRandomUUID() {
  const real = original as Crypto;
  const fake = {
    getRandomValues: (bytes: Uint8Array) => real.getRandomValues(bytes),
  } as unknown as Crypto;
  vi.stubGlobal('crypto', fake);
  return fake;
}

describe('randomUUID 在非安全上下文下的兜底', () => {
  it('crypto.randomUUID 不存在时仍返回 v4 形态且互不相同', () => {
    const fake = withoutRandomUUID();
    expect((fake as unknown as { randomUUID?: unknown }).randomUUID).toBeUndefined();
    const first = randomUUID();
    const second = randomUUID();
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(first).not.toBe(second);
  });

  it('原生实现可用时优先使用它', () => {
    const real = original as Crypto;
    const native = vi.fn(() => '11111111-2222-4333-8444-555555555555');
    vi.stubGlobal('crypto', { randomUUID: native, getRandomValues: (bytes: Uint8Array) => real.getRandomValues(bytes) });
    expect(randomUUID()).toBe('11111111-2222-4333-8444-555555555555');
    expect(native).toHaveBeenCalledTimes(1);
  });
});
