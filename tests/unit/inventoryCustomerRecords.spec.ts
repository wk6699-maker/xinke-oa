import { expect, it } from 'vitest';
import { syncInventoryCustomerRecords } from '../../server/inventory-customer-records.mjs';

it('商品销售费用显示出库票种，状态更新后重新读取且不改写独立费用要求', () => {
  const payload = {
    inventory: { documents: [{ id: 'sale', kind: 'dispatch', mode: 'sale', feeDocId: 'fee', lines: [{ invoiceStatus: 'vat3Special' }] }] },
    records: [{ sourceId: 'sale', docId: 'fee', fee: 100, invoiceRequirement: { status: 'unknown' } }],
  };
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0]).toMatchObject({ inventoryInvoiceRequired: true, invoiceRequirementLabel: '3%专票', invoiceRequirement: { status: 'unknown' } });
  payload.inventory.documents[0].lines[0].invoiceStatus = 'notRequired';
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0]).toMatchObject({ inventoryInvoiceRequired: false, invoiceRequirementLabel: '不需要发票' });
  payload.inventory.documents[0].lines[0].invoiceStatus = 'unknown';
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0]).toMatchObject({ inventoryInvoiceRequired: false, invoiceRequirementLabel: '请选择' });
});

it('退货货值800、累计收款600时应退款600，分批退款后保持总额', () => {
  const payload = {
    inventory: { documents: [
      { id: 'sale', kind: 'dispatch', mode: 'sale' },
      { id: 'return', kind: 'customerReturn', status: 'confirmed', sourceId: 'sale', clientId: 'client', feeDocId: 'fee', date: '2026-11-07', lines: [{ amount: 80000 }] },
    ], refunds: [] as { sourceId: string; clientId: string; docId: string; amount: number }[] },
    records: [{ clientId: 'client', docId: 'fee', fee: 0, paid: 600 }],
    payments: [] as { clientId: string; docId: string; amount: number }[],
  };
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0]).toMatchObject({ fee: 0, customerReturns: [{ amount: 800, refundAmount: 600 }] });
  payload.inventory.refunds.push({ sourceId: 'return', clientId: 'client', docId: 'fee', amount: 200 });
  payload.payments.push({ clientId: 'client', docId: 'fee', amount: -200 });
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0]).toMatchObject({ customerReturns: [{ amount: 800, refundAmount: 600 }] });
});

it('多张退货单分配实收款不重复统计，无收款时应退款为零', () => {
  const payload = {
    inventory: { documents: [
      { id: 'sale', kind: 'dispatch', mode: 'sale' },
      ...['first', 'second'].map(id => ({ id, kind: 'customerReturn', status: 'confirmed', sourceId: 'sale', clientId: 'client', feeDocId: 'fee', date: '2026-11-07', lines: [{ amount: 40000 }] })),
    ] },
    records: [{ clientId: 'client', docId: 'fee', fee: 0, paid: 600 }],
  };
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0]).toMatchObject({ customerReturns: [{ refundAmount: 400 }, { refundAmount: 200 }] });
  payload.records[0].paid = 0;
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0]).toMatchObject({ customerReturns: [{ refundAmount: 0 }, { refundAmount: 0 }] });
});

it('按未支付商品的最早日期同步预计收款时间，忽略已支付商品的旧日期', () => {
  const payload = {
    inventory: { documents: [{ id: 'sale', kind: 'dispatch', mode: 'sale', feeDocId: 'fee', date: '2026-11-07', lines: [
      { paymentStatus: 'paid', expectedPaymentDate: '2026-11-08' },
      { paymentStatus: 'unpaid', expectedPaymentDate: '2026-11-20' },
      { paymentStatus: 'unpaid', expectedPaymentDate: '2026-11-15' },
    ] }] },
    records: [{ sourceId: 'sale', docId: 'fee', clientId: 'client', fee: 300, paid: 0, paymentDate: '' }],
  };
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0].paymentDate).toBe('2026-11-15');
});

it('仅汇总已确认客户退货到对应客户费用单，保留原费用且可重复投影', () => {
  const payload = {
    users: [{ id: 'operator', name: '退货人员' }],
    inventory: { documents: [
      { id: 'sale', kind: 'dispatch', mode: 'sale' },
      { id: 'linked', kind: 'dispatch', mode: 'linked' },
      ...[
        { id: 'return', sourceId: 'sale', lines: [{ amount: 1000 }, { amount: 2000 }] },
        { id: 'linked-return', sourceId: 'linked', feeDocId: 'linked-fee', lines: [{ amount: 500 }] },
        { id: 'draft', sourceId: 'sale', status: 'draft' },
        { id: 'supplier', sourceId: 'sale', kind: 'supplierReturn' },
      ].map(item => ({ kind: 'customerReturn', status: 'confirmed', clientId: 'client', feeDocId: 'fee', confirmedBy: 'operator', date: '2026-11-03', ...item })),
    ] },
    records: [{ clientId: 'client', docId: 'fee', fee: 70 }, { clientId: 'other', docId: 'fee', fee: 90 }, { clientId: 'client', docId: 'linked-fee', fee: 100 }],
  };
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0]).toMatchObject({ fee: 70, customerReturns: [{ id: 'return', amount: 30, reducesFee: true, operatorName: '退货人员' }] });
  expect(payload.records[1]).not.toHaveProperty('customerReturns');
  expect(payload.records[2]).toMatchObject({ fee: 100, customerReturns: [{ id: 'linked-return', amount: 5, reducesFee: false }] });
  const before = structuredClone(payload);
  syncInventoryCustomerRecords(payload);
  expect(payload).toEqual(before);
});

it('已有出库账目补齐支付信息、日期和确认操作员，不重复生成收款', () => {
  const payload = {
    users: [{ id: 'user', name: '确认人员' }],
    inventory: { documents: [{ id: 'sale', kind: 'dispatch', mode: 'sale', feeDocId: 'fee', confirmedBy: 'user', confirmedAt: '2026-11-03T00:00:00Z', date: '2026-11-03', lines: [] }] },
    records: [{ id: 'fee', docId: 'fee', clientId: 'client', sourceId: 'sale', fee: 150, paid: 0, method: '', paymentDate: '' }],
    payments: [{ id: 'payment', docId: 'fee', clientId: 'client', sourceId: 'sale', amount: 150, method: '微信支付' }],
    costs: [{ id: 'cost', sourceId: 'sale', amount: 20 }],
  };
  syncInventoryCustomerRecords(payload);
  expect(payload.records[0]).toMatchObject({ method: '微信支付', paymentDate: '2026-11-03', operatorName: '确认人员' });
  expect(payload.payments).toHaveLength(1);
  expect(payload.payments[0]).toMatchObject({ operatorName: '确认人员' });
  expect(payload.costs[0]).toMatchObject({ operatorName: '确认人员' });
  const before = structuredClone(payload);
  syncInventoryCustomerRecords(payload);
  expect(payload).toEqual(before);
});

it('保留手动设置的日期和操作员，关联出库不修改原费用单', () => {
  const payload = {
    inventory: { documents: [{ id: 'sale', kind: 'dispatch', mode: 'sale', feeDocId: 'fee', expectedPaymentDate: '2026-11-10' }, { id: 'linked', kind: 'dispatch', mode: 'linked', feeDocId: 'original' }] },
    records: [{ docId: 'fee', sourceId: 'sale', method: '现金', paymentDate: '2026-11-20', operatorId: 'editor' }, { docId: 'original', method: '', paymentDate: '' }],
  };
  const before = structuredClone(payload);
  syncInventoryCustomerRecords(payload);
  expect(payload).toEqual(before);
});
