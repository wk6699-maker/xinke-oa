import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FeeRecordRow } from '../../src/components/ModulePages';
import { useFeeModule } from '../../src/hooks/useFeeModule';

it('shows the project below the document ID and the note before the operator', () => {
  const html = renderToStaticMarkup(<FeeRecordRow
    record={{ id: 'fee', docId: 'DOC-1', fee: 100, projectName: 'Project A', note: 'Note A', operatorName: 'Operator A' }}
    paid={0} formatMoney={String} canEdit canAddPayment canDelete
    onEdit={() => {}} onAddPayment={() => {}} onDelete={() => {}} onNotify={() => {}}
  />);
  expect(html).toContain('<strong>DOC-1</strong><small>Project A</small>');
  expect(html).toContain('<span class="fee-note-cell">Note A</span><span>Operator A</span>');
});

it('销售退货默认收起详情并显示净应收，超收显示待退款而不是负欠款', () => {
  const html = renderToStaticMarkup(<FeeRecordRow
    record={{ id: 'fee', fee: 70, originalFee: 100, customerReturns: [{ id: 'return', date: '2026-11-03', amount: 30, reducesFee: true, note: '' }] }}
    paid={100} formatMoney={value => Number(value).toFixed(2)}
    onEdit={() => {}} onAddPayment={() => {}} onDelete={() => {}} onNotify={() => {}}
  />);
  expect(html).not.toContain('fee-return-summary');
  expect(html).toContain('70.00');
  expect(html).toContain('100.00');
  expect(html).toContain('title="退货后应收"');
  expect(html).toContain('待退款');
  expect(html).toContain('30.00');
  expect(html).not.toContain('-30.00');
  expect(html).toContain('aria-label="展开退货记录"');
  expect(html).toContain('aria-expanded="false"');
});

it('撤销的销售费用显示撤销状态并禁止继续操作', () => {
  const html = renderToStaticMarkup(<FeeRecordRow
    record={{ id: 'fee', fee: 0, reversed: true }} paid={0} formatMoney={String}
    canEdit canAddPayment canDelete onEdit={() => {}} onAddPayment={() => {}}
    onDelete={() => {}} onNotify={() => {}}
  />);
  expect(html).toContain('已撤销');
  expect((html.match(/disabled=""/g) || []).length).toBe(3);
});

it('客户费用列表与汇总排除撤销记录，保留正常零金额单据', () => {
  const base = { clientId: 'client', docId: 'doc', start: '', end: '', recordDate: '', fee: 0, paid: 0, paymentDate: '', method: '', feeType: '', note: '' };
  function Preview() {
    const { entries, filtered } = useFeeModule([
      { ...base, id: 'active' },
      { ...base, id: 'reversed', reversed: true },
    ], [], 'client');
    return <span>{entries.map(item => item.id).join(',')}|{filtered.length}</span>;
  }
  expect(renderToStaticMarkup(<Preview />)).toBe('<span>active|1</span>');
});
