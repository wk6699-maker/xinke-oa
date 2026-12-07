import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('atomically corrects standalone invoices with concurrent exact retries over HTTP', async () => {
  const api = await inventoryFixture(18969);
  try {
    const added = await api.command({ type: 'invoice.add', data: {
      standalone: true, kind: 'purchase', invoiceType: 'vat3Special',
      partyName: 'Isolated supplier', productName: 'Service', date: '2026-11-23',
      number: 'HTTP-ORIGINAL', note: 'Original evidence', quantity: '1', amount: '100',
    } });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    const input = { type: 'invoice.correctLegacy', operationId: 'legacy-http-correction', data: {
      entryId: added.body.result.id, entryVersion: 1, reason: 'Correct entry error',
      date: '2026-11-22', number: 'HTTP-CORRECTED', note: 'Corrected evidence', quantity: '2', amount: '120',
    } };
    const before = (await api.request('/api/inventory')).body;
    await api.withWriteFailure(async () => {
      expect((await api.command(input)).status).not.toBe(200);
      expect((await api.request('/api/inventory')).body).toEqual(before);
    });
    const results = await Promise.all([api.command(input), api.command(input)]);
    for (const result of results) expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(results.filter(result => result.body.replay)).toHaveLength(1);
    const after = (await api.request('/api/inventory')).body;
    expect(after.invoiceEntries).toHaveLength(1);
    expect(after.invoiceEntries[0]).toMatchObject({ id: added.body.result.id, version: 2, amount: 120, number: 'HTTP-CORRECTED' });
    expect(after.invoiceHistory.filter((event: { type: string }) => event.type === 'invoice.correctLegacy')).toHaveLength(1);
    expect((await api.command({ ...input, data: { ...input.data, amount: '121' } })).status).not.toBe(200);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    expect(login.status).toBe(200);
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/inventory/commands', input, 'POST', { cookie })).status).toBe(403);
    expect((await api.request('/api/inventory')).body).toEqual(after);
  } finally { await api.close(); }
}, 30000);
