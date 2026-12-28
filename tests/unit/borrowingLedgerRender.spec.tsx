import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import BorrowingLedger from '../../src/components/BorrowingLedger';
import { borrowingSummary, emptyBorrowingFilters } from '../../src/services/borrowingQuery';
import type { BorrowingAccount, Borrower, BorrowingRecord } from '../../src/services/borrowingApi';

const borrowers: Borrower[] = [{ id: 'b1', name: '张三', phone: '', cardNumber: '1234', status: '启用' }];
const accounts: BorrowingAccount[] = [{ id: 'a1', name: '基本户', kind: '银行', enabled: true, openingDate: '2026-01-01' }];
const records: BorrowingRecord[] = [
  {
    id: 'r1', version: 1, type: '借出', borrowerId: 'b1', amountMinor: 380000, accountId: 'a1',
    occurredOn: '2026-11-20', externalDocNumber: 'JD-1', note: '临时周转',
    attachments: [{ id: 'f1', name: '凭证.pdf', url: '/uploads/f1.pdf' }], status: 'verified', recordNumber: 'JK-20261120-00001',
  },
];

const noop = () => {};
const baseProps = {
  borrowers,
  accounts,
  filters: emptyBorrowingFilters,
  sortKey: 'occurredOn' as const,
  direction: 'desc' as const,
  pageSize: 20 as const,
  onFilters: noop,
  onPageSize: noop,
  onPage: noop,
  onSort: noop,
  onExport: noop,
  onRegister: noop,
  onEdit: noop,
  onDelete: noop,
  canDelete: false,
  tab: 'records' as const,
  borrowersPanel: null,
  onTab: noop,
  onAddBorrower: noop,
};

it('renders the fixed column order, summary and pending hint', () => {
  const html = renderToStaticMarkup(
    <BorrowingLedger
      {...baseProps}
      records={records}
      totalCount={1}
      page={1}
      pageCount={1}
      summary={{ ...borrowingSummary(records), pendingCount: 2 }}
      canEdit
    />,
  );
  const columns = ['单据号', '类型', '借款人', '金额（元）', '资金账户', '发生日期', '入账状态', '备注'];
  const positions = columns.map(label => html.indexOf(`>${label}<`));
  expect(positions.every((position, index) => position > -1 && (index === 0 || position > positions[index - 1]))).toBe(true);
  expect(html).toContain('借出未收回');
  expect(html).toContain('3800.00 元');
  expect(html).toContain('有 2 笔记录待补录');
  expect(html).toContain('张三');
  expect(html).toContain('JK-20261120-00001');
  expect(html).toContain('登记记录');
});

it('keeps date inputs inside the filter popover and orders the top row', () => {
  const html = renderToStaticMarkup(
    <BorrowingLedger
      {...baseProps}
      records={records}
      totalCount={1}
      page={1}
      pageCount={1}
      summary={borrowingSummary(records)}
      canEdit
    />,
  );
  const labels = ['筛选', '关键字', '入账状态', '导出'];
  const positions = labels.map(label => html.indexOf(label));
  expect(positions.every((position, index) => position > -1 && (index === 0 || position > positions[index - 1]))).toBe(true);
  expect(html).not.toContain('开始日期');
  expect(html).not.toContain('结束日期');
  const summaryAt = html.indexOf('借出未收回');
  expect(summaryAt).toBeGreaterThan(html.indexOf('入账状态'));
  expect(summaryAt).toBeLessThan(html.indexOf('金额（元）'));
});

it('shows an empty state with the viewer hint when nothing matches', () => {
  const html = renderToStaticMarkup(
    <BorrowingLedger
      {...baseProps}
      records={[]}
      totalCount={0}
      page={1}
      pageCount={1}
      summary={borrowingSummary([])}
      canEdit={false}
      loading={false}
    />,
  );
  expect(html).toContain('暂无借款记录');
  expect(html).toContain('只有查看权限');
  expect(html).not.toContain('<button type="button" class="btn btn-primary"');
  expect(html).not.toContain('登记记录');
  expect(html).not.toContain('添加借还人');
});

it('renders both tabs and keeps the summary on the records tab only', () => {
  const html = renderToStaticMarkup(
    <BorrowingLedger
      {...baseProps}
      records={records}
      totalCount={1}
      page={1}
      pageCount={1}
      summary={borrowingSummary(records)}
      canEdit
    />,
  );
  expect(html).toContain('借款还款记录');
  expect(html).toContain('借还人管理');
  expect(html).toContain('aria-label="借款还款管理页签"');
  expect(html).toContain('借出未收回');
  expect(html).toContain('登记记录');
  expect(html).not.toContain('添加借还人');
  expect(html).not.toContain('借还人名册占位');
});

it('swaps the records body for the borrower panel and hides the summary on the roster tab', () => {
  const html = renderToStaticMarkup(
    <BorrowingLedger
      {...baseProps}
      tab="borrowers"
      borrowersPanel={<div>借还人名册占位</div>}
      records={records}
      totalCount={1}
      page={1}
      pageCount={1}
      summary={borrowingSummary(records)}
      canEdit
    />,
  );
  expect(html).toContain('借还人名册占位');
  expect(html).toContain('> 借还人</button>');
  expect(html).not.toContain('> 登记记录</button>');
  expect(html).not.toContain('借出未收回');
});

it('hides the add button on the roster tab for viewers', () => {
  const html = renderToStaticMarkup(
    <BorrowingLedger
      {...baseProps}
      tab="borrowers"
      borrowersPanel={<div>借还人名册占位</div>}
      records={[]}
      totalCount={0}
      page={1}
      pageCount={1}
      summary={borrowingSummary([])}
      canEdit={false}
    />,
  );
  expect(html).not.toContain('添加借还人');
  expect(html).not.toContain('登记记录');
});

it('offers edit and delete on rejected records', () => {
  const rejected: BorrowingRecord[] = [{ ...records[0], id: 'r2', version: 2, status: 'rejected', recordNumber: 'JK-20261120-00002' }];
  const html = renderToStaticMarkup(
    <BorrowingLedger
      {...baseProps}
      records={rejected}
      totalCount={1}
      page={1}
      pageCount={1}
      summary={borrowingSummary(rejected)}
      canEdit
      canDelete
    />,
  );
  expect(html).toContain('编辑借款记录 JK-20261120-00002');
  expect(html).toContain('删除借款记录 JK-20261120-00002');
});

it('offers edit and delete on posted records too, and hides them from a viewer', () => {
  const verified = renderToStaticMarkup(
    <BorrowingLedger {...baseProps} records={records} totalCount={1} page={1} pageCount={1} summary={borrowingSummary(records)} canEdit canDelete />,
  );
  expect(verified).toContain('编辑借款记录');
  expect(verified).toContain('删除借款记录');
  const viewer = renderToStaticMarkup(
    <BorrowingLedger {...baseProps} records={records} totalCount={1} page={1} pageCount={1} summary={borrowingSummary(records)} canEdit={false} canDelete={false} />,
  );
  expect(viewer).not.toContain('编辑借款记录');
  expect(viewer).not.toContain('删除借款记录');
});

it('controls edit and delete independently and renders them as icon buttons', () => {
  const editorOnly = renderToStaticMarkup(
    <BorrowingLedger {...baseProps} records={records} totalCount={1} page={1} pageCount={1} summary={borrowingSummary(records)} canEdit canDelete={false} />,
  );
  expect(editorOnly).toContain('编辑借款记录');
  expect(editorOnly).not.toContain('删除借款记录');
  const deleterOnly = renderToStaticMarkup(
    <BorrowingLedger {...baseProps} records={records} totalCount={1} page={1} pageCount={1} summary={borrowingSummary(records)} canEdit={false} canDelete />,
  );
  expect(deleterOnly).not.toContain('编辑借款记录');
  expect(deleterOnly).toContain('删除借款记录');
  // 图标按钮：带 title 与图标 svg，不再渲染文字「编辑」「删除」。
  expect(editorOnly).toContain('title="编辑借款记录"');
  expect(editorOnly).toContain('<svg');
  expect(editorOnly).not.toContain('>编辑<');
  expect(deleterOnly).toContain('title="删除借款记录"');
  expect(deleterOnly).not.toContain('>删除<');
});
