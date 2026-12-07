import { expect, it } from 'vitest';
import { inventoryCommand } from '../../server/inventory.mjs';

const request = (type: string) => ({ type, operationId: 'test', data: {} });
const fixture = (permissions: string[]) => ({ users: [{ id: 'u', role: '操作员', permissionGroupId: 'g' }], permissionGroups: [{ id: 'g', permissions: ['inventory', 'inventoryCost', 'supplierPurchaseView', 'supplierReturnView', ...permissions] }] });

it('does not grant supplier payment deletion through payment registration', () => {
  expect(() => inventoryCommand(fixture(['supplierPaymentCreate']), 'u', request('supplierPayment.delete'))).toThrow('FORBIDDEN');
});
it('does not grant supplier payment registration through deletion', () => {
  expect(() => inventoryCommand(fixture(['supplierPaymentDelete']), 'u', request('supplierPayment.add'))).toThrow('FORBIDDEN');
});
it('keeps supplier refunds separate from supplier payments and legacy refund permission', () => {
  expect(() => inventoryCommand(fixture(['supplierPaymentCreate', 'supplierPaymentDelete', 'inventoryRefund']), 'u', request('supplierRefund.save'))).toThrow('FORBIDDEN');
  expect(() => inventoryCommand(fixture(['supplierRefundCreate']), 'u', request('supplierRefund.delete'))).toThrow('FORBIDDEN');
  expect(() => inventoryCommand(fixture(['supplierRefundDelete']), 'u', request('supplierRefund.save'))).toThrow('FORBIDDEN');
});
