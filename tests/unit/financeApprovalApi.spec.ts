import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

describe('审批接口持久化和附件校验', () => {
  let api: Awaited<ReturnType<typeof inventoryFixture>>;
  beforeAll(async () => { api = await inventoryFixture(18841); }, 20000);
  afterAll(async () => { await api?.close(); });
  it('申请刷新后仍存在、不提前入账，拒绝不存在的附件', async () => {
    expect((await api.request('/api/finance-approvals')).body.enabled).toBe(false);
    const product = (await api.command({ type: 'product.save', data: { name: '审批商品', unit: '台' } })).body.result;
    const supplier = (await api.request('/api/inventory')).body.suppliers[0];
    const draft = (await api.command({ type: 'document.save', data: { kind: 'purchase', date: '2026-11-15', supplierId: supplier.id, lines: [{ productId: product.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] } })).body.result;
    const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.id, version: draft.version } });
    expect(confirmed.status).toBe(200);
    expect((await api.command({ type: 'approval.enable', data: {} })).status).toBe(200);
    const data = { id: draft.id, version: confirmed.body.result.version, amount: '30', date: '2026-11-15', method: '转账', attachments: [{ id: 'missing-1234.png', name: 'missing.png', url: '/uploads/missing-1234.png' }] };
    expect((await api.command({ type: 'supplierPayment.add', data })).status).toBe(400);
    expect((await api.request('/api/finance-approvals')).body.requests).toHaveLength(0);
    const uploaded = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
    expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
    const submitted = await api.command({ type: 'supplierPayment.add', data: { ...data, attachments: [uploaded.body.attachment] } });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(submitted.body.approvalRequested).toBe(true);
    const refreshed = await api.request('/api/finance-approvals');
    expect(refreshed.body.requests).toHaveLength(1);
    expect(refreshed.body.requests[0].status).toBe('review');
    expect((await api.request('/api/inventory')).body.documents.find(item => item.id === draft.id).supplierPaidAmount || 0).toBe(0);
    const blocked = await api.command({ type: 'approval.disable', data: {} });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toContain('未完成');
    const item = refreshed.body.requests[0];
    expect((await api.command({ type: 'approval.cancel', data: { id: item.id, version: item.version } })).status).toBe(200);
    expect((await api.command({ type: 'approval.disable', data: {} })).status).toBe(200);
    const disabled = (await api.request('/api/finance-approvals')).body;
    expect(disabled.enabled).toBe(false);
    expect(disabled.requests).toHaveLength(1);
    expect(disabled.requests[0].status).toBe('cancelled');
  });
});
