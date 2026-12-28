import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';
import {
  createCachedStateReader,
  createStateCache,
} from '../../server/state-cache.mjs';

/**
 * 票 03：按 version 缓存 readState 的解析+归一化结果。
 *
 * 分两层验：
 *   1. 纯模块层（不碰库）——缓存与读取器的全部约定：命中返回共享引用、按版本号
 *      淘汰只留最近两版、空载荷不入缓存、并发同版本只解析一次、版本变了必须重新
 *      解析、读取器绝不把连接/FOR UPDATE 传给 readState。
 *   2. 真实服务层（inventoryFixture 起真 server.mjs）——写命令之后读入口立刻看到
 *      新版本，证明缓存没有把写路径的可见性拖旧。
 */

const state = (version: number, marker: string) => ({
  version,
  payload: { marker },
  updatedAt: `2026-12-28T00:00:0${version}.000Z`,
});

it('命中返回同一个引用（不拷贝），未命中计 misses', () => {
  const cache = createStateCache();
  const first = state(7, 'a');
  expect(cache.get(7)).toBeUndefined();
  cache.set(7, first);
  // 命中必须是同一引用：深拷贝实测比一次 JSON.parse 还贵，命中还拷贝等于白缓存。
  expect(cache.get(7)).toBe(first);
  expect(cache.get(7)).toBe(first);
  expect(cache.stats()).toMatchObject({ size: 1, hits: 2, misses: 1, versions: [7] });
});

it('只留最近两个版本，淘汰按版本号而不是插入顺序', () => {
  const cache = createStateCache();
  // 故意乱序插入：并发下「探针读到旧版本、整包读回来已是新版本」会让插入顺序
  // 与版本顺序不一致，按插入先后淘汰会留下旧版本、把新版本踢掉。
  cache.set(9, state(9, 'nine'));
  cache.set(7, state(7, 'seven'));
  cache.set(8, state(8, 'eight'));
  expect(cache.stats().versions).toEqual([8, 9]);
  expect(cache.get(7)).toBeUndefined();
  expect(cache.get(8)?.payload.marker).toBe('eight');
  expect(cache.get(9)?.payload.marker).toBe('nine');
});

it('version 0 与空载荷不入缓存', () => {
  const cache = createStateCache();
  cache.set(0, state(0, 'empty'));
  cache.set(3, { version: 3, payload: null, updatedAt: null });
  expect(cache.stats().size).toBe(0);
  expect(cache.get(0)).toBeUndefined();
});

it('limit 必须是正整数', () => {
  expect(() => createStateCache(0)).toThrow();
  expect(() => createStateCache(1.5)).toThrow();
});

it('同版本并发只整包解析一次，且命中后不再解析', async () => {
  let parses = 0;
  let probes = 0;
  const stored = state(4, 'v4');
  const read = createCachedStateReader({
    readStateVersion: async () => {
      probes += 1;
      return { version: stored.version, updatedAt: stored.updatedAt };
    },
    readState: async () => {
      parses += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return stored;
    },
  });

  const results = await Promise.all(Array.from({ length: 6 }, () => read()));
  // 6 个请求探到同一个版本、同时未命中，只应解析一次，并且拿到同一份对象。
  expect(parses).toBe(1);
  expect(probes).toBe(6);
  expect(new Set(results).size).toBe(1);

  const again = await read();
  expect(parses).toBe(1);
  expect(again).toBe(results[0]);
  // 6 个并发都探到同一版本、都在缓存写入前到达：6 次 get 全部未命中（misses=6），
  // 共享一次解析后各自写入缓存；之后 again 这一次才命中（hits=1）。
  expect(read.cache.stats()).toMatchObject({ size: 1, hits: 1, misses: 6 });
});

it('版本变了就重新解析，不同版本不共用同一次解析', async () => {
  let parses = 0;
  let stored = state(4, 'v4');
  let release: (() => void) | null = null;
  const read = createCachedStateReader({
    readStateVersion: async () => ({ version: stored.version, updatedAt: stored.updatedAt }),
    readState: async () => {
      parses += 1;
      const snapshot = stored;
      // 第一次解析卡住，期间版本推进到 5；探到 5 的请求不能复用 4 的那次解析结果。
      if (snapshot.version === 4) await new Promise<void>((resolve) => { release = resolve; });
      return snapshot;
    },
  });

  const pending4 = read();
  await new Promise((resolve) => setTimeout(resolve, 1));
  stored = state(5, 'v5');
  const pending5 = read();
  release?.();
  const [four, five] = await Promise.all([pending4, pending5]);

  expect(parses).toBe(2);
  expect(four.payload.marker).toBe('v4');
  expect(five.payload.marker).toBe('v5');
  expect(read.cache.stats().versions).toEqual([4, 5]);
});

it('读取器调用 readState 不带任何参数（FOR UPDATE 写路径无从经过缓存）', async () => {
  const calls: unknown[][] = [];
  const read = createCachedStateReader({
    readStateVersion: async () => ({ version: 2, updatedAt: null }),
    readState: async (...args: unknown[]) => {
      calls.push(args);
      return state(2, 'v2');
    },
  });
  await read();
  // readState(connection, forUpdate) 的第一个形参是事务连接、第二个是 FOR UPDATE 开关；
  // 缓存读取器一个都不能传，否则缓存里的引用会被写路径当成「事务内最新快照」。
  expect(calls).toEqual([[]]);
});

it('解析失败后下一个请求自己重新发起，不复用已 settle 的 promise', async () => {
  let parses = 0;
  const read = createCachedStateReader({
    readStateVersion: async () => ({ version: 6, updatedAt: null }),
    readState: async () => {
      parses += 1;
      if (parses === 1) throw new Error('boom');
      return state(6, 'v6');
    },
  });
  await expect(read()).rejects.toThrow('boom');
  expect(read.cache.stats().size).toBe(0);
  const recovered = await read();
  expect(parses).toBe(2);
  expect(recovered.payload.marker).toBe('v6');
});

it('写命令之后读入口立刻看到新版本（缓存不拖旧可见性）', async () => {
  const api = await inventoryFixture(18831);
  try {
    const before = (await api.request('/api/state')).body;
    expect(before.payload.feeTypes ?? []).not.toContain('缓存探针费');

    const saved = await api.request(
      '/api/state/feeTypes',
      { items: ['服务费', '缓存探针费'] },
      'PUT',
      { 'if-match': String(before.version) },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);

    // 全量读入口与版本探针都必须立刻反映新版本。
    const after = (await api.request('/api/state')).body;
    expect(after.version).toBe(before.version + 1);
    expect(after.payload.feeTypes).toEqual(['服务费', '缓存探针费']);
    expect((await api.request('/api/state/version')).body.version).toBe(before.version + 1);

    // 连续两次读同一版本：第二次是缓存命中，内容必须与第一次逐字节相同。
    const repeated = (await api.request('/api/state')).body;
    expect(repeated).toEqual(after);
  } finally {
    await api.close();
  }
}, 30000);

it('命令入口写入后，其他读入口同版本即可读到，不出现「写进去了但列表没变」', async () => {
  const api = await inventoryFixture(18832);
  try {
    const account = await api.request('/api/funds/commands', {
      type: 'funds.account.save',
      operationId: 'cache-probe-account',
      version: 1,
      data: {
        name: '缓存探针账户',
        kind: 'cash',
        ownership: 'corporate',
        custodian: 'Company',
        institution: '',
        last4: '',
        currency: 'CNY',
        openingDate: '2026-12-01',
        openingBalanceMinor: 100000,
        enabled: true,
        grants: [],
      },
    });
    expect(account.status, JSON.stringify(account.body)).toBe(200);

    // 命令路径走的是不带缓存的 readState；这里的读入口走缓存。
    // 若缓存把命令的写入挡在外面，这个列表会看不到新账户。
    const accounts = await api.request('/api/funds/accounts');
    expect(accounts.status).toBe(200);
    const names = (accounts.body.accounts ?? accounts.body.items ?? []).map(
      (item: { name?: string }) => item.name,
    );
    expect(names).toContain('缓存探针账户');
  } finally {
    await api.close();
  }
}, 30000);
