import { expect, it } from 'vitest';
import { inventoryCommand, inventoryView } from '../../server/inventory.mjs';

it('uses the authenticated operator and preserves the original creator through edits and cancellation', () => {
  const users = [{ id: 'creator', name: '创建人员', role: '管理员', password: 'private' }, { id: 'editor', name: '操作人员', role: '管理员', email: 'private' }];
  let payload = { users };
  const run = (userId: string, type: string, data: object) => {
    const saved = inventoryCommand(payload, userId, { type, data, operationId: crypto.randomUUID() });
    payload = saved.payload;
    return saved.result;
  };
  const product = run('creator', 'product.save', { name: '操作员验收', unit: '台' });
  expect(product).toMatchObject({ createdBy: 'creator', updatedBy: 'creator' });
  const editedProduct = run('editor', 'product.save', { ...product, createdBy: 'spoof', updatedBy: 'spoof' });
  expect(editedProduct).toMatchObject({ createdBy: 'creator', updatedBy: 'editor', version: 2 });
  expect(inventoryView(payload, 'editor').products[0]).toMatchObject({ createdBy: 'creator', updatedBy: 'editor' });
  const draft = run('creator', 'document.save', { kind: 'opening', date: '2026-10-16', lines: [{ productId: product.id, quantity: '1', unitPrice: '10' }], createdBy: 'spoof', updatedBy: 'spoof' });
  expect(draft).toMatchObject({ createdBy: 'creator', updatedBy: 'creator' });
  const edited = run('editor', 'document.save', { ...draft, note: '修改', createdBy: 'spoof', updatedBy: 'spoof' });
  expect(edited).toMatchObject({ createdBy: 'creator', updatedBy: 'editor', version: 2 });
  const cancelled = run('editor', 'document.cancel', { id: edited.id, version: edited.version });
  expect(cancelled).toMatchObject({ createdBy: 'creator', updatedBy: 'editor', status: 'cancelled' });
  const view = inventoryView(payload, 'editor');
  expect(view.operators).toEqual([{ id: 'creator', name: '创建人员' }, { id: 'editor', name: '操作人员' }]);
  expect(view.operators.every(item => Object.keys(item).sort().join(',') === 'id,name')).toBe(true);
});

it('resolves stopped users and retains deleted user identifiers without exposing account data', () => {
  const payload = { users: [{ id: 'admin', name: '管理员', role: '管理员' }, { id: 'stopped', name: '停用人员', status: '停用', password: 'private' }], inventory: { products: [], balances: [], documents: [{ createdBy: 'stopped', confirmedBy: 'deleted' }], movements: [{ userId: 'deleted' }], refunds: [{ createdBy: 'stopped' }] } };
  expect(inventoryView(payload, 'admin').operators).toEqual([{ id: 'stopped', name: '停用人员' }, { id: 'deleted', name: 'deleted' }]);
});
