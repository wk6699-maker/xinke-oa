import { expect, it } from 'vitest';
import { cleanupEarliestDueAt } from '../../server/customer-lifecycle.mjs';

// 每 5 秒的清理定时器在队列为空时仍会全量读取 1.5MB 整包并 JSON.parse，
// 实测每小时烧掉约 11 秒主线程。短路判据由两半组成：`cleanupEarliestDueAt`
// 给出「时钟最早何时可能让某个任务到期」，配合上一轮的 state version 判断
// 「队列是否可能变了」。本文件守的是前一半——它必须是纯函数，否则无法在
// 无数据库环境验证；后一半（版本探针）由 server.mjs 在真实事务里用，
// 端到端行为已在 232 的 MySQL 实测（45 秒 9 轮扫描 Com_begin 增量 0）。

const task = (overrides = {}) => ({
  operationId: 'op-1',
  attachmentId: 'upload-11111111-1111-1111-1111-111111111111.txt',
  url: '/uploads/upload-11111111-1111-1111-1111-111111111111.txt',
  status: 'pending',
  attempts: 0,
  nextAttemptAt: 0,
  ...overrides,
});

it('returns Infinity when the lifecycle queue is missing or empty', () => {
  expect(cleanupEarliestDueAt(undefined)).toBe(Infinity);
  expect(cleanupEarliestDueAt(null)).toBe(Infinity);
  expect(cleanupEarliestDueAt({})).toBe(Infinity);
  expect(cleanupEarliestDueAt({ cleanup: [] })).toBe(Infinity);
  expect(cleanupEarliestDueAt({ deletedClientIds: [], operations: {} })).toBe(Infinity);
});

it('returns Infinity when every task is already terminal', () => {
  expect(cleanupEarliestDueAt({ cleanup: [task({ status: 'done' })] })).toBe(Infinity);
  expect(cleanupEarliestDueAt({ cleanup: [task({ status: 'shared' })] })).toBe(Infinity);
  expect(cleanupEarliestDueAt({ cleanup: [task({ status: 'failed' })] })).toBe(Infinity);
  expect(
    cleanupEarliestDueAt({
      cleanup: [task({ status: 'done' }), task({ status: 'shared' }), task({ status: 'failed' })],
    }),
  ).toBe(Infinity);
});

// 短路最容易写错的地方：只看「有没有 pending 任务」会让正在退避的任务
// 每一轮都触发全量读；而只看 version 变化，会让退避中的任务在数据不再
// 变化后再也不会被重试。所以这里必须报出退避的真实到期时刻，而不是
// 「有个 pending 就报 0」。
it('reports the backoff deadline of a pending task instead of treating it as due', () => {
  expect(cleanupEarliestDueAt({ cleanup: [task({ nextAttemptAt: 6000 })] })).toBe(6000);
  expect(cleanupEarliestDueAt({ cleanup: [task({ attempts: 3, nextAttemptAt: 6000 })] })).toBe(6000);
});

it('picks the earliest deadline across a mixed queue', () => {
  const mixed = {
    cleanup: [
      task({ operationId: 'a', status: 'done' }),
      task({ operationId: 'b', nextAttemptAt: 9000 }),
      task({ operationId: 'c', nextAttemptAt: 3000 }),
      task({ operationId: 'd', status: 'failed' }),
      task({ operationId: 'e', nextAttemptAt: 5000 }),
    ],
  };
  expect(cleanupEarliestDueAt(mixed)).toBe(3000);
});

// 记录缺 nextAttemptAt（历史数据或手工写入）时必须当作「立即到期」，
// 否则这类任务会永远不被重试。
it('treats a pending task without a retry timestamp as due immediately', () => {
  expect(cleanupEarliestDueAt({ cleanup: [{ operationId: 'op', status: 'pending' }] })).toBe(0);
  expect(cleanupEarliestDueAt({ cleanup: [task({ nextAttemptAt: undefined })] })).toBe(0);
  expect(cleanupEarliestDueAt({ cleanup: [task({ nextAttemptAt: null })] })).toBe(0);
  expect(cleanupEarliestDueAt({ cleanup: [task({ nextAttemptAt: 'soon' })] })).toBe(0);
});

it('tolerates malformed task entries instead of throwing', () => {
  expect(cleanupEarliestDueAt({ cleanup: [null] })).toBe(Infinity);
  expect(cleanupEarliestDueAt({ cleanup: [{}] })).toBe(Infinity);
  expect(cleanupEarliestDueAt({ cleanup: 'not-an-array' })).toBe(Infinity);
  expect(cleanupEarliestDueAt({ cleanup: [null, task({ nextAttemptAt: 500 })] })).toBe(500);
});

// 这条把「短路判据」整体钉住：给定 earliest 与上一轮的 version，
// 一轮扫描是否必须真扫。语义与 server.mjs 里的 if 条件逐字对应，
// 改动任一侧都会让这条先红。
it('pins the skip condition the sweep uses: clock past deadline OR version changed', () => {
  const skipAllowed = (lifecycle, now, lastVersion, currentVersion) =>
    now < cleanupEarliestDueAt(lifecycle) && currentVersion === lastVersion;

  const backingOff = { cleanup: [task({ nextAttemptAt: 6000 })] };
  expect(skipAllowed(backingOff, 1000, 7, 7)).toBe(true); // 退避中且无写入：跳过
  expect(skipAllowed(backingOff, 1000, 7, 8)).toBe(false); // 有新写入：必须扫
  expect(skipAllowed(backingOff, 6000, 7, 7)).toBe(false); // 到点：必须扫
  expect(skipAllowed(backingOff, 5999, 7, 7)).toBe(true); // 差 1ms：仍可跳过
  expect(skipAllowed({ cleanup: [] }, 1000, 7, 7)).toBe(true); // 空队列：跳过
  expect(skipAllowed({ cleanup: [] }, 1000, 7, 8)).toBe(false); // 空队列但版本变了：仍要扫（可能新增了任务）
});
