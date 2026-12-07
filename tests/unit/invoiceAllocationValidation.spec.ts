import { describe, expect, it, vi } from 'vitest';
import { validateInvoiceAllocationProposal } from '../../server/invoice-allocation-validation.mjs';

function fixture() {
  const sources = ['one', 'two'].map(sourceId => ({ sourceType: 'purchaseLine', sourceId, documentId: 'doc', direction: 'purchase', partyId: 'supplier', expectedMinor: 10000, version: 2, quantityUnits: 10, quantityPrecision: 0 }));
  const proposal = { direction: 'purchase', number: ' INV-1 ', amountMinor: 15000, allocations: sources.map(source => ({ sourceType: source.sourceType, sourceId: source.sourceId, documentId: source.documentId, version: source.version, amountMinor: 7500, quantityUnits: 5, quantityPrecision: 0 })) };
  const model = { invoices: [], allocations: [] };
  return { sources, proposal, model };
}

describe('多业务发票分配提交预检（不写库）', () => {
  it('一票两行金额守恒、逐项授权，不改变输入或虚构主票记录', () => {
    const state = fixture();
    const before = structuredClone(state);
    const access = vi.fn();
    expect(validateInvoiceAllocationProposal(state.model, state.proposal, state.sources, access)).toEqual({ number: 'INV-1', partyId: 'supplier', amountMinor: 15000, sourceCount: 2 });
    expect(access).toHaveBeenCalledTimes(2);
    expect(state).toEqual(before);
  });

  it('禁止分配合计少于或多于主票', () => {
    for (const amount of [14999, 15001]) {
      const { model, proposal, sources } = fixture();
      proposal.amountMinor = amount;
      expect(() => validateInvoiceAllocationProposal(model, proposal, sources, vi.fn())).toThrow('合计必须等于');
    }
  });

  it('禁止跨单位、方向错误、来源缺失、重复来源及过期版本', () => {
    const cases = [
      (s: ReturnType<typeof fixture>) => { s.sources[1].partyId = 'other'; },
      (s: ReturnType<typeof fixture>) => { s.sources[1].direction = 'customer'; },
      (s: ReturnType<typeof fixture>) => { s.sources.pop(); },
      (s: ReturnType<typeof fixture>) => { s.proposal.allocations[1] = { ...s.proposal.allocations[0] }; },
      (s: ReturnType<typeof fixture>) => { s.proposal.allocations[1].version = 1; },
    ];
    for (const change of cases) {
      const state = fixture();
      change(state);
      expect(() => validateInvoiceAllocationProposal(state.model, state.proposal, state.sources, vi.fn())).toThrow();
    }
  });

  it('缺少授权器或任一来源无权时拒绝', () => {
    const { model, proposal, sources } = fixture();
    expect(() => validateInvoiceAllocationProposal(model, proposal, sources)).toThrow('权限校验');
    expect(() => validateInvoiceAllocationProposal(model, proposal, sources, source => {
      if (source.sourceId === 'two') throw new Error('无来源权限');
    })).toThrow('无来源权限');
  });

  it('有效号码去空格全局防重，作废号码可复用', () => {
    const { proposal, sources } = fixture();
    const invoice = { id: 'old', number: 'INV-1', amountMinor: 100, status: 'active' };
    expect(() => validateInvoiceAllocationProposal({ invoices: [invoice], allocations: [] }, proposal, sources, vi.fn())).toThrow('号码已登记');
    expect(() => validateInvoiceAllocationProposal({ invoices: [{ ...invoice, status: 'voided' }], allocations: [] }, proposal, sources, vi.fn())).not.toThrow();
  });

  it('历史有效分配计入上限，作废分配不占用', () => {
    const { proposal, sources } = fixture();
    const invoice = { id: 'old', number: 'old', amountMinor: 3000, status: 'active' };
    const allocation = { ...proposal.allocations[0], id: 'allocation', invoiceId: 'old', amountMinor: 3000, quantityUnits: 1 };
    expect(() => validateInvoiceAllocationProposal({ invoices: [invoice], allocations: [allocation] }, proposal, sources, vi.fn())).toThrow('不能超过业务金额');
    expect(() => validateInvoiceAllocationProposal({ invoices: [{ ...invoice, status: 'voided' }], allocations: [allocation] }, proposal, sources, vi.fn())).not.toThrow();
  });

  it('数量超额、缺失历史数量和精度不一致均拒绝', () => {
    const { proposal, sources } = fixture();
    const invoice = { id: 'old', number: 'old', amountMinor: 100, status: 'active' };
    const allocation = { ...proposal.allocations[0], id: 'allocation', invoiceId: 'old', amountMinor: 100, quantityUnits: 6 };
    expect(() => validateInvoiceAllocationProposal({ invoices: [invoice], allocations: [allocation] }, proposal, sources, vi.fn())).toThrow('不能超过业务数量');
    expect(() => validateInvoiceAllocationProposal({ invoices: [invoice], allocations: [{ ...allocation, quantityUnits: undefined }] }, proposal, sources, vi.fn())).toThrow('历史发票数量待核实');
    proposal.allocations[0].quantityPrecision = 3;
    expect(() => validateInvoiceAllocationProposal({ invoices: [], allocations: [] }, proposal, sources, vi.fn())).toThrow('精度不正确');
  });

  it('不接受不安全整数、负金额或独立票混合业务分配', () => {
    for (const amount of [Number.MAX_SAFE_INTEGER + 1, -1, 0, 1.5]) {
      const { model, proposal, sources } = fixture();
      proposal.amountMinor = amount;
      expect(() => validateInvoiceAllocationProposal(model, proposal, sources, vi.fn())).toThrow('金额不正确');
    }
    const { model, proposal, sources } = fixture();
    expect(() => validateInvoiceAllocationProposal(model, { ...proposal, standalone: true }, sources, vi.fn())).toThrow('独立发票');
  });

  it('历史孤儿分配和重复身份不被静默忽略', () => {
    const { proposal, sources } = fixture();
    expect(() => validateInvoiceAllocationProposal({ invoices: [], allocations: [{ id: 'orphan', invoiceId: 'missing', amountMinor: 1 }] }, proposal, sources, vi.fn())).toThrow('历史发票分配异常');
  });

  it('费用/成本只分配金额，不强制商品数量', () => {
    const sources = [{ sourceType: 'cost', sourceId: 'cost', direction: 'purchase', partyId: 'supplier', expectedMinor: 100, version: 1 }];
    const proposal = { direction: 'purchase', number: 'service', amountMinor: 100, allocations: [{ sourceType: 'cost', sourceId: 'cost', version: 1, amountMinor: 100 }] };
    expect(validateInvoiceAllocationProposal({ invoices: [], allocations: [] }, proposal, sources, vi.fn()).sourceCount).toBe(1);
    expect(() => validateInvoiceAllocationProposal({ invoices: [], allocations: [] }, { ...proposal, allocations: [{ ...proposal.allocations[0], quantityUnits: 1 }] }, sources, vi.fn())).toThrow('不能虚构');
  });

  it('安全整数边界按整数分精确累计，不允许舍入掩盖一分差额', () => {
    const { model, proposal, sources } = fixture();
    const maximum = Number.MAX_SAFE_INTEGER;
    proposal.amountMinor = maximum;
    sources.forEach(source => { source.expectedMinor = maximum; });
    proposal.allocations[0].amountMinor = maximum - 1;
    proposal.allocations[1].amountMinor = 1;
    expect(() => validateInvoiceAllocationProposal(model, proposal, sources, vi.fn())).not.toThrow();
    proposal.allocations[1].amountMinor = 2;
    expect(() => validateInvoiceAllocationProposal(model, proposal, sources, vi.fn())).toThrow('合计必须等于');
  });

  it('历史未知状态不能被当作作废而释放额度', () => {
    const { proposal, sources } = fixture();
    const model = { invoices: [{ id: 'old', number: 'old', amountMinor: 100, status: 'unknown' }], allocations: [] };
    expect(() => validateInvoiceAllocationProposal(model, proposal, sources, vi.fn())).toThrow('历史发票状态异常');
  });
});
