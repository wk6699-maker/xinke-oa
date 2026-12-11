import { expect, it } from 'vitest';
import { canonicalJson, jsonEqual } from '../../server/json-compare.mjs';

it('treats objects with different key order as equal', () => {
  expect(jsonEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
  expect(jsonEqual({ a: { x: 1, y: 2 } }, { a: { y: 2, x: 1 } })).toBe(true);
  expect(jsonEqual([{ a: 1, b: 2 }], [{ b: 2, a: 1 }])).toBe(true);
});

it('follows JSON semantics for undefined and dates', () => {
  // 经过一次 HTTP 往返，undefined 属性会消失、Date 会变成 ISO 字符串。
  // 比较若比 JSON 更严格，就会把「原样回传」误判成改动。
  expect(jsonEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
  expect(jsonEqual({ a: [1, undefined] }, { a: [1, null] })).toBe(true);
  expect(jsonEqual({ a: new Date(0) }, { a: '1970-01-01T00:00:00.000Z' })).toBe(true);
});

it('still reports real differences', () => {
  expect(jsonEqual({ a: 1 }, { a: 2 })).toBe(false);
  expect(jsonEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  expect(jsonEqual({ a: [] }, {})).toBe(false);
  expect(jsonEqual({ a: '1' }, { a: 1 })).toBe(false);
  expect(jsonEqual({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
  expect(jsonEqual(null, {})).toBe(false);
  // 顶层 undefined 不在 JSON 域内，归一成 null；数组里也是这个规则，保持一致。
  expect(jsonEqual(undefined, null)).toBe(true);
  expect(jsonEqual(undefined, {})).toBe(false);
});

it('serializes to a stable string regardless of key order', () => {
  expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
  expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  expect(canonicalJson([undefined])).toBe('[null]');
});
