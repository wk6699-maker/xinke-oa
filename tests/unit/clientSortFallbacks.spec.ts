import { expect, it } from 'vitest';
import { sortClientsByNameLength } from '../../src/services/formatters';
import { sortProfitClients } from '../../src/services/profitAnalysis';
import type { Client } from '../../src/types/domain';

// 现场缺陷（2026-12-10）：客户记录缺 company 时，客户目录页与利润分析页整页白屏。
// 根因是排序回调直接对可能为 undefined 的字段调 localeCompare，抛出 TypeError；
// 两个函数的结果都进渲染路径（前者直接 map 成节点，后者进 useMemo），
// 异常冒泡到 React 即卸载整棵树。这里固定住「缺字段不抛错、记录不丢失」。
const client = (patch: Partial<Client> & { id: string }): Client => ({
  name: '', company: '', phone: '', email: '', startDate: '', endDate: '',
  createdAt: '2026-12-01T00:00:00.000Z', groupId: '', ...patch,
});

const withoutCompany = (id: string) =>
  ({ ...client({ id }), company: undefined, name: undefined } as unknown as Client);

it('sorts clients by name length when company and name are both missing', () => {
  const dirty = [
    client({ id: 'a', company: '甲公司' }),
    withoutCompany('b'),
    client({ id: 'c', company: '丙公司' }),
  ];
  expect(() => sortClientsByNameLength(dirty)).not.toThrow();
  // 缺字段视作空串（长度 0），排在最前；其余两条同名长按中文拼音序（丙 bing < 甲 jia）。
  expect(sortClientsByNameLength(dirty).map((item) => item.id)).toEqual(['b', 'c', 'a']);
});

it('falls back to name when company is empty in the length sort', () => {
  const items = [
    client({ id: 'short', company: '', name: '张三' }),
    client({ id: 'long', company: '', name: '欧阳修文' }),
  ];
  expect(sortClientsByNameLength(items).map((item) => item.id)).toEqual(['short', 'long']);
});

it('sorts profit clients whose company field is missing instead of throwing', () => {
  const dirty = [
    client({ id: 'a', company: '甲公司' }),
    withoutCompany('b'),
    client({ id: 'c', company: '丙公司' }),
  ];
  expect(() => sortProfitClients(dirty)).not.toThrow();
  // 缺 company 视作空串，排在两个有名字的前面；其余按中文拼音序（丙 bing < 甲 jia）。
  expect(sortProfitClients(dirty).map((item) => item.id)).toEqual(['b', 'c', 'a']);
});

it('keeps every client in the result regardless of missing fields', () => {
  const dirty = [withoutCompany('x'), withoutCompany('y'), client({ id: 'z', company: '丙' })];
  expect(sortClientsByNameLength(dirty)).toHaveLength(3);
  expect(sortProfitClients(dirty)).toHaveLength(3);
});
