import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PermissionTree } from '../../src/components/PermissionTree';
import { migratePermissionGroup } from '../../src/services/appBootstrap';
import type { PermissionGroup } from '../../src/types/domain';

function makeGroup(name: string, permissions: string[]): PermissionGroup {
  return { id: `group-${name}`, name, permissions };
}

describe('permission group migration for finance entries', () => {
  it('fills funds, invoice, borrowing and payroll access for finance roles', () => {
    const before = makeGroup('财务', ['dashboard', 'financial', 'companyExpenses']);
    const after = migratePermissionGroup(before);
    for (const key of [
      'fundsView',
      'fundsReconcile',
      'fundsHistoryView',
      'fundsLedgerView',
      'fundsTransfersView',
      'fundsAccountsView',
      'invoiceLedgerView',
      'invoiceLedgerCreate',
      'invoiceLedgerEdit',
      'invoiceLedgerVoid',
      'invoiceLedgerDelete',
      'borrowingView',
      'payrollAccess',
      'payroll',
      'payrollExport',
    ]) {
      expect(after.permissions).toContain(key);
    }
    expect(after.permissions).toContain('borrowingView');
    expect(after.permissions).toContain('borrowingEdit');
    const sales = migratePermissionGroup(makeGroup('销售与技术', ['financial']));
    expect(sales.permissions).not.toContain('borrowingView');
  });

  it('gives the administrator role borrowing edit and leaves sales roles untouched', () => {
    expect(migratePermissionGroup(makeGroup('管理员组', ['financial'])).permissions).toContain('borrowingEdit');
    const sales = migratePermissionGroup(makeGroup('销售与技术', ['financial']));
    expect(sales.permissions).not.toContain('fundsView');
    expect(sales.permissions).not.toContain('payrollAccess');
  });

  it('is idempotent', () => {
    const once = migratePermissionGroup(makeGroup('财务', ['financial', 'companyExpenses']));
    expect(migratePermissionGroup(once).permissions).toEqual(once.permissions);
  });

  it('keeps 登记付款 for roles that could already pay payroll before the split', () => {
    // 改造前持 payroll 与 payrollEdit 时，保存带付款账户就能发钱；改造后只剩 payrollPay 这一条路径。
    // 迁移必须把这条能力接上，否则这类老角色升级后静默失去发钱入口。
    const before = makeGroup('财务', ['financial', 'companyExpenses', 'payrollEdit']);
    expect(migratePermissionGroup(before).permissions).toContain('payrollPay');
    // 规则只看 payrollEdit，与组名无关：非财务职责组同样适用。
    const sales = makeGroup('销售', ['payroll', 'payrollEdit']);
    expect(migratePermissionGroup(sales).permissions).toContain('payrollPay');
    // 没有 payrollEdit 的角色本来就不能发钱，不能被顺手扩权。
    const viewer = migratePermissionGroup(makeGroup('查看', ['financial', 'payroll']));
    expect(viewer.permissions).not.toContain('payrollPay');
    // 种子财务组（pg2）本来就没有 payrollEdit，这条规则对它不产生任何改动。
    const seedFinance = migratePermissionGroup(makeGroup('财务组', ['financial', 'companyExpenses']));
    expect(seedFinance.permissions).not.toContain('payrollEdit');
    expect(seedFinance.permissions).not.toContain('payrollPay');
  });
});

describe('permission tree partial selection', () => {
  const options = [
    { key: 'financial', label: '财务管理' },
    { key: 'fundsView', label: '资金核实' },
    { key: 'fundsReconcile', label: '资金对账' },
  ];
  const hierarchy = [{ parent: 'financial', children: ['fundsView', 'fundsReconcile'] }];

  function renderedParentInput(selected: string[]) {
    const html = renderToStaticMarkup(
      createElement(PermissionTree, { options, hierarchy, selected, onChange: () => undefined }),
    );
    const parentIndex = html.indexOf('财务管理');
    return html.slice(html.lastIndexOf('<input', parentIndex), parentIndex);
  }

  it('does not render the parent as checked when only some children are selected', () => {
    expect(renderedParentInput(['fundsView'])).not.toContain('checked');
  });

  it('renders the parent as checked when every child is selected', () => {
    expect(renderedParentInput(['fundsView', 'fundsReconcile', 'financial'])).toContain('checked');
  });
});
