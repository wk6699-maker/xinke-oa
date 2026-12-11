import { expect, it } from 'vitest';
import { sortLatestClients } from '../../src/services/dashboardSummary';
import type { Client } from '../../src/types/domain';

// 现场缺陷（2026-12-10）：总览页在客户记录缺少 company 时整页白屏。
// 根因是 sortLatestClients 直接调用 a.company.localeCompare，缺字段即抛
// TypeError；该调用发生在 useDashboardSummary 的 useMemo 里，异常冒泡到
// React 渲染，整棵树被卸载。这里用最接近真实的脏数据把行为固定下来：
// 缺字段不能让排序函数抛错，也不能把记录从结果里丢掉。
const client = (patch: Partial<Client> & { id: string }): Client => ({
  name: '', company: '', phone: '', email: '', startDate: '', endDate: '',
  createdAt: '2026-12-01T00:00:00.000Z', groupId: '', ...patch,
});

it('sorts clients whose company field is missing instead of throwing', () => {
  const dirty = [
    client({ id: 'a', name: '甲公司', company: '甲公司', createdAt: '2026-12-01T00:00:00.000Z' }),
    // 服务端历史数据里出现过整条没有 company 的记录（字段缺失，不是空串）
    { ...client({ id: 'b', name: '乙' }), company: undefined } as unknown as Client,
    client({ id: 'c', name: '丙公司', company: '丙公司', createdAt: '2026-12-03T00:00:00.000Z' }),
  ];
  expect(() => sortLatestClients(dirty)).not.toThrow();
  // 缺字段的记录仍然在结果里：用户刚加的客户不能因为字段不全就从总览消失。
  // a、b 的 createdAt 相同，退到公司名比较，缺 company 视作空串排在前面。
  expect(sortLatestClients(dirty).map((item) => item.id)).toEqual(['c', 'b', 'a']);
});

it('keeps a stable order when both createdAt and company are unusable', () => {
  const dirty = [
    { ...client({ id: 'x' }), createdAt: undefined, company: undefined } as unknown as Client,
    { ...client({ id: 'y' }), createdAt: undefined, company: undefined } as unknown as Client,
  ];
  expect(sortLatestClients(dirty).map((item) => item.id)).toEqual(['x', 'y']);
});

it('caps the latest-client list at 100 entries', () => {
  const many = Array.from({ length: 120 }, (_, index) =>
    client({ id: `c${index}`, company: `公司${index}`, createdAt: `2026-12-01T00:00:${String(index % 60).padStart(2, '0')}.000Z` }));
  expect(sortLatestClients(many)).toHaveLength(100);
});
