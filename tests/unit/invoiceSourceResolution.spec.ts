import { describe, expect, it, vi } from 'vitest';
import { resolveInventoryInvoiceSources } from '../../server/invoice-source-resolution.mjs';
import { validateInvoiceAllocationProposal } from '../../server/invoice-allocation-validation.mjs';

function fixture() {
  const inventory = { products: [{ id: 'product', precision: 2 }], documents: [{ id: 'doc', kind: 'purchase', status: 'confirmed', version: 3, supplierId: 'supplier', clientId: 'client', lines: [{ id: 'line', productId: 'product', amount: 10000, quantity: '2.50', invoiceStatus: 'included' }] }] };
  const allocation = { sourceType: 'purchaseLine', sourceId: 'line', documentId: 'doc', version: 3, amountMinor: 5000, quantityUnits: 1250, quantityPrecision: 3 };
  return { inventory, allocation };
}

describe('库存发票可信来源解析', () => {
  it('只取服务器金额单位及数量，忽略请求伪造字段，输入不变', () => {
    const { inventory, allocation } = fixture();
    const before = structuredClone(inventory);
    const access = vi.fn();
    const result = resolveInventoryInvoiceSources(inventory, [{ ...allocation, expectedMinor: 999999, partyId: 'forged', direction: 'customer' }], access);
    expect(result).toEqual([{ sourceType: 'purchaseLine', sourceId: 'line', documentId: 'doc', direction: 'purchase', partyId: 'supplier', expectedMinor: 10000, version: 3, quantityUnits: 2500, quantityPrecision: 3 }]);
    expect(access.mock.calls.map(call => call[0])).toEqual(['invoiceLedgerView', 'invoiceLedgerCreate', 'inventoryPurchaseView', 'inventoryCost']);
    expect(inventory).toEqual(before);
  });

  it('采购登记数量按千分位精度开放，不受商品精度限制', () => {
    const { inventory, allocation } = fixture();
    inventory.products[0].precision = 0;
    inventory.documents[0].lines[0].quantity = '2';
    const [source] = resolveInventoryInvoiceSources(inventory, [{ ...allocation, quantityUnits: 500, quantityPrecision: 3 }], vi.fn());
    expect(source).toMatchObject({ quantityUnits: 2000, quantityPrecision: 3 });
  });

  it('出库需要客户和售价权限，按客户而非上下游归属', () => {
    const { inventory, allocation } = fixture();
    inventory.documents[0].kind = 'dispatch';
    inventory.documents[0].lines[0].invoiceStatus = 'required';
    const access = vi.fn();
    const [source] = resolveInventoryInvoiceSources(inventory, [{ ...allocation, sourceType: 'dispatchLine' }], access);
    expect(source).toMatchObject({ direction: 'customer', partyId: 'client', quantityUnits: 250, quantityPrecision: 2 });
    expect(access.mock.calls.map(call => call[0])).toContain('clients');
    expect(access.mock.calls.map(call => call[0])).toContain('inventorySalePrice');
  });

  it('缺少任何来源权限立即拒绝', () => {
    const { inventory, allocation } = fixture();
    expect(() => resolveInventoryInvoiceSources(inventory, [allocation])).toThrow('权限校验');
    for (const denied of ['invoiceLedgerView', 'invoiceLedgerCreate', 'inventoryPurchaseView', 'inventoryCost']) {
      expect(() => resolveInventoryInvoiceSources(inventory, [allocation], permission => { if (permission === denied) throw new Error('FORBIDDEN'); })).toThrow('FORBIDDEN');
    }
  });

  it('撤销、错误方向、过期版本、不含票均拒绝，不读取客户端替代数据', () => {
    const changes = [
      (s: ReturnType<typeof fixture>) => { s.inventory.documents[0].status = 'cancelled'; },
      (s: ReturnType<typeof fixture>) => { s.inventory.documents[0].kind = 'dispatch'; },
      (s: ReturnType<typeof fixture>) => { s.allocation.version = 2; },
      (s: ReturnType<typeof fixture>) => { s.inventory.documents[0].lines[0].invoiceStatus = 'excluded'; },
    ];
    for (const change of changes) {
      const state = fixture();
      change(state);
      expect(() => resolveInventoryInvoiceSources(state.inventory, [state.allocation], vi.fn())).toThrow();
    }
  });

  it('缺失和重复单据或行身份不猜配', () => {
    const changes = [
      (s: ReturnType<typeof fixture>) => { s.inventory.documents = []; },
      (s: ReturnType<typeof fixture>) => { s.inventory.documents.push(structuredClone(s.inventory.documents[0])); },
      (s: ReturnType<typeof fixture>) => { s.inventory.documents[0].lines = []; },
      (s: ReturnType<typeof fixture>) => { s.inventory.documents[0].lines.push(structuredClone(s.inventory.documents[0].lines[0])); },
    ];
    for (const change of changes) {
      const state = fixture(); change(state);
      expect(() => resolveInventoryInvoiceSources(state.inventory, [state.allocation], vi.fn())).toThrow();
    }
  });

  it('异常金额、数量、精度和缺失单位保留待核实', () => {
    const changes = [
      (s: ReturnType<typeof fixture>) => { s.inventory.documents[0].lines[0].amount = 1.5; },
      (s: ReturnType<typeof fixture>) => { s.inventory.documents[0].lines[0].quantity = '1.001'; },
      (s: ReturnType<typeof fixture>) => { s.inventory.products[0].precision = 4; },
      (s: ReturnType<typeof fixture>) => { s.inventory.documents[0].supplierId = ''; },
    ];
    for (const change of changes) {
      const state = fixture(); change(state);
      expect(() => resolveInventoryInvoiceSources(state.inventory, [state.allocation], vi.fn())).toThrow();
    }
  });

  it('不接入没有稳定版本的手工费用/成本，不接受空或过多来源', () => {
    const { inventory, allocation } = fixture();
    for (const sourceType of ['fee', 'cost']) expect(() => resolveInventoryInvoiceSources(inventory, [{ ...allocation, sourceType }], vi.fn())).toThrow('缺少可信费用或成本来源');
    expect(() => resolveInventoryInvoiceSources(inventory, [{ ...allocation, sourceType: 'standalone' }], vi.fn())).toThrow('尚未支持');
    expect(() => resolveInventoryInvoiceSources(inventory, [], vi.fn())).toThrow('1至200');
    expect(() => resolveInventoryInvoiceSources(inventory, Array(201).fill(allocation), vi.fn())).toThrow('1至200');
  });

  it('解析后连接多来源预检，伪造金额不能绕过真实业务上限', () => {
    const { inventory, allocation } = fixture();
    const forged = { ...allocation, amountMinor: 10001, expectedMinor: 999999 };
    const sources = resolveInventoryInvoiceSources(inventory, [forged], vi.fn());
    expect(() => validateInvoiceAllocationProposal({ invoices: [], allocations: [] }, { direction: 'purchase', number: 'INV', amountMinor: 10001, allocations: [forged] }, sources, vi.fn())).toThrow('不能超过业务金额');
  });
});
