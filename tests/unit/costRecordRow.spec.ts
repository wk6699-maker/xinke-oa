import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CostRecordGroup, CostRecordRow } from "../../src/components/ModulePages";
import { calculateFeeSettlement } from "../../src/services/feeSettlement";

describe("cost record cumulative profit", () => {
  it('shows installment balances from the cost payment record', () => {
    const html = renderToStaticMarkup(createElement(CostRecordRow, {
      record: { id: 'fee', docId: 'doc', fee: 1000 },
      cost: { id: 'cost', amount: 100, paymentStatus: 'unpaid', paymentRecords: [{ id: 'payment', costIds: ['cost'], supplier: 'supplier', amount: 50, totalAmount: 50, paymentDate: '2026-11-28', createdAt: '2026-11-28', operatorId: 'user', operatorName: 'user', attachments: [] }] },
      previousCost: 0, index: 0, formatMoney: String,
      canEdit: false, canDelete: false, canCreate: false,
      onEdit: () => {}, onDelete: () => {}, onCreate: () => {},
    }));
    expect(html).toContain('已付 50 · 未付 50');
  });
  it('places the invoice button after edit and before delete', () => {
    const html = renderToStaticMarkup(createElement(CostRecordRow, {
      record: { id: 'fee', docId: 'doc', fee: 100 },
      cost: { id: 'cost', amount: 10 }, previousCost: 0, index: 0,
      showCreate: false, formatMoney: String,
      canEdit: true, canDelete: true, canCreate: false,
      invoiceAction: createElement('button', { type: 'button', title: '发票明细' }, 'invoice'),
      onEdit: () => {}, onDelete: () => {}, onCreate: () => {},
    }));
    const actions = html.slice(html.indexOf('class="record-actions"'));
    expect(actions.indexOf('title="修改成本费用"')).toBeLessThan(actions.indexOf('title="发票明细"'));
    expect(actions.indexOf('title="发票明细"')).toBeLessThan(actions.indexOf('title="删除成本费用"'));
    expect(actions).not.toContain('cost-action-placeholder');
  });
  it('tells the user to delete the posted payment before deleting the cost', () => {
    const render = (paymentRecords?: unknown[]) => renderToStaticMarkup(createElement(CostRecordRow, {
      record: { id: 'fee', docId: 'doc', fee: 100 },
      cost: { id: 'cost', amount: 10, paymentStatus: 'unpaid', paymentRecords: paymentRecords as never },
      previousCost: 0, index: 0, formatMoney: String,
      canEdit: true, canDelete: true, canCreate: false,
      onEdit: () => {}, onDelete: () => {}, onCreate: () => {},
    }));
    const posted = render([{ id: 'p', costIds: ['cost'], supplier: 's', amount: 10, totalAmount: 10, paymentDate: '2026-12-01', createdAt: '2026-12-01', operatorId: 'u', operatorName: 'u', attachments: [], paymentReview: { status: 'verified', version: 0, accountId: 'a', rejectionReason: '' } }]);
    expect(posted).toContain('title="请先删除付款记录"');
    expect(posted).not.toContain('title="删除成本费用"');
    expect(posted).toContain('aria-label="删除doc第1笔成本费用"');
    expect(posted).not.toMatch(/aria-label="删除doc第1笔成本费用"[^>]*disabled=""/);
    const pending = render([{ id: 'p', costIds: ['cost'], supplier: 's', amount: 10, totalAmount: 10, paymentDate: '2026-12-01', createdAt: '2026-12-01', operatorId: 'u', operatorName: 'u', attachments: [], paymentReview: { status: 'pending', version: 1, accountId: 'a', rejectionReason: '' } }]);
    expect(pending).toContain('title="删除成本费用"');
    expect(render()).toContain('title="删除成本费用"');
  });
  it('shows supplier invoice requirements only in individual cost entries', () => {
    const record = { id: 'fee', docId: 'doc', fee: 100 };
    const cost = { id: 'one', amount: 10, invoiceRequirement: { status: 'required' as const, invoiceType: 'vat13Special' } };
    const row = createElement(CostRecordRow, {
      record, cost, previousCost: 0, index: 0, formatMoney: String,
      canEdit: false, canDelete: false, canCreate: false,
      onEdit: () => {}, onDelete: () => {}, onCreate: () => {},
    });
    const renderGroup = (targetCostId?: string) => renderToStaticMarkup(createElement(CostRecordGroup, {
      record, costs: [cost], formatMoney: String, canCreate: false,
      onCreate: () => {}, children: row, targetCostId,
    }));
    expect(renderGroup()).not.toContain('13%专票');
    const expanded = renderGroup(cost.id);
    expect(expanded).toContain('<span class="cost-invoice-requirement">13%专票</span>');
    expect(expanded.match(/13%专票/g)).toHaveLength(1);
  });
  it('shows the fee project name under the document id in the cost summary', () => {
    const renderGroup = (projectName?: string) => renderToStaticMarkup(createElement(CostRecordGroup, {
      record: { id: 'fee', docId: 'doc', projectName, fee: 100 },
      costs: [{ id: 'one', amount: 10 }], formatMoney: String, canCreate: false,
      onCreate: () => {}, children: createElement('div', null, 'child'),
    }));
    const html = renderGroup('演示项目');
    expect(html).toContain('<div><strong>doc</strong><small>演示项目</small><small>共 1 笔成本</small></div>');
    expect(renderGroup()).toContain('<div><strong>doc</strong><small>共 1 笔成本</small></div>');
    expect(renderGroup('')).toContain('<div><strong>doc</strong><small>共 1 笔成本</small></div>');
  });
  it('marks an expanded group so the summary and its child cost rows stand apart', () => {
    const record = { id: 'fee', docId: 'doc', fee: 100 };
    const html = renderToStaticMarkup(createElement(CostRecordGroup, {
      record, costs: [{ id: 'one', amount: 10 }], formatMoney: String, canCreate: false,
      onCreate: () => {}, children: createElement('div', { id: 'cost-record-one' }, 'child'), expanded: true,
    }));
    expect(html).toContain('class="cost-record-group is-expanded"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('id="cost-record-one"');
    const collapsed = renderToStaticMarkup(createElement(CostRecordGroup, {
      record, costs: [{ id: 'one', amount: 10 }], formatMoney: String, canCreate: false,
      onCreate: () => {}, children: createElement('div', { id: 'cost-record-one' }, 'child'), expanded: false,
    }));
    expect(collapsed).not.toContain('is-expanded');
    expect(collapsed).not.toContain('cost-record-one');
  });
  it.each([
    [{ status: 'required' as const, invoiceType: 'vat13Special' }, '13%专票'],
    [{ status: 'required' as const, invoiceType: 'vat6Special' }, '6%专票'],
    [{ status: 'required' as const }, '需要发票'],
    [{ status: 'notRequired' as const }, '不含票'],
    [{ status: 'unknown' as const }, '-'],
    [undefined, '-'],
  ])('displays supplier invoice requirement %j as %s', (invoiceRequirement, label) => {
    const html = renderToStaticMarkup(createElement(CostRecordRow, {
      record: { id: 'fee', docId: 'doc', fee: 100 },
      cost: { id: 'cost', amount: 10, invoiceRequirement },
      previousCost: 0, index: 0, formatMoney: String,
      canEdit: false, canDelete: false, canCreate: false,
      onEdit: () => {}, onDelete: () => {}, onCreate: () => {},
    }));
    expect(html).toContain(`<span class="cost-invoice-requirement">${label}</span>`);
  });

  it("shows a dash for the start time of each added cost entry, while the summary keeps the fee start time", () => {
    const record = { id: 'fee', docId: 'doc', fee: 100, start: '2026-08-28', recordDate: '2026-08-28' };
    const cost = { id: 'cost', amount: 10, createdAt: '2026-12-01T10:00:00' };
    const row = renderToStaticMarkup(createElement(CostRecordRow, {
      record, cost, previousCost: 0, index: 0, formatMoney: String,
      canEdit: false, canDelete: false, canCreate: false,
      onEdit: () => {}, onDelete: () => {}, onCreate: () => {},
    }));
    expect(row).toContain('<span class="cost-start-time">-</span>');
    expect(row).not.toContain('2026-08-28');
    expect(row).toContain('<time dateTime="2026-12-01T10:00:00">2026-12-01</time>');
    const empty = renderToStaticMarkup(createElement(CostRecordRow, {
      record, cost: null, previousCost: 0, index: 0, formatMoney: String,
      canEdit: false, canDelete: false, canCreate: false,
      onEdit: () => {}, onDelete: () => {}, onCreate: () => {},
    }));
    expect(empty).toContain('<span class="cost-start-time">-</span>');
    const group = renderToStaticMarkup(createElement(CostRecordGroup, {
      record, costs: [cost], formatMoney: String, canCreate: false,
      onCreate: () => {}, children: createElement('div', null, 'child'),
    }));
    expect(group).toContain('<span>2026-08-28</span>');
  });

  it("labels a product return as a return reversal while preserving cumulative profit", () => {
    const html = renderToStaticMarkup(createElement(CostRecordRow, {
      record: { id: "record", docId: "202609240005", fee: 100 },
      cost: { id: "return", amount: -20, costType: "商品退货" },
      previousCost: 50, index: 1,
      formatMoney: (value: number) => `money:${value}`,
      canEdit: false, canDelete: false, canCreate: false,
      onEdit: () => {}, onDelete: () => {}, onCreate: () => {},
    }));
    expect(html).toContain("<small>退货冲回</small>");
    expect(html).not.toContain("<small>第 2 笔成本</small>");
    expect(html).toContain("money:70");
  });

  const renderRows = (amounts: number[], fee = 100) => {
    return (amounts.length ? amounts : [null]).map((amount, index) =>
      renderToStaticMarkup(createElement(CostRecordRow, {
        record: { id: "record", docId: "202609240005", fee },
        cost: amount === null ? null : { id: `cost-${index}`, amount },
        previousCost: amounts.slice(0, index).reduce((sum, value) => sum + value, 0),
        index,
        formatMoney: (value: number) => `money:${value}`,
        canEdit: false, canDelete: false, canCreate: false,
        onEdit: () => {}, onDelete: () => {}, onCreate: () => {},
      })),
    ).join("");
  };

  it("restores profit when a returned cost offsets an outgoing cost", () => {
    const html = renderRows([510, -510]);
    expect(html).toContain("money:-410");
    expect(html).not.toContain("money:610");
    expect(html.match(/money:100/g)).toHaveLength(3);
    expect(html.match(/money:510/g)).toHaveLength(1);
    expect(html).toContain("money:-510");
  });

  it("subtracts accumulated costs from the fixed associated fee", () => {
    const html = renderRows([30, 20], 80);
    expect(html).toContain("<small>第 2 笔成本</small>");
    expect(html).toContain("money:50");
    expect(html).not.toContain("money:60");
    expect(html.match(/money:30/g)).toHaveLength(2);
    expect(html.match(/money:80/g)).toHaveLength(2);
    expect(html).not.toContain("money:-20");
  });

  it("shows the full income as profit when there are no costs", () => {
    expect(renderRows([]).match(/money:100/g)).toHaveLength(2);
  });

  it("calculates each row after all preceding costs", () => {
    const html = renderRows([20, 0, 490, -510]);
    const profits = Array.from(html.matchAll(/<strong[^>]*title="[^"]*">money:(-?\d+)/g), (match) => Number(match[1]));
    expect(profits).toEqual([80, 80, -410, 100]);
  });

  it("reconciles fee 20260603001 including the return and subsequent outgoing cost", () => {
    const html = renderRows([1000, 500, 1000, 500, 520, -520, 520], 30000);
    const profits = Array.from(html.matchAll(/<strong[^>]*title="[^"]*">money:(-?\d+)/g), match => Number(match[1]));
    expect(profits).toEqual([29000, 28500, 27500, 27000, 26480, 27000, 26480]);
  });

  it("reconciles the final detail profit with settlement independently for each customer and fee", () => {
    const fees = [
      { clientId: "a", docId: "same", fee: 30000, paid: 0, amounts: [1000, 500, 1000, 500, 520, -520, 520] },
      { clientId: "b", docId: "same", fee: 800, paid: 0, amounts: [100, 200, -50] },
      { clientId: "a", docId: "other", fee: 100, paid: 0, amounts: [120, -10] },
    ];
    const costs = fees.flatMap(fee => fee.amounts.map((amount, index) => ({ clientId: fee.clientId, docId: fee.docId, amount, paymentStatus: index % 2 ? "paid" : "unpaid" })));
    for (const fee of fees) {
      const html = renderRows(fee.amounts, fee.fee);
      const profits = Array.from(html.matchAll(/<strong[^>]*title="[^"]*">money:(-?\d+)/g), match => Number(match[1]));
      expect(profits.at(-1)).toBe(calculateFeeSettlement(fee, [], costs).profit);
    }
  });
});
