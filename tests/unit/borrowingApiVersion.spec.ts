import { expect, it } from 'vitest';
import { fetchBorrowingOptions, fetchBorrowingRecords } from '../../src/services/borrowingApi';

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

it('fetchBorrowingRecords 保留服务端资金版本，供保存命令做乐观锁校验', async () => {
  const apiFetch = async () => jsonResponse({ records: [], borrowers: [], accounts: [], today: '2026-11-30', version: 7 });

  await expect(fetchBorrowingRecords(apiFetch)).resolves.toMatchObject({ version: 7 });
});

it('fetchBorrowingOptions 保留服务端资金版本', async () => {
  const apiFetch = async () => jsonResponse({ borrowers: [], accounts: [], today: '2026-11-30', version: 9 });

  await expect(fetchBorrowingOptions(apiFetch)).resolves.toMatchObject({ version: 9 });
});
