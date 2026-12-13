import type { PageAssemblyContext } from "./PageViewContext";
import DailyExpensesPage from "../DailyExpensesPage";
import { DailyExpensePayment } from "../DailyExpensePayment";

/**
 * 日常费用列表本体：列表、登记付款弹窗与它们依赖的上下文都收在这里，
 * 日常费用管理页与公司费用付款管理的「日常费用」页签共用这一份。
 */
export function DailyExpensesPanel({ ctx, heading }: { ctx: PageAssemblyContext; heading?: string }) {
  const session = ctx.session;
  const canPay = ctx.canAccess("dailyExpensePay");
  // 弹窗持有的是打开那一刻的对象快照；轮询刷新后列表里的同 id 对象才是最新的
  // 汇总与明细来源，所以每次渲染都按 id 取最新的那一份，取不到再退回快照。
  const paymentExpense = ctx.dailyExpensePayment
    ? ctx.dailyExpenses?.find((entry: { id: string }) => entry.id === ctx.dailyExpensePayment!.id) ?? ctx.dailyExpensePayment
    : null;
  return (
    <>
      <DailyExpensesPage
        heading={heading}
        filterOpen={ctx.dailyExpenseFilterOpen}
        onFilterOpenChange={ctx.setDailyExpenseFilterOpen}
        filters={ctx.dailyExpenseFilters}
        onFiltersChange={ctx.setDailyExpenseFilters}
        search={ctx.dailyExpenseSearch}
        onSearchChange={ctx.setDailyExpenseSearch}
        expenseTypes={ctx.dailyExpenseTypes}
        allExpenses={ctx.dailyExpenses}
        reimbursers={ctx.reimbursers}
        exportEnabled={Boolean(ctx.dailyExpenseRows.length)}
        onExport={ctx.exportDailyExpenses}
        fundsSourceFiltered={ctx.fundsSourceFocus?.type === "dailyExpensePayment"}
        onClearFundsSource={() => ctx.setFundsSourceFocus(null)}
        canManageExpenseTypes={ctx.canManageDailyExpenseTypes}
        onOpenExpenseTypeManager={ctx.openDailyExpenseTypeManager}
        canManageReimbursers={ctx.canManageDailyExpenseReimbursers}
        onOpenReimburserManager={ctx.openDailyExpenseReimburserManager}
        canCreate={ctx.canCreateDailyExpense}
        onCreate={() => ctx.openDailyExpenseModal("new")}
        pageEntries={ctx.dailyExpensePageEntries}
        canPay={canPay && session.role !== "查看者"}
        canEdit={ctx.canEditDailyExpense}
        canDelete={ctx.canDeleteDailyExpense}
        dateDescending={ctx.dailyExpenseDateDescending}
        onToggleDateSort={ctx.toggleDailyExpenseDateSort}
        onPay={ctx.setDailyExpensePayment}
        onEdit={ctx.openDailyExpenseModal}
        onDelete={ctx.removeDailyExpense}
        totalRows={ctx.dailyExpenseRows.length}
        page={ctx.dailyExpensePage}
        pageSize={ctx.dailyExpensePageSize}
        pageCount={ctx.dailyExpensePageCount}
        onPageChange={ctx.setDailyExpensePage}
        onPageSizeChange={ctx.setDailyExpensePageSize}
      />
      {canPay && (
        <DailyExpensePayment
          expense={paymentExpense}
          onClose={() => ctx.setDailyExpensePayment(null)}
          onSaved={() => {
            void ctx.serverSync.pollNow();
          }}
        />
      )}
    </>
  );
}

export function DailyExpensesView({ ctx }: { ctx: PageAssemblyContext }) {
  if (!ctx.canViewDailyExpenses) return null;
  return <DailyExpensesPanel ctx={ctx} />;
}
