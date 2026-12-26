import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FeeRecordTableHeader } from '../../src/components/ModulePages';
import { useCostModule } from '../../src/hooks/useCostModule';
import { useFeeModule } from '../../src/hooks/useFeeModule';
import { recordStartKey, sortRecordsByStart } from '../../src/services/recordStartSort';
import type { RecordItem } from '../../src/types/domain';

const base = { clientId: 'client', end: '', fee: 0, paid: 0, paymentDate: '', method: '', feeType: '', note: '' };
const record = (id: string, date: string): RecordItem => ({ ...base, id, docId: id, start: date, recordDate: date });

it('按开始时间由近到远，同日保持原顺序，没有开始时间的排在最后', () => {
  const rows = [record('a', '2026-11-15'), record('b', '2026-12-10'), record('c', '2026-09-05'), record('d', '2026-11-15'), record('e', '')];
  expect(sortRecordsByStart(rows).map(row => row.id)).toEqual(['b', 'a', 'd', 'c', 'e']);
  expect(sortRecordsByStart(rows, false).map(row => row.id)).toEqual(['c', 'a', 'd', 'b', 'e']);
  expect(rows.map(row => row.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
});

it('旧数据只有 start、新数据只有 recordDate 时都能取到开始时间', () => {
  expect(recordStartKey({ start: '2026-08-28' })).toBe('2026-08-28');
  expect(recordStartKey({ start: '2026-08-28', recordDate: '2026-12-10' })).toBe('2026-12-10');
  expect(recordStartKey({})).toBe('');
});

it('费用明细默认由近到远，可切换正序，过滤后仍保持排序', () => {
  function Preview({ descending }: { descending?: boolean }) {
    const { filtered } = useFeeModule([record('old', '2026-09-05'), record('new', '2026-12-10'), record('mid', '2026-11-15')], [], 'client', '', descending);
    return <span>{filtered.map(item => item.id).join(',')}</span>;
  }
  expect(renderToStaticMarkup(<Preview />)).toBe('<span>new,mid,old</span>');
  expect(renderToStaticMarkup(<Preview descending={false} />)).toBe('<span>old,mid,new</span>');
});

it('成本明细的费用单据按开始时间排序，切换方向后顺序相反', () => {
  function Preview({ descending }: { descending?: boolean }) {
    const { selectedRecords } = useCostModule([], [record('old', '2026-09-05'), record('new', '2026-12-10'), record('mid', '2026-11-15')], 'client', '', descending);
    return <span>{selectedRecords.map(item => item.id).join(',')}</span>;
  }
  expect(renderToStaticMarkup(<Preview />)).toBe('<span>new,mid,old</span>');
  expect(renderToStaticMarkup(<Preview descending={false} />)).toBe('<span>old,mid,new</span>');
});

it('费用明细表头只有传入切换回调时「开始时间」才是按钮并显示当前方向', () => {
  const plain = renderToStaticMarkup(<FeeRecordTableHeader />);
  expect(plain).toContain('<span>开始时间</span>');
  expect(plain).not.toContain('table-sort-button');
  const desc = renderToStaticMarkup(<FeeRecordTableHeader startDescending onToggleStartSort={() => {}} />);
  expect(desc).toContain('type="button"');
  expect(desc).toContain('开始时间 ↓');
  expect(desc).toContain('title="切换为正序"');
  const asc = renderToStaticMarkup(<FeeRecordTableHeader startDescending={false} onToggleStartSort={() => {}} />);
  expect(asc).toContain('开始时间 ↑');
  expect(asc).toContain('title="切换为倒序"');
});

it('成本明细表头在「操作员」与「添加时间」之间显示开始时间，并可切换方向', async () => {
  const { default: CustomerCostTab } = await import('../../src/components/CustomerCostTab');
  const noop = () => {};
  const props = {
    canViewCost: true, canViewInfo: true, onTabChange: noop, canManageCostReimbursers: true, onOpenReimburserManager: noop,
    canManageCostSuppliers: true, onOpenSupplierManager: noop, canManageCostTypes: true, onOpenCostTypeManager: noop,
    canCreateCost: true, onCreateCost: noop, records: [], costItems: [], costRecordSelection: '', onCostRecordSelectionChange: noop,
    onClearCostFilter: noop, pageEntries: null, rows: [], page: 1, pageSize: 20, pageCount: 0, onPageChange: noop, onPageSizeChange: noop,
  };
  const html = renderToStaticMarkup(<CustomerCostTab {...props} onToggleStartSort={noop} />);
  const header = html.slice(html.indexOf('record-grid cost-grid record-grid-head'), html.indexOf('</div>', html.indexOf('record-grid cost-grid record-grid-head')));
  expect(header).toContain('开始时间 ↓');
  expect(header.indexOf('操作员')).toBeLessThan(header.indexOf('开始时间'));
  expect(header.indexOf('开始时间')).toBeLessThan(header.indexOf('添加时间'));
  expect(renderToStaticMarkup(<CustomerCostTab {...props} startDescending={false} onToggleStartSort={noop} />)).toContain('开始时间 ↑');
});
