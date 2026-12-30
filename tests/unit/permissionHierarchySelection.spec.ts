import { describe, expect, it } from 'vitest';
import { permissionGroupSelection, updatePermissionSelection, type PermissionHierarchy } from '../../src/services/permissions';
import { isGroupPartial, parentCheckboxState } from '../../src/components/PermissionTree';
import { buildPermissionHierarchy } from '../../src/components/PermissionGroupModal';
import { payrollPermissions } from '../../src/types/payroll';
import { fundsPermissions } from '../../src/types/funds';

const hierarchy: PermissionHierarchy = {
  clientSubPermissions: ['clientGroups', 'clientCreate'], feeSubPermissions: [], paymentSubPermissions: [],
  costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: ['companyExpenses', 'dailyExpenses', 'companyInfo'],
  dailyExpenseSubPermissions: ['dailyExpenseCreate'], companyInfoSubPermissions: ['companyInfoCreate'],
};

describe('permission hierarchy selection', () => {
  it('selects funds and all third-level actions with the financial parent', () => {
    const selected = updatePermissionSelection(['clients'], 'financial', true, hierarchy);
    for (const { key } of fundsPermissions) expect(selected).toContain(key);
    const cleared = updatePermissionSelection(selected, 'financial', false, hierarchy);
    for (const { key } of fundsPermissions) expect(cleared).not.toContain(key);
    expect(cleared).toContain('clients');
  });
  it('links funds actions to both ancestors without granting sibling actions', () => {
    const selected = updatePermissionSelection(['clients'], 'fundsReconcile', true, hierarchy);
    expect(selected).toEqual(expect.arrayContaining(['clients', 'financial', 'fundsView', 'fundsReconcile']));
    expect(selected).not.toContain('fundsPost');
    expect(selected).not.toContain('fundsTransfer');
    expect(updatePermissionSelection(selected, 'fundsReconcile', false, hierarchy)).not.toContain('fundsReconcile');
  });
  it('selects and clears funds descendants without changing sibling modules', () => {
    const selected = updatePermissionSelection(['invoiceLedgerView'], 'fundsView', true, hierarchy);
    for (const { key } of fundsPermissions) expect(selected).toContain(key);
    expect(selected).toContain('financial');
    expect(updatePermissionSelection(selected, 'fundsView', false, hierarchy)).toEqual(['invoiceLedgerView', 'financial']);
  });
  it('normalizes saved standalone funds grants in the editor', () => {
    expect(permissionGroupSelection({ id: 'cashier', name: '出纳', permissions: ['fundsExport'] }, [], []))
      .toEqual(['fundsExport', 'financial', 'fundsView']);
  });
  it('moves overview statistics out of financial selection and preserves independent grants', () => {
    const overview = ['financialCustomerReminders', 'clientProfitAnalysis', 'financialSupplierAccounting'] as const;
    const selected = updatePermissionSelection([], 'dashboard', true, hierarchy);
    for (const key of overview) expect(selected).toContain(key);
    expect(selected).not.toContain('financial');
    expect(selected).toEqual(expect.arrayContaining(['inventory', 'inventoryCost']));
    const financial = updatePermissionSelection([], 'financial', true, hierarchy);
    for (const key of overview) expect(financial).not.toContain(key);
    const retained = updatePermissionSelection([...selected, ...financial], 'financial', false, hierarchy);
    for (const key of overview) expect(retained).toContain(key);
    const cleared = updatePermissionSelection([...selected, ...financial], 'dashboard', false, hierarchy);
    for (const key of overview) expect(cleared).not.toContain(key);
    expect(cleared).toContain('financial');
    for (const key of overview) {
      const child = updatePermissionSelection([], key, true, hierarchy);
      expect(child).toContain('dashboard');
      expect(child).not.toContain('financial');
    }
  });
  it('includes payroll when selecting company ledgers and clears descendants on deselection', () => {
    const selected = updatePermissionSelection([], 'companyExpenses', true, hierarchy);
    for (const item of payrollPermissions) expect(selected).toContain(item.key);
    expect(updatePermissionSelection(selected, 'companyExpenses', false, hierarchy)).toEqual([]);
  });
  it('links borrowing permissions to the financial ancestor instead of companyExpenses', () => {
    for (const key of ['borrowingView', 'borrowingEdit', 'borrowingDelete'] as const) {
      const selected = updatePermissionSelection([], key, true, hierarchy);
      expect(selected).toEqual(expect.arrayContaining(['financial', 'borrowingView', key]));
      expect(selected).not.toContain('companyExpenses');
    }
    const cleared = updatePermissionSelection(['financial', 'borrowingView', 'borrowingEdit', 'borrowingDelete'], 'borrowingView', false, hierarchy);
    expect(cleared).not.toContain('borrowingView');
    expect(cleared).not.toContain('borrowingEdit');
    expect(cleared).not.toContain('borrowingDelete');
    expect(cleared).toContain('financial');
  });
  it('grants borrowing permissions with the financial parent and clears them with it', () => {
    const selected = updatePermissionSelection([], 'financial', true, hierarchy);
    expect(selected).toEqual(expect.arrayContaining(['borrowingView', 'borrowingEdit', 'borrowingDelete']));
    const cleared = updatePermissionSelection(['financial', 'borrowingView', 'borrowingEdit', 'borrowingDelete'], 'financial', false, hierarchy);
    expect(cleared).not.toContain('borrowingView');
    expect(cleared).not.toContain('borrowingEdit');
    expect(cleared).not.toContain('borrowingDelete');
  });
  it('keeps the permission tree and the selected set consistent for borrowing', () => {
    const tree = buildPermissionHierarchy({
      feeSubPermissions: hierarchy.feeSubPermissions, paymentSubPermissions: hierarchy.paymentSubPermissions,
      costSubPermissions: hierarchy.costSubPermissions, infoSubPermissions: hierarchy.infoSubPermissions,
      companyExpenseSubPermissions: hierarchy.companyExpensePermissions, companyInfoSubPermissions: hierarchy.companyInfoSubPermissions,
      dailyExpenseSubPermissions: hierarchy.dailyExpenseSubPermissions,
    });
    const financialTree = tree.find(entry => entry.parent === 'financial');
    // 票 61：财务管理仍是五项直属子之一（借款还款管理），但树里 borrowingView 不再直接列在
    // financial.children 下——borrowingView/borrowingEdit 仍挂在「借款」分组下。
    expect(financialTree?.children).toEqual(expect.arrayContaining(['borrowingView', 'fundsView', 'refundManagement', 'supplierPurchaseView', 'expensePaymentTab']));
    const borrowing = tree.find(entry => entry.parent === 'borrowingView');
    expect(borrowing?.children).toEqual(['borrowingEdit']);
    const selected = updatePermissionSelection([], 'financial', true, hierarchy);
    // 财务父项勾选后五个子组都拿到权限：其中 expensePaymentTab 是纯分组容器（不进权限集合），
    // 其余四个直属子项必须在所选集合里。
    for (const key of financialTree!.children) {
      if (key === 'expensePaymentTab' || key === 'refundManagement') continue;
      expect(selected).toContain(key);
    }
    expect(selected).toEqual(expect.arrayContaining(['dailyExpensePay', 'payrollPay', 'customerRefunds', 'supplierReturnView']));
  });
  // 票 03：发票台账权限组从财务树挪到台账树，父级联动跟着改向 companyExpenses。
  it('links invoice ledger permissions to the companyExpenses ancestor instead of financial', () => {
    for (const key of ['invoiceLedgerView', 'invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'] as const) {
      const selected = updatePermissionSelection([], key, true, hierarchy);
      expect(selected).toContain('companyExpenses');
      expect(selected).not.toContain('financial');
      expect(selected).toEqual(expect.arrayContaining(['invoiceLedgerView']));
    }
    const cleared = updatePermissionSelection(['companyExpenses', 'invoiceLedgerView', 'invoiceLedgerCreate'], 'invoiceLedgerView', false, hierarchy);
    expect(cleared).not.toContain('invoiceLedgerView');
    expect(cleared).not.toContain('invoiceLedgerCreate');
    expect(cleared).toContain('companyExpenses');
  });
  it('keeps the permission tree and the selected set consistent for the invoice ledger', () => {
    const tree = buildPermissionHierarchy({
      feeSubPermissions: hierarchy.feeSubPermissions, paymentSubPermissions: hierarchy.paymentSubPermissions,
      costSubPermissions: hierarchy.costSubPermissions, infoSubPermissions: hierarchy.infoSubPermissions,
      companyExpenseSubPermissions: hierarchy.companyExpensePermissions, companyInfoSubPermissions: hierarchy.companyInfoSubPermissions,
      dailyExpenseSubPermissions: hierarchy.dailyExpenseSubPermissions,
    });
    const ledgerTree = tree.find(entry => entry.parent === 'companyExpenses');
    expect(ledgerTree?.children).toContain('invoiceLedgerView');
    const financialTree = tree.find(entry => entry.parent === 'financial');
    expect(financialTree?.children).not.toContain('invoiceLedgerView');
    const selected = updatePermissionSelection([], 'companyExpenses', true, hierarchy);
    for (const key of ['invoiceLedgerView', 'invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'] as const) {
      expect(selected).toContain(key);
    }
    // 公司台账管理现在是三个并列分支（发票台账 / 公司费用管理容器 / 公司信息），
    // 只勾公司台账会把整棵子树都选中，父项才算全选。
    expect(parentCheckboxState(ledgerTree!, selected).allChildrenSelected).toBe(false);
    // 三个分支全部授予后，三个分支本身都在集合里（容器键不落权限集合，不进集合）。
    const full = updatePermissionSelection(selected, 'companyExpenses', true, hierarchy);
    expect(full).toEqual(expect.arrayContaining(['invoiceLedgerView', 'dailyExpenses', 'payrollAccess', 'companyInfo']));
    expect(full).not.toContain('companyExpenseSubgroups');
  });
  it('adds the companyExpenses parent for legacy groups that only store invoice permissions', () => {
    expect(permissionGroupSelection({ id: 'legacy', name: '旧组', permissions: ['invoiceLedgerView'] }, [], []))
      .toEqual(['invoiceLedgerView', 'companyExpenses']);
    expect(permissionGroupSelection({ id: 'legacy', name: '旧组', permissions: ['invoiceLedgerDelete'] }, [], []))
      .toEqual(['invoiceLedgerDelete', 'companyExpenses']);
  });
  it('adds the financial parent for legacy groups that only store borrowing permissions', () => {
    expect(permissionGroupSelection({ id: 'legacy', name: '旧组', permissions: ['borrowingView'] }, [], []))
      .toEqual(['borrowingView', 'financial']);
    expect(permissionGroupSelection({ id: 'legacy', name: '旧组', permissions: ['borrowingEdit'] }, [], []))
      .toEqual(['borrowingEdit', 'financial']);
  });
  // 树里 borrowingView 的唯一直属子项是 borrowingEdit：勾父项必须连带子项，
  // 否则父项停在半选、保存后只有查看没有编辑。
  it('grants borrowingEdit when checking the borrowingView parent', () => {
    const selected = updatePermissionSelection([], 'borrowingView', true, hierarchy);
    expect(selected).toEqual(expect.arrayContaining(['financial', 'borrowingView', 'borrowingEdit']));
    expect(parentCheckboxState({ parent: 'borrowingView', children: ['borrowingEdit'] }, selected).allChildrenSelected).toBe(true);
  });
  it('keeps borrowingEdit when checking the child after a partially selected parent', () => {
    const selected = updatePermissionSelection(['financial', 'borrowingView'], 'borrowingEdit', true, hierarchy);
    expect(selected).toEqual(expect.arrayContaining(['financial', 'borrowingView', 'borrowingEdit']));
  });
  it('clears both borrowing permissions when the parent is unchecked and keeps the financial parent', () => {
    const selected = updatePermissionSelection([], 'borrowingView', true, hierarchy);
    const cleared = updatePermissionSelection(selected, 'borrowingView', false, hierarchy);
    expect(cleared).not.toContain('borrowingView');
    expect(cleared).not.toContain('borrowingEdit');
    expect(cleared).toContain('financial');
  });
  it('adds all ancestors for nested directory and company actions', () => {
    expect(updatePermissionSelection([], 'clientCreate', true, hierarchy)).toEqual(expect.arrayContaining(['clients', 'clientGroups', 'clientCreate']));
    expect(updatePermissionSelection([], 'companyInfoCreate', true, hierarchy)).toEqual(expect.arrayContaining(['companyExpenses', 'companyInfo', 'companyInfoCreate']));
  });
  it('defaults administrator groups to the full current catalog without mutating saved grants', () => {
    const all = ['financial', 'invoiceLedgerDelete'] as const;
    const group = { id: 'admin', name: '管理员组', permissions: [] };
    expect(permissionGroupSelection(group, [], [...all])).toEqual(all);
    expect(permissionGroupSelection({ ...group, name: 'Custom' }, [{ role: '管理员', permissionGroupId: 'admin' }], [...all])).toEqual(all);
    expect(permissionGroupSelection({ ...group, name: 'Viewer' }, [], [...all])).toEqual([]);
    expect(group.permissions).toEqual([]);
  });
});

describe('permission parent state after unchecking a child', () => {
  it('unchecking 删除借款还款记录 keeps the borrowing module partially selected instead of clearing its siblings', () => {
    const selected = updatePermissionSelection([], 'financial', true, hierarchy);
    expect(selected).toEqual(expect.arrayContaining(['borrowingView', 'borrowingEdit', 'borrowingDelete']));
    const next = updatePermissionSelection(selected, 'borrowingDelete', false, hierarchy);
    expect(next).not.toContain('borrowingDelete');
    expect(next).toContain('borrowingEdit');
    expect(next).toContain('borrowingView');
    expect(next).toContain('financial');
    const group = { parent: 'borrowingView', children: ['borrowingEdit', 'borrowingDelete'] };
    expect(parentCheckboxState(group, next)).toEqual({ allChildrenSelected: false, indeterminate: true });
  });
  it('unchecking a customer refund action keeps the parent and financial partially selected', () => {
    const selected = updatePermissionSelection([], 'financial', true, hierarchy);
    const next = updatePermissionSelection(selected, 'customerRefundEdit', false, hierarchy);
    expect(next).toContain('customerRefundCreate');
    expect(next).toContain('customerRefundDelete');
    expect(next).toContain('customerRefunds');
    const refundGroup = { parent: 'customerRefunds', children: ['customerRefundCreate', 'customerRefundEdit', 'customerRefundDelete'] };
    expect(parentCheckboxState(refundGroup, next)).toEqual({ allChildrenSelected: false, indeterminate: true });
    const financeTree = buildPermissionHierarchy({
      feeSubPermissions: hierarchy.feeSubPermissions, paymentSubPermissions: hierarchy.paymentSubPermissions,
      costSubPermissions: hierarchy.costSubPermissions, infoSubPermissions: hierarchy.infoSubPermissions,
      companyExpenseSubPermissions: hierarchy.companyExpensePermissions, companyInfoSubPermissions: hierarchy.companyInfoSubPermissions,
      dailyExpenseSubPermissions: hierarchy.dailyExpenseSubPermissions,
    });
    // 财务管理的直属子项里只要有一个不完整（如 customerRefunds 半选），其父项也应是半选而不是全选；
    // 这里直接断言树的直属关系：financial 的子项含 customerRefunds，而后者当前不完整。
    const financialTree = financeTree.find(entry => entry.parent === 'financial')!;
    // 票 61：财务管理下是五个分组（退款管理 / 资金账户管理 / 借款还款管理 / 上下游付款管理 / 公司费用付款管理），
    // 客户退款挂在「退款管理」容器下；容器下两块任一半选，退款管理与财务管理都应显示半选。
    expect(financialTree.children).toContain('refundManagement');
    const refundTree = financeTree.find(entry => entry.parent === 'refundManagement')!;
    expect(refundTree.children).toContain('customerRefunds');
    expect(isGroupPartial(refundTree, next, financeTree)).toBe(true);
    expect(isGroupPartial(financialTree, next, financeTree)).toBe(true);
    expect(next).toContain('financial');
    expect(next).toContain('customerRefunds');
  });
});
